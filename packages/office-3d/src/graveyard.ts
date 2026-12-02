import type { Box, World } from './world.ts';
import { plateOf } from './surroundings/windows.ts';

/** How far apart graves stand, and what a grave takes: a headstone at the back, the grave in front of it. */
export const GRAVE_STEP = 1.5;
export const GRAVE_LENGTH = 1.9;

/**
 * Where the office's little graveyard lies (docs/MEMORIAL.md): outside, on the floor round the building (the
 * terrace of the Skyline), on the side with the most room between the walls and the edge — a member's room never
 * stands in it, since the edge grows with the rooms. Its own frame: `x` along the side, `+z` towards the building
 * (the headstones face the office, so they are read through its windows).
 */
export interface GraveyardSite {
  x: number;
  z: number;
  rot: number;
  width: number;
  depth: number;
  /** Each grave's middle in the site's frame: where its headstone stands is `z - GRAVE_LENGTH / 2`. */
  graves: Array<{ x: number; z: number }>;
  /** The ground it takes, in the world. */
  area: Box;
}

export function graveyardSite(world: World, count: number): GraveyardSite {
  const plate = plateOf(world);
  const b = world.bounds;
  // Room on each side; [side, gap, outward direction]. Ties go to the first: south, east, north, west.
  const sides = [
    { gap: plate.maxZ - b.maxZ, out: [0, 1] as const, rot: Math.PI },
    { gap: plate.maxX - b.maxX, out: [1, 0] as const, rot: -Math.PI / 2 },
    { gap: b.minZ - plate.minZ, out: [0, -1] as const, rot: 0 },
    { gap: b.minX - plate.minX, out: [-1, 0] as const, rot: Math.PI / 2 },
  ];
  const side = sides.reduce((best, s) => (s.gap > best.gap + 0.01 ? s : best));
  const alongX = side.out[1] !== 0;
  const length = alongX ? plate.maxX - plate.minX : plate.maxZ - plate.minZ;
  const depth = Math.max(2.4, Math.min(side.gap - 0.9, GRAVE_LENGTH + 1.4));
  const n = Math.max(1, count);
  const width = Math.min(length - 1, n * GRAVE_STEP + 1.4);
  // In the middle of the gap, and of the building along it.
  const edge = side.out[0] > 0 ? b.maxX : side.out[0] < 0 ? b.minX : side.out[1] > 0 ? b.maxZ : b.minZ;
  const off = edge + (side.out[0] + side.out[1]) * (side.gap / 2);
  const mid = alongX ? (world.base.bounds.minX + world.base.bounds.maxX) / 2 : (world.base.bounds.minZ + world.base.bounds.maxZ) / 2;
  const lo = (alongX ? plate.minX : plate.minZ) + width / 2 + 0.3;
  const hi = (alongX ? plate.maxX : plate.maxZ) - width / 2 - 0.3;
  const along = Math.min(Math.max(mid, lo), Math.max(lo, hi));
  const x = alongX ? along : off;
  const z = alongX ? off : along;
  const graves = Array.from({ length: count }, (_, i) => ({ x: (i - (count - 1) / 2) * Math.min(GRAVE_STEP, (width - 0.6) / n), z: -0.05 }));
  const hw = alongX ? width / 2 : depth / 2;
  const hd = alongX ? depth / 2 : width / 2;
  return { x, z, rot: side.rot, width, depth, graves, area: { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd } };
}
