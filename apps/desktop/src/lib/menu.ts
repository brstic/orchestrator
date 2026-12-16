import type { PanelId } from './store.ts';

/**
 * The words of the office's menu (hud/menu.tsx): what each window is for, in a line, and how a window is found by
 * what somebody types. Nothing here touches the page.
 */

/** What each window is called, wherever it is named: in the menu, and in Help's list of what is what. */
export const LABEL: Partial<Record<PanelId, string>> = {
  mine: 'My work',
  myroom: 'My room',
  overview: 'Company',
  tasks: 'Tasks',
  projects: 'Projects',
  meetings: 'Meetings',
  reports: 'Reports',
  growth: 'Growth',
  context: 'Context',
  character: 'My character',
  team: 'Team',
  people: 'Access',
  map: 'Map',
  office: 'Floor plan',
  hosts: 'Machines',
  wall: 'Terminals',
  vault: 'Vault',
  radio: 'Hi-fi',
  tv: 'TV',
  arcade: 'Arcade',
  settings: 'Settings',
  help: 'Help',
};

/**
 * The colour of each window's family — in the menu's tiles and before the window's name: the work blue, what the office
 * knows and its people violet, the place teal, the break room amber, settings grey.
 */
export const HUE: Partial<Record<PanelId, string>> = {
  tasks: '#6ea8ff', task: '#6ea8ff', projects: '#6ea8ff', meetings: '#6ea8ff', reports: '#6ea8ff', docs: '#6ea8ff', overview: '#6ea8ff',
  notifications: '#ffb020', question: '#ffb020',
  growth: '#c792ea', context: '#c792ea',
  team: '#f78fb3', people: '#f78fb3', mine: '#f78fb3', myroom: '#f78fb3', character: '#f78fb3',
  map: '#4fd1c5', office: '#4fd1c5', hosts: '#4fd1c5', wall: '#4fd1c5', vault: '#4fd1c5', seat: '#4fd1c5', ceo: '#4fd1c5',
  radio: '#f6ad55', tv: '#f6ad55', arcade: '#f6ad55',
  settings: '#94a0b4', help: '#94a0b4',
};

/**
 * The menu's six groups (docs/UI-REDESIGN.md, "The menu"), in the order people look for things. Tasks and Team are not
 * here: they are the bar's own views — the menu finds them when typed for, and on a narrow window, where the bar's
 * views do not fit, it shows them first (`VIEWS`). Help's list of what is what is made from the same groups.
 */
/**
 * The menu's groups, in two columns (`col`) that hold about as much, each column one group under the other — so no
 * group waits below a hole beside a longer one (the owner, 2026-12-16: "Office far down under Company looks ugly").
 * On a phone they are one column in this order.
 */
export const GROUPS: Array<{ title: string; col: 0 | 1; ids: PanelId[] }> = [
  { title: 'Projects', col: 0, ids: ['projects', 'mine', 'reports', 'meetings', 'context', 'growth'] },
  { title: 'Company', col: 1, ids: ['overview', 'hosts', 'people', 'vault'] },
  { title: 'Office', col: 1, ids: ['map', 'office', 'wall', 'radio', 'tv', 'arcade'] },
  { title: 'You', col: 0, ids: ['myroom', 'character', 'settings', 'help'] },
];

/** The bar's views, in the menu where the bar has no room for them. */
export const VIEWS: PanelId[] = ['tasks', 'team'];

/** What each window is for, in a line. A window without a line here is listed by its name alone. */
export const ABOUT: Partial<Record<PanelId, string>> = {
  mine: 'Your people, your tasks, what waits',
  myroom: 'Your computer, your room, your servers',
  overview: 'The office at a glance, and Claude usage',
  tasks: 'What is to do, and who is on it',
  projects: 'What is being built, and how far it is',
  meetings: 'Employees talk something through and decide',
  reports: 'What employees wrote for you',
  growth: 'What the office learned from its own work',
  context: 'What every employee always knows',
  character: 'How you look: body, face, hair, clothes',
  team: 'Hire, talk to and look after your employees',
  people: 'Who may come into the office, and as what',
  map: 'The floor from above — find anybody',
  office: 'Who sits where, the rooms and desks',
  hosts: 'The computers your employees run on',
  wall: "Every employee's live screen, side by side",
  vault: 'Passwords and keys employees may use',
  radio: 'Radio for the whole office',
  tv: 'A screen on the break room wall',
  arcade: 'Mega Drive games, alone or together',
  settings: 'How the office looks, sounds and behaves',
  help: 'Keys, and how things work',
};

/** More words a window is looked for by than stand in its name or its line. */
const ALSO: Partial<Record<PanelId, string>> = {
  overview: 'usage limits accounts cost overview dashboard claude news history activity feed',
  tasks: 'board list tickets kanban todo blocked review quest board verification',
  projects: 'repository repo folder plan policy',
  reports: 'documents artifacts plans reviews decisions',
  growth: 'lessons learned suggestions improvements library',
  context: 'central context knowledge facts memory shared rules everyone knows',
  character: 'my character avatar look appearance creator customize hair clothes outfit beard glasses skin',
  team: 'employees people hire profile overview command center',
  people: 'members invite guests visitors door password sign in',
  hosts: 'servers computers ssh token',
  wall: 'terminal screens tmux',
  vault: 'secrets credentials passwords keys tokens',
  radio: 'music hifi station',
  tv: 'browser video',
  arcade: 'games sega',
  office: 'layout desks rooms walls editor',
  settings: 'graphics sound keys controls theme appearance dark light',
  help: 'shortcuts how to',
  myroom: 'servers computer room',
};

/** Whether an item answers to what was typed: every word of it is in the name, in the line about it, or among the other words it is looked for by. */
export function matches(item: { id: PanelId; label: string }, typed: string): boolean {
  const hay = `${item.label} ${ABOUT[item.id] ?? ''} ${ALSO[item.id] ?? ''}`.toLowerCase();
  return typed
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}


/**
 * What the menu's box finds besides the windows: what can be done (a command), the people, the projects and the tasks
 * this person can see. Only what the office already sent this person is searched — it sends nobody what they may not
 * see — and a command is offered only to whom it is for. Nothing here touches the page.
 */
export type Found =
  | { kind: 'window'; id: PanelId; label: string; sub?: string }
  | { kind: 'command'; id: string; label: string; sub?: string }
  | { kind: 'person'; id: string; label: string; sub?: string }
  | { kind: 'project'; id: string; label: string; sub?: string }
  | { kind: 'task'; id: string; label: string; sub?: string };

export interface Command {
  id: string;
  label: string;
  sub?: string;
  /** More words it is found by. */
  also?: string;
}

export interface SearchIn {
  windows: Array<{ id: PanelId; label: string }>;
  commands: Command[];
  people: Array<{ id: string; name: string; title?: string; project?: string | null }>;
  projects: Array<{ id: string; name: string }>;
  tasks: Array<{ id: string; key: string; title: string; status?: string }>;
}

/** How many of each kind the box shows. */
export const FOUND_MOST = { window: 8, command: 6, person: 6, project: 4, task: 6 } as const;

const has = (hay: string, typed: string) =>
  typed
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.toLowerCase().includes(w));

/** Everything that answers to what was typed, by kind, each kind in its own order: commands and windows first. Nothing for an empty box. */
export function search(typed: string, from: SearchIn): Found[] {
  if (!typed.trim()) return [];
  const windows = from.windows.filter((w) => matches(w, typed)).slice(0, FOUND_MOST.window).map((w): Found => ({ kind: 'window', id: w.id, label: w.label, sub: ABOUT[w.id] }));
  const commands = from.commands.filter((c) => has(`${c.label} ${c.sub ?? ''} ${c.also ?? ''}`, typed)).slice(0, FOUND_MOST.command).map((c): Found => ({ kind: 'command', id: c.id, label: c.label, sub: c.sub }));
  const people = from.people
    .filter((p) => has(`${p.name} ${p.title ?? ''} ${p.project ?? ''}`, typed))
    .slice(0, FOUND_MOST.person)
    .map((p): Found => ({ kind: 'person', id: p.id, label: p.name, sub: [p.title, p.project].filter(Boolean).join(' · ') || undefined }));
  const projects = from.projects.filter((p) => has(p.name, typed)).slice(0, FOUND_MOST.project).map((p): Found => ({ kind: 'project', id: p.id, label: p.name }));
  const tasks = from.tasks
    .filter((t) => has(`${t.key} ${t.title}`, typed))
    .slice(0, FOUND_MOST.task)
    .map((t): Found => ({ kind: 'task', id: t.id, label: t.title, sub: [t.key, t.status].filter(Boolean).join(' · ') }));
  return [...commands, ...windows, ...people, ...projects, ...tasks];
}
