import { DESK_SIZE, defaultLayout } from '@orchestrator/contracts';
import { OPENING, openingCamera } from '../../../../packages/office-3d/src/opening.ts';
import { buildWorld, deskSeat, type Wall } from '../../../../packages/office-3d/src/world.ts';

/**
 * The picture shown while Orchestrator starts (docs/START.md): the office's own floor plan — the same rooms, walls and
 * desks as `defaultLayout()` — drawn as the office's camera will see it when it opens (behind the person at
 * reception, `opening.ts`). So when the first real frame is there, the drawing lies on the office line for line and simply lets go.
 *
 * It is worked out here once, by `scripts/start-drawing.ts`, and kept as a file (`drawing.svg`) that is put into
 * index.html as it is built: the page draws it before a line of the app's own code has arrived. Not part of the app's
 * bundle — nothing at run time imports this file.
 */

type P3 = [x: number, y: number, z: number];

/** The drawing is this high; its width runs far past both sides (the view's height is what the camera fixes). */
export const HIGH = 900;
export const HALF_WIDE = 1600;

const world = buildWorld(defaultLayout(), new Set());

const F = HIGH / 2 / Math.tan((OPENING.fov * Math.PI) / 360);
const [sy, cy, sp, cp] = [Math.sin(OPENING.yaw), Math.cos(OPENING.yaw), Math.sin(OPENING.pitch), Math.cos(OPENING.pitch)];
const CAM = openingCamera(world.spawn);

/** Where a point of the office is in the drawing, and how many units one metre is there. */
export function project([x, y, z]: P3): { x: number; y: number; m: number } {
  const d: P3 = [x - CAM[0], y - CAM[1], z - CAM[2]];
  const depth = -(d[0] * sy * cp + d[1] * sp + d[2] * cy * cp);
  const m = F / depth;
  return { x: m * (d[0] * cy - d[2] * sy), y: HIGH / 2 - m * (-d[0] * sy * sp + d[1] * cp - d[2] * cy * sp), m };
}

const n = (v: number): string => String(Math.round(v * 10) / 10);
const pt = (p: P3): string => {
  const q = project(p);
  return `${n(q.x)} ${n(q.y)}`;
};
const poly = (...ps: P3[]): string => `M${ps.map(pt).join('L')}Z`;
const line = (...ps: P3[]): string => `M${ps.map(pt).join('L')}`;
const flat = (x1: number, z1: number, x2: number, z2: number, y = 0): string => poly([x1, y, z1], [x2, y, z1], [x2, y, z2], [x1, y, z2]);
/** The three sides of a box this camera sees (it looks from the south-east, down): top, south, east. */
function box(x1: number, z1: number, x2: number, z2: number, y1: number, y2: number): { top: string; south: string; east: string } {
  return { top: flat(x1, z1, x2, z2, y2), south: poly([x1, y1, z2], [x2, y1, z2], [x2, y2, z2], [x1, y2, z2]), east: poly([x2, y1, z1], [x2, y1, z2], [x2, y2, z2], [x2, y2, z1]) };
}
const path = (cls: string, d: string): string => `<path class="${cls}" d="${d}"/>`;
const g = (cls: string, inner: string, delay?: number): string => `<g class="${cls}"${delay === undefined ? '' : ` style="--d:${Math.round(delay)}ms"`}>${inner}</g>`;

// ───────────── the building ─────────────

const WALL_T = 0.14;
/** Seen from above the walls are cut at this height (`Environment.tsx`, `cutaway`). */
const WALL_H = 1.1;

function wall(w: Wall): string {
  const h = WALL_T / 2;
  const b = box(Math.min(w.x1, w.x2) - h, Math.min(w.z1, w.z2) - h, Math.max(w.x1, w.x2) + h, Math.max(w.z1, w.z2) + h, 0, WALL_H);
  // (Of a thin wall only its long side counts.)
  return path(w.glass ? 'gl' : 'wa', w.x1 === w.x2 ? b.east : b.south) + path(w.glass ? 'gc' : 'wc', b.top);
}

const floors = world.rooms.filter((r) => r.kind !== 'hall');
/** How far a point is from the door, in metres: what is nearer comes first. */
const fromDoor = (x: number, z: number): number => Math.hypot(x - world.spawn.x, z - world.spawn.z);

function pods(): Array<{ x: number; z: number; desks: typeof world.layout.desks }> {
  const by = new Map<string, typeof world.layout.desks>();
  for (const d of world.layout.desks) by.set(d.id.split('-')[0]!, [...(by.get(d.id.split('-')[0]!) ?? []), d]);
  return [...by.values()].map((desks) => ({ desks, x: desks.reduce((a, d) => a + d.x, 0) / desks.length, z: desks.reduce((a, d) => a + d.z, 0) / desks.length }));
}

/** The light of the lamps over a group of desks, on the floor. */
const pool = (p: { x: number; z: number }): string => {
  const q = project([p.x, 0, p.z]);
  return `<ellipse class="po" cx="${n(q.x)}" cy="${n(q.y)}" rx="${n(q.m * 3.3)}" ry="${n(q.m * 1.9)}"/>`;
};

/** The stone tiles of the reception's floor: what gives the empty foreground its scale. */
function tiles(r: { x: number; z: number; w: number; d: number }): string {
  let out = '';
  for (let x = r.x + 1.5; x < r.x + r.w; x += 1.5) out += line([x, 0, r.z], [x, 0, r.z + r.d]);
  for (let z = r.z + 1.5; z < r.z + r.d; z += 1.5) out += line([r.x, 0, z], [r.x + r.w, 0, z]);
  return out;
}

/** A screen of 60 × 36 cm on a desk; `lit` is what glows on it. Only those facing the camera show their picture. */
function monitor(x: number, z: number, facing: 1 | -1): { shell: string; lit: string } {
  const [w, y1, y2] = [0.3, DESK_SIZE.h + 0.2, DESK_SIZE.h + 0.56];
  const at = (u: number, v: number): P3 => [x + u, y1 + (y2 - y1) * v, z];
  const shell = path('mo', poly(at(-w, 0), at(w, 0), at(w, 1), at(-w, 1)));
  if (facing < 0) return { shell, lit: '' };
  // The prompt and a few lines behind it: a terminal, as the logo has it.
  const rows = [0.74, 0.54, 0.34];
  const text = rows.map((v, i) => line(at(-w * 0.75, v), at(w * [0.5, 0.1, 0.62][i]!, v))).join('');
  return { shell, lit: path('sc', poly(at(-w, 0), at(w, 0), at(w, 1), at(-w, 1))) + path('tx', text) };
}

/** The cue: from the ring to a group of desks, this long after the beat (ms); its screens answer when it is there. */
const cueTime = (p: { x: number; z: number }): number => 160 + fromDoor(p.x, p.z) * 24;
/** One beat to the next, ms (`--beat` in start.css). */
const BEAT = 2800;

/** The cue itself: a stroke of gold over the floor, straight from the ring to the desks. */
function cue(p: { x: number; z: number }, i: number): { css: string; svg: string } {
  const a = project([world.spawn.x, 0, world.spawn.z]);
  const b = project([p.x, 0, p.z + 0.9]);
  const turn = `rotate(${n((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI)}deg)`;
  const there = n((cueTime(p) / BEAT) * 100);
  return {
    css: `@keyframes st-c${i}{0%{opacity:0;transform:translate(${n(a.x)}px,${n(a.y)}px)${turn} scale(.3,1.3)}3%{opacity:1}${there}%{opacity:1;transform:translate(${n(b.x)}px,${n(b.y)}px)${turn} scale(${n(b.m / a.m + 0.1)})}${n(Number(there) + 2)}%,100%{opacity:0;transform:translate(${n(b.x)}px,${n(b.y)}px)${turn} scale(.1)}}`,
    svg: `<path class="cq" style="--q:st-c${i}" d="M0-3.5a3.5 3.5 0 0 1 0 7L-150 0z"/>`,
  };
}

function pod(p: ReturnType<typeof pods>[number]): string {
  let legs = '';
  let tops = '';
  let edges = '';
  let shells = '';
  let lit = '';
  let chairs = '';
  let glow = '';
  let behind = '';
  let before = '';
  for (const d of [...p.desks].sort((a, b) => a.z - b.z)) {
    const [hw, hd] = [DESK_SIZE.w / 2 - 0.02, DESK_SIZE.d / 2 - 0.02];
    const b = box(d.x - hw, d.z - hd, d.x + hw, d.z + hd, DESK_SIZE.h - 0.05, DESK_SIZE.h);
    for (const [ux, uz] of [[-1, 1], [1, 1], [1, -1]] as const) legs += line([d.x + ux * (hw - 0.06), 0, d.z + uz * (hd - 0.06)], [d.x + ux * (hw - 0.06), DESK_SIZE.h, d.z + uz * (hd - 0.06)]);
    tops += b.top;
    edges += b.south + b.east;
    // The screens of the row turned to the camera stand a little nearer than the backs of the other row's.
    const m = monitor(d.x, d.z - Math.cos(d.rot) * -0.12, d.rot === 0 ? -1 : 1);
    shells += m.shell;
    lit += m.lit;
    const seat = deskSeat(d);
    const out = d.rot === 0 ? -0.24 : 0.24;
    // A chair: its seat, its back away from the desk, its foot.
    chairs += line([seat.x, 0, seat.z], [seat.x, 0.45, seat.z]) + line([seat.x - 0.2, 0, seat.z], [seat.x + 0.2, 0, seat.z]);
    const back = poly([seat.x - 0.22, 0.5, seat.z + out], [seat.x + 0.22, 0.5, seat.z + out], [seat.x + 0.2, 1, seat.z + out], [seat.x - 0.2, 1, seat.z + out]);
    (d.rot === 0 ? (behind += flat(seat.x - 0.23, seat.z - 0.22, seat.x + 0.23, seat.z + 0.22, 0.46) + back) : (before += flat(seat.x - 0.23, seat.z - 0.22, seat.x + 0.23, seat.z + 0.22, 0.46) + back));
    if (m.lit) glow += `<ellipse cx="${n(project([d.x, DESK_SIZE.h, d.z + 0.15]).x)}" cy="${n(project([d.x, DESK_SIZE.h, d.z + 0.15]).y)}" rx="${n(project([d.x, 0, d.z]).m * 0.75)}" ry="${n(project([d.x, 0, d.z]).m * 0.4)}"/>`;
  }
  const far = fromDoor(p.x, p.z);
  return g('pod', path('le', legs + chairs) + path('ch', behind) + path('dk', tops) + path('de', edges) + shells + path('ch', before) + g('on', `<g class="hal">${glow}</g>${lit}`, cueTime(p)), far * 22);
}

/** The project board, the operations wall, the meeting table, the racks, the reception desk: what the office is known by. */
function things(): { back: string; front: string; glow: string } {
  let back = '';
  let glow = '';
  const b = world.board!;
  const onBoard = (u: number, y: number): P3 => [b.x + 0.02, y, b.z - u];
  back += path('bo', poly(onBoard(-4.5, 0.5), onBoard(4.5, 0.5), onBoard(4.5, 3), onBoard(-4.5, 3)));
  for (const [col, many] of [4, 2, 3, 1, 3].entries()) {
    let cards = '';
    for (let i = 0; i < many; i++) cards += poly(onBoard(-4.1 + col * 1.7, 2.6 - i * 0.55), onBoard(-2.7 + col * 1.7, 2.6 - i * 0.55), onBoard(-2.7 + col * 1.7, 2.2 - i * 0.55), onBoard(-4.1 + col * 1.7, 2.2 - i * 0.55));
    back += path(`ca${col}`, cards);
  }
  const o = world.opsWall!;
  const tw = o.w / 3 - 0.2;
  const th = tw * 0.56;
  for (let i = 0; i < 6; i++) {
    const x = o.x + ((i % 3) - 1) * (tw + 0.2);
    const y = 0.75 + (i < 3 ? 1 : 0) * (th + 0.14);
    const at = (u: number, v: number): P3 => [x - tw / 2 + u * tw, y + v * th, o.z];
    back += path('mo', poly(at(0, 0), at(1, 0), at(1, 1), at(0, 1)));
    glow += g('on', path('sc', poly(at(0, 0), at(1, 0), at(1, 1), at(0, 1))) + path('tx big', [0.82, 0.66, 0.5, 0.34].map((v, k) => line(at(0.08, v), at([0.7, 0.45, 0.84, 0.3][(k + i) % 4]!, v))).join('')), 500 + ((i * 5) % 6) * 90);
  }
  const m = world.meeting!;
  const table = box(m.x - m.w / 2, m.z - m.d / 2, m.x + m.w / 2, m.z + m.d / 2, 0.66, 0.74);
  back += path('wd', table.top) + path('we', table.south + table.east);
  for (const r of world.racks) {
    const k = box(r.x - 0.4, r.z - 0.5, r.x + 0.4, r.z + 0.5, 0, 2);
    back += path('ra', k.south + k.east) + path('rt', k.top);
  }
  const d = world.reception!;
  const desk = box(d.x - 1.62, d.z - 0.4, d.x + 1.62, d.z + 0.4, 0, 1);
  // The waiting sofa against the east wall, facing the desk.
  const sofa = [box(20.55, 5.45, 21.6, 5.7, 0.1, 0.62), box(20.55, 5.7, 21.3, 8.5, 0.1, 0.45), box(21.25, 5.45, 21.6, 8.75, 0.1, 0.85), box(20.55, 8.5, 21.3, 8.75, 0.1, 0.62)];
  const slats = Array.from({ length: 15 }, (_, i) => line([d.x - 1.5 + i * 0.214, 0.06, d.z + 0.4], [d.x - 1.5 + i * 0.214, 0.94, d.z + 0.4])).join('');
  const front = path('wd', desk.south) + path('sla', slats) + path('we', desk.east) + path('ct', desk.top) + sofa.map((b) => path('so', b.top) + path('sp', b.south + b.east)).join('');
  return { back, glow, front };
}

// ───────────── people on their way in ─────────────

/** From the street, past the reception desk, along an aisle between the desks, to a chair. */
const ROUTES: Array<{ to: string; via: Array<[number, number]>; at: number; wear: string; aside: number; carries?: string }> = [
  { to: 'g-d', via: [[9, 9.4], [6.6, 8.6]], at: 0, wear: 'a', aside: 0, carries: 'cup' },
  { to: 'd-c', via: [[8.8, 8.4], [7.4, 3.2], [5, 2.6]], at: 1100, wear: 'b', aside: -0.5 },
  { to: 'f-c', via: [[9, 10.6], [-0.5, 9.4]], at: 2300, wear: 'c', aside: 0.5, carries: 'bag' },
  { to: 'c-d', via: [[8.6, 9], [7.2, 3.4], [0, 2.8]], at: 3900, wear: 'd', aside: -0.2 },
  { to: 'h-b', via: [[9, 10.6], [-6, 9.8]], at: 5200, wear: 'e', aside: 0.4, carries: 'cup' },
  { to: 'e-d', via: [[9, 9.8], [-5.5, 9.1]], at: 6900, wear: 'a', aside: 0, carries: 'bag' },
];
const PACE = 3.4;

function person(i: number): { css: string; svg: string } {
  const r = ROUTES[i]!;
  const seat = deskSeat(world.layout.desks.find((d) => d.id === r.to)!);
  const stops: Array<[number, number]> = [[16.4 + r.aside, 17.6], [15.6 + r.aside, 14.8], [12.6, 13.2 + r.aside], ...r.via, [seat.x, seat.z + 0.1]];
  // A step of the way at least every two metres: between two of them the drawing moves evenly, the eye does not mind.
  const way: Array<{ x: number; z: number; far: number }> = [{ x: stops[0]![0], z: stops[0]![1], far: 0 }];
  for (const [x, z] of stops.slice(1)) {
    const from = way.at(-1)!;
    const long = Math.hypot(x - from.x, z - from.z);
    const parts = Math.max(1, Math.round(long / 2.6));
    for (let k = 1; k <= parts; k++) way.push({ x: from.x + ((x - from.x) * k) / parts, z: from.z + ((z - from.z) * k) / parts, far: from.far + (long * k) / parts });
  }
  const total = way.at(-1)!.far;
  const long = Math.round((total / PACE) * 1000);
  const start = 700 + r.at;
  const frames = way.map((w, k) => {
    const q = project([w.x, 0, w.z]);
    return `${n((w.far / total) * 100)}%{${k === 0 ? 'opacity:0;' : k === 1 ? 'opacity:1;' : ''}transform:translate(${n(q.x)}px,${n(q.y)}px) scale(${Math.round(q.m * 10) / 1000})}`;
  });
  return {
    css: `@keyframes st-w${i}{${frames.join('')}}`,
    // (Its steps end with the way: whoever has arrived stands still.)
    svg: `<g class="wk" style="--w:st-w${i};--l:${long}ms;--s:${start}ms;--k:${Math.round(long / 520)}"><g class="bob ${r.wear}">${figure(r.carries)}</g></g>`,
  };
}

/** Somebody from behind, a hundred units to the metre, their feet at 0,0. The legs are one stride: mirrored, it is the next one. */
const figure = (carries?: string): string =>
  '<ellipse class="sh" rx="32" ry="12"/><g class="lg"><path d="M-8-84-11-9M8-84 11-26"/><path class="fo" d="M-12-5h1M12-22h1"/></g>' +
  '<path class="ar" d="M-23-128-31-104-29-82M23-128 31-104 29-82"/><path class="ha" d="M-29-79h.1M29-79h.1"/>' +
  '<path class="bd" d="M-25-130q2-15 16-17h18q14 2 16 17l-5 32 1 22h-42l1-22z"/>' +
  (carries === 'bag' ? '<path class="ba" d="M-17-134q0-8 17-8t17 8v40q0 6-6 6h-22q-6 0-6-6z"/><path class="bs" d="M-9-112h18"/>' : carries === 'cup' ? '<path class="cu" d="M25-92h11l-2 15h-7z"/>' : '') +
  '<circle class="hd" cy="-165" r="17"/><path class="hr" d="M-18-163q-2-22 18-22t18 22q-1 10-8 13h-20q-7-3-8-13z"/>';

/** Light falling off toward the walls; the colours are the theme's (start.css). */
const GRADIENTS = ([['open', 0.75], ['break', 0.7], ['meeting', 0.7], ['ceo', 0.7], ['ops', 0.7], ['server', 0.7], ['pool', 0.5], ['screen', 0.5], ['reception', 0.75, 0.3, 0.5]] as Array<[string, number, number?, number?]>).map(([id, r, cx = 0.5, cy = 0.5]) => `<radialGradient id="st-${id}" cx="${cx}" cy="${cy}" r="${r}"><stop class="n-${id}"/><stop offset="1" class="e-${id}"/></radialGradient>`).join('');

export function drawing(): string {
  const front = (w: Wall): boolean => (w.z1 === w.z2 && w.z1 === 15) || (w.x1 === w.x2 && w.x1 === 22);
  const rows: Wall[][] = [
    world.walls.filter((w) => !front(w) && (w.z1 === w.z2 ? w.z1 === -15 : w.x1 === -22)),
    world.walls.filter((w) => !front(w) && w.x1 === w.x2 && w.z2 === -6.5 && w.x1 !== -22),
    world.walls.filter((w) => !front(w) && w.z1 === w.z2 && w.z1 === -6.5),
    world.walls.filter((w) => !front(w) && w.z1 >= -4 && w.x1 >= 10),
  ];
  const edge = world.bounds;
  const slab = box(edge.minX - 0.3, edge.minZ - 0.3, edge.maxX + 0.3, edge.maxZ + 0.3, -0.25, 0);
  const t = things();
  const people = ROUTES.map((_, i) => person(i));
  const cues = pods().map(cue);
  const near = [...pods()].sort((a, b) => fromDoor(b.x, b.z) - fromDoor(a.x, a.z));
  const you = project([world.spawn.x, 0, world.spawn.z]);
  const parts = [
    g('sl', path('s1', slab.top) + path('s2', slab.south + slab.east)),
    ...floors.map((r) => {
      const d = flat(r.x, r.z, r.x + r.w, r.z + r.d);
      const far = fromDoor(r.x + r.w / 2, r.z + r.d / 2);
      return g('fl', path(`f-${r.kind}`, d), far * 14) + g('li', path(`l-${r.kind}`, d) + (r.kind === 'open' ? pods().map(pool).join('') : r.kind === 'reception' ? path('ti', tiles(r)) : ''), far * 26);
    }),
    g('wl', rows[0]!.map(wall).join('') + rows[1]!.map(wall).join('') + t.back, 260),
    t.glow,
    g('wl', rows[2]!.map(wall).join(''), 340),
    ...near.map(pod),
    g('wl', rows[3]!.map(wall).join(''), 420),
    ...cues.map((c) => c.svg),
    `<g transform="translate(${n(you.x)} ${n(you.y)})"><g class="you">${[0, 1, 2].map((i) => `<ellipse class="bt" style="--d:${i * 190}ms" rx="${n(you.m * 1.6)}" ry="${n(you.m * 0.82)}"/>`).join('')}<ellipse class="ri" rx="${n(you.m * 0.42)}" ry="${n(you.m * 0.21)}"/></g></g>`,
    g('wl', t.front, 480),
    g('wl', world.walls.filter(front).map(wall).join(''), 520),
    ...people.map((p) => p.svg).reverse(),
  ];
  return `<svg class="draw" viewBox="${-HALF_WIDE} 0 ${HALF_WIDE * 2} ${HIGH}" aria-hidden="true" focusable="false"><defs>${GRADIENTS}</defs><style>${[...people, ...cues].map((p) => p.css).join('')}</style>${parts.join('')}</svg>`;
}
