/**
 * How the body answers what happens to the work (Alive v2, the plan's reactions layer; docs/ALIVE-V2.md "Reactions"):
 * an employee whose check has just passed gives a thumbs up, one whose task is done throws up their arms or claps, one
 * whose check failed puts a hand to their face, one who got stuck puts a hand to their chin. A colleague standing or
 * sitting near somebody whose work just came good claps or gives a thumbs up now and then; nobody near a failure
 * makes a show of it. Expressive people do more, reserved ones less. Pure and deterministic (the same in every window).
 */
import type { EmotePose } from './motion.ts';

export type WorkOutcome = 'passed' | 'done' | 'failed' | 'blocked';

/** A reaction is played only while the outcome is this fresh (ms). */
export const FRESH_MS = 20_000;
/** A colleague notices from this far (m). */
export const WITNESS_REACH = 4;

function unit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

/** One's own reaction to one's own work (`key`: the outcome's id, for a choice that is the same everywhere). */
export function workReaction(outcome: WorkOutcome, expressiveness: number, sitting: boolean, key: string): EmotePose | null {
  const k = unit(key);
  switch (outcome) {
    case 'done':
      return !sitting && k < 0.35 + 0.5 * expressiveness ? 'cheer' : k < 0.6 + 0.4 * expressiveness ? 'clap' : 'nod';
    case 'passed':
      return k < 0.5 + 0.4 * expressiveness ? 'thumbsUp' : 'nod';
    case 'failed':
      return k < 0.4 + 0.4 * expressiveness ? 'facepalm' : 'headShake';
    case 'blocked':
      return 'think';
  }
}

/** A colleague near somebody whose work came out: good news gets a clap or a thumbs up now and then; bad news nothing. */
export function witnessReaction(outcome: WorkOutcome, expressiveness: number, distance: number, key: string): EmotePose | null {
  if ((outcome !== 'done' && outcome !== 'passed') || distance > WITNESS_REACH) return null;
  const k = unit(key);
  if (k > 0.25 + 0.45 * expressiveness) return null;
  return outcome === 'done' && k < 0.2 ? 'clap' : 'thumbsUp';
}
