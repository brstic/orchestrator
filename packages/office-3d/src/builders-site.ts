/**
 * The Builders' room laid out (docs/plans/BUILDERS.md; the owner, 2026-12-17): the Builder alone at one big desk facing
 * the door, a bench under the work board where the crew — its subagents, small workers in hard hats — sit until it
 * sends them out into the office, a workbench of electronics with a pegboard of tools, shelving racks of boxes, parts and
 * computers, crates and cartons, a cart of computers. Pure: where each thing stands, in the room's own frame turned into
 * the office's, and which of them nobody walks through — the same in every window and in the walking grid.
 */
import type { Box } from './world.ts';

/** The room as the member-room machinery made it: its rectangle and the wall of the building its door is in. */
export interface SiteRoom {
  x: number;
  z: number;
  w: number;
  d: number;
  side: 'w' | 'n' | 'e';
}

/** A thing of the site: where it stands (its middle), which way its front faces (radians about y), its footprint along and across that front. */
export interface SiteThing {
  kind: 'bench' | 'pallet' | 'workbench' | 'pegboard' | 'rack' | 'crates' | 'cartons' | 'cart' | 'reel' | 'toolbox' | 'cones' | 'ladder' | 'tower' | 'hats';
  x: number;
  z: number;
  rot: number;
  /** Width along its front, depth across it (m). */
  w: number;
  d: number;
  /** For variety among things of a kind: 0, 1, 2… */
  n: number;
}

/** How many of the crew sit on the bench. */
export const BENCH_SEATS = 5;
const SEAT_PITCH = 0.62;

/** How deep the Builders' room is, out from the building (m). */
export const SITE_DEPTH = 8.4;

/** Where the room's own frame is: `a` along the door wall (from the corner with the lower x or z), `v` in from it. */
export function siteFrame(room: SiteRoom) {
  const along = room.side === 'n' ? room.w : room.d;
  const depth = room.side === 'n' ? room.d : room.w;
  const at = (a: number, v: number): [number, number] =>
    room.side === 'e' ? [room.x + v, room.z + a] : room.side === 'w' ? [room.x + room.w - v, room.z + a] : [room.x + a, room.z + room.d - v];
  /** The direction of +v (into the room, away from the door) and of +a, as an angle about y (three.js: 0 faces +z). */
  const inward = room.side === 'e' ? Math.PI / 2 : room.side === 'w' ? -Math.PI / 2 : Math.PI;
  const alongward = room.side === 'n' ? Math.PI / 2 : 0;
  return { along, depth, at, inward, alongward };
}

/** The things of the site and the bench's seats. */
export function siteLayout(room: SiteRoom): { things: SiteThing[]; seats: Array<{ x: number; z: number; rot: number }>; board: { x: number; z: number; rot: number; w: number; h: number; y: number }; lamps: Array<[number, number]> } {
  const f = siteFrame(room);
  const A = f.along;
  const V = f.depth;
  const things: SiteThing[] = [];
  const put = (kind: SiteThing['kind'], a: number, v: number, rot: number, w: number, d: number, n = 0) => {
    const [x, z] = f.at(a, v);
    things.push({ kind, x, z, rot, w, d, n });
  };
  // Facing: toward +a (from the first side wall into the room), toward −a, toward the door (−v).
  const toA = f.alongward;
  const toMinusA = f.alongward + Math.PI;
  const toDoor = f.inward + Math.PI;
  // The bench along the first side wall, the crew on it facing into the room; the work board above and behind them.
  const benchLen = BENCH_SEATS * SEAT_PITCH + 0.3;
  const benchV = 1.25 + benchLen / 2;
  put('bench', 0.42, benchV, toA, benchLen, 0.45);
  const seats = Array.from({ length: BENCH_SEATS }, (_x, i) => {
    const [x, z] = f.at(0.5, benchV - ((BENCH_SEATS - 1) / 2) * SEAT_PITCH + i * SEAT_PITCH);
    return { x, z, rot: toA };
  });
  const [bx, bz] = f.at(0.04, benchV + 0.2);
  const board = { x: bx, z: bz, rot: toA, w: Math.min(3.6, benchLen + 0.6), h: 1.5, y: 1.95 };
  // A step ladder standing beyond the bench, toward the back; a stack of hard hats on a crate by the door.
  put('ladder', 0.55, Math.min(V - 1.6, benchV + benchLen / 2 + 0.75), toA, 0.55, 0.55);
  put('hats', 0.35, 0.55, toA, 0.5, 0.5);
  // Along the back wall: the workbench of electronics with the pegboard of tools above it, then two racks of shelving.
  put('workbench', 1.55, V - 0.42, toDoor, 2.2, 0.75);
  put('pegboard', 1.55, V - 0.04, toDoor, 2.0, 0.05);
  put('rack', A - 2.75, V - 0.33, toDoor, 1.2, 0.5, 0);
  put('rack', A - 1.45, V - 0.33, toDoor, 1.2, 0.5, 1);
  // Along the other side wall: crates and cartons stacked in the back corner, the cart of computers, a cable reel, a toolbox.
  put('crates', A - 0.55, V - 1.7, toMinusA, 1.0, 0.9, 0);
  put('cartons', A - 0.5, V - 3.05, toMinusA, 1.1, 0.9, 1);
  put('cart', A - 0.55, V - 4.55, toMinusA, 1.0, 0.6);
  put('reel', A - 0.5, 2.1, toMinusA, 0.6, 0.45);
  put('toolbox', A - 0.4, 1.1, toMinusA, 0.62, 0.46);
  // Computers waiting to be set up, beside the workbench; cones by the door.
  put('tower', 3.05, V - 0.45, toDoor, 0.22, 0.48, 0);
  put('tower', 3.38, V - 0.45, toDoor, 0.22, 0.48, 1);
  put('cones', A - 0.4, 0.45, 0, 0.4, 0.4);
  // A pallet of cartons just delivered, in the open part of the room beside the door.
  put('pallet', A - 1.9, 2.6, toMinusA, 1.2, 1.0);
  // Lamps hanging over the workbench and over the bench (the Builder's desk gets its own, where the desk is).
  const lamps: Array<[number, number]> = [f.at(1.0, V - 0.7), f.at(2.1, V - 0.7), f.at(1.2, benchV)];
  return { things, seats, board, lamps };
}

/** What of the site nobody walks through (the bench is sat on, not walked through either). */
export function siteSolids(room: SiteRoom): Box[] {
  const out: Box[] = [];
  for (const t of siteLayout(room).things) {
    if (t.kind === 'pegboard' || t.kind === 'cones') continue;
    // The footprint turned with the thing: a quarter turn swaps its two sides.
    const quarter = Math.abs(Math.sin(t.rot)) > 0.5;
    const hw = (quarter ? t.d : t.w) / 2;
    const hd = (quarter ? t.w : t.d) / 2;
    out.push({ minX: t.x - hw, maxX: t.x + hw, minZ: t.z - hd, maxZ: t.z + hd });
  }
  return out;
}
