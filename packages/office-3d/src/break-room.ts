/**
 * What people do in the break room (the owner, 2026-11-20: "when the agents are in the break room, let something
 * actually happen, not only standing still — let them make coffee, look in the fridge, watch TV, talk among
 * themselves"). Every place to be in it is for something (`BreakAct`); somebody on a break goes from one to another
 * every half a minute or so (`breakPlan`), and two who are there at once can stand and talk.
 *
 * Who is at what right now is told to the things they use (`markInUse` / `inUse`): the coffee machine pours and
 * steams, the tap runs, the fridge door opens and its light comes on — only while somebody is there.
 */
export type BreakAct = 'tv' | 'coffee' | 'sink' | 'fridge' | 'chat' | 'darts' | 'water' | 'plant' | 'phone' | 'read';

/** How long one activity lasts before they go to another (ms), and how much that differs between people. */
export const BREAK_TURN_MS = 32_000;

const lastUse = new Map<string, number>();
/** Somebody is at this, this frame (called from their frame loop while they are there). `slot`: which of two places for the same thing (the two at the dartboard). */
export function markInUse(act: BreakAct, slot?: number): void {
  const t = performance.now();
  lastUse.set(act, t);
  if (slot !== undefined) lastUse.set(`${act}:${slot}`, t);
}
/** Whether somebody is at this now (marked within the last moment); with `slot`, at that place of it. */
export function inUse(act: BreakAct, slot?: number): boolean {
  return performance.now() - (lastUse.get(slot === undefined ? act : `${act}:${slot}`) ?? -1e9) < 400;
}

/** What `takesABreak` reads of a person. */
export interface BreakCandidate {
  roleKey?: string;
  chatting?: boolean;
  meetingSeat: number | null;
  atBoard: boolean;
  alive?: { action: string } | null;
  doing?: { kind: string } | null;
  waitingSince?: number | null;
  idleSince: number | null;
}

/**
 * Whether somebody who is live, not moving house and not walking to a colleague goes to the break room now: in the middle
 * of a conversation there, they stay; what they decided themselves (mind.ts) or a visit the office carries them through
 * (Alive v2) comes first; then waiting long for an answer, or idle for a while (some of them). `hash`: their own number,
 * so not all of them get up at once. A Builder never goes (the owner, 2026-12-17: "never sleeps, always doing
 * something") — it stays at its desk, drawing while it waits.
 */
export function takesABreak(v: BreakCandidate, ctx: { now: number; walking: boolean; awayPlace: string | undefined; hash: number }): boolean {
  if (v.roleKey === 'builder') return false;
  if (v.chatting && ctx.awayPlace === 'break') return true;
  if (ctx.walking || v.meetingSeat != null || v.atBoard) return false;
  if (v.alive && v.alive.action !== 'return') return false;
  if (v.doing?.kind === 'break') return true;
  if (v.doing) return false;
  const h = ctx.hash;
  if (v.waitingSince && ctx.now - v.waitingSince > 45_000 + (h % 30) * 1000) return true;
  if (!v.idleSince) return false;
  return ctx.now - v.idleSince > 70_000 + (h % 60) * 1000 && h % 5 < 3;
}

// ── darts: two stand at the line and take turns, three darts each ──

/** One round of darts (seconds): the first player's turn, then the second's. */
export const DARTS_ROUND = 12;
/** Where in a player's turn each of the three throws begins (seconds), and how long a throw takes. */
export const DART_THROWS = [0.8, 2.5, 4.2] as const;
export const DART_THROW = 1.3;
/** When in a throw the dart leaves the hand, and how long it flies. */
export const DART_RELEASE = 0.5;
export const DART_FLIGHT = 0.14;

/**
 * Where the player at `slot` (0 or 1) is in the game at clock time `t` (seconds): whether it is their turn, how far
 * into the throw now going they are (0…1, −1 between throws), whether the dart is still in their hand, and how many of
 * their darts are in the board.
 */
export function dartsAt(t: number, slot: number): { mine: boolean; k: number; holding: boolean; landed: number } {
  const half = DARTS_ROUND / 2;
  const at = (((t - slot * half) % DARTS_ROUND) + DARTS_ROUND) % DARTS_ROUND;
  if (at >= half) return { mine: false, k: -1, holding: false, landed: 3 };
  let k = -1;
  let landed = 0;
  let thrown = 0;
  for (const start of DART_THROWS) {
    const into = at - start;
    if (into >= 0 && into < DART_THROW) k = into / DART_THROW;
    if (into >= DART_RELEASE) thrown++;
    if (into >= DART_RELEASE + DART_FLIGHT) landed++;
  }
  return { mine: true, k, holding: thrown < 3, landed };
}

/** Where a dart of a turn lands on the board, as a point on its face (metres from the centre): near the middle, not always. */
export function dartSpot(slot: number, round: number, i: number): [number, number] {
  const h = hash(`${slot}:${round}:${i}`);
  const r = ((h % 1000) / 1000) ** 1.6 * 0.17;
  const a = ((h >>> 10) % 628) / 100;
  return [Math.cos(a) * r, Math.sin(a) * r];
}

// ── the water cooler, the plant, the phone ──

/** At the water cooler, a cycle of this many seconds: the cup under the tap, filling, a drink, holding it, another drink. */
export const WATER_CYCLE = 14;
export function waterAt(t: number, ph: number): { phase: 'fill' | 'drink' | 'hold'; k: number } {
  const c = (((t + ph * 3.1) % WATER_CYCLE) + WATER_CYCLE) % WATER_CYCLE;
  if (c < 4.2) return { phase: 'fill', k: c / 4.2 };
  if ((c >= 4.6 && c < 6.2) || (c >= 9.2 && c < 10.6)) return { phase: 'drink', k: c < 6.2 ? (c - 4.6) / 1.6 : (c - 9.2) / 1.4 };
  return { phase: 'hold', k: 0 };
}

/** Watering the plant: pouring for a while, then a look at it with the can down and a hand on a leaf. */
export const PLANT_CYCLE = 11;
export function plantAt(t: number, ph: number): { stage: 'pour' | 'look'; pouring: boolean; k: number } {
  const c = (((t + ph * 2.3) % PLANT_CYCLE) + PLANT_CYCLE) % PLANT_CYCLE;
  return c < 6 ? { stage: 'pour', pouring: c > 0.8 && c < 5.4, k: c / 6 } : { stage: 'look', pouring: false, k: (c - 6) / (PLANT_CYCLE - 6) };
}

/** On the phone: scrolling, and now and then something on it is funny (a chuckle) — once in this many seconds. */
export const PHONE_CYCLE = 9;
/** Reading on the sofa: a page turned every this many seconds (the turn takes the last 1.2 s of it). */
export const READ_CYCLE = 7;

export interface BreakPlace {
  x: number;
  z: number;
  rot: number;
  sit: boolean;
  act: BreakAct;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Who is at which place of the break room now. `who`: the people on a break (in a stable order); `places`: the room's
 * places. Each person's turn changes every `BREAK_TURN_MS` (offset per person, so they do not all move at once); in
 * each turn they want the places in an order of their own, and take the first free one — except whoever went there to
 * do something they chose (`wants`: the `go` tool's "darts", "coffee"…), who gets a place for that first. The two places to talk are
 * taken together by two people or not at all — nobody talks to the air. Returns place index per person (or -1).
 */
export function breakPlan(who: string[], places: BreakPlace[], now: number, talking: string[] = [], wants: Map<string, BreakAct> = new Map()): Map<string, number> {
  const out = new Map<string, number>();
  const taken = new Set<number>();
  const chat = places.map((p, i) => (p.act === 'chat' ? i : -1)).filter((i) => i >= 0);
  // Two who are really talking in the office chat (docs/OFFICE-CHAT.md) stand at the places to talk, whatever the clock says.
  const really = talking.filter((id) => who.includes(id)).sort();
  if (really.length >= 2 && chat.length === 2) {
    out.set(really[0]!, chat[0]!);
    out.set(really[1]!, chat[1]!);
    taken.add(chat[0]!);
    taken.add(chat[1]!);
  }
  // Two of them talk when at least two are there and it is their turn to, by the clock: a talk lasts a turn too.
  const turn = Math.floor(now / BREAK_TURN_MS);
  // (Not those who came for something of their own: they do that.)
  const free = who.filter((id) => !wants.has(id));
  if (!taken.size && free.length >= 2 && chat.length === 2) {
    const ranked = [...free].sort((a, b) => ((hash(a) + turn * 977) % 1009) - ((hash(b) + turn * 977) % 1009));
    // (Not in every turn: about two turns of three.)
    if ((hash(ranked[0]!) + turn) % 3 !== 0) {
      out.set(ranked[0]!, chat[0]!);
      out.set(ranked[1]!, chat[1]!);
      taken.add(chat[0]!);
      taken.add(chat[1]!);
    }
  }
  // Who went there for something of their own choosing (a game of darts, a coffee) gets a place for that first.
  for (const id of who) {
    const want = wants.get(id);
    if (out.has(id) || !want) continue;
    const i = places.findIndex((p, k) => p.act === want && !taken.has(k));
    if (i < 0) continue;
    taken.add(i);
    out.set(id, i);
  }
  for (const id of who) {
    if (out.has(id)) continue;
    const h = hash(id);
    const mine = Math.floor((now + (h % BREAK_TURN_MS)) / BREAK_TURN_MS);
    const order = places
      .map((p, i) => ({ i, k: (hash(`${id}:${mine}:${i}`) % 1000) + (p.act === 'chat' ? 5000 : 0) }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.i);
    const pick = order.find((i) => !taken.has(i) && places[i]!.act !== 'chat');
    if (pick === undefined) {
      out.set(id, -1);
      continue;
    }
    taken.add(pick);
    out.set(id, pick);
  }
  return out;
}

/** A few words people say over a cup — drawn over the head of whoever is talking. */
export const CHAT_WORDS = ['…', '😄', '☕', '👍', 'haha', '🤔', '🙂', 'nice!', '😂', 'right?', '🍕', '💡'];
