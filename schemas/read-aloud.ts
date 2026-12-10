// Read-aloud: the hand-written narration lines, the clip file naming, and the rules the generated audio
// manifest must follow. Pure data and functions, so the game, the tests and the generation tool share them.
import type { Item } from './item.ts';
import type { Place } from './place.ts';
import type { ShelfStock } from './shelf-stock.ts';

/** The one voice every clip is cut with (Kokoro-82M). Changing it re-cuts every clip. */
export const VOICE = 'af_heart';

/** Where narration happens: the first-run welcome, arriving at a place, changing floor, and the story path. */
export const SCENES = ['welcome', 'place', 'floor', 'story'] as const;
export type Scene = (typeof SCENES)[number];

/** A hand-written line (src/data/narration.json). Story lines point at one item in one place; the rest stand alone. */
export type Narration = { id: string; scene: Scene; text: string; itemId?: string; placeId?: string };

/** One row of the generated manifest (public/audio/manifest.json): what was cut, with what voice, and how big. */
export type Clip = { text: string; voice: string; sceneId: Scene; bytes: number; generatedAt: string };

/** Hard cap on the whole audio folder, so the offline precache stays small. The tests enforce it. */
export const AUDIO_BUDGET_BYTES = 6 * 1024 * 1024;

const ID = /^[a-z][a-z0-9_]{1,47}$/;
/** What the voice reads well: letters, numbers, spaces and . , ! ? ' - only. No emoji, no symbols. */
const TEXT = /^[A-Za-z0-9 .,!?'-]+$/;

/** The clip file for one line: FNV-1a over voice|scene|text, so the same line always maps to the same file. */
export function clipFile(voice: string, sceneId: Scene, text: string): string {
  const s = `${voice}|${sceneId}|${text}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}.mp3`;
}

type Ctx = { items: ReadonlyMap<string, Item>; places: ReadonlyMap<string, Place>; shelfStock: readonly ShelfStock[] };

/** One narration entry against the whole file and the shipped content. */
export function narrationErrors(n: Narration, all: readonly Narration[], ctx: Ctx): string[] {
  const out: string[] = [];
  const err = (m: string) => out.push(`${typeof n?.id === 'string' ? n.id : '?'}: ${m}`);
  if (typeof n?.id !== 'string' || !ID.test(n.id)) err('id: snake_case, 2-48 chars');
  else if (all.some((o) => o !== n && o.id === n.id)) err('id already exists, pick another');
  if (!SCENES.includes(n?.scene)) err(`scene: one of ${SCENES.join(', ')}`);
  if (typeof n?.text !== 'string' || n.text.length < 2 || n.text.length > 240) err('text: 2-240 characters');
  else if (!TEXT.test(n.text)) err("text: letters, numbers and . , ! ? ' - only (the voice cannot read emoji)");
  if (n.scene !== 'story') {
    if (n.itemId !== undefined || n.placeId !== undefined) err('only story lines carry itemId and placeId');
    return out;
  }
  const it = ctx.items.get(n.itemId ?? '');
  if (!it) {
    err(`item "${n.itemId}" does not exist`);
    return out;
  }
  const p = ctx.places.get(n.placeId ?? '');
  if (!p) {
    err(`place "${n.placeId}" does not exist`);
    return out;
  }
  // The item must be findable there: standing on a floor, behind a hidden spot, or on a stocked shelf.
  const placed =
    p.floors.some((f) => f.items.some((x) => x.item === n.itemId) || (f.hidden ?? []).some((s) => s.reveal.item === n.itemId)) ||
    ctx.shelfStock.some((s) => s.id.startsWith(`${p.id}:`) && s.items.some((x) => x.item === n.itemId));
  if (!placed) err(`"${n.itemId}" is not in ${p.id} (not on a floor, a hidden spot or a stocked shelf)`);
  return out;
}

/** The generated manifest (a parsed public/audio/manifest.json) against the rules above. */
export function manifestErrors(list: unknown): string[] {
  if (!Array.isArray(list)) return ['manifest: a JSON array of clips'];
  const out: string[] = [];
  const seen = new Set<string>();
  list.forEach((c, i) => {
    const at = `clip ${i}`;
    if (typeof c?.text !== 'string' || !c.text.length) out.push(`${at}: text`);
    if (c?.voice !== VOICE) out.push(`${at}: voice: "${VOICE}"`);
    if (!SCENES.includes(c?.sceneId)) out.push(`${at}: sceneId: one of ${SCENES.join(', ')}`);
    if (!Number.isInteger(c?.bytes) || c.bytes <= 0) out.push(`${at}: bytes: a positive whole number`);
    if (typeof c?.generatedAt !== 'string' || Number.isNaN(Date.parse(c.generatedAt))) out.push(`${at}: generatedAt: an ISO date`);
    // Two different lines must never share a clip file.
    if (typeof c?.text === 'string' && SCENES.includes(c?.sceneId)) {
      const file = clipFile(c.voice, c.sceneId, c.text);
      if (seen.has(file)) out.push(`${at}: same clip file as an earlier line (${file})`);
      seen.add(file);
    }
  });
  return out;
}

/** Total bytes of a manifest, against AUDIO_BUDGET_BYTES. */
export const manifestBytes = (list: readonly Clip[]): number => list.reduce((a, c) => a + (c.bytes || 0), 0);