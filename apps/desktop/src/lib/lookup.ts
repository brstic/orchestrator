import type { AgentSession, Question, Task } from '@orchestrator/contracts';

/**
 * Who has what, looked up instead of searched for. The office keeps every task there ever was (thousands), and the room,
 * the bar and every list ask "what is this person on" for each employee at every change: a pass over all the tasks for
 * each of forty people was most of what a window did, with nobody touching it. One pass over a map answers for all of
 * them, and is kept as long as that map is the store's: the store never changes a map, it puts a new one in its place.
 */
type ById<T> = Record<string, T>;

function kept<M extends object, R>(make: (map: M) => R): (map: M) => R {
  const seen = new WeakMap<M, R>();
  return (map) => {
    let r = seen.get(map);
    if (r === undefined) seen.set(map, (r = make(map)));
    return r;
  };
}

const push = <T>(map: Map<string, T[]>, key: string, x: T): void => {
  const list = map.get(key);
  if (list) list.push(x);
  else map.set(key, [x]);
};

const NONE: never[] = [];

interface TaskLookup {
  all: Task[];
  byAssignee: Map<string, Task[]>;
  byProject: Map<string, Task[]>;
  byParent: Map<string, Task[]>;
}

const lookup = kept((tasks: ById<Task>): TaskLookup => {
  const out: TaskLookup = { all: Object.values(tasks), byAssignee: new Map(), byProject: new Map(), byParent: new Map() };
  for (const t of out.all) {
    if (t.assigneeId) push(out.byAssignee, t.assigneeId, t);
    if (t.parentId) push(out.byParent, t.parentId, t);
    push(out.byProject, t.projectId, t);
  }
  return out;
});

/** Every task, as a list that is the same one until a task changes. Never to be sorted or changed in place. */
export const allTasks = (tasks: ById<Task>): readonly Task[] => lookup(tasks).all;
/** The tasks an employee has or had. */
export const tasksOf = (tasks: ById<Task>, employeeId: string): readonly Task[] => lookup(tasks).byAssignee.get(employeeId) ?? NONE;
export const tasksIn = (tasks: ById<Task>, projectId: string): readonly Task[] => lookup(tasks).byProject.get(projectId) ?? NONE;
/** The parts a task was split into. */
export const partsOf = (tasks: ById<Task>, taskId: string): readonly Task[] => lookup(tasks).byParent.get(taskId) ?? NONE;

const sessionsBy = kept((sessions: ById<AgentSession>): Map<string, AgentSession> => {
  const isLive = (s: AgentSession) => s.status === 'running' || s.status === 'starting';
  const best = new Map<string, AgentSession>();
  for (const s of Object.values(sessions)) {
    if (!s.employeeId) continue;
    const b = best.get(s.employeeId);
    // The live one (the first of them), else the newest there was.
    if (!b || (!isLive(b) && (isLive(s) || s.startedAt > b.startedAt))) best.set(s.employeeId, s);
  }
  return best;
});
export const sessionFor = (sessions: ById<AgentSession>, employeeId: string): AgentSession | undefined => sessionsBy(sessions).get(employeeId);

const questionsBy = kept((questions: ById<Question>): Map<string, Question[]> => {
  const out = new Map<string, Question[]>();
  for (const q of Object.values(questions)) if (q.employeeId) push(out, q.employeeId, q);
  return out;
});
/** Everything an employee ever asked, answered or not. */
export const questionsFrom = (questions: ById<Question>, employeeId: string): readonly Question[] => questionsBy(questions).get(employeeId) ?? NONE;
