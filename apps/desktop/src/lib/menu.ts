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
 * The windows in groups, in the order people look for things — the menu's rows and Help's list are both made from this:
 * their own, the work, what the office knows, the people, the place, what is only for pleasure; the group without a
 * title stands apart (the menu's bottom right).
 */
export const GROUPS: Array<{ title: string; ids: PanelId[] }> = [
  { title: 'Mine', ids: ['mine', 'myroom'] },
  { title: 'Work', ids: ['overview', 'tasks', 'projects', 'meetings', 'reports'] },
  { title: 'Knowledge', ids: ['context', 'growth'] },
  { title: 'People', ids: ['team', 'people'] },
  { title: 'Office', ids: ['map', 'office', 'hosts', 'wall', 'vault'] },
  { title: 'Break room', ids: ['radio', 'tv', 'arcade'] },
  { title: '', ids: ['character', 'settings', 'help'] },
];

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
  overview: 'usage limits accounts cost overview dashboard',
  tasks: 'board tickets kanban todo blocked review',
  projects: 'repository repo folder plan policy',
  reports: 'documents artifacts plans reviews decisions',
  growth: 'lessons learned suggestions improvements library',
  context: 'central context knowledge facts memory shared rules everyone knows',
  character: 'my character avatar look appearance creator customize hair clothes outfit beard glasses skin',
  team: 'employees people hire profile',
  people: 'members invite guests visitors door password sign in',
  hosts: 'servers computers ssh token',
  wall: 'terminal screens tmux',
  vault: 'secrets credentials passwords keys tokens',
  radio: 'music hifi station',
  tv: 'browser video',
  arcade: 'games sega',
  office: 'layout desks rooms walls editor',
  settings: 'graphics sound keys controls theme',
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

