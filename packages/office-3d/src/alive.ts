import type { EmotePose } from './character/motion.ts';

/**
 * Small things that make employees look like living people rather than pieces moved about (the owner, 2026-12-13:
 * "work on the movement, on how they interact with each other and with us, so they look more like real living beings").
 * Pure rules here; People.tsx plays them.
 */

/** Each person walks at their own pace: some a little quicker, some a little slower (±10 %), always the same for them. */
export function walkPace(seed: number): number {
  return 0.9 + (seed % 21) / 100;
}

/** Within this many metres of the boss, someone standing away from their desk looks at them. */
export const NOTICE_REACH = 3.2;
/** Within this many metres, someone at their desk glances up as the boss goes by. */
export const GLANCE_REACH = 1.8;
/** Coming this close, someone away from their desk greets the boss — once, then not again for a while. */
export const GREET_REACH = 2.6;
export const GREET_REST_MS = 3 * 60_000;

/** Whether to greet the boss now: they have just come near, and were not greeted lately. */
export function greetNow(distance: number, wasNear: boolean, lastGreetAt: number, now: number): boolean {
  return distance <= GREET_REACH && !wasNear && now - lastGreetAt > GREET_REST_MS;
}

/**
 * A gesture that goes with something said out loud, or none: a question shrugs, glad words get a thumbs up or a
 * cheer, pointing at "this/there", and mostly nothing — people do not gesture at every sentence. `seed` varies it.
 */
export function gestureFor(text: string, seed: number): EmotePose | null {
  const t = text.toLowerCase();
  if (/\b(bravo|super|odlično|odlicno|great|awesome|done|gotovo|uspelo|yes!|hura|hooray)\b/.test(t)) return seed % 3 === 0 ? 'cheer' : 'thumbsUp';
  if (/\?\s*$/.test(t)) return seed % 2 === 0 ? 'shrug' : null;
  if (/\b(hi|hello|hey|zdravo|ćao|cao|hej|bye|vidimo se|see you)\b/.test(t)) return 'wave';
  if (/\b(this|that|there|ovde|tamo|ovo|ono|look|vidi|pogledaj)\b/.test(t)) return seed % 2 === 0 ? 'point' : null;
  if (/\b(sorry|izvini|ne znam|don't know|dunno|nisam siguran|not sure)\b/.test(t)) return 'shrug';
  // Beyond the wheel: a laugh at one's own joke, a hand to the chin over "hmm"…
  const r = reactionTo(t, seed);
  return r && r !== 'nod' && r !== 'headShake' ? (seed % 2 === 0 ? r : null) : null;
}

/** How long a break's visit to a colleague's desk lasts at most: a new choice every this long. */
export const VISIT_TURN_MS = 45_000;

/**
 * On a break, now and then (one turn in four), over to a colleague who is at their desk for a word, instead of the
 * break room; the same colleague for the whole turn. Null: not this turn, or nobody to go to.
 */
export function visitWhom(id: string, colleagues: string[], now: number): string | null {
  if (!colleagues.length) return null;
  const turn = Math.floor(now / VISIT_TURN_MS);
  const h = seedOf(`${id}:${turn}`);
  if (h % 4 !== 0) return null;
  return [...colleagues].sort()[(h >> 3) % colleagues.length]!;
}

/** Closer than this to somebody ahead, a walker steps aside. */
export const PASS_REACH = 1.1;

/**
 * How far aside to step, walking at `me` (heading `rot`), for the others about: away from whoever is ahead and close,
 * the more the closer (at most 0.45 m). Along (cos rot, -sin rot), the way it is drawn.
 */
export function sidestep(me: { x: number; z: number; rot: number }, others: Map<string, { x: number; z: number }>, selfId: string): number {
  const fx = Math.sin(me.rot);
  const fz = Math.cos(me.rot);
  let push = 0;
  for (const [id, q] of others) {
    if (id === selfId) continue;
    const dx = q.x - me.x;
    const dz = q.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.01 || d > PASS_REACH) continue;
    if ((dx * fx + dz * fz) / d < 0.2) continue;
    // Which side of my way they are on, along (cos rot, -sin rot): step the other way.
    const lateral = dx * Math.cos(me.rot) - dz * Math.sin(me.rot);
    push += (lateral > 0 ? -1 : 1) * (1 - d / PASS_REACH);
  }
  return Math.max(-0.45, Math.min(0.45, push * 0.45));
}

function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Within this many metres of somebody who makes a gesture (the wheel), those standing about answer it. */
export const ANSWER_REACH = 4.5;

/**
 * How someone standing near answers a person's gesture: a wave with a wave, a dance with a dance, a cheer with a clap
 * or a cheer, a bow with a bow… and now and then not at all (one in four). `seed` varies it from one to the next.
 */
export function answerTo(gesture: string, seed: number): EmotePose | null {
  if (seed % 4 === 3) return null;
  switch (gesture) {
    case 'wave':
      return 'wave';
    case 'dance':
      return 'dance';
    case 'cheer':
      return seed % 2 ? 'clap' : 'cheer';
    case 'clap':
      return seed % 2 ? 'clap' : 'thumbsUp';
    case 'bow':
      return 'bow';
    case 'thumbsUp':
      return 'thumbsUp';
    case 'shrug':
      return 'shrug';
    case 'point':
      return seed % 2 ? 'shrug' : null;
    default:
      return null;
  }
}

/** How a listener takes what the other just said: glad news → a clap or a thumbs up, a question → a shrug now and then, mostly nothing. */
export function listenerTakes(text: string, seed: number): EmotePose | null {
  const g = gestureFor(text, seed);
  if (g === 'cheer' || g === 'thumbsUp') return seed % 2 ? 'clap' : 'thumbsUp';
  if (g === 'wave') return 'wave';
  if (g === 'shrug') return seed % 3 === 0 ? 'shrug' : null;
  // A joke is laughed at, agreement nodded to, bad news met with a shake of the head or a facepalm.
  const r = reactionTo(text, seed);
  if (r && r !== 'think') return r;
  return seed % 5 === 0 ? 'thumbsUp' : null;
}

/** The hi-fi plays and they are standing about on a break: now and then (one 40-second turn in three, each their own) a little dance. */
export const DANCE_TURN_MS = 40_000;
export function dancesNow(seed: number, now: number): boolean {
  return seedOf(`${seed}:${Math.floor(now / DANCE_TURN_MS)}`) % 3 === 0;
}

/** What a person is about at the moment, for the small things they do without thinking (`fidgetFor`). */
export interface FidgetState {
  /** Seated (at the desk, on the sofa, in a meeting). */
  sitting: boolean;
  /** At work: their session is doing something. */
  working: boolean;
  /** Waiting on somebody (an answer, a permission). */
  waiting: boolean;
  /** Busy with something in the break room (coffee, darts…): the hands are not free. */
  busy: boolean;
  /** Their style's expressiveness (0…1, `personalityOf`): absent, the middle. */
  expressiveness?: number;
}

/** A new chance for a small unthinking gesture comes every this long, at a moment of each person's own. */
export const FIDGET_TURN_MS = 20_000;

/**
 * The small things people do without thinking, now and then — the body's own life between decisions: someone waiting
 * looks at the watch, someone at work puts a hand to the chin over a hard bit or stretches, someone standing about
 * nods along or thinks. (Never tiredness: they always work at full — the owner, 2026-12-16.) One chance every
 * `FIDGET_TURN_MS` (each person's turns fall at their own moments), and mostly nothing. Null: not this turn. The same
 * in every window (only the clock and who they are decide it).
 */
export function fidgetFor(id: string, now: number, s: FidgetState): { name: EmotePose; turn: number } | null {
  if (s.busy) return null;
  const off = seedOf(`${id}:fidget`) % FIDGET_TURN_MS;
  const turn = Math.floor((now + off) / FIDGET_TURN_MS);
  const h = seedOf(`${id}:${turn}`);
  const roll = (h % 1000) / 1000;
  const pick = <T>(list: T[]): T => list[(h >>> 11) % list.length]!;
  let chance: number;
  let from: EmotePose[];
  if (s.waiting) {
    chance = 0.4;
    from = ['checkWatch', 'checkWatch', 'think', 'stretch'];
  } else if (s.working) {
    // At work: mostly just working; a hand to the chin over a hard bit, a stretch now and then.
    chance = 0.1;
    from = ['think', 'think', 'stretch', 'nod'];
  } else {
    chance = 0.16;
    from = s.sitting ? ['stretch', 'think', 'nod'] : ['checkWatch', 'stretch', 'think', 'nod'];
  }
  // (Their style, docs/ALIVE-V2.md "Personality": an expressive one does a little more, a reserved one less.)
  return roll < chance * (0.6 + 0.8 * (s.expressiveness ?? 0.5)) ? { name: pick(from), turn } : null;
}

/** A word that goes with how someone reacts to what is said near them, beyond the gestures of the wheel: a laugh at a joke, a nod at agreement. */
export function reactionTo(text: string, seed: number): EmotePose | null {
  const t = text.toLowerCase();
  if (/(haha|hehe|😂|🤣|😄|lol|smešno|smesno|funny|joke|vic)/.test(t)) return seed % 3 === 0 ? 'nod' : 'laugh';
  if (/\b(da|yes|yeah|tačno|tacno|right|exactly|slažem|slazem|agree|ok|okej|sure)\b/.test(t)) return seed % 2 ? 'nod' : null;
  if (/\b(ne|no|nope|nikako|wrong|pogrešno|pogresno)\b/.test(t)) return seed % 2 ? 'headShake' : null;
  if (/\b(ugh|uf|joj|bug|broken|pao|failed|ne radi|doesn't work|again)\b/.test(t)) return seed % 2 ? 'facepalm' : 'headShake';
  if (/\b(hmm|hm|maybe|možda|mozda|think|mislim|razmisli)\b/.test(t)) return 'think';
  return null;
}
