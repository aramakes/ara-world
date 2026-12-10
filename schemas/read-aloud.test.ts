import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Item } from './item.ts';
import type { Place } from './place.ts';
import type { ShelfStock } from './shelf-stock.ts';
import { AUDIO_BUDGET_BYTES, VOICE, clipFile, manifestBytes, manifestErrors, narrationErrors, type Clip, type Narration } from './read-aloud.ts';

const pal = { main: '#ff8fb8', trim: '#ffd36e', accent: '#7fd1c7', outline: '#5a3d4f' };
const items = new Map<string, Item>([['duck', { id: 'duck', name: 'Duck', template: 'duck', palette: pal, tags: ['pool'] }]]);
const floor = { name: 'Pool', wall: '#ffffff', ground: '#cccccc', width: 400, items: [{ item: 'duck', x: 100 }], hidden: [{ x: 10, y: 10, reveal: { item: 'duck' } }] };
const places = new Map<string, Place>([
  ['pools', { id: 'pools', name: 'Pools', emoji: '🏊', district: 'fun', floors: [floor] }],
  ['school', { id: 'school', name: 'School', emoji: '🏫', district: 'fun', floors: [{ ...floor, name: 'Class', items: [], hidden: [] }] }],
]);
const ctx = { items, places, shelfStock: [] as ShelfStock[] };

describe('read-aloud clips', () => {
  it('names a clip by a stable hash of voice, scene and text', () => {
    expect(clipFile('af_heart', 'place', 'Welcome to Zoo!')).toBe('6794d4f2.mp3');
    expect(clipFile('af_heart', 'welcome', 'Hello!')).toBe('84b42710.mp3');
    expect(clipFile(VOICE, 'place', 'Welcome to Zoo!')).toBe(clipFile('af_heart', 'place', 'Welcome to Zoo!'));
    expect(clipFile(VOICE, 'story', 'Welcome to Zoo!')).not.toBe(clipFile(VOICE, 'place', 'Welcome to Zoo!'));
    expect(clipFile(VOICE, 'place', 'Welcome to Zoo?')).not.toBe(clipFile(VOICE, 'place', 'Welcome to Zoo!'));
    expect(clipFile(VOICE, 'place', 'Welcome to Zoo!')).toMatch(/^[0-9a-f]{8}\.mp3$/);
  });
});

describe('narration rules', () => {
  it('accepts a welcome line and a story line about an item placed in its place', () => {
    expect(narrationErrors({ id: 'welcome_hi', scene: 'welcome', text: 'Hello!' }, [], ctx)).toEqual([]);
    expect(narrationErrors({ id: 'story_duck', scene: 'story', itemId: 'duck', placeId: 'pools', text: 'A duck floats.' }, [], ctx)).toEqual([]);
  });
  it('accepts a story item that is only on a stocked shelf', () => {
    const shelf: ShelfStock[] = [{ id: 'school:0', items: [{ item: 'duck', x: 50, y: 10 }] }];
    expect(narrationErrors({ id: 'story_duck', scene: 'story', itemId: 'duck', placeId: 'school', text: 'A duck floats.' }, [], { ...ctx, shelfStock: shelf })).toEqual([]);
  });
  it('rejects bad ids, scenes, text, and story lines the content cannot back', () => {
    const e = (n: Narration, all: readonly Narration[] = []) => narrationErrors(n, all, ctx).join();
    expect(e({ id: 'Bad Id', scene: 'welcome', text: 'Hello!' })).toMatch(/snake_case/);
    expect(e({ id: 'a', scene: 'welcome', text: 'Hello!' })).toMatch(/snake_case/);
    expect(e({ id: 'x1', scene: 'nope', text: 'Hello!' } as unknown as Narration)).toMatch(/scene/);
    expect(e({ id: 'x2', scene: 'welcome', text: 'Hi 🎉' })).toMatch(/emoji/);
    expect(e({ id: 'x3', scene: 'welcome', text: '' })).toMatch(/2-240/);
    expect(e({ id: 'x4', scene: 'welcome', text: 'Hi', itemId: 'duck' })).toMatch(/only story/);
    expect(e({ id: 'x5', scene: 'story', itemId: 'nope', placeId: 'pools', text: 'A duck.' })).toMatch(/item "nope" does not exist/);
    expect(e({ id: 'x6', scene: 'story', itemId: 'duck', placeId: 'nope', text: 'A duck.' })).toMatch(/place "nope" does not exist/);
    expect(e({ id: 'x7', scene: 'story', itemId: 'duck', placeId: 'school', text: 'A duck.' })).toMatch(/is not in school/);
    const dup: Narration = { id: 'welcome_hi', scene: 'welcome', text: 'Hello!' };
    expect(e(dup, [{ ...dup }])).toMatch(/already exists/);
  });
});

describe('the generated manifest', () => {
  const clip: Clip = { text: 'Welcome to Zoo!', voice: VOICE, sceneId: 'place', bytes: 1234, generatedAt: '2026-12-10T00:00:00.000Z' };
  it('checks every row and that two lines never share a clip file', () => {
    expect(manifestErrors([clip])).toEqual([]);
    expect(manifestErrors({ nope: true }).join()).toMatch(/array/);
    expect(manifestErrors([{ ...clip, voice: 'af_sky' }]).join()).toMatch(/voice/);
    expect(manifestErrors([{ ...clip, bytes: 0 }]).join()).toMatch(/bytes/);
    expect(manifestErrors([{ ...clip, generatedAt: 'yesterday' }]).join()).toMatch(/generatedAt/);
    expect(manifestErrors([{ ...clip, sceneId: 'nowhere' }]).join()).toMatch(/sceneId/);
    expect(manifestErrors([{ ...clip, text: '' }]).join()).toMatch(/text/);
    expect(manifestErrors([clip, { ...clip }]).join()).toMatch(/same clip file/);
  });
  it('sums the bytes', () => {
    expect(manifestBytes([{ ...clip, bytes: 10 }, { ...clip, bytes: 5 }])).toBe(15);
  });
  it('stays inside the audio budget once cut', () => {
    const raw: unknown = JSON.parse(readFileSync('public/audio/manifest.json', 'utf8'));
    expect(manifestErrors(raw)).toEqual([]);
    const list = raw as Clip[];
    expect(list.length).toBeGreaterThan(0);
    expect(manifestBytes(list)).toBeLessThanOrEqual(AUDIO_BUDGET_BYTES);
  });
});