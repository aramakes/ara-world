// The read-aloud narrator: a persisted speaker toggle and a small queue that speaks one line at a time.
// Clips are cut at build time (tools/voicegen.ts) and listed in public/audio/manifest.json; when the manifest or
// a clip is missing the line is simply silent, and the game stays fully playable as text.
import { load, save } from '../app/save.ts';
import { SCENES, VOICE, clipFile, manifestErrors, type Clip, type Scene } from '../../schemas/read-aloud.ts';

const MANIFEST_URL = './audio/manifest.json';
const CLIPS_URL = './audio/clips/';
/** Lines waiting while one speaks; beyond this the town has moved on and the line is dropped. */
const MAX_QUEUE = 4;

export type ReadAloudDeps = {
  fetchJson?: (url: string) => Promise<unknown>;
  fetchBytes?: (url: string) => Promise<ArrayBuffer>;
  /** Speaks one clip; resolves when it is done. */
  play?: (bytes: ArrayBuffer) => Promise<void>;
  storage?: { get: <T>(key: string, fallback: T) => Promise<T>; put: (key: string, value: unknown) => Promise<void> };
};

let ctx: AudioContext | null = null;

async function ensureCtx(): Promise<AudioContext> {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') {
    try { await ctx.resume(); } catch { /* stays quiet until the browser allows a tap */ }
  }
  return ctx;
}

async function playClip(bytes: ArrayBuffer): Promise<void> {
  const c = await ensureCtx();
  const buf = await c.decodeAudioData(bytes);
  await new Promise<void>((resolve) => {
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    src.onended = () => resolve();
    src.start();
  });
}

/** Browsers only allow sound after a touch: call this from a pointerdown listener. */
export async function unlockNarration(): Promise<void> {
  await ensureCtx();
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

export class ReadAloud {
  private enabled = true;
  private clips: Map<string, Clip> | null = null;
  /** Resolves once the saved toggle and the manifest are loaded; safe to await before drawing the button. */
  readonly ready: Promise<void>;
  private readonly bytes = new Map<string, Promise<ArrayBuffer>>();
  private queue: { key: string; wait: { promise: Promise<void>; resolve: () => void } }[] = [];
  private playing = false;
  private deps: Required<ReadAloudDeps>;

  constructor(deps: ReadAloudDeps = {}) {
    this.deps = {
      fetchJson: deps.fetchJson ?? ((url) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))),
      fetchBytes: deps.fetchBytes ?? ((url) => fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))),
      play: deps.play ?? playClip,
      storage: deps.storage ?? { get: load, put: save },
    };
    this.ready = this.boot();
  }

  get on(): boolean {
    return this.enabled;
  }

  /** Lines waiting to be spoken, for readouts and tests. */
  get pendingCount(): number {
    return this.queue.length;
  }

  private async boot(): Promise<void> {
    try { this.enabled = await this.deps.storage.get('read_aloud', true); } catch { this.enabled = true; }
    try {
      const raw = await this.deps.fetchJson(MANIFEST_URL);
      const errs = manifestErrors(raw);
      if (errs.length) console.warn(`read-aloud: manifest not used: ${errs[0]}`);
      this.clips = new Map((errs.length ? [] : (raw as Clip[])).map((c) => [clipFile(c.voice, c.sceneId, c.text), c]));
    } catch {
      // No manifest (offline first run, or clips not generated yet): every line stays silent.
      this.clips = new Map();
    }
  }

  /** Speaks one line when the voice is on and its clip exists; resolves once the line has been handled. */
  speak(sceneId: Scene, text: string): Promise<void> {
    return this.ready.then(() => {
      if (!this.enabled || !SCENES.includes(sceneId) || !text) return;
      const key = clipFile(VOICE, sceneId, text);
      if (!this.clips?.has(key)) return;
      if (this.queue.length >= MAX_QUEUE) return;
      const wait = deferred();
      this.queue.push({ key, wait });
      void this.pump();
      return wait.promise;
    });
  }

  async toggle(): Promise<boolean> {
    await this.ready;
    this.enabled = !this.enabled;
    await this.deps.storage.put('read_aloud', this.enabled);
    if (!this.enabled) {
      const waiting = this.queue;
      this.queue = [];
      for (const w of waiting) w.wait.resolve();
    }
    return this.enabled;
  }

  private async pump(): Promise<void> {
    if (this.playing) return;
    this.playing = true;
    try {
      while (this.queue.length && this.enabled) {
        const { key, wait } = this.queue.shift()!;
        try {
          let bytes = this.bytes.get(key);
          if (!bytes) {
            bytes = this.deps.fetchBytes(CLIPS_URL + key);
            this.bytes.set(key, bytes);
          }
          await this.deps.play(await bytes);
        } catch {
          this.bytes.delete(key);
          // A missing or broken clip stays silent; the text is still there to read.
        }
        wait.resolve();
      }
    } finally {
      this.playing = false;
    }
  }
}