/**
 * The New task form's decisions that do not need a window (docs/UI-REDESIGN.md, phase 2): which project it starts
 * on, what the line above "Create task" says about where it goes, and — when the answer to "create" never came
 * back — whether the office made it anyway.
 */

export interface ProjectLike {
  id: string;
  status: string;
}

export const LAST_PROJECT_KEY = 'orch.lastTaskProject';

/**
 * The project a new task starts on: the one asked for (an employee's own, the board's filter), else the only one,
 * else the last one a task was made in on this computer — so with several it is a choice made before, in plain view.
 */
export function startProject(projects: ProjectLike[], wanted: string | null | undefined, last: string | null): string {
  const live = projects.filter((p) => p.status !== 'archived');
  if (wanted && live.some((p) => p.id === wanted)) return wanted;
  if (live.length === 1) return live[0]!.id;
  if (last && live.some((p) => p.id === last)) return last;
  return '';
}

export interface Destination {
  project: string | null;
  /** The employee or person it is for; null: whoever fits and is free. */
  who: string | null;
  /** Its review in words ("you", "a colleague", "nobody"). */
  review: string;
  held: boolean;
  files: number;
}

/** One line, said before sending: where it goes, who takes it, how it is finished. */
export function destinationLine(d: Destination): string {
  if (!d.project) return 'Choose a project: a task belongs to one.';
  const parts = [`In ${d.project}`, d.who ? `for ${d.who}` : 'for whoever fits and is free', d.review === 'none' ? 'checked, no review' : `checked, then reviewed by ${d.review}`];
  if (d.files) parts.push(`${d.files} file${d.files === 1 ? '' : 's'}`);
  if (d.held) parts.push('kept as proposed');
  return parts.join(' · ');
}

export interface TaskLike {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
}

/**
 * The create call failed without an answer (the connection dropped): the office may or may not have made it. Look
 * for a task of that project and title made since the press — the office's own record decides, not a guess.
 */
export function madeSince(tasks: TaskLike[], want: { projectId: string; title: string }, since: number): TaskLike | null {
  const title = want.title.trim();
  return tasks.find((t) => t.projectId === want.projectId && t.title.trim() === title && Date.parse(t.createdAt) >= since - 5000) ?? null;
}
