import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABOUT, matches } from '../src/lib/menu.ts';

/** The menu's box finds a window by a word of its name, of what it is for, or of what people call it. */
const item = (id: string, label: string) => ({ id, label }) as any;

test('a window is found by its name, by what it is for, and by what people call it', () => {
  assert.ok(matches(item('vault', 'Vault'), 'vau'));
  assert.ok(matches(item('vault', 'Vault'), 'password'));
  assert.ok(matches(item('vault', 'Vault'), 'KEYS employees'));
  assert.ok(matches(item('hosts', 'Machines'), 'ssh'));
  assert.ok(matches(item('team', 'Team'), 'hire'));
  assert.ok(matches(item('tasks', 'Tasks'), 'board'));
  assert.ok(matches(item('reports', 'Reports'), ''));
  assert.ok(!matches(item('vault', 'Vault'), 'radio'));
  // Every word that was typed has to be there.
  assert.ok(!matches(item('team', 'Team'), 'hire radio'));
  // A window the menu has no line for is still found by its name.
  assert.ok(matches(item('something-new', 'Something new'), 'new'));
});

test('every line about a window is short enough to be read at a glance', () => {
  for (const [id, line] of Object.entries(ABOUT)) assert.ok(line!.length <= 44, `${id}: "${line}" is ${line!.length} characters`);
});

test('every window that has a line about it has a name, and the other way round', async () => {
  const { LABEL } = await import('../src/lib/menu.ts');
  assert.deepEqual(Object.keys(ABOUT).sort(), Object.keys(LABEL).sort());
});

test('every window in the menu has the colour of its family (its tile, and the picture before its name)', async () => {
  const { LABEL, HUE } = await import('../src/lib/menu.ts');
  for (const id of Object.keys(LABEL)) assert.match(HUE[id as keyof typeof HUE] ?? '', /^#[0-9a-f]{6}$/, id);
});

test('the menu has four groups in two columns that hold about as much, and no window is in two of them', async () => {
  const { GROUPS, VIEWS } = await import('../src/lib/menu.ts');
  // The owner (2026-12-16): the menus should join up, not Office far down under Company.
  assert.deepEqual(GROUPS.map((g) => g.title), ['Projects', 'Company', 'Office', 'You']);
  const size = (col: number) => GROUPS.filter((g) => g.col === col).reduce((n, g) => n + g.ids.length + 1, 0);
  assert.ok(Math.abs(size(0) - size(1)) <= 2, `columns of ${size(0)} and ${size(1)} lines`);
  assert.ok(GROUPS.find((g) => g.title === 'Company')!.ids.includes('people'), 'Access is with the company');
  const all = [...GROUPS.flatMap((g) => g.ids), ...VIEWS];
  assert.equal(new Set(all).size, all.length);
});

test('the box finds commands, people, projects and tasks — nothing for an empty box, and an old name still finds its window', async () => {
  const { search } = await import('../src/lib/menu.ts');
  const from = {
    windows: [
      { id: 'tasks', label: 'Tasks' },
      { id: 'team', label: 'Team' },
      { id: 'vault', label: 'Vault' },
    ] as any,
    commands: [
      { id: 'new-task', label: 'New task', also: 'create assign' },
      { id: 'theme-light', label: 'Theme: Light', also: 'appearance' },
    ],
    people: [{ id: 'e1', name: 'Ana', title: 'Backend', project: 'Billing' }],
    projects: [{ id: 'p1', name: 'Billing' }],
    tasks: [{ id: 't1', key: 'BIL-12', title: 'Fix duplicate invoices', status: 'Review' }],
  };
  assert.deepEqual(search('', from), []);
  assert.deepEqual(search('  ', from), []);
  const billing = search('billing', from);
  assert.deepEqual(billing.map((f) => `${f.kind}:${f.id}`), ['person:e1', 'project:p1']);
  assert.deepEqual(search('bil-12', from).map((f) => f.id), ['t1']);
  assert.deepEqual(search('quest', from).map((f) => f.id), ['tasks']);
  assert.deepEqual(search('command center', from).map((f) => f.id), ['team']);
  assert.deepEqual(search('appearance', from).map((f) => f.id), ['theme-light']);
  // Commands come before windows.
  assert.equal(search('task', from)[0]!.id, 'new-task');
});
