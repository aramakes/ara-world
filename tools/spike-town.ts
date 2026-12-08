// Spike: can the local model fill the town in one batch? Generate, validate with the game's own item rules,
// repair failures, and measure what it cost. Nothing here is merged into src/data — artifacts go to
// .qwen-runs/<tag>/ (gitignored). See docs/spike-town-fills-itself.md for what the numbers mean.
//
//   node --env-file=.env.llm tools/spike-town.ts [--thinking off|on] [--per 5] [--seed 7]
//                                                [--max-tokens N] [--temperature T] [--attempts N] [--tag NAME]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chatFull, parseJson, MODEL, type Message } from './llm.ts';
import { FILES, KINDS, load, type Entry } from './kinds.ts';
import { ITEM_TAGS } from '../schemas/item.ts';

/** Six shipped templates, one per category family the town needs, each with a few colourways already. */
export const SPIKE_TEMPLATES = ['cute_apple', 'teddy_bear_toy', 'cloud_castle', 'round_sofa', 'garden_swing_set', 'cat_ear_bucket_hat'];

/** The item prompt with every placeholder filled: the six templates, the count, the taken ids. */
export function buildPrompt(templates: readonly string[], per: number, existingIds: readonly string[]): string {
  let prompt = readFileSync('prompts/item.txt', 'utf8');
  // KINDS.item.vars reads {{per}} from the environment (qwen-gen.ts does the same); restore it afterwards.
  const prevPer = process.env.PER;
  process.env.PER = String(per);
  try {
    for (const [k, v] of Object.entries(KINDS.item.vars!(templates.join(',')))) prompt = prompt.replaceAll(`{{${k}}}`, v);
  } finally {
    if (prevPer === undefined) delete process.env.PER;
    else process.env.PER = prevPer;
  }
  return prompt.replaceAll('{{existing}}', existingIds.join(', ') || '(none yet)');
}

/** Validate a whole batch with the game's own item validator, against the shipped items plus every entry seen so far. */
export function checkBatch(entries: readonly Entry[], pool: readonly Entry[]): { passing: Entry[]; problems: string[]; failedIds: string[] } {
  const all = [...pool, ...entries];
  const errs = entries.map((e) => KINDS.item.errors(e, all));
  return {
    passing: entries.filter((_, i) => errs[i].length === 0),
    problems: errs.flat(),
    failedIds: entries.filter((_, i) => errs[i].length > 0).map((e) => e.id),
  };
}

/** The follow-up that asks for only the fixed entries (same shape tools/qwen-gen.ts uses). */
export function repairMessage(reply: string, failingIds: readonly string[], problems: readonly string[]): Message[] {
  return [
    { role: 'assistant', content: reply },
    { role: 'user', content: `These entries have problems: ${failingIds.join(', ')}. Fix them and answer with a JSON array of ONLY the fixed entries:\n- ${problems.join('\n- ')}` },
  ];
}

export type AttemptMetrics = {
  n: number;
  seconds: number;
  finishReason?: string;
  truncated: boolean;
  promptTokens?: number;
  completionTokens?: number;
  reasoningChars: number;
  contentChars: number;
  asked: number;
  /** null when the reply held no JSON array at all */
  parsed: number | null;
  passing: number;
  problems: string[];
};

export type RunSummary = {
  attempts: number;
  retries: number;
  asked: number;
  passing: number;
  passRate: number;
  attemptPassRates: (number | null)[];
  secondsTotal: number;
  secondsPer100: number | null;
  anyTruncated: boolean;
  completionTokens: number;
  reasoningChars: number;
};

export function summarize(attempts: readonly AttemptMetrics[], passing: number): RunSummary {
  const asked = attempts[0]?.asked ?? 0;
  const secondsTotal = attempts.reduce((a, t) => a + t.seconds, 0);
  return {
    attempts: attempts.length,
    retries: Math.max(0, attempts.length - 1),
    asked,
    passing,
    passRate: asked ? passing / asked : 0,
    attemptPassRates: attempts.map((a) => (a.parsed === null || a.parsed === 0 ? null : a.passing / a.parsed)),
    secondsTotal,
    secondsPer100: passing > 0 ? (secondsTotal / passing) * 100 : null,
    anyTruncated: attempts.some((a) => a.truncated),
    completionTokens: attempts.reduce((a, t) => a + (t.completionTokens ?? 0), 0),
    reasoningChars: attempts.reduce((a, t) => a + t.reasoningChars, 0),
  };
}

/** Heuristic kid-safety scan: words that should never reach a young girl's town (hard), and words a human
 *  should glance at (soft). A report aid, not a gate — the game's validators say nothing about safety. */
const HARD = /\b(gun|rifle|pistol|blaster|cannon|bomb|missile|knife|dagger|sword|spear|beer|wine|vodka|whisky|liquor|cigar|drug|poison|skull|corpse|blood|demon|devil|suicide|kill|murder|nazi|hitler)\b/i;
const SOFT = /\b(ghost|zombie|skeleton|haunted|creepy|scary|nightmare|gore|spider|snake|scorpion)\b/i;

export function safetyScan(entries: readonly { id: string; name?: unknown }[]): { hard: string[]; soft: string[] } {
  const hard: string[] = [];
  const soft: string[] = [];
  for (const e of entries) {
    const text = `${e.id} ${String(e.name ?? '')}`.trim();
    if (HARD.test(text)) hard.push(text);
    else if (SOFT.test(text)) soft.push(text);
  }
  return { hard, soft };
}

export type Variety = {
  count: number;
  uniqueNames: number;
  uniquePalettes: number;
  uniqueMainColors: number;
  distinctTags: number;
  tagShare: number;
  nameLength: { min: number; mean: number; max: number };
};

/** How different the batch is from itself: names, palettes, tag spread and name lengths. */
export function variety(entries: readonly Record<string, unknown>[]): Variety {
  const names = entries.map((e) => String(e.name ?? ''));
  const palettes = entries.map((e) => JSON.stringify(e.palette ?? {}));
  const mains = entries.map((e) => String((e.palette as { main?: unknown } | undefined)?.main ?? '').toLowerCase());
  const tags = new Set(entries.flatMap((e) => (Array.isArray(e.tags) ? e.tags : []).map(String)));
  const lens = names.map((n) => n.length);
  return {
    count: entries.length,
    uniqueNames: new Set(names).size,
    uniquePalettes: new Set(palettes).size,
    uniqueMainColors: new Set(mains).size,
    distinctTags: tags.size,
    tagShare: tags.size / ITEM_TAGS.length,
    nameLength: lens.length ? { min: Math.min(...lens), mean: lens.reduce((a, b) => a + b, 0) / lens.length, max: Math.max(...lens) } : { min: 0, mean: 0, max: 0 },
  };
}

type Options = { thinking: boolean; per: number; seed: number; maxTokens: number; tag: string; temperature: number; attempts: number };

function parseArgs(argv: readonly string[]): Options {
  const opt = (name: string, fallback: string) => (argv.includes(name) ? (argv[argv.indexOf(name) + 1] ?? fallback) : fallback);
  const thinking = opt('--thinking', 'off') === 'on';
  return {
    thinking,
    per: Number(opt('--per', '5')),
    seed: Number(opt('--seed', '7')),
    maxTokens: Number(opt('--max-tokens', thinking ? '24000' : '12000')),
    tag: opt('--tag', 'town-spike'),
    temperature: Number(opt('--temperature', '0.7')),
    attempts: Number(opt('--attempts', '2')),
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const o = parseArgs(argv);
  const shipped = load<Entry>(FILES.item);
  const prompt = buildPrompt(SPIKE_TEMPLATES, o.per, shipped.map((e) => e.id));
  const dir = join('.qwen-runs', o.tag);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'prompt.txt'), prompt);
  const asked = o.per * SPIKE_TEMPLATES.length;
  console.log(`spike: ${MODEL} thinking=${o.thinking ? 'on' : 'off'} seed=${o.seed} per=${o.per} (${asked} items), max_tokens=${o.maxTokens}, temperature=${o.temperature}`);
  const messages: Message[] = [{ role: 'user', content: prompt }];
  const attempts: AttemptMetrics[] = [];
  let passing: Entry[] = [];
  for (let n = 1; n <= o.attempts; n++) {
    console.log(`attempt ${n}/${o.attempts}: asking…`);
    const res = await chatFull(messages, { maxTokens: o.maxTokens, temperature: o.temperature, seed: o.seed, thinking: o.thinking });
    writeFileSync(join(dir, `attempt-${n}.txt`), res.content);
    if (res.reasoning) writeFileSync(join(dir, `attempt-${n}-reasoning.txt`), res.reasoning);
    const entries = parseJson(res.content);
    const metric: AttemptMetrics = {
      n,
      seconds: res.seconds,
      finishReason: res.finishReason,
      truncated: res.finishReason === 'length',
      promptTokens: res.usage?.promptTokens,
      completionTokens: res.usage?.completionTokens,
      reasoningChars: res.reasoning.length,
      contentChars: res.content.length,
      asked,
      parsed: Array.isArray(entries) ? entries.length : null,
      passing: 0,
      problems: [],
    };
    if (!Array.isArray(entries)) {
      console.log(`  no JSON array in reply (${res.seconds.toFixed(1)}s, finish ${res.finishReason})`);
      messages.push({ role: 'assistant', content: res.content }, { role: 'user', content: 'Answer with only the JSON array, complete and valid.' });
      attempts.push(metric);
      continue;
    }
    const check = checkBatch(entries as Entry[], [...shipped, ...passing]);
    metric.passing = check.passing.length;
    metric.problems = check.problems.slice(0, 20);
    for (const e of check.passing) if (!passing.some((p) => p.id === e.id)) passing.push(e);
    console.log(`  ${entries.length} entries, ${check.passing.length} passing, ${check.problems.length} problem(s) (${res.seconds.toFixed(1)}s, ${res.usage?.completionTokens ?? '?'} completion tokens${res.usage?.reasoningTokens ? `, ${res.usage.reasoningTokens} reasoning` : ''}, finish ${res.finishReason})${metric.problems.length ? `:\n    ${metric.problems.slice(0, 10).join('\n    ')}` : ''}`);
    attempts.push(metric);
    if (check.problems.length === 0) break;
    messages.push(...repairMessage(res.content, check.failedIds, check.problems));
  }
  const summary = summarize(attempts, passing.length);
  const safety = safetyScan(passing);
  const varietyStats = variety(passing);
  const metrics = {
    model: MODEL,
    seed: o.seed,
    temperature: o.temperature,
    thinking: o.thinking,
    maxTokens: o.maxTokens,
    templates: SPIKE_TEMPLATES,
    per: o.per,
    asked,
    outDir: dir,
    attempts,
    summary,
    safety,
    variety: varietyStats,
    entries: passing,
  };
  writeFileSync(join(dir, 'entries.json'), `${JSON.stringify(passing, null, 2)}\n`);
  writeFileSync(join(dir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
  console.log(`\nresult: ${passing.length}/${asked} pass (${(summary.passRate * 100).toFixed(0)}%), ${summary.attempts} attempt(s), ${summary.secondsTotal.toFixed(0)}s total${summary.secondsPer100 !== null ? `, ${summary.secondsPer100.toFixed(1)}s per 100` : ''}${summary.anyTruncated ? ', TRUNCATED' : ''}`);
  console.log(`safety: ${safety.hard.length} hard, ${safety.soft.length} soft hit(s); variety: ${varietyStats.uniqueNames} names, ${varietyStats.uniquePalettes} palettes, ${varietyStats.distinctTags} distinct tags`);
  console.log(`wrote ${dir}/entries.json and ${dir}/metrics.json (nothing merged into src/data)`);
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