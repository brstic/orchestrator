/**
 * Alive v2 — what matters to an employee now (docs/ALIVE-V2.md; the owner's plan §6). Every reason to do something
 * social is a candidate with points; silence is always a candidate too (`SILENCE`), and nothing that does not beat it
 * is done. Pure and stable: the same candidates give the same choice whatever order they came in — the order of the
 * office's list of employees never decides.
 */

export type ReasonKind = 'promise' | 'news' | 'question' | 'topic' | 'pause';

/** Starting weights (the plan's table; to be tuned on recorded scenarios). */
export const POINTS: Record<ReasonKind, number> = { promise: 80, news: 60, question: 60, topic: 40, pause: 15 };
/** Staying quiet is always possible and worth this much. */
export const SILENCE = 20;
/** The same pair talked lately about the same thing. */
export const RECENT_PAIR = -35;
/** Up to this much for having waited long since the last chance (reached after `WAIT_FULL_MS`). */
export const WAIT_MAX = 12;
export const WAIT_FULL_MS = 30 * 60_000;
/** At most this many candidates are weighed per employee. */
export const PER_ACTOR = 3;
/** Something under way is changed for a new social reason only if that is this much better. */
export const SWITCH_MARGIN = 15;

export interface Candidate {
  actorId: string;
  targetId: string;
  kind: ReasonKind;
  /** What it is about (a task's id…): with the target, what makes it the same thing again. */
  causeId: string;
  /** The fact to say, made by the office from real state. */
  line: string;
  /** Since the actor's last chance to do something social (ms). */
  waitedMs: number;
  /** The two talked about this lately. */
  pairRecent: boolean;
  /** -5…+5 from the actor's style and the two's history together (0 until profiles come). */
  style?: number;
}

export function score(c: Candidate): number {
  const wait = Math.min(WAIT_MAX, (Math.max(0, c.waitedMs) / WAIT_FULL_MS) * WAIT_MAX);
  return POINTS[c.kind] + wait + (c.pairRecent ? RECENT_PAIR : 0) + Math.max(-5, Math.min(5, c.style ?? 0));
}

/** The same two, whoever goes to whom: A going to B and B going to A make one meeting. */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * The visits to start, best first: per employee its best of up to `PER_ACTOR` candidates if it beats silence; then one
 * per pair (whoever has the stronger reason goes); nobody in two. Ties: whoever waited longest, then the ids.
 */
export function choose(cands: Candidate[]): Array<Candidate & { score: number }> {
  const byActor = new Map<string, Array<Candidate & { score: number }>>();
  for (const c of cands) {
    if (c.actorId === c.targetId) continue;
    const list = byActor.get(c.actorId) ?? [];
    list.push({ ...c, score: score(c) });
    byActor.set(c.actorId, list);
  }
  const order = (a: Candidate & { score: number }, b: Candidate & { score: number }) =>
    b.score - a.score || b.waitedMs - a.waitedMs || a.actorId.localeCompare(b.actorId) || a.targetId.localeCompare(b.targetId) || a.causeId.localeCompare(b.causeId);
  const best: Array<Candidate & { score: number }> = [];
  for (const list of byActor.values()) {
    const top = list.sort(order).slice(0, PER_ACTOR)[0];
    if (top && top.score > SILENCE) best.push(top);
  }
  const busy = new Set<string>();
  const out: Array<Candidate & { score: number }> = [];
  for (const c of best.sort(order)) {
    if (busy.has(c.actorId) || busy.has(c.targetId)) continue;
    busy.add(c.actorId);
    busy.add(c.targetId);
    out.push(c);
  }
  return out;
}
