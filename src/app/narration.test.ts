import { describe, expect, it } from 'vitest';
import { floorText, placeText, planLines } from './narration.ts';
import type { Narration } from '../../schemas/read-aloud.ts';
import type { Place } from '../../schemas/place.ts';
import type { House } from '../../schemas/house.ts';
import placeList from '../data/places.json';
import houseList from '../data/houses.json';
import narrationList from '../data/narration.json';

const places = placeList as Place[];
const houses = houseList as House[];
const narration = narrationList as Narration[];
const lines = planLines(narration, places, houses);
const keys = lines.map((l) => `${l.sceneId}|${l.text}`);
const set = new Set(keys);
const count = (scene: string): number => lines.filter((l) => l.sceneId === scene).length;

describe('the narration plan', () => {
  it('greets every place and house by its sign', () => {
    for (const p of places) expect(set.has(`place|${placeText(p.name)}`)).toBe(true);
    for (const h of houses) expect(set.has(`place|${placeText(h.name)}`)).toBe(true);
  });
  it('reads every floor as a bare sign', () => {
    const floors = [...places.flatMap((p) => p.floors), ...houses.flatMap((h) => h.floors)];
    for (const f of floors) expect(set.has(`floor|${floorText(f.name)}`)).toBe(true);
    expect(floorText('Upstairs')).toBe('Upstairs');
    expect(placeText('Zoo')).toBe('Welcome to Zoo!');
  });
  it('cuts each line once and keeps every hand-written line', () => {
    expect(set.size).toBe(keys.length);
    for (const n of narration) expect(set.has(`${n.scene}|${n.text}`)).toBe(true);
    expect(count('welcome')).toBe(narration.filter((n) => n.scene === 'welcome').length);
    expect(count('story')).toBe(narration.filter((n) => n.scene === 'story').length);
    expect(count('story')).toBeGreaterThanOrEqual(30);
    expect(count('story')).toBeLessThanOrEqual(40);
  });
});