/** The "until" the office gives a permission an owner switched on for good (packages/orchestration/src/release.ts, ALWAYS). */
export const ALWAYS = '9999-12-31T23:59:59.000Z';

/** A permission as its switch shows it: on or off, and — for one given for a while elsewhere (a question, a word) — until when. */
export function permissionState(until: string | null): { on: boolean; until: string | null } {
  if (!until) return { on: false, until: null };
  return { on: true, until: until === ALWAYS ? null : until };
}
