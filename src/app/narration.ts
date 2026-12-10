// The full list of lines the narrator can say, built from the shipped data plus the hand-written ones
// (src/data/narration.json). Pure and shared: tools/voicegen.ts cuts a clip per line from this same plan, and the
// game looks clips up by the same scene and text, so a line is either cut or silent, never mismatched.
import type { Narration, Scene } from '../../schemas/read-aloud.ts';
import type { Floor, Place } from '../../schemas/place.ts';
import type { House } from '../../schemas/house.ts';

export type PlanLine = { sceneId: Scene; text: string };

/** The one phrasing of a place name, so the plan and the scene that arrives there always agree. */
export const placeText = (name: string): string => `Welcome to ${name}!`;

/** Floors are read as signs: the bare name ("Kitchen"), which also keeps the grammar right for "Upstairs". */
export const floorText = (name: string): string => name;

export function planLines(narration: readonly Narration[], places: readonly Place[], houses: readonly House[]): PlanLine[] {
  const lines: PlanLine[] = [];
  for (const n of narration) lines.push({ sceneId: n.scene, text: n.text });
  for (const p of places) lines.push({ sceneId: 'place', text: placeText(p.name) });
  for (const h of houses) lines.push({ sceneId: 'place', text: placeText(h.name) });
  const floors: Floor[] = [...places.flatMap((p) => p.floors), ...houses.flatMap((h) => h.floors)];
  for (const f of floors) lines.push({ sceneId: 'floor', text: floorText(f.name) });
  // The same line (say, two "Kitchen" floors) is cut once.
  const seen = new Set<string>();
  return lines.filter((l) => {
    const k = `${l.sceneId}|${l.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}