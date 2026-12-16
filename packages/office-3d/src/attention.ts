/**
 * Where an employee's eyes go when nothing in particular holds them (Alive v2, the owner's plan §8, "head and body
 * focus"; docs/ALIVE-V2.md "Glances"). People in an office look up at somebody talking near them, follow a colleague
 * walking past for a moment, then go back to their work — not all the time, not over their shoulder, and less when
 * they are deep in work. Pure and deterministic: the same people and the same moment give the same glance in every
 * window (no `Math.random`), so two windows show the same person looking at the same colleague.
 */

export interface Seen {
  id: string;
  x: number;
  z: number;
  /** Walking speed now (m/s). */
  speed: number;
  /** Saying something out loud now. */
  speaking: boolean;
}

export interface Glance {
  /** Whom they look at (null: their own work, straight ahead). */
  id: string | null;
  /** Until when this holds (ms). */
  until: number;
}

/** How far someone talking draws a look; someone walking past. */
export const TALK_REACH = 3.6;
export const PASS_REACH = 3.2;
/** Nobody looks further round than this (rad, either side): not over the shoulder. */
export const GLANCE_ARC = 1.75;
/** How long a look at someone walking past lasts; how long they then stay with their work at least. */
export const PASS_LOOK_MS = [900, 2200] as const;
export const REST_MS = [2500, 7000] as const;
/** Deep in work, only this share of passers-by get a look (someone talking always does). */
export const WORKING_SHARE = 0.35;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

const between = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * k;

/** The angle to turn the head to look at (x, z) from (sx, sz) facing `rot` — or null when it is behind them. */
export function lookAngle(sx: number, sz: number, rot: number, x: number, z: number): number | null {
  let a = Math.atan2(x - sx, z - sz) - rot;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return Math.abs(a) <= GLANCE_ARC ? a : null;
}

/**
 * The next glance of `selfId` standing or sitting at (x, z) facing `rot`, given what it sees and what it looked at
 * last (`prev`). Someone talking near holds the eyes while they talk; someone walking past gets a short look (a share
 * of them when working); after a look they stay with their work for a while.
 */
export function nextGlance(self: { id: string; x: number; z: number; rot: number; working: boolean; focus?: number }, seen: Seen[], prev: Glance, now: number): Glance {
  const visible = (s: Seen) => s.id !== self.id && lookAngle(self.x, self.z, self.rot, s.x, s.z) !== null;
  const dist = (s: Seen) => Math.hypot(s.x - self.x, s.z - self.z);
  // Still looking at somebody, who is still there and still worth it: hold.
  if (prev.id && now < prev.until) {
    const s = seen.find((o) => o.id === prev.id);
    if (s && visible(s) && (s.speaking ? dist(s) < TALK_REACH : dist(s) < PASS_REACH + 0.6)) return prev;
  }
  // Somebody talking near: looked at while they talk (the nearest), even after a look elsewhere.
  const talker = seen.filter((s) => s.speaking && visible(s) && dist(s) < TALK_REACH).sort((a, b) => dist(a) - dist(b) || a.id.localeCompare(b.id))[0];
  if (talker) return { id: talker.id, until: now + 1500 };
  // Back to work for a while after a look (the rest that followed it: `until` of a null glance).
  if (!prev.id && now < prev.until) return prev;
  if (prev.id) return { id: null, until: now + between(REST_MS, hash(`${self.id}:${prev.id}:${Math.floor(prev.until / 1000)}`)) };
  // Somebody walking past: a short look — deep in work, only now and then.
  const walker = seen.filter((s) => s.speed > 0.4 && visible(s) && dist(s) < PASS_REACH).sort((a, b) => dist(a) - dist(b) || a.id.localeCompare(b.id))[0];
  if (walker) {
    const slot = Math.floor(now / 4000);
    const k = hash(`${self.id}:${walker.id}:${slot}`);
    // (Their style: the more work holds them — `focus` — the fewer passers-by get a look.)
    if (!self.working || k < WORKING_SHARE * (1.5 - (self.focus ?? 0.5))) return { id: walker.id, until: now + between(PASS_LOOK_MS, hash(`${walker.id}:${self.id}:${slot}`)) };
  }
  return { id: null, until: 0 };
}
