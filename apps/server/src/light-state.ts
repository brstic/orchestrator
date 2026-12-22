import type { FullState, Task } from '@orchestrator/contracts';

/**
 * What a window is sent of the finished tasks when it comes in. The board keeps every task there ever was, and each with
 * its whole conversation and record: on a busy office that is 36 of the 40 MB a window was sent — at every opening,
 * reload and reconnect, by one process that does nothing else meanwhile (2026-12-22). A finished task goes as the lists
 * and figures need it; its ticket reads the rest when somebody opens it (`GET /tasks/:id`). Work that is not finished
 * goes whole, and so does every change afterwards.
 */
const SHORT = 240;
const cut = (s: string): string => (s.length > SHORT ? `${s.slice(0, SHORT)}…` : s);

/** What the figures read of a task's history (`check-health.ts`): when it was handed in and who approved it. */
const COUNTED = /waiting for review|Verified|^Review approved by /i;

export function lightTask(t: Task): Task {
  if (t.status !== 'DONE') return t;
  const { comments, baseDirty: _dirty, touched: _touched, ownCommits: _own, ...rest } = t;
  const ev = t.evidence;
  return {
    ...rest,
    light: true,
    ...(comments?.length ? { commentCount: comments.length } : {}),
    ...(t.attachments ? { attachments: t.attachments.map(({ paths: _paths, ...a }) => a) } : {}),
    ...(t.release ? { release: { ...t.release, plan: t.release.plan ? cut(t.release.plan) : t.release.plan } } : {}),
    history: (t.history ?? []).filter((h) => COUNTED.test(h.note)).map((h) => ({ ...h, note: cut(h.note) })),
    evidence: {
      ...ev,
      summary: ev.summary ? cut(ev.summary) : ev.summary,
      reportedTests: ev.reportedTests ? cut(ev.reportedTests) : ev.reportedTests,
      filesChanged: [],
      diffStat: null,
      verification: ev.verification ? { ...ev.verification, outputTail: '' } : ev.verification,
      review: ev.review ? { ...ev.review, comments: cut(ev.review.comments ?? ''), ...(ev.review.checked ? { checked: cut(ev.review.checked) } : {}) } : ev.review,
      ...(ev.peerReview ? { peerReview: { ...ev.peerReview, comments: cut(ev.peerReview.comments ?? ''), ...(ev.peerReview.checked ? { checked: cut(ev.peerReview.checked) } : {}) } } : {}),
    },
  };
}

export const lightState = (state: FullState): FullState => ({ ...state, tasks: state.tasks.map(lightTask) });
