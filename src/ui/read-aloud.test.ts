import { describe, expect, it, vi } from 'vitest';
import { ReadAloud } from './read-aloud.ts';
import { VOICE, clipFile, type Clip, type Scene } from '../../schemas/read-aloud.ts';

const clip = (sceneId: Scene, text: string): Clip => ({ text, voice: VOICE, sceneId, bytes: 8, generatedAt: '2026-12-10T00:00:00.000Z' });
const url = (sceneId: Scene, text: string): string => `./audio/clips/${clipFile(VOICE, sceneId, text)}`;
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const enc = (s: string): ArrayBuffer => {
  const buf = new ArrayBuffer(s.length);
  const u = new Uint8Array(buf);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return buf;
};
const dec = (b: ArrayBuffer): string => String.fromCharCode(...new Uint8Array(b));

function memoryStorage() {
  const m = new Map<string, unknown>();
  return {
    map: m,
    get: async <T>(key: string, fallback: T): Promise<T> => (m.has(key) ? (m.get(key) as T) : fallback),
    put: async (key: string, value: unknown): Promise<void> => void m.set(key, value),
  };
}

type Opts = {
  play?: (b: ArrayBuffer) => Promise<void>;
  fetchBytes?: (u: string) => Promise<ArrayBuffer>;
  storage?: ReturnType<typeof memoryStorage>;
};

function make(manifest: unknown, opts: Opts = {}) {
  const fetched: string[] = [];
  const played: string[] = [];
  const storage = opts.storage ?? memoryStorage();
  const ra = new ReadAloud({
    fetchJson: () => (manifest instanceof Error ? Promise.reject(manifest) : Promise.resolve(manifest)),
    fetchBytes: opts.fetchBytes ?? ((u) => { fetched.push(u); return Promise.resolve(enc(u)); }),
    play: opts.play ?? ((b) => { played.push(dec(b)); return Promise.resolve(); }),
    storage,
  });
  return { ra, storage, fetched, played };
}

describe('the narrator', () => {
  it('speaks lines in order and fetches each clip once', async () => {
    const m = make([clip('place', 'Welcome to Zoo!'), clip('floor', 'Kitchen')]);
    await m.ra.speak('place', 'Welcome to Zoo!');
    await m.ra.speak('floor', 'Kitchen');
    expect(m.played).toEqual([url('place', 'Welcome to Zoo!'), url('floor', 'Kitchen')]);
    expect(m.fetched.length).toBe(2);
    await m.ra.speak('place', 'Welcome to Zoo!');
    expect(m.fetched.length).toBe(2);
    expect(m.played.length).toBe(3);
  });
  it('stays silent when the voice is off, the clip is missing, or the manifest is broken', async () => {
    const m = make([clip('place', 'Welcome to Zoo!')]);
    await m.ra.toggle();
    expect(m.ra.on).toBe(false);
    await m.ra.speak('place', 'Welcome to Zoo!');
    expect(m.played.length).toBe(0);
    await m.ra.toggle();
    expect(m.ra.on).toBe(true);
    await m.ra.speak('floor', 'Kitchen');
    expect(m.played.length).toBe(0);
    const offline = make(new Error('offline'));
    await offline.ra.speak('place', 'Welcome to Zoo!');
    expect(offline.played.length).toBe(0);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = make({ nope: true });
    await bad.ra.speak('place', 'Welcome to Zoo!');
    expect(bad.played.length).toBe(0);
    warn.mockRestore();
  });
  it('a clip that fails to fetch stays silent and the queue moves on', async () => {
    const zoo = url('place', 'Welcome to Zoo!');
    const m = make([clip('place', 'Welcome to Zoo!'), clip('floor', 'Kitchen')], {
      fetchBytes: (u) => (u === zoo ? Promise.reject(new Error('404')) : Promise.resolve(enc(u))),
    });
    await m.ra.speak('place', 'Welcome to Zoo!');
    expect(m.played.length).toBe(0);
    await m.ra.speak('floor', 'Kitchen');
    expect(m.played).toEqual([url('floor', 'Kitchen')]);
  });
  it('queues lines while one plays, in order', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const m = make([clip('place', 'Welcome to Zoo!'), clip('floor', 'Kitchen'), clip('floor', 'Garden')], {
      play: async (b) => { m.played.push(dec(b)); await gate; },
    });
    const a = m.ra.speak('place', 'Welcome to Zoo!');
    const b = m.ra.speak('floor', 'Kitchen');
    const c = m.ra.speak('floor', 'Garden');
    await tick();
    expect(m.ra.pendingCount).toBe(2);
    expect(m.played.length).toBe(1);
    release();
    await Promise.all([a, b, c]);
    expect(m.played).toEqual([url('place', 'Welcome to Zoo!'), url('floor', 'Kitchen'), url('floor', 'Garden')]);
  });
  it('drops lines once the queue is full', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const texts = ['Welcome to Zoo!', 'Kitchen', 'Garden', 'Upstairs', 'Loft', 'Hall'];
    const m = make([clip('place', texts[0]), ...texts.slice(1).map((t) => clip('floor', t))], { play: () => gate });
    void m.ra.speak('place', texts[0]);
    await tick();
    for (const t of texts.slice(1, 5)) void m.ra.speak('floor', t);
    await tick();
    expect(m.ra.pendingCount).toBe(4);
    await m.ra.speak('floor', texts[5]);
    expect(m.ra.pendingCount).toBe(4);
    release();
  });
  it('turning the voice off clears what is waiting, and the choice is remembered', async () => {
    const storage = memoryStorage();
    const m1 = make([clip('place', 'Welcome to Zoo!')], { storage });
    await m1.ra.toggle();
    expect(await storage.get('read_aloud', true)).toBe(false);
    const m2 = make([clip('place', 'Welcome to Zoo!')], { storage });
    await m2.ra.ready;
    expect(m2.ra.on).toBe(false);
    await m2.ra.speak('place', 'Welcome to Zoo!');
    expect(m2.played.length).toBe(0);
    await m2.ra.toggle();
    await m2.ra.speak('place', 'Welcome to Zoo!');
    expect(m2.played.length).toBe(1);
  });
  it('turning the voice off mid-line resolves the waiting lines', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const m = make([clip('place', 'Welcome to Zoo!'), clip('floor', 'Kitchen')], { play: () => gate });
    const speaking = m.ra.speak('place', 'Welcome to Zoo!');
    await tick();
    const waiting = m.ra.speak('floor', 'Kitchen');
    await tick();
    expect(m.ra.pendingCount).toBe(1);
    await m.ra.toggle();
    expect(m.ra.pendingCount).toBe(0);
    await waiting;
    release();
    await speaking;
    expect(m.ra.pendingCount).toBe(0);
  });
});