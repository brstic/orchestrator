/**
 * Alive v2 — promises with a condition (docs/ALIVE-V2.md, "Promises"; the owner's plan §5). An employee tells a
 * colleague *"I'll let you know when the test passes"* (`promise_to_tell`); the office keeps that, watches the task, and
 * when the condition is met the promise becomes the strongest reason to walk over (`attention.ts`, `promise`). Said
 * once; a promise nobody could keep runs out. Pure: no clock of its own, no store — the director keeps them.
 *
 * open → ready (the condition is met) → queued (a visit is under way for it) → delivered (said). A visit that is
 * cancelled puts it back to ready. open/ready/queued run out (`expired`); a task that is gone cancels it.
 */

export type Condition = 'task_closed' | 'check_passed';
export type CommitmentStatus = 'open' | 'ready' | 'queued' | 'delivered' | 'expired' | 'cancelled';

export interface Commitment {
  id: string;
  /** Who promised (and walks over), and to whom. */
  ownerId: string;
  toId: string;
  taskId: string;
  condition: Condition;
  status: CommitmentStatus;
  createdAt: number;
  /** When the condition was met, and what came of it (said in the line). */
  readyAt?: number;
  outcome?: 'done' | 'passed' | 'cancelled';
  /** The intent carrying it while queued. */
  intentId?: string;
}

/** What of a task a promise needs to know. */
export interface TaskFacts {
  status: string;
  /** The task's own check passed (`Task.verification.passed`). */
  checkPassed: boolean;
  /** Closed without being done (`Task.cancelled`). */
  cancelled?: boolean;
}

/** An open promise is kept this long; a met one waits this long to be said. */
export const OPEN_MS = 48 * 3600_000;
export const READY_MS = 6 * 3600_000;
/** At most this many open promises per employee. */
export const MAX_OPEN = 5;

export const isLive = (c: Commitment): boolean => c.status === 'open' || c.status === 'ready' || c.status === 'queued';

/** The promise after looking at its task (`null`: the task is gone) at `now`. Unchanged (the same object) when nothing happened. */
export function watch(c: Commitment, task: TaskFacts | null, now: number): Commitment {
  if (!isLive(c)) return c;
  if (!task) return { ...c, status: 'cancelled' };
  if (c.status === 'open') {
    if (now - c.createdAt > OPEN_MS) return { ...c, status: 'expired' };
    // Cancelled: it will not happen, and that is what the colleague who waits for it needs to hear.
    if (task.status === 'DONE' && task.cancelled) return { ...c, status: 'ready', readyAt: now, outcome: 'cancelled' };
    const done = task.status === 'DONE';
    if (c.condition === 'task_closed' && done) return { ...c, status: 'ready', readyAt: now, outcome: 'done' };
    // A finished task has passed its checks; a check that passed while it is still in review counts too.
    if (c.condition === 'check_passed' && (task.checkPassed || done)) return { ...c, status: 'ready', readyAt: now, outcome: 'passed' };
    return c;
  }
  if (c.status === 'ready' && now - (c.readyAt ?? now) > READY_MS) return { ...c, status: 'expired' };
  return c;
}

/** A visit for it began / was cancelled / said it. */
export const queued = (c: Commitment, intentId: string): Commitment => (c.status === 'ready' ? { ...c, status: 'queued', intentId } : c);
export const requeue = (c: Commitment): Commitment => (c.status === 'queued' ? { ...c, status: 'ready', intentId: undefined } : c);
export const delivered = (c: Commitment): Commitment => (c.status === 'queued' || c.status === 'ready' ? { ...c, status: 'delivered' } : c);

/** What the promiser says when it gets there. */
export function promiseLine(toName: string, title: string, outcome: 'done' | 'passed' | 'cancelled'): string {
  const first = toName.split(' ')[0] ?? toName;
  const t = title.length > 80 ? `${title.slice(0, 79)}…` : title;
  if (outcome === 'cancelled') return `${first}, as promised: "${t}" was cancelled, so it will not be done.`;
  return outcome === 'passed' ? `${first}, as promised: "${t}" passed its check.` : `${first}, as promised: "${t}" is done.`;
}
