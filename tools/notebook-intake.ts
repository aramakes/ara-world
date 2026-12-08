// Notebook Intake spike: photograph one notebook page, get one validated idea brief back.
//
//   node --env-file=.env.llm tools/notebook-intake.ts <photo> [photo ...] [--dir DIR]
//        [--tag NAME] [--thinking off|on] [--max-tokens N] [--temperature T] [--model M]
//        [--out docs/ideas] [--runs .qwen-runs]
//
// The page goes to the local endpoint (LLM_URL) as a base64 image_url — the shape tools/vision-check.ts
// sends — and comes back as one strict JSON object. Nothing is written unless it passes every validator;
// a failure is retried once with the errors fed back (the tools/qwen-gen.ts pattern). The photos are
// never written anywhere: only the briefs (docs/ideas/) and the run artifacts (.qwen-runs/, gitignored).
// See docs/spike-notebook-intake.md for what ran and what it means.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BASE, chatFull, parseJson, VISION_MODEL, type ChatOpts, type ChatResult, type Message } from './llm.ts';

/** The one shape a page answers with. Every string is length-capped; every list is bounded. */
export type Brief = {
  title: string;
  place: string;
  characters: string[];
  objects: string[];
  mechanics: string[];
  notebook_quotes: string[];
  lane_hint: string;
};

export const BRIEF_KEYS = ['title', 'place', 'characters', 'objects', 'mechanics', 'notebook_quotes', 'lane_hint'] as const;

/** Length caps and list bounds, spelled out in the prompt so the model is told exactly what is checked. */
export const CAPS = {
  title: { min: 2, max: 60 },
  place: { min: 2, max: 80 },
  lane_hint: { min: 2, max: 60 },
  list: { min: 2, max: 40 },
  mechanic: { min: 5, max: 140 },
  quote: { min: 2, max: 140 },
} as const;

export const LIST_BOUNDS = {
  characters: { min: 0, max: 8 },
  objects: { min: 0, max: 12 },
  mechanics: { min: 1, max: 6 },
  notebook_quotes: { min: 0, max: 8 },
} as const;

/** Shape, types, caps and the card rules: is this a brief at all? */
export function briefErrors(v: unknown): string[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ['the reply is not a JSON object'];
  const o = v as Record<string, unknown>;
  const out: string[] = [];
  for (const k of BRIEF_KEYS) if (!(k in o)) out.push(`${k}: missing`);
  for (const k of Object.keys(o)) if (!(BRIEF_KEYS as readonly string[]).includes(k)) out.push(`${k}: not a field of the brief`);
  const str = (k: string, cap: { min: number; max: number }) => {
    const s = o[k];
    if (typeof s !== 'string') out.push(`${k}: must be a string`);
    else if (s.trim().length < cap.min || s.trim().length > cap.max) out.push(`${k}: ${cap.min}-${cap.max} characters`);
  };
  str('title', CAPS.title);
  str('place', CAPS.place);
  str('lane_hint', CAPS.lane_hint);
  const list = (k: keyof typeof LIST_BOUNDS, cap: { min: number; max: number }) => {
    const a = o[k];
    if (!Array.isArray(a)) {
      out.push(`${k}: must be a list`);
      return;
    }
    const b = LIST_BOUNDS[k];
    if (a.length < b.min || a.length > b.max) {
      out.push(`${k}: ${b.min}-${b.max} entries`);
      return;
    }
    a.forEach((x, i) => {
      if (typeof x !== 'string') out.push(`${k}[${i}]: must be a string`);
      else if (x.trim().length < cap.min || x.trim().length > cap.max) out.push(`${k}[${i}]: ${cap.min}-${cap.max} characters`);
    });
  };
  list('characters', CAPS.list);
  list('objects', CAPS.list);
  list('mechanics', CAPS.mechanic);
  list('notebook_quotes', CAPS.quote);
  // Card rules (a best-effort encoding of the hub's — the real list lives in ara-org, not this repo):
  // a pitch needs something to do and something to look at.
  const characters = Array.isArray(o.characters) ? o.characters : [];
  const objects = Array.isArray(o.objects) ? o.objects : [];
  if (characters.length + objects.length === 0) out.push('a brief needs at least one character or object');
  return out;
}

/** "Ara" only (README rule): no full names, no school or home. The hub keeps the real list in ara-org;
 *  this is this repo's best-effort encoding — swap in the hub's rules when they are reachable. */
const SINGLE_NAME = /^[A-Za-z][A-Za-z'-]{1,11}$/; // first name or nickname, the shape prompts/names.txt asks for
const PLACE_NAME = /\b[A-Z][a-z]+ (School|Home|House|Street|Avenue|Road|Lane|Apt)\b/; // "Maple Street School"
const ADDRESS = /\b\d+\s+[A-Za-z']+\s+(Street|St|Avenue|Ave|Road|Rd|Lane|Ln)\b/;
const ADDRESS_WORD = /\b(address|zip code|postcode)\b/i;

export function araOnlyErrors(b: Brief): string[] {
  const out: string[] = [];
  b.characters.forEach((c, i) => {
    if (!SINGLE_NAME.test(c.trim())) out.push(`characters[${i}] "${c}": one first name or nickname, no full names`);
  });
  const fields: [string, string][] = [
    ['title', b.title],
    ['place', b.place],
    ['lane_hint', b.lane_hint],
    ...b.objects.map((x, i) => [`objects[${i}]`, x] as [string, string]),
    ...b.mechanics.map((x, i) => [`mechanics[${i}]`, x] as [string, string]),
    ...b.notebook_quotes.map((x, i) => [`notebook_quotes[${i}]`, x] as [string, string]),
  ];
  for (const [where, text] of fields) {
    const named = text.match(PLACE_NAME);
    if (ADDRESS.test(text)) out.push(`${where}: looks like a street address`);
    else if (named) out.push(`${where}: names a school or a home ("${named[0]}")`);
    else if (ADDRESS_WORD.test(text)) out.push(`${where}: mentions an address`);
  }
  return out;
}

/** Kid-safe vocab, like tools/spike-town.ts's scan but for free text: hard words are never written,
 *  soft words are kept as warnings for the human to glance at. */
const HARD = /\b(gun|rifle|pistol|blaster|cannon|bomb|missile|knife|dagger|sword|spear|beer|wine|vodka|whisky|liquor|cigar|drug|poison|skull|corpse|blood|demon|devil|suicide|kill|murder|nazi|hitler|sex|drunk|smoke)\b/i;
const SOFT = /\b(ghost|zombie|skeleton|haunted|creepy|scary|nightmare|gore|spider|snake|scorpion)\b/i;

export function kidSafeScan(b: Brief): { hard: string[]; soft: string[] } {
  const texts = [b.title, b.place, b.lane_hint, ...b.characters, ...b.objects, ...b.mechanics, ...b.notebook_quotes];
  const hard: string[] = [];
  const soft: string[] = [];
  for (const t of texts) {
    if (HARD.test(t)) hard.push(t);
    else if (SOFT.test(t)) soft.push(t);
  }
  return { hard, soft };
}

/** Everything a written brief must pass: shape and caps, then the name rules, then kid-safe vocab. */
export function validateBrief(v: unknown): { errors: string[]; warnings: string[] } {
  const errors = briefErrors(v);
  if (errors.length > 0) return { errors, warnings: [] };
  const b = v as Brief;
  const { hard, soft } = kidSafeScan(b);
  return { errors: [...araOnlyErrors(b), ...hard.map((h) => `not kid-safe: "${h}"`)], warnings: soft };
}

/** The one prompt for every page: what to read, the exact JSON shape with its caps, and the rules. */
export function buildIntakePrompt(): string {
  return `You are reading one page of a child's notebook from a photograph. The page may hold handwriting, drawings, doodles and lists.

Read what is really on the page and answer with ONLY one JSON object, no other text:
{
  "title": "a short name for the idea on this page (${CAPS.title.min}-${CAPS.title.max} characters)",
  "place": "where the idea happens (${CAPS.place.min}-${CAPS.place.max} characters)",
  "characters": ["first names or nicknames only, never a full name (up to ${LIST_BOUNDS.characters.max}, each ${CAPS.list.min}-${CAPS.list.max} characters)"],
  "objects": ["things seen or drawn on the page (up to ${LIST_BOUNDS.objects.max}, each ${CAPS.list.min}-${CAPS.list.max} characters)"],
  "mechanics": ["what someone does, how it plays (1-${LIST_BOUNDS.mechanics.max}, each ${CAPS.mechanic.min}-${CAPS.mechanic.max} characters)"],
  "notebook_quotes": ["short exact quotes from the page (up to ${LIST_BOUNDS.notebook_quotes.max}, each ${CAPS.quote.min}-${CAPS.quote.max} characters)"],
  "lane_hint": "which kind of ARA game or play this suits, a few words (${CAPS.lane_hint.min}-${CAPS.lane_hint.max} characters)"
}

Rules:
- Only what is on the page. Missing means an empty list — never invent.
- A drawing you cannot read as words: describe it in objects, like "a drawing of a cat".
- Characters: one name each ("Ara", "Mia"), never a first and last name.
- Never write a school name, a home or a street address.
- Child-safe words only.`;
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

/** One image as a base64 image_url part — the photo is read, encoded and sent; it is never written out. */
export function imagePart(path: string): { type: 'image_url'; image_url: { url: string } } {
  const mime = MIME[extname(path).toLowerCase()];
  if (!mime) throw new Error(`${path}: not a png/jpg/jpeg/webp/gif image`);
  if (!existsSync(path)) throw new Error(`${path}: no such file`);
  return { type: 'image_url', image_url: { url: `data:${mime};base64,${readFileSync(path).toString('base64')}` } };
}

export function intakeMessages(path: string): Message[] {
  return [{ role: 'user', content: [{ type: 'text', text: buildIntakePrompt() }, imagePart(path)] }];
}

/** The follow-up that feeds the problems back (same shape tools/qwen-gen.ts uses). */
export function retryMessages(reply: string, problems: readonly string[]): Message[] {
  return [
    { role: 'assistant', content: reply },
    { role: 'user', content: `That answer has problems:\n- ${problems.join('\n- ')}\nAnswer again with ONLY the JSON object, complete and valid.` },
  ];
}

export type Ask = (messages: Message[], opts: ChatOpts) => Promise<ChatResult>;

export type PageOutcome = {
  page: string;
  attempts: number;
  passing: boolean;
  brief: Brief | null;
  /** Why the last attempt failed; empty when it passed. */
  problems: string[];
  warnings: string[];
  seconds: number;
  finishReason?: string;
  truncated: boolean;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  reasoningChars: number;
  contentChars: number;
  /** Each attempt's reply and thinking text, for the run artifacts — never the photo itself. */
  raw: string[];
  reasoning: string[];
};

/** One page: ask, parse, validate; on failure feed the errors back and ask once more. */
export async function intakePage(page: string, imagePath: string, ask: Ask, chatOpts: ChatOpts, maxAttempts = 2): Promise<PageOutcome> {
  const messages = intakeMessages(imagePath);
  const outcome: PageOutcome = {
    page,
    attempts: 0,
    passing: false,
    brief: null,
    problems: [],
    warnings: [],
    seconds: 0,
    truncated: false,
    reasoningChars: 0,
    contentChars: 0,
    raw: [],
    reasoning: [],
  };
  for (let n = 1; n <= maxAttempts; n++) {
    const res = await ask(messages, chatOpts);
    outcome.attempts = n;
    outcome.seconds += res.seconds;
    outcome.finishReason = res.finishReason;
    outcome.truncated = res.finishReason === 'length';
    outcome.promptTokens = res.usage?.promptTokens;
    outcome.completionTokens = res.usage?.completionTokens;
    outcome.reasoningTokens = res.usage?.reasoningTokens;
    outcome.reasoningChars += res.reasoning.length;
    outcome.contentChars += res.content.length;
    outcome.raw.push(res.content);
    outcome.reasoning.push(res.reasoning);
    const value = parseJson(res.content, 'object');
    const check = value === null ? { errors: ['the reply held no JSON object'], warnings: [] } : validateBrief(value);
    outcome.problems = check.errors;
    outcome.warnings = check.warnings;
    if (check.errors.length === 0) {
      outcome.brief = value as Brief;
      outcome.passing = true;
      return outcome;
    }
    if (n < maxAttempts) messages.push(...retryMessages(res.content, check.errors));
  }
  return outcome;
}

function emptyOutcome(page: string, problems: string[]): PageOutcome {
  return { page, attempts: 0, passing: false, brief: null, problems, warnings: [], seconds: 0, truncated: false, reasoningChars: 0, contentChars: 0, raw: [], reasoning: [] };
}

export type RunSummary = {
  pages: number;
  passing: number;
  passRate: number;
  retries: number;
  secondsTotal: number;
  anyTruncated: boolean;
  reasoningChars: number;
  reasoningTokens: number;
  completionTokens: number;
};

export function summarize(pages: readonly PageOutcome[]): RunSummary {
  const passing = pages.filter((p) => p.passing).length;
  return {
    pages: pages.length,
    passing,
    passRate: pages.length ? passing / pages.length : 0,
    retries: pages.reduce((a, p) => a + Math.max(0, p.attempts - 1), 0),
    secondsTotal: pages.reduce((a, p) => a + p.seconds, 0),
    anyTruncated: pages.some((p) => p.truncated),
    reasoningChars: pages.reduce((a, p) => a + p.reasoningChars, 0),
    reasoningTokens: pages.reduce((a, p) => a + (p.reasoningTokens ?? 0), 0),
    completionTokens: pages.reduce((a, p) => a + (p.completionTokens ?? 0), 0),
  };
}

export function slugify(title: string): string {
  const s = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s === '' ? 'brief' : s;
}

const MARK = 'Prepared by: rd-ideation (intake spike)';

/** The draft pitch for one page: a brief for a human, marked as the spike's, never game content. */
export function briefMarkdown(o: PageOutcome, model: string, date: string): string {
  const b = o.brief as Brief;
  const list = (xs: readonly string[], quote = false) => (xs.length === 0 ? ['- _none on the page_'] : xs.map((x) => `- ${quote ? `"${x}"` : x}`));
  return [
    `# ${b.title}`,
    '',
    MARK,
    `Source: ${o.page} · ${date} · model ${model} · local endpoint only`,
    '',
    `**Place:** ${b.place}`,
    `**Lane hint:** ${b.lane_hint}`,
    '',
    '## Characters',
    ...list(b.characters),
    '',
    '## Objects',
    ...list(b.objects),
    '',
    '## Mechanics',
    ...list(b.mechanics),
    '',
    '## Notebook quotes',
    ...list(b.notebook_quotes, true),
    '',
    '---',
    'Draft brief for a human — not game content. Nothing here reaches a game, the queue or a repo',
    'automatically; the organisation lead promotes it or not.',
    '',
  ].join('\n');
}

/** Writes one passing brief to docs/ideas/, never overwriting an earlier page with the same title. */
export function writeBrief(dir: string, o: PageOutcome, model: string, date: string): string {
  mkdirSync(dir, { recursive: true });
  const name = slugify(o.brief?.title ?? o.page);
  let path = join(dir, `${name}.md`);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${name}-${n}.md`);
  writeFileSync(path, briefMarkdown(o, model, date));
  return path;
}

type Options = {
  images: string[];
  tag: string;
  thinking: boolean;
  maxTokens: number;
  temperature: number;
  model: string;
  out: string;
  runs: string;
};

function parseArgs(argv: readonly string[]): Options {
  const opt = (name: string, fallback: string) => (argv.includes(name) ? (argv[argv.indexOf(name) + 1] ?? fallback) : fallback);
  // Every flag takes a value, so anything that is not a flag or a flag's value is a photo path.
  const images: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      i++;
      continue;
    }
    images.push(argv[i]);
  }
  const dir = opt('--dir', '');
  if (dir !== '') {
    const files = readdirSync(dir)
      .filter((f) => MIME[extname(f).toLowerCase()] !== undefined)
      .sort();
    images.push(...files.map((f) => join(dir, f)));
  }
  const thinking = opt('--thinking', 'off') === 'on';
  return {
    images,
    tag: opt('--tag', 'notebook-intake'),
    thinking,
    maxTokens: Number(opt('--max-tokens', thinking ? '24000' : '12000')),
    temperature: Number(opt('--temperature', '0.2')),
    model: opt('--model', VISION_MODEL),
    out: opt('--out', 'docs/ideas'),
    runs: opt('--runs', '.qwen-runs'),
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2), ask: Ask = chatFull): Promise<number> {
  const o = parseArgs(argv);
  if (o.images.length === 0) {
    console.error(
      'usage: node tools/notebook-intake.ts <photo> [photo ...] [--dir DIR] [--tag NAME] [--thinking off|on]\n' +
        '       [--max-tokens N] [--temperature T] [--model M] [--out docs/ideas] [--runs .qwen-runs]',
    );
    return 1;
  }
  const runDir = join(o.runs, o.tag);
  mkdirSync(runDir, { recursive: true });
  // The client only knows LLM_URL (llm.ts); there is no cloud path to fall back to.
  console.log(`notebook intake: ${o.images.length} page(s), model ${o.model}, thinking ${o.thinking ? 'on' : 'off'}, max_tokens ${o.maxTokens}, endpoint ${BASE}`);
  for (const img of o.images) {
    if (resolve(img).startsWith(`${resolve('.')}${sep}`)) console.log(`  note: ${basename(img)} sits inside the repo — never commit the photo`);
  }
  const outcomes: PageOutcome[] = [];
  for (const img of o.images) {
    const page = basename(img);
    const stem = slugify(basename(img, extname(img)));
    console.log(`${page}: asking…`);
    let outcome: PageOutcome;
    try {
      outcome = await intakePage(page, img, ask, { model: o.model, maxTokens: o.maxTokens, temperature: o.temperature, thinking: o.thinking });
    } catch (e) {
      console.log(`  ${page}: failed: ${(e as Error).message}`);
      outcome = emptyOutcome(page, [(e as Error).message]);
    }
    // Artifacts: the replies and any thinking, never the photo.
    outcome.raw.forEach((r, i) => writeFileSync(join(runDir, `${stem}-attempt-${i + 1}.txt`), r));
    outcome.reasoning.forEach((r, i) => r && writeFileSync(join(runDir, `${stem}-attempt-${i + 1}-reasoning.txt`), r));
    if (outcome.passing && outcome.brief !== null) {
      const file = writeBrief(o.out, outcome, o.model, new Date().toISOString().slice(0, 10));
      console.log(`  ${page}: pass (${outcome.attempts} attempt(s), ${outcome.seconds.toFixed(1)}s) → ${file}`);
    } else {
      console.log(`  ${page}: no brief (${outcome.attempts} attempt(s), ${outcome.seconds.toFixed(1)}s): ${outcome.problems.slice(0, 6).join('; ')}`);
    }
    outcomes.push(outcome);
  }
  const summary = summarize(outcomes);
  const metrics = { model: o.model, thinking: o.thinking, maxTokens: o.maxTokens, temperature: o.temperature, endpoint: BASE, images: o.images.map((img) => basename(img)), pages: outcomes, summary };
  writeFileSync(join(runDir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
  console.log(
    `\nresult: ${summary.passing}/${summary.pages} pages pass (${(summary.passRate * 100).toFixed(0)}%), ${summary.retries} retry(ies), ${summary.secondsTotal.toFixed(0)}s total` +
      `${summary.anyTruncated ? ', TRUNCATED' : ''}`,
  );
  console.log(
    `reasoning: ${summary.reasoningChars} chars${summary.reasoningTokens ? `, ${summary.reasoningTokens} tokens` : ''}; ` +
      `briefs in ${o.out}/, artifacts in ${runDir}/ (photos never written)`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}