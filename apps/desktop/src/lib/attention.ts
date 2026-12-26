import type { Me, Notification, NotificationKind, Question } from '@orchestrator/contracts';
import { forOthers } from './mine.ts';

/** Notification kinds that mean someone is stuck until a person acts — and what an employee wrote to this person (`message`). */
export const NEEDS_KINDS = new Set<NotificationKind>(['blocked', 'review', 'merge_conflict', 'session_lost', 'host_disconnected', 'host_resources', 'security', 'message', 'task_assigned']);

/** Waits for a person: one of the kinds above, or what they allowed and was not run after all (not to be skimmed past in the news). */
export const needsPerson = (n: Notification) => !n.resolvedAt && (NEEDS_KINDS.has(n.kind) || !!n.notRun);

/**
 * What needs you: open questions and approvals, and unresolved notifications of the kinds above.
 * One definition for the whole window — the number on the Inbox button, the Inbox's own heading and
 * its first tab all say the same thing.
 */
export function needsYou(questions: Record<string, Question>, notifications: Record<string, Notification>, mine?: (x: Question | Notification) => boolean, me: Me | null = null): { questions: Question[]; stuck: Notification[]; count: number } {
  // `mine`: only what waits for this person (the Inbox on "Mine"); absent: the whole office's. What the office gave to
  // other people (the ones who work with its employee) does not wait for this one, whichever.
  const keep = (x: Question | Notification) => (mine ? mine(x) : true) && !forOthers(me, x);
  const open = Object.values(questions)
    // (One waiting for a project manager's answer first is not the boss's yet.)
    .filter((q) => q.status === 'open' && !q.managerId && keep(q))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const stuck = Object.values(notifications)
    .filter((n) => needsPerson(n) && keep(n))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return { questions: open, stuck, count: open.length + stuck.length };
}
