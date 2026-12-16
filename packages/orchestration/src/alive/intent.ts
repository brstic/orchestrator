/**
 * Alive v2 — what an employee means to do, from the decision to the end of it (docs/ALIVE-V2.md, the owner's plan
 * "Alive Engine v2", §5 and §7). Pure: a transition function and nothing else — no model, no database, no clock of its
 * own (every event carries `now`), so the same events give the same story in every test and after a restart.
 *
 * A visit goes proposed → reserved (both are free, the place beside the desk is the actor's) → walking (a window was
 * given the lease to say when the actor is there) → arrived (that window said so, for this revision) → speaking → done.
 * Anything that makes either of them unavailable — work, a meeting, a person leaving, Stop — defers it (it is kept,
 * and taken up again when both are free) or, past a few tries or a lost right, cancels it. Every change of phase is a
 * new `revision`: whatever was meant for an older one (a late `arrived` from a window that is gone) does nothing.
 */

export type Phase = 'proposed' | 'reserved' | 'walking' | 'arrived' | 'speaking' | 'deferred' | 'done' | 'cancelled';

export interface Intent {
  id: string;
  actorId: string;
  targetId: string;
  /** What it is about: the event that gave the reason (a task's id, a result's id). */
  causeId: string;
  /** The one fact it means to say, made by the office from real state (never by the model in this version). */
  line: string;
  phase: Phase;
  revision: number;
  createdAt: number;
  /** When the current phase runs out (then `tick` moves it on). */
  expiresAt: number;
  /** Deferred: not to be taken up again before this. */
  resumeAfter?: number;
  /** Walking: the window that says when the actor is there, and the lease it holds. */
  leaseId?: string;
  holder?: string;
  /** How many times it was deferred. */
  deferrals: number;
  /** Why it was deferred or cancelled last (for the log and the one line an owner may see). */
  reason?: string;
  /** Proposed: the actor's own model is being asked whether to go (`choose_alive_action`). */
  asked?: boolean;
  /** The line is the actor's own words (it chose to go), not the office's sentence. */
  ownWords?: boolean;
}

export type IntentEvent =
  /** Both sides were checked: free (ok) or not. */
  | { kind: 'reserve'; now: number; ok: boolean; reason?: string }
  /** A window was given the lease to report arrival: the actor sets off. */
  | { kind: 'lease'; now: number; leaseId: string; holder: string }
  /** A window says the actor is there. Counts only for the current revision and lease. */
  | { kind: 'arrived'; now: number; revision: number; leaseId: string }
  /** The office checked again at arrival and the line is said; the speaker stays this long (reading time). */
  | { kind: 'speak'; now: number; holdMs?: number }
  | { kind: 'spoken'; now: number }
  /** Either of them is no longer free (work, a meeting, Stop, nobody watching…). */
  | { kind: 'busy'; now: number; reason: string }
  /** Both are free again after a deferral. */
  | { kind: 'resume'; now: number }
  /** A right is gone (archived, another member's room, the switch off): it ends. */
  | { kind: 'revoked'; now: number; reason: string }
  /** The actor's own model is asked whether to go; it answers go (with its own words), later, or skip. */
  | { kind: 'ask'; now: number }
  | { kind: 'chosen'; now: number; choice: 'go'; line: string }
  | { kind: 'chosen'; now: number; choice: 'later' | 'skip' }
  /** Time passes: phases that ran out move on. */
  | { kind: 'tick'; now: number };

/** How long each phase may last before it is given up on (ms). */
export const RESERVE_MS = 20_000;
/** How long the actor's model has to decide. */
export const ASK_MS = 120_000;
export const ARRIVE_MS = 30_000;
export const SPEAK_MS = 15_000;
/** A deferred visit is taken up again no sooner than this, and is kept at most this long. */
export const DEFER_MS = 60_000;
export const KEEP_MS = 45 * 60_000;
/** After this many deferrals it is given up. */
export const MAX_DEFERRALS = 4;

export const ACTIVE: ReadonlySet<Phase> = new Set<Phase>(['proposed', 'reserved', 'walking', 'arrived', 'speaking']);
export const isOver = (i: Intent): boolean => i.phase === 'done' || i.phase === 'cancelled';

export function propose(o: { id: string; actorId: string; targetId: string; causeId: string; line: string; now: number }): Intent {
  return { id: o.id, actorId: o.actorId, targetId: o.targetId, causeId: o.causeId, line: o.line, phase: 'proposed', revision: 1, createdAt: o.now, expiresAt: o.now + RESERVE_MS, deferrals: 0 };
}

const to = (i: Intent, phase: Phase, now: number, extra: Partial<Intent> = {}): Intent => {
  const { leaseId: _l, holder: _h, ...rest } = i;
  // (A lease belongs to one walk: any other phase drops it.)
  const keep = phase === 'walking' || phase === 'arrived' || phase === 'speaking' ? { leaseId: i.leaseId, holder: i.holder } : {};
  return { ...rest, ...keep, phase, revision: i.revision + 1, expiresAt: now, ...extra };
};

function defer(i: Intent, now: number, reason: string): Intent {
  if (i.deferrals + 1 > MAX_DEFERRALS) return to(i, 'cancelled', now, { reason: `${reason} (given up after ${MAX_DEFERRALS} tries)` });
  // Kept only so long from when it was meant: past that, putting it off ends it.
  if (now > i.createdAt + KEEP_MS) return to(i, 'cancelled', now, { reason: `${reason} (kept too long)` });
  return to(i, 'deferred', now, { deferrals: i.deferrals + 1, resumeAfter: now + DEFER_MS, expiresAt: i.createdAt + KEEP_MS, reason });
}

/** The intent after `ev`. Unchanged (the same object) when the event does not apply. */
export function step(i: Intent, ev: IntentEvent): Intent {
  if (isOver(i)) return i;
  const now = ev.now;
  switch (ev.kind) {
    case 'revoked':
      return to(i, i.phase === 'speaking' ? 'done' : 'cancelled', now, { reason: ev.reason });
    case 'busy':
      // Once said, it is said: an interruption while speaking ends it (never said a second time).
      if (i.phase === 'speaking') return to(i, 'done', now);
      return ACTIVE.has(i.phase) ? defer(i, now, ev.reason) : i;
    case 'ask':
      return i.phase === 'proposed' && !i.asked ? to(i, 'proposed', now, { asked: true, expiresAt: now + ASK_MS }) : i;
    case 'chosen':
      if (i.phase !== 'proposed' || !i.asked) return i;
      if (ev.choice === 'skip') return to(i, 'cancelled', now, { asked: false, reason: 'chose not to' });
      if (ev.choice === 'later') return defer({ ...i, asked: false }, now, 'chose to wait');
      return ev.choice === 'go' ? to(i, 'proposed', now, { asked: false, line: ev.line, ownWords: true, expiresAt: now + RESERVE_MS }) : i;
    case 'reserve':
      if (i.phase !== 'proposed' || i.asked) return i;
      return ev.ok ? to(i, 'reserved', now, { expiresAt: now + RESERVE_MS }) : defer(i, now, ev.reason ?? 'not free');
    case 'lease':
      return i.phase === 'reserved' ? to(i, 'walking', now, { expiresAt: now + ARRIVE_MS, leaseId: ev.leaseId, holder: ev.holder }) : i;
    case 'arrived':
      if (i.phase !== 'walking' || ev.revision !== i.revision || ev.leaseId !== i.leaseId || now > i.expiresAt) return i;
      return to(i, 'arrived', now, { expiresAt: now + SPEAK_MS });
    case 'speak':
      return i.phase === 'arrived' ? to(i, 'speaking', now, { expiresAt: now + (ev.holdMs ?? SPEAK_MS) }) : i;
    case 'spoken':
      return i.phase === 'speaking' ? to(i, 'done', now) : i;
    case 'resume':
      if (i.phase !== 'deferred' || now < (i.resumeAfter ?? 0)) return i;
      return to(i, 'reserved', now, { expiresAt: now + RESERVE_MS, resumeAfter: undefined });
    case 'tick': {
      if (now <= i.expiresAt) return i;
      if (i.phase === 'deferred') return to(i, 'cancelled', now, { reason: 'kept too long' });
      if (i.phase === 'walking') return defer(i, now, 'no window saw them arrive');
      if (i.phase === 'proposed' && i.asked) return defer({ ...i, asked: false }, now, 'did not decide in time');
      if (i.phase === 'proposed' || i.phase === 'reserved') return defer(i, now, 'did not set off in time');
      // Arrived or speaking and nothing more came: it is over (the line was said, or the moment passed).
      return to(i, i.phase === 'speaking' ? 'done' : 'cancelled', now, { reason: i.phase === 'speaking' ? undefined : 'the moment passed' });
    }
  }
}
