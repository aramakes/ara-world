// Cut the read-aloud clips: every line of the narration plan becomes one MP3 in public/audio/clips, listed in
// public/audio/manifest.json. Resumable: clips that exist are kept (their manifest dates too) unless FORCE=1.
//   npm run voice           cut the missing clips
//   FORCE=1 npm run voice   re-cut everything
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Mp3Encoder } from '@breezystack/lamejs';
import { AUDIO_BUDGET_BYTES, VOICE, clipFile, manifestBytes, manifestErrors, type Clip, type Narration } from '../schemas/read-aloud.ts';
import { planLines } from '../src/app/narration.ts';
import type { House } from '../schemas/house.ts';
import type { Place } from '../schemas/place.ts';

const OUT = 'public/audio';
const CLIPS = `${OUT}/clips`;
const KBPS = 40;

const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const lines = planLines(read<Narration[]>('src/data/narration.json'), read<Place[]>('src/data/places.json'), read<House[]>('src/data/houses.json'));
console.log(`${lines.length} lines to cut, voice ${VOICE}`);

// The model cache lives in the repo (gitignored), never in the home folder.
const mod = (await import('kokoro-js')) as unknown as {
  KokoroTTS: typeof import('kokoro-js').KokoroTTS;
  env: { cacheDir: string; allowLocalModels: boolean };
};
mod.env.cacheDir = '.hf-cache';
mod.env.allowLocalModels = false;
const tts = await mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });

/** Mono MP3 of the voice's 24 kHz float PCM, in one 1152-sample block at a time. */
function toMp3(pcm: Float32Array, rate: number): Uint8Array {
  const enc = new Mp3Encoder(1, rate, KBPS);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < pcm.length; i += 1152) {
    const slice = pcm.subarray(i, i + 1152);
    const i16 = new Int16Array(slice.length);
    for (let j = 0; j < slice.length; j++) i16[j] = Math.max(-32768, Math.min(32767, Math.round(slice[j] * 32767)));
    chunks.push(enc.encodeBuffer(i16));
  }
  chunks.push(enc.flush());
  const out = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const force = !!process.env.FORCE;
mkdirSync(CLIPS, { recursive: true });

// Keep the generatedAt of clips that stay, so a re-run does not rewrite the manifest dates.
const old = new Map<string, Clip>();
if (existsSync(`${OUT}/manifest.json`)) {
  try {
    const raw: unknown = JSON.parse(readFileSync(`${OUT}/manifest.json`, 'utf8'));
    if (!manifestErrors(raw).length) for (const c of raw as Clip[]) old.set(clipFile(c.voice, c.sceneId, c.text), c);
  } catch {
    // A broken manifest is simply rebuilt.
  }
}

const now = new Date().toISOString();
const manifest: Clip[] = [];
let cut = 0;
for (const line of lines) {
  const file = clipFile(VOICE, line.sceneId, line.text);
  const path = `${CLIPS}/${file}`;
  if (force || !existsSync(path)) {
    const raw = await tts.generate(line.text, { voice: VOICE });
    writeFileSync(path, toMp3(raw.audio, raw.sampling_rate));
    old.delete(file);
    cut++;
    if (cut % 10 === 0 || cut === lines.length) console.log(`cut ${cut}/${lines.length}`);
  }
  const prev = old.get(file);
  manifest.push({ text: line.text, voice: VOICE, sceneId: line.sceneId, bytes: statSync(path).size, generatedAt: prev?.generatedAt ?? now });
}

// Clips whose line left the plan go away, so the folder never grows stale files.
const keep = new Set(lines.map((l) => clipFile(VOICE, l.sceneId, l.text)));
for (const f of readdirSync(CLIPS)) if (f.endsWith('.mp3') && !keep.has(f)) rmSync(`${CLIPS}/${f}`);

manifest.sort((a, b) => `${a.sceneId}|${a.text}`.localeCompare(`${b.sceneId}|${b.text}`));
writeFileSync(`${OUT}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);

const written: unknown = JSON.parse(readFileSync(`${OUT}/manifest.json`, 'utf8'));
const errs = manifestErrors(written);
if (errs.length) {
  console.error(errs.slice(0, 10).join('\n'));
  process.exit(1);
}
const total = manifestBytes(manifest);
console.log(`${manifest.length} clips (${cut} cut now), ${(total / 1048576).toFixed(2)} MB of ${AUDIO_BUDGET_BYTES / 1048576} MB`);
if (total > AUDIO_BUDGET_BYTES) {
  console.error('over the audio budget');
  process.exit(1);
}