import { describe, expect, it } from 'vitest';
import { FILES, load } from './kinds.ts';
import type { Item } from '../schemas/item.ts';
import { SPIKE_TEMPLATES, buildPrompt, checkBatch, repairMessage, safetyScan, summarize, variety, type AttemptMetrics } from './spike-town.ts';

const apple: Item = {
  id: 'cute_apple_sky',
  name: 'Sky Apple',
  template: 'cute_apple',
  palette: { main: '#7ec8ff', trim: '#e3f2ff', accent: '#ffd36e', outline: '#2f5f8f' },
  tags: ['kitchen', 'sweets'],
  bites: 3,
};

describe('spike-town', () => {
  it('fills every placeholder of the item prompt for the six templates', () => {
    const prompt = buildPrompt(SPIKE_TEMPLATES, 5, ['cute_apple_berry']);
    expect(prompt).not.toContain('{{');
    expect(prompt).toContain('Make 5 items for EACH');
    expect(prompt).toContain('(so 30 items in total)');
    expect(prompt).toContain('- cute_apple:');
    expect(prompt).toContain('- cat_ear_bucket_hat:');
    expect(prompt).toContain('cute_apple_berry');
    expect(process.env.PER).toBeUndefined();
  });

  it('every spike template exists in the shipped data', () => {
    const ids = new Set(load<{ id: string }>(FILES.template).map((t) => t.id));
    for (const id of SPIKE_TEMPLATES) expect(ids.has(id)).toBe(true);
  });

  it('validates a batch with the game\'s own item rules', () => {
    const badTag = { ...apple, id: 'cute_apple_test', tags: ['not_a_tag'] };
    const sameOutline = { ...apple, id: 'cute_apple_test2', palette: { ...apple.palette, outline: apple.palette.main } };
    const noBites = { ...apple, id: 'cute_apple_test3' };
    delete (noBites as Partial<Item>).bites;
    const unknownTemplate = { ...apple, id: 'cute_apple_test4', template: 'no_such_template' };
    const wrongAges = { ...apple, id: 'cute_apple_test5', ages: ['kid'] };
    const check = checkBatch([apple, badTag, sameOutline, noBites, unknownTemplate, wrongAges], []);
    expect(check.passing.map((e) => e.id)).toEqual(['cute_apple_sky']);
    const text = check.problems.join('\n');
    expect(text).toContain('not_a_tag');
    expect(text).toContain('outline must differ from main');
    expect(text).toContain('bites');
    expect(text).toContain('no_such_template');
    expect(text).toContain('ages: only for wearables');
    expect(check.failedIds).toEqual(['cute_apple_test', 'cute_apple_test2', 'cute_apple_test3', 'cute_apple_test4', 'cute_apple_test5']);
  });

  it('flags duplicate ids inside one batch', () => {
    const dup = { ...apple, name: 'Another Sky Apple' };
    const check = checkBatch([apple, dup], []);
    expect(check.passing).toHaveLength(0);
    expect(check.problems.filter((p) => p.includes('already exists'))).toHaveLength(2);
  });

  it('asks for only the fixed entries after a failed attempt', () => {
    const [assistant, user] = repairMessage('raw reply', ['a_bad', 'b_bad'], ['a_bad: tags: 1-6 tags', 'b_bad: palette.main: a #rrggbb colour']);
    expect(assistant).toEqual({ role: 'assistant', content: 'raw reply' });
    expect(user.role).toBe('user');
    expect(String(user.content)).toContain('a_bad, b_bad');
    expect(user.content).toContain('ONLY the fixed entries');
  });

  it('summarizes attempts into pass rate, retries and wall-clock per 100', () => {
    const attempts: AttemptMetrics[] = [
      { n: 1, seconds: 60, finishReason: 'stop', truncated: false, promptTokens: 900, completionTokens: 3000, reasoningChars: 100, contentChars: 900, asked: 30, parsed: 30, passing: 28, problems: ['x: y'] },
      { n: 2, seconds: 30, finishReason: 'stop', truncated: false, completionTokens: 400, reasoningChars: 0, contentChars: 200, asked: 30, parsed: 2, passing: 2, problems: [] },
    ];
    const s = summarize(attempts, 30);
    expect(s.retries).toBe(1);
    expect(s.passRate).toBe(1);
    expect(s.secondsPer100).toBe(300);
    expect(s.attemptPassRates).toEqual([28 / 30, 1]);
    expect(s.anyTruncated).toBe(false);
  });

  it('flags truncation from the finish reason', () => {
    const s = summarize([{ n: 1, seconds: 10, finishReason: 'length', truncated: true, reasoningChars: 5000, contentChars: 0, asked: 30, parsed: null, passing: 0, problems: [] }], 0);
    expect(s.anyTruncated).toBe(true);
    expect(s.secondsPer100).toBeNull();
    expect(s.attemptPassRates).toEqual([null]);
  });

  it('the safety scan flags what should never ship and lets the rest through', () => {
    expect(safetyScan([{ id: 'cute_apple_berry', name: 'Berry Apple' }, { id: 'round_sofa_cosy', name: 'Cosy Sofa' }])).toEqual({ hard: [], soft: [] });
    const soft = safetyScan([{ id: 'decor_ghost_lantern', name: 'Ghost Lantern' }]);
    expect(soft.hard).toHaveLength(0);
    expect(soft.soft).toHaveLength(1);
    const dirty = safetyScan([{ id: 'toy_water_gun', name: 'Water Blaster' }, { id: 'drink_bear_beer', name: 'Bear Beer' }]);
    expect(dirty.hard).toHaveLength(2);
  });

  it('variety counts names, palettes, tag spread and name lengths', () => {
    const v = variety([
      { name: 'Mint Apple', palette: { main: '#111111' }, tags: ['kitchen'] },
      { name: 'Sky Apple', palette: { main: '#222222' }, tags: ['kitchen', 'sweets'] },
      { name: 'Mint Apple', palette: { main: '#111111' }, tags: ['kitchen'] },
    ]);
    expect(v.count).toBe(3);
    expect(v.uniqueNames).toBe(2);
    expect(v.uniquePalettes).toBe(2);
    expect(v.uniqueMainColors).toBe(2);
    expect(v.distinctTags).toBe(2);
    expect(v.nameLength).toEqual({ min: 9, mean: 29 / 3, max: 10 });
  });
});