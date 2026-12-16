import type { Task } from '@orchestrator/contracts';

export interface WorkOutcome {
  id: string;
  outcome: 'passed' | 'done' | 'failed' | 'blocked';
  at: number;
}

/**
 * What just came of an employee's work (the last two minutes), for its body to answer (`character/reactions.ts`): its
 * most recently changed task done, its check passed or failed, or stuck.
 */
export function workOutcomeOf(tasks: Array<Pick<Task, 'id' | 'status' | 'updatedAt'> & { evidence?: { verification?: { passed?: boolean | null } | null } | null }>, now: number): WorkOutcome | null {
  const t = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!t) return null;
  const at = Date.parse(t.updatedAt);
  if (!(now - at < 120_000)) return null;
  const passed = t.evidence?.verification?.passed;
  const outcome = t.status === 'DONE' ? 'done' : t.status === 'BLOCKED' ? 'blocked' : passed === true ? 'passed' : passed === false ? 'failed' : null;
  return outcome ? { id: `${t.id}:${outcome}`, outcome, at } : null;
}
