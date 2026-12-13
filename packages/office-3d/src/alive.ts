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
  return null;
}
