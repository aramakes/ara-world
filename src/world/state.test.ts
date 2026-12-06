// The saved world is what players keep: a fresh start, shelf stock joining a floor once, and the ways an old
// save is brought up to date. The store falls back to memory without IndexedDB, so these run under node.
import { describe, expect, it } from 'vitest';
import { save } from '../app/save.ts';
import { characters, houses, items, places, shelfStock, templates } from '../data/index.ts';
import type { Item } from '../../schemas/item.ts';
import type { Template } from '../../schemas/template.ts';
import { freshWorld, floorsOf, loadWorld, resetWorld, thingsOn, uid } from './state.ts';

const POST_OFFICE = 'post_office';
const COTTAGE = 'rosy_cottage';

describe('a fresh world', () => {
  it('starts clean, with every character in the people bar', () => {
    const w = freshWorld();
    expect(w.version).toBe(1);
    expect(w.sky).toEqual({ night: false, weather: 'sunny' });
    expect(w.pets).toEqual([]);
    expect(w.layouts).toEqual({});
    expect(w.lots).toEqual({});
    expect(w.found).toEqual([]);
    expect(w.claimed).toEqual([]);
    expect(w.inbox).toEqual([]);
    expect(w.custom).toEqual([]);
    expect(w.drawings).toEqual([]);
    expect(w.people.map((p) => p.id)).toEqual([...characters.keys()]);
    expect(w.people.every((p) => p.kind === 'person')).toBe(true);
  });
  it('copies the characters, so playing never edits the data', () => {
    for (const p of freshWorld().people) expect(p).not.toBe(characters.get(p.id));
  });
});

describe('floorsOf', () => {
  it('adds a floor\'s shelf stock to the place layout', () => {
    const w = freshWorld();
    const place = places.get(POST_OFFICE)!;
    const stock = shelfStock.get(`${POST_OFFICE}:0`)!;
    const [ground, first] = floorsOf(w, POST_OFFICE);
    expect(ground.items).toEqual([...place.floors[0].items, ...stock.items]);
    expect(first.items).toEqual(place.floors[1].items);
  });
  it('shows a built house furnished or bare, as the lot says', () => {
    const w = freshWorld();
    const house = houses.get(COTTAGE)!;
    w.lots['lot_1'] = { house: COTTAGE, variant: 0, furnished: false };
    expect(floorsOf(w, 'lot_1')).toEqual(house.floors.map((f) => ({ ...f, items: [] })));
    expect(floorsOf(w, 'lot_1', true)[0].items).toEqual(house.floors[0].items);
    w.lots['lot_1'].furnished = true;
    expect(floorsOf(w, 'lot_1')[0].items).toEqual(house.floors[0].items);
  });
  it('is empty for a lot whose house is gone, or an unknown place', () => {
    const w = freshWorld();
    w.lots['lot_2'] = { house: 'no_such_house', variant: 0, furnished: true };
    expect(floorsOf(w, 'lot_2')).toEqual([]);
    expect(floorsOf(w, 'no_such_place')).toEqual([]);
  });
});

describe('thingsOn', () => {
  it('makes a floor\'s live things once, with fresh uids and its shelf stock inside', () => {
    const w = freshWorld();
    const place = places.get(POST_OFFICE)!;
    const stock = shelfStock.get(`${POST_OFFICE}:0`)!;
    const things = thingsOn(w, POST_OFFICE, 0);
    expect(things).toHaveLength(place.floors[0].items.length + stock.items.length);
    expect(new Set(things.map((t) => t.uid)).size).toBe(things.length);
    expect(things.every((t) => typeof t.y === 'number')).toBe(true);
    expect(w.stocked).toEqual([`${POST_OFFICE}:0`]);
    // The same floor again returns the very same things, nothing added; a floor with no stock is left as the data has it.
    const n = things.length;
    expect(thingsOn(w, POST_OFFICE, 0)).toBe(things);
    expect(things).toHaveLength(n);
    expect(thingsOn(w, POST_OFFICE, 1)).toHaveLength(place.floors[1].items.length);
    expect(w.stocked).toEqual([`${POST_OFFICE}:0`]);
  });
  it('gives a floor saved before its shelves were stocked its shelves, once', () => {
    const w = freshWorld();
    const place = places.get(POST_OFFICE)!;
    const stock = shelfStock.get(`${POST_OFFICE}:0`)!;
    // An old save: this floor was laid out from the data before shelf-stock.json knew it.
    w.layouts[`${POST_OFFICE}:0`] = place.floors[0].items.map((p, i) => ({ ...p, y: p.y ?? 0, uid: `old${i}` }));
    const things = thingsOn(w, POST_OFFICE, 0);
    expect(things[0].uid).toBe('old0');
    expect(things).toHaveLength(place.floors[0].items.length + stock.items.length);
    expect(things.slice(place.floors[0].items.length).map((t) => t.item)).toEqual(stock.items.map((p) => p.item));
    expect(w.stocked).toEqual([`${POST_OFFICE}:0`]);
    // Once is once: the next visit adds nothing more.
    const n = things.length;
    expect(thingsOn(w, POST_OFFICE, 0)).toHaveLength(n);
  });
  it('leaves a built house\'s floor without place shelf stock', () => {
    const w = freshWorld();
    const house = houses.get(COTTAGE)!;
    w.lots['lot_1'] = { house: COTTAGE, variant: 0, furnished: true };
    expect(thingsOn(w, 'lot_1', 0)).toHaveLength(house.floors[0].items.length);
    expect(w.stocked).toBeUndefined();
  });
  it('hands out uids that never repeat', () => {
    const ids = new Set(Array.from({ length: 500 }, () => uid('t')));
    expect(ids.size).toBe(500);
  });
});

describe('loadWorld', () => {
  it('brings an old save up to date: missing lists appear and new characters join', async () => {
    const old = freshWorld();
    old.people = old.people.slice(0, 5); // a save from before the others joined
    await save('world', old);
    const w = await loadWorld();
    expect(w.custom).toEqual([]);
    expect(w.drawings).toEqual([]);
    expect(w.people.map((p) => p.id)).toEqual([...characters.keys()]);
  });
  it('re-registers the clothes and drawings a player made', async () => {
    const w = freshWorld();
    const thing: Item = { ...structuredClone(items.get('post_counter_strawberry')!), id: 'test_made_thing' };
    const drawing: Template = { ...structuredClone([...templates.values()][0]), id: 'test_made_drawing' };
    w.custom = [thing];
    w.drawings = [drawing];
    await save('world', w);
    const loaded = await loadWorld();
    expect(items.get('test_made_thing')).toBe(thing);
    expect(templates.get('test_made_drawing')).toBe(drawing);
    expect(loaded.custom).toHaveLength(1);
    expect(loaded.drawings).toHaveLength(1);
  });
  it('starts over when there is no save or an older version', async () => {
    await save('world', null);
    expect((await loadWorld()).version).toBe(1);
    const old = freshWorld();
    old.found.push('somewhere');
    (old as { version: number }).version = 0;
    await save('world', old);
    const w = await loadWorld();
    expect(w).not.toBe(old);
    expect(w.found).toEqual([]);
    expect(w.people).toHaveLength(characters.size);
  });
});

describe('resetWorld', () => {
  it('throws the save away and saves a fresh one', async () => {
    const old = freshWorld();
    old.found.push('somewhere');
    await save('world', old);
    const fresh = await resetWorld();
    expect(fresh.found).toEqual([]);
    expect(fresh.version).toBe(1);
    expect((await loadWorld()).found).toEqual([]);
  });
});