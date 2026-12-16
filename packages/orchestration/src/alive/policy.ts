/**
 * Alive v2 — who is free for something social, and why not (docs/ALIVE-V2.md; the owner's plan §6 step 2). One
 * function for every check, so a visit, a walk-up and free time all ask the same thing; it returns the reason it says
 * no, for the log and for the one line an owner may see ("waiting for Marko to finish his meeting"). Pure: the
 * director gathers the facts from the engine.
 */
export interface Facts {
  id: string;
  /** Settings → Employees: free time, and talking on breaks. */
  freeTime: boolean;
  breakChat: boolean;
  archived: boolean;
  /** Its session is up. */
  sessionUp: boolean;
  /** In the middle of a turn, or its session is doing something. */
  busy: boolean;
  /** Has a task going. */
  task: boolean;
  /** Waits on somebody (an answer, a permission) or has a question pending. */
  waiting: boolean;
  /** In a conversation of the office chat. */
  chatting: boolean;
  /** In a meeting. */
  meeting: boolean;
  /** On its way to a person with something to tell them. */
  callingOn: boolean;
  rented: boolean;
  /** Somebody who would see it is in the office. */
  watched: boolean;
  /** The member whose own computer it works on (null: the office's own). */
  room: string | null;
}

/** Why this employee is not free for something social now; null: it is. In order: what can never change first. */
export function unavailable(f: Facts): string | null {
  if (!f.freeTime) return 'free time is switched off';
  if (f.archived) return 'let go';
  if (f.rented) return 'rented to a client';
  if (!f.sessionUp) return 'not in';
  if (f.meeting) return 'in a meeting';
  if (f.busy) return 'working';
  if (f.task) return 'has a task going';
  if (f.waiting) return 'waiting on somebody';
  if (f.callingOn) return 'on the way to somebody';
  if (f.chatting) return 'in a conversation';
  if (!f.watched) return 'nobody is in to see it';
  return null;
}

/** Why `a` may not go over to `b` now; null: it may. Both must be free, in the same room, with talking on breaks allowed. */
export function visitRefused(a: Facts, b: Facts): string | null {
  if (a.id === b.id) return 'the same person';
  if (!a.breakChat) return 'talking on breaks is switched off';
  if (a.room !== b.room) return 'works in another room';
  const ra = unavailable(a);
  if (ra) return `${a.id}: ${ra}`;
  const rb = unavailable(b);
  if (rb) return `${b.id}: ${rb}`;
  return null;
}

/** Whether something that is under way has to stop: the actor or the target is no longer free. Gone rights (let go, another room, switched off) end it for good. */
export function interruption(a: Facts, b: Facts): { reason: string; final: boolean } | null {
  for (const [f, who] of [[a, 'actor'], [b, 'target']] as const) {
    if (!f.freeTime || f.archived || f.rented || !f.breakChat) return { reason: `${who}: ${!f.breakChat ? 'talking on breaks is switched off' : unavailable(f) ?? 'gone'}`, final: true };
  }
  if (a.room !== b.room) return { reason: 'not in the same room any more', final: true };
  const r = unavailable(a) ?? unavailable(b);
  return r ? { reason: r, final: false } : null;
}
