import type { Task } from '@orchestrator/contracts';

/**
 * Many tasks at once in the Tasks window (docs/TASKS.md, "Many at once"): what each act may be done to, and doing it to
 * one after the other. The office decides every task by itself, as if each had been opened: one that is refused stops
 * nobody else's, and is said with the office's own reason.
 */
export type BulkAct = 'approve' | 'back' | 'unblock' | 'release' | 'priority' | 'assign' | 'delete';

const working = (t: Task) => t.status === 'IN_PROGRESS' && !t.personId;

const FITS: Record<BulkAct, (t: Task) => boolean> = {
  approve: (t) => t.status === 'REVIEW' && t.kind !== 'review',
  back: (t) => t.status === 'REVIEW' && t.kind !== 'review',
  // (A task that waits for its parts goes on by itself when they are finished.)
  unblock: (t) => t.status === 'BLOCKED' && t.waitingFor?.kind !== 'parts',
  release: (t) => t.status === 'BACKLOG' && !t.released,
  priority: (t) => t.status !== 'DONE' && t.kind !== 'review',
  // (Whoever is in the middle of one keeps it, as on the ticket itself.)
  assign: (t) => t.status !== 'DONE' && t.kind !== 'review' && !working(t),
  delete: () => true,
};

export const fits = (act: BulkAct, tasks: readonly Task[]): Task[] => tasks.filter(FITS[act]);

/** The request that does it to one task. A task somebody is working on is stopped first: they are told to leave it. */
export function requestOf(act: BulkAct, task: Task, body: Record<string, unknown> = {}): ['POST' | 'PATCH' | 'DELETE', string, Record<string, unknown>?] {
  const at = `/tasks/${task.id}`;
  switch (act) {
    case 'approve':
      return ['POST', `${at}/review`, { verdict: 'approve', comments: '' }];
    case 'back':
      return ['POST', `${at}/send-back`, body];
    case 'unblock':
      return ['POST', `${at}/unblock`, body];
    case 'release':
      return ['POST', '/tasks/release', { ids: [task.id] }];
    case 'priority':
    case 'assign':
      return ['PATCH', at, body];
    case 'delete':
      return working(task) ? ['POST', `${at}/stop`, { then: 'delete' }] : ['DELETE', at];
  }
}

export interface Refused {
  id: string;
  key: string;
  why: string;
}

/** How many go at once: a few for what only changes the board; a verdict may merge, so those go one after the other. */
export const atOnce = (act: BulkAct): number => (act === 'approve' || act === 'back' || act === 'unblock' ? 1 : 4);

/** Each in the order given, `width` at a time. `gone`: this failure only says that what was wanted is so already. */
export async function eachOf(tasks: readonly Task[], run: (t: Task) => Promise<unknown>, step?: (done: number) => void, gone?: (e: unknown) => boolean, width = 1): Promise<{ done: string[]; refused: Refused[] }> {
  const said: Array<Refused | null> = [];
  let next = 0;
  let ended = 0;
  const one = async () => {
    while (next < tasks.length) {
      const i = next++;
      const t = tasks[i]!;
      try {
        await run(t);
        said[i] = null;
      } catch (e) {
        said[i] = gone?.(e) ? null : { id: t.id, key: t.key, why: e instanceof Error ? e.message : String(e) };
      }
      step?.(++ended);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, tasks.length) }, one));
  return { done: tasks.filter((_, i) => !said[i]).map((t) => t.id), refused: said.filter((r) => r !== null) };
}

/** Shift held: everything between the last one ticked and this one, in the order it is shown. */
export function between(order: readonly string[], from: string | null, to: string): string[] {
  const a = from ? order.indexOf(from) : -1;
  const b = order.indexOf(to);
  return a < 0 || b < 0 ? [to] : order.slice(Math.min(a, b), Math.max(a, b) + 1);
}
