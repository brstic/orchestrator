/** How the Tasks window shows the work: the board (columns by stage, each its colour) unless this person chose the list. */
export type TasksView = 'list' | 'board';

/** The view from what was kept on this computer: the board by default — the owner's word of 2026-12-16 ("it was better before, the columns and colours"). */
export function tasksViewFrom(stored: string | null): TasksView {
  return stored === 'list' ? 'list' : 'board';
}
