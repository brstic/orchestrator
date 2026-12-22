import type { OutsideAt } from '@orchestrator/contracts';
import { lookedAt } from './addressee.ts';
import type { WorkOutcome } from './character/reactions.ts';
import type { HumanView } from './Humans.tsx';

/**
 * Where everybody stands, kept apart from what draws them: the scene writes it, the windows read it — also on a page
 * with no 3D room, which must not download three.js for it (docs/PHONE.md; `room.ts`).
 */

/**
 * Where the owner's avatar stands, updated every frame. Read by the HUD when something is
 * placed "where I am standing" (the office editor); never written from outside the scene.
 */
export const ownerPosition = { x: 0, z: 0, rot: 0, sit: false };

/** Where they are right now: the places People gave them and where they stand (for `employeesAwayNear`). */
export const awayNow: { positions: Map<string, { x: number; z: number }> | null; places: Map<string, string>; speeds: Map<string, number>; talking: Set<string>; works: Map<string, { id: string; outcome: WorkOutcome; at: number }> } = { positions: null, places: new Map(), speeds: new Map(), talking: new Set(), works: new Map() };
/** Places away from a desk where somebody passing by may talk to an employee (docs/OFFICE-CHAT.md). */
const AWAY = new Set(['break', 'lobby', 'callon', 'visit']);

/**
 * The employees within `reach` metres of (x, z) who are away from their desks — on a break, or with no desk — nearest
 * first: they hear what is said there (docs/OFFICE-CHAT.md).
 */
export function employeesAwayNear(x: number, z: number, reach = 4): string[] {
  const at = awayNow.positions;
  if (!at) return [];
  return [...awayNow.places]
    .filter(([id, place]) => AWAY.has(place) && at.has(id))
    .map(([id]) => ({ id, d: Math.hypot(at.get(id)!.x - x, at.get(id)!.z - z) }))
    .filter((p) => p.d <= reach)
    .sort((a, b) => a.d - b.d)
    .map((p) => p.id);
}
/** Of the employees away from their desks near (x, z), the one the person facing `rot` looks at, or null (`addressee.ts`). */
export function employeeLookedAt(x: number, z: number, rot: number, reach = 4): string | null {
  const at = awayNow.positions;
  if (!at) return null;
  const near = employeesAwayNear(x, z, reach).map((id) => ({ id, x: at.get(id)!.x, z: at.get(id)!.z }));
  return lookedAt({ x, z, rot }, near);
}

/**
 * The newest report of each person, by id, and when it was seen here. Written whenever the list arrives (about ten
 * times a second while anybody moves) and read by each character every frame — so a report moves a character
 * without redrawing it.
 */
export const reports = new Map<string, { x: number; z: number; rot: number; moving: boolean; at?: number; out?: OutsideAt; seen: number }>();

/** Where people are now, straight from the office's report: their characters go there without anything being drawn anew. */
export function reportPlaces(people: Array<Pick<HumanView, 'id' | 'x' | 'z' | 'rot' | 'moving' | 'at' | 'out'>>): void {
  const now = performance.now();
  for (const h of people) {
    const r = reports.get(h.id);
    if (!r || r.x !== h.x || r.z !== h.z || r.rot !== h.rot || r.moving !== h.moving || r.at !== h.at || r.out !== h.out) reports.set(h.id, { x: h.x, z: h.z, rot: h.rot, moving: h.moving, at: h.at, out: h.out, seen: now });
  }
}
