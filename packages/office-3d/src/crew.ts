/**
 * The Builder's crew (docs/plans/BUILDERS.md; the owner, 2026-12-17: "a bench where the small subagents sit, like
 * workers it sends off to go and build and fix whatever is needed around the office"). Each subagent the Builder starts
 * is one of the workers on the bench: it gets up, carries a box of parts out of the room and down the office to the
 * place its job is about, works there, and when the subagent is done walks back and sits down again. Pure: where it
 * goes and where it is at any moment — the same in every window.
 */
import type { World } from './world.ts';

/** How fast a worker goes (m/s): small legs at a jog — sent off, it hurries. */
export const CREW_SPEED = 2.1;
/**
 * The least time a worker spends at its place once there (s): a subagent can be done before its worker has arrived, and
 * a worker that turned round half way would never be seen doing anything — so it goes on, does the job a while, and
 * comes back. (The board and the label say what the subagent is doing; this is only how long the worker is shown at it.)
 */
export const MIN_WORK_S = 6;
/** After its job is done a worker packs up for a moment before it walks back (s). */
export const PACK_UP_S = 1.2;
/** Getting up from the bench, and sitting down on it (s). */
export const RISE_S = 0.6;

function unit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** What a job's words say about where it is: the kind of room. */
const WHERE: Array<[RegExp, string]> = [
  [/\b(server|deploy|infra|docker|ssh|systemd|backup|database|db)\b/i, 'server'],
  [/\b(meeting|retro|standup|stand-up|agenda)\b/i, 'meeting'],
  [/\b(ops|monitor|status|dashboard|alert|log)s?\b/i, 'ops'],
  [/\b(kitchen|break|coffee|arcade|game)s?\b/i, 'break'],
  [/\b(reception|visitor|lobby|sign[- ]?in|login|welcome)s?\b/i, 'reception'],
  [/\b(ceo|owner|boss)\b/i, 'ceo'],
  [/\b(team|member|room)s?\b/i, 'team'],
];

/** The places a worker can be sent to: a few spots on foot in each room of the building (not the hall itself), by room. */
export function crewSpots(world: World): Map<string, Array<[number, number]>> {
  const reach = world.nav.reach(world.spawn.x, world.spawn.z);
  const out = new Map<string, Array<[number, number]>>();
  for (const r of world.base.rooms) {
    if (r.kind === 'hall') continue;
    const spots: Array<[number, number]> = [];
    for (let x = r.x + 0.8; x <= r.x + r.w - 0.8; x += 1.2) for (let z = r.z + 0.8; z <= r.z + r.d - 0.8; z += 1.2) if (world.nav.walkable(x, z) && reach(x, z)) spots.push([Math.round(x * 100) / 100, Math.round(z * 100) / 100]);
    if (spots.length) out.set(r.id, spots);
  }
  return out;
}

/** Where the worker for this job goes: a room its words name, else one chosen by its id; a spot in it by its id. */
export function crewDestination(world: World, spots: Map<string, Array<[number, number]>>, job: { id: string; type: string | null; description: string | null }): [number, number] | null {
  const rooms = world.base.rooms.filter((r) => spots.has(r.id));
  if (!rooms.length) return null;
  const text = `${job.description ?? ''} ${job.type ?? ''}`;
  const kind = WHERE.find(([re]) => re.test(text))?.[1];
  const named = kind ? rooms.filter((r) => r.kind === kind) : [];
  const pool = named.length ? named : rooms;
  const room = pool[Math.floor(unit(`${job.id}:room`) * pool.length)]!;
  const list = spots.get(room.id)!;
  return list[Math.floor(unit(`${job.id}:spot`) * list.length)]!;
}

/** The length of a path, and the point `s` metres along it (with the way it heads there). */
export function pathLength(path: Array<[number, number]>): number {
  let l = 0;
  for (let i = 1; i < path.length; i++) l += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
  return l;
}

export function alongPath(path: Array<[number, number]>, s: number): { x: number; z: number; heading: number } {
  if (!path.length) return { x: 0, z: 0, heading: 0 };
  let left = Math.max(0, s);
  for (let i = 1; i < path.length; i++) {
    const [ax, az] = path[i - 1]!;
    const [bx, bz] = path[i]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (left <= l || i === path.length - 1) {
      const k = l > 0 ? Math.min(1, left / l) : 1;
      return { x: ax + (bx - ax) * k, z: az + (bz - az) * k, heading: Math.atan2(bx - ax, bz - az) };
    }
    left -= l;
  }
  const [x, z] = path[path.length - 1]!;
  return { x, z, heading: 0 };
}

export type CrewPhase = 'rising' | 'out' | 'working' | 'packing-up' | 'back' | 'sitting' | 'gone';

/**
 * Where a worker is in its round, `t` seconds after it was sent (`done`: seconds after it was sent that its job was
 * done, if it is). Out along the path, at work at its end, then back the same way from wherever it was — and gone (it
 * sits on the bench again) when it is back.
 */
export function crewAt(length: number, t: number, done: number | null): { phase: CrewPhase; s: number } {
  const walkOut = (u: number) => Math.min(length, Math.max(0, (u - RISE_S) * CREW_SPEED));
  if (t < RISE_S) return { phase: 'rising', s: 0 };
  // Its work ends when the job is done, but never before it has been at its place for `MIN_WORK_S`.
  const arrive = RISE_S + length / CREW_SPEED;
  const end = done == null ? null : Math.max(done, arrive + MIN_WORK_S);
  if (end == null || t < end) {
    const s = walkOut(t);
    return { phase: s < length ? 'out' : 'working', s };
  }
  // Done: packing up a moment, then back the same way.
  const since = t - end;
  if (since < PACK_UP_S) return { phase: 'packing-up', s: length };
  const s = length - (since - PACK_UP_S) * CREW_SPEED;
  if (s > 0) return { phase: 'back', s };
  if (since - PACK_UP_S - length / CREW_SPEED < RISE_S) return { phase: 'sitting', s: 0 };
  return { phase: 'gone', s: 0 };
}

/** What a worker does at its place: looks into something (a clipboard), puts something up (a hammer), fixes (a drill). */
export type CraftKind = 'inspect' | 'hammer' | 'drill';

const CRAFT: Array<[RegExp, CraftKind]> = [
  [/\b(explore|find|search|look|read|check|review|audit|investigate|inspect|verify|test|measure|why|where|what)/i, 'inspect'],
  [/\b(build|make|add|write|create|draw|put|set ?up|install|new|implement)/i, 'hammer'],
  [/\b(fix|repair|debug|patch|wire|connect|deploy|change|update|move|tidy|clean|refactor)/i, 'drill'],
];

export function craftOf(job: { id: string; type: string | null; description: string | null }): CraftKind {
  const text = `${job.type ?? ''} ${job.description ?? ''}`;
  for (const [re, kind] of CRAFT) if (re.test(text)) return kind;
  const r = unit(`${job.id}:craft`);
  return r < 0.34 ? 'inspect' : r < 0.67 ? 'hammer' : 'drill';
}

/** What a worker on the bench does while it waits: mostly sits, chats with the one beside it, looks at the board. */
export function benchWork(seat: number, k: number): 'idle' | 'talking' | 'still' | 'watching' {
  const r = unit(`bench:${seat}:${k}`);
  return r < 0.35 ? 'idle' : r < 0.6 ? 'talking' : r < 0.8 ? 'watching' : 'still';
}
