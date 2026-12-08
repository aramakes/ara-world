import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { describe, expect, it, vi } from 'vitest';
import type { ChatResult, Message } from './llm.ts';
import {
  araOnlyErrors,
  BRIEF_KEYS,
  briefErrors,
  briefMarkdown,
  buildIntakePrompt,
  imagePart,
  intakeMessages,
  intakePage,
  kidSafeScan,
  main,
  retryMessages,
  slugify,
  summarize,
  validateBrief,
  type Brief,
  type PageOutcome,
} from './notebook-intake.ts';

const good: Brief = {
  title: 'Candy Cave Party',
  place: 'a cave made of candy',
  characters: ['Ara', 'Mia'],
  objects: ['a lollipop lamp', 'a chocolate river'],
  mechanics: ['collect sweets and share them with friends'],
  notebook_quotes: ['party in the candy cave'],
  lane_hint: 'ara-world',
};

const result = (content: string, extra: Partial<ChatResult> = {}): ChatResult => ({ content, reasoning: '', seconds: 1, ...extra });

const page = (over: Partial<PageOutcome> = {}): PageOutcome => ({
  page: 'p.png',
  attempts: 1,
  passing: true,
  brief: good,
  problems: [],
  warnings: [],
  seconds: 1,
  truncated: false,
  reasoningChars: 0,
  contentChars: 0,
  raw: [],
  reasoning: [],
  ...over,
});

/** A real (tiny) PNG with a line of text on it, so the runner has actual image bytes to encode. */
function fixturePng(path: string, text: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="200"><rect width="360" height="200" fill="#fffdf5"/><text x="20" y="70" font-size="26" fill="#223344">${text}</text></svg>`;
  writeFileSync(path, new Resvg(svg, { font: { loadSystemFonts: true } }).render().asPng());
  return path;
}

function allFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allFiles(p));
    else out.push(p);
  }
  return out;
}

describe('notebook-intake', () => {
  it('accepts a well-formed brief', () => {
    expect(validateBrief(good)).toEqual({ errors: [], warnings: [] });
    expect(briefErrors(good)).toEqual([]);
  });

  it('rejects missing, extra, wrong-type and over-long fields', () => {
    const noTitle = { ...good } as Record<string, unknown>;
    delete noTitle.title;
    expect(briefErrors(noTitle).join('\n')).toContain('title: missing');
    expect(briefErrors({ ...good, extra: 1 }).join('\n')).toContain('extra: not a field of the brief');
    expect(briefErrors({ ...good, place: 5 }).join('\n')).toContain('place: must be a string');
    expect(briefErrors({ ...good, title: 'x'.repeat(61) }).join('\n')).toContain('title: 2-60 characters');
    expect(briefErrors({ ...good, characters: Array(9).fill('Ara') }).join('\n')).toContain('characters: 0-8 entries');
    expect(briefErrors({ ...good, mechanics: ['x'] }).join('\n')).toContain('mechanics[0]: 5-140 characters');
    expect(briefErrors([])).toEqual(['the reply is not a JSON object']);
    expect(briefErrors(null)).toEqual(['the reply is not a JSON object']);
  });

  it('applies the card rules: a mechanic, and something to look at', () => {
    expect(briefErrors({ ...good, mechanics: [] }).join('\n')).toContain('mechanics: 1-6 entries');
    expect(briefErrors({ ...good, characters: [], objects: [] }).join('\n')).toContain('at least one character or object');
  });

  it('"Ara only": full names, school and home names, addresses fail', () => {
    expect(araOnlyErrors({ ...good, characters: ['Ara Smith'] }).join('\n')).toContain('no full names');
    expect(araOnlyErrors({ ...good, place: 'Maple Street School' }).join('\n')).toContain('names a school or a home');
    expect(araOnlyErrors({ ...good, objects: ['12 Oak Street'] }).join('\n')).toContain('street address');
    expect(araOnlyErrors({ ...good, mechanics: ['bring her address book'] }).join('\n')).toContain('mentions an address');
    expect(araOnlyErrors(good)).toEqual([]);
  });

  it('"Ara only": a generic school or home is a place in the game, not a leak', () => {
    expect(araOnlyErrors({ ...good, place: 'the school', mechanics: ['walk home after the party'] })).toEqual([]);
  });

  it('kid-safe: hard words fail, soft words warn', () => {
    expect(validateBrief({ ...good, mechanics: ['drop a bomb on the cave'] }).errors.join('\n')).toContain('not kid-safe');
    const soft = validateBrief({ ...good, objects: ['a ghost lantern'] });
    expect(soft.errors).toEqual([]);
    expect(soft.warnings).toEqual(['a ghost lantern']);
    expect(kidSafeScan(good)).toEqual({ hard: [], soft: [] });
  });

  it('the prompt carries every field, its cap and the rules', () => {
    const p = buildIntakePrompt();
    for (const k of BRIEF_KEYS) expect(p).toContain(`"${k}"`);
    expect(p).toContain('2-60 characters');
    expect(p).toContain('1-6, each 5-140 characters');
    expect(p).toContain('ONLY one JSON object');
    expect(p).toContain('never invent');
    expect(p).toContain('never a full name');
    expect(p).toContain('Never write a school name');
    expect(p).toContain('Child-safe words only');
  });

  it('imagePart encodes a png as a base64 image_url', () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const p = fixturePng(join(dir, 'a.png'), 'hello');
    const part = imagePart(p);
    expect(part.type).toBe('image_url');
    expect(part.image_url.url).toBe(`data:image/png;base64,${readFileSync(p).toString('base64')}`);
  });

  it('imagePart refuses other files and missing files', () => {
    expect(() => imagePart('notes.txt')).toThrow(/not a png/);
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    expect(() => imagePart(join(dir, 'nope.png'))).toThrow(/no such file/);
  });

  it('intakeMessages carries the prompt text and the image', () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const [m] = intakeMessages(fixturePng(join(dir, 'a.png'), 'hello'));
    expect(m.role).toBe('user');
    const parts = m.content as { type: string; text?: string }[];
    expect(parts).toHaveLength(2);
    expect(parts[0].text).toContain('ONLY one JSON object');
    expect(parts[1].type).toBe('image_url');
  });

  it('retryMessages feeds the problems back', () => {
    const [assistant, user] = retryMessages('raw', ['place: missing', 'characters[0]: one first name']);
    expect(assistant).toEqual({ role: 'assistant', content: 'raw' });
    expect(String(user.content)).toContain('place: missing');
    expect(String(user.content)).toContain('characters[0]: one first name');
    expect(String(user.content)).toContain('ONLY the JSON object');
  });

  it('retries once with the errors fed back, and keeps the first reply', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const img = fixturePng(join(dir, 'page.png'), 'party');
    const seen: Message[][] = [];
    const ask = async (messages: Message[]): Promise<ChatResult> => {
      seen.push(messages);
      return result(seen.length === 1 ? '{"title":"Candy Cave Party"}' : JSON.stringify(good));
    };
    const o = await intakePage('page.png', img, ask, {});
    expect(o.passing).toBe(true);
    expect(o.attempts).toBe(2);
    expect(o.brief?.title).toBe('Candy Cave Party');
    expect(seen[1]).toHaveLength(3);
    expect(seen[1][1]).toEqual({ role: 'assistant', content: '{"title":"Candy Cave Party"}' });
    expect(String(seen[1][2].content)).toContain('place: missing');
  });

  it('asks again when the reply holds no JSON object', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const img = fixturePng(join(dir, 'page.png'), 'party');
    const seen: Message[][] = [];
    const ask = async (messages: Message[]): Promise<ChatResult> => {
      seen.push(messages);
      return result('I cannot read this page');
    };
    const o = await intakePage('page.png', img, ask, {});
    expect(o.passing).toBe(false);
    expect(o.brief).toBeNull();
    expect(o.problems).toEqual(['the reply held no JSON object']);
    expect(o.attempts).toBe(2);
    expect(String(seen[1][2].content)).toContain('no JSON object');
  });

  it('gives up after the retry and keeps the last problems', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const img = fixturePng(join(dir, 'page.png'), 'party');
    const ask = async (): Promise<ChatResult> =>
      result('{"title":"Ara Smith","place":"Maple Street School","characters":["Ara Smith"],"objects":["a cake"],"mechanics":["eat the cake"],"notebook_quotes":[],"lane_hint":"ara-world"}');
    const o = await intakePage('page.png', img, ask, {});
    expect(o.passing).toBe(false);
    expect(o.brief).toBeNull();
    expect(o.attempts).toBe(2);
    const text = o.problems.join('\n');
    expect(text).toContain('no full names');
    expect(text).toContain('names a school or a home');
  });

  it('stops after maxAttempts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const img = fixturePng(join(dir, 'page.png'), 'party');
    let calls = 0;
    const ask = async (): Promise<ChatResult> => {
      calls++;
      return result('{"title":"x"}');
    };
    const o = await intakePage('page.png', img, ask, {}, 1);
    expect(calls).toBe(1);
    expect(o.attempts).toBe(1);
    expect(o.passing).toBe(false);
  });

  it('records what thinking cost and whether it truncated', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const img = fixturePng(join(dir, 'page.png'), 'party');
    const ask = async (): Promise<ChatResult> =>
      result(JSON.stringify(good), { reasoning: 'hmm', finishReason: 'stop', usage: { promptTokens: 900, completionTokens: 300, reasoningTokens: 120 } });
    const o = await intakePage('page.png', img, ask, {});
    expect(o.reasoningChars).toBe(3);
    expect(o.reasoningTokens).toBe(120);
    expect(o.promptTokens).toBe(900);
    expect(o.truncated).toBe(false);
  });

  it('summarizes pages into pass rate, retries and reasoning', () => {
    const s = summarize([
      page({ page: 'a.png', attempts: 1, passing: true, seconds: 10, reasoningChars: 100, completionTokens: 200 }),
      page({ page: 'b.png', attempts: 2, passing: false, brief: null, seconds: 20, reasoningChars: 50, truncated: true, finishReason: 'length' }),
    ]);
    expect(s.pages).toBe(2);
    expect(s.passing).toBe(1);
    expect(s.passRate).toBe(0.5);
    expect(s.retries).toBe(1);
    expect(s.secondsTotal).toBe(30);
    expect(s.anyTruncated).toBe(true);
    expect(s.reasoningChars).toBe(150);
    expect(s.completionTokens).toBe(200);
  });

  it('slugify makes a file name', () => {
    expect(slugify('Candy Cave Party!')).toBe('candy-cave-party');
    expect(slugify('  ')).toBe('brief');
  });

  it('a brief is marked as the spike draft, with its source', () => {
    const md = briefMarkdown(page({ page: 'page-01.png' }), 'test-model', '2026-12-08');
    expect(md).toContain('# Candy Cave Party');
    expect(md).toContain('Prepared by: rd-ideation (intake spike)');
    expect(md).toContain('Source: page-01.png · 2026-12-08 · model test-model · local endpoint only');
    expect(md).toContain('"party in the candy cave"');
    expect(md).toContain('not game content');
    const empty = briefMarkdown(page({ brief: { ...good, objects: [] } }), 'm', '2026-12-08');
    expect(empty).toContain('_none on the page_');
  });

  it('runs the intake over fixture pages: only passing briefs are written', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const out = join(dir, 'ideas');
    const runs = join(dir, 'runs');
    const p1 = fixturePng(join(dir, 'page-01.png'), 'candy cave party');
    const p2 = fixturePng(join(dir, 'page-02.png'), 'a list of pets');
    const calls: Message[][] = [];
    const ask = async (messages: Message[]): Promise<ChatResult> => {
      calls.push(messages);
      // page 1 passes at once; page 2 fails both attempts.
      return result(calls.length === 1 ? JSON.stringify(good) : '{"title":"Pets"}');
    };
    const code = await main([p1, p2, '--out', out, '--runs', runs, '--tag', 'test'], ask);
    log.mockRestore();
    expect(code).toBe(0);
    expect(readdirSync(out)).toEqual(['candy-cave-party.md']);
    const md = readFileSync(join(out, 'candy-cave-party.md'), 'utf8');
    expect(md).toContain('# Candy Cave Party');
    expect(md).toContain('Prepared by: rd-ideation (intake spike)');
    expect(md).toContain('page-01.png');
    const metrics = JSON.parse(readFileSync(join(runs, 'test', 'metrics.json'), 'utf8')) as { summary: Record<string, unknown> };
    expect(metrics.summary).toMatchObject({ pages: 2, passing: 1, passRate: 0.5, retries: 1 });
    // the failing page's attempts are kept as artifacts, its brief is not written
    expect(existsSync(join(runs, 'test', 'page-02-attempt-1.txt'))).toBe(true);
    expect(existsSync(join(runs, 'test', 'page-02-attempt-2.txt'))).toBe(true);
    // every ask carried the page's image
    for (const messages of calls) {
      const parts = messages[0].content as { type: string }[];
      expect(parts.some((p) => p.type === 'image_url')).toBe(true);
    }
  });

  it('never writes the photo itself anywhere', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), 'intake-'));
    const out = join(dir, 'ideas');
    const runs = join(dir, 'runs');
    const p1 = fixturePng(join(dir, 'page-01.png'), 'candy cave party');
    const ask = async (): Promise<ChatResult> => result(JSON.stringify(good));
    await main([p1, '--out', out, '--runs', runs, '--tag', 'test'], ask);
    log.mockRestore();
    const b64 = readFileSync(p1).toString('base64');
    for (const f of [...allFiles(out), ...allFiles(runs)]) expect(readFileSync(f, 'utf8')).not.toContain(b64);
  });

  it('refuses to run with no photos', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const code = await main([], async () => result('{}'));
    err.mockRestore();
    expect(code).toBe(1);
  });
});