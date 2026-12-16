/**
 * Helpers — an employee's subagents — as small people beside it (docs/plans/BUILDERS.md, phase 1). Where each stands
 * (in the employee's own frame: +z is toward its desk) and how it looks: a smaller copy of the employee in a shirt of
 * its own, so it reads as theirs. Pure and deterministic: the same in every window.
 */
import type { Appearance } from '@orchestrator/contracts';

/** How big a helper is beside a grown-up. */
export const HELPER_SCALE = 0.6;

/**
 * Spots around the chair, nearest first: beside it, then a little behind — never in front of the desk, and never far
 * behind it (a chair against a wall: they would stand in the wall).
 */
const SPOTS: Array<[number, number, number]> = [
  [0.72, -0.1, -0.35],
  [-0.72, -0.1, 0.35],
  [0.98, -0.45, -0.6],
  [-0.98, -0.45, 0.6],
  [0.42, -0.62, -0.25],
  [-0.42, -0.62, 0.25],
  [1.24, -0.7, -0.75],
  [-1.24, -0.7, 0.75],
];

export function helperSpot(i: number): { x: number; z: number; rot: number } {
  const [x, z, rot] = SPOTS[i % SPOTS.length]!;
  return { x, z, rot };
}

const SHIRTS = ['#f2a541', '#5bc0be', '#9b5de5', '#f15bb5', '#00bbf9', '#00f5d4', '#fee440', '#ef476f'];

function unit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  // (Mixed once more: ids that differ only in the last letter must not land on the same colour.)
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** The employee's look, made a helper's: their skin and hair, a shirt of its own, a cap now and then. */
export function helperLook(parent: Appearance, helperId: string): Appearance {
  const k = unit(helperId);
  return { ...parent, shirt: SHIRTS[Math.floor(k * SHIRTS.length)]!, outfit: undefined, accessory: k > 0.7 ? 'cap' : parent.accessory === 'cap' ? 'none' : parent.accessory, facialHair: undefined };
}

/** The label above a helper: what it was sent to do, else its kind. */
export function helperLabel(h: { type: string | null; description: string | null }): string {
  return (h.description || h.type || 'Helper').slice(0, 40);
}

/** What a helper does at its place, step `k` of its work: mostly thinking and reading, a nod now and then. */
export function helperWork(id: string, k: number, sits = false): 'thinking' | 'reading' | 'stand' | 'nod' | 'typing' {
  const r = unit(`${id}:${k}`);
  // At a desk of its own it mostly types.
  if (sits) return r < 0.55 ? 'typing' : r < 0.8 ? 'reading' : r < 0.93 ? 'thinking' : 'nod';
  return r < 0.38 ? 'thinking' : r < 0.7 ? 'reading' : r < 0.88 ? 'stand' : 'nod';
}

/** How long a helper takes to walk in, and to wave and walk off (s). */
export const ENTER_S = 1.2;
export const LEAVE_S = 2.4;

export interface ShownHelper {
  id: string;
  type: string | null;
  description: string | null;
  /** Its place beside the chair (`helperSpot`), kept while it is there. */
  slot: number;
  /** When it was done (ms): it waves and walks off. */
  leftAt?: number;
}

/**
 * Which helpers to draw: the running ones and those just done (waving, walking off) until they are gone. Each keeps its
 * place (`slot`) while it is there; a new one takes the lowest free place.
 */
export function shownHelpers(prev: ShownHelper[], now: Array<{ id: string; type: string | null; description: string | null }>, at: number): ShownHelper[] {
  const ids = new Set(now.map((h) => h.id));
  const leaving = prev.filter((h) => !ids.has(h.id)).map((h) => (h.leftAt ? h : { ...h, leftAt: at })).filter((h) => at - h.leftAt! < LEAVE_S * 1000);
  const had = new Map(prev.map((h) => [h.id, h.slot]));
  const taken = new Set<number>(leaving.map((h) => h.slot));
  for (const h of now) if (had.has(h.id)) taken.add(had.get(h.id)!);
  const out: ShownHelper[] = [];
  for (const h of now) {
    let slot = had.get(h.id);
    if (slot === undefined) {
      slot = 0;
      while (taken.has(slot)) slot++;
      taken.add(slot);
    }
    out.push({ ...h, slot });
  }
  return [...out, ...leaving];
}
