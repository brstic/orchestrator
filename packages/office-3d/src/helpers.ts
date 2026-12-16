/**
 * Helpers — an employee's subagents — as small people beside it (docs/plans/BUILDERS.md, phase 1). Where each stands
 * (in the employee's own frame: +z is toward its desk) and how it looks: a smaller copy of the employee in a shirt of
 * its own, so it reads as theirs. Pure and deterministic: the same in every window.
 */
import type { Appearance } from '@orchestrator/contracts';

/** How big a helper is beside a grown-up. */
export const HELPER_SCALE = 0.6;

/** Spots around the chair, nearest first: beside it, then behind, in an arc that never stands in front of the desk. */
const SPOTS: Array<[number, number, number]> = [
  [0.72, -0.15, -0.35],
  [-0.72, -0.15, 0.35],
  [0.95, -0.7, -0.6],
  [-0.95, -0.7, 0.6],
  [0.4, -1.05, -0.25],
  [-0.4, -1.05, 0.25],
  [1.25, -1.2, -0.75],
  [-1.25, -1.2, 0.75],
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
