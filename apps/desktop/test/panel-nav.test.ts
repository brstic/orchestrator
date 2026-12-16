import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goBack, navigate, type PanelEntry } from '../src/lib/panel-nav.ts';

const e = (panel: string, arg: string | null = null) => ({ panel, arg }) as PanelEntry;

test('from inside a panel, what is opened goes on top, and Back returns to what was there', () => {
  let s = navigate({ cur: null, back: [] }, e('notifications'), 'push');
  assert.deepEqual(s, { cur: e('notifications'), back: [] });
  s = navigate(s, e('question', 'q1'), 'push');
  assert.deepEqual(s, { cur: e('question', 'q1'), back: [e('notifications')] });
  s = goBack(s);
  assert.deepEqual(s, { cur: e('notifications'), back: [] });
  // Back with nothing behind closes the panel.
  assert.deepEqual(goBack(s), { cur: null, back: [] });
});

test('the bar and the menu start over; the same thing twice changes nothing; an earlier one is gone back to', () => {
  let s = navigate({ cur: e('tasks'), back: [] }, e('task', 'T-1'), 'push');
  s = navigate(s, e('employee', 'ana'), 'push');
  assert.deepEqual(navigate(s, e('employee', 'ana'), 'push'), s);
  // Opening the list one came from (a task window's "All tasks") goes back to it, not on top of it.
  assert.deepEqual(navigate(s, e('tasks'), 'push'), { cur: e('tasks'), back: [] });
  assert.deepEqual(navigate(s, e('notifications'), 'root'), { cur: e('notifications'), back: [] });
  assert.deepEqual(navigate(s, null, 'push'), { cur: null, back: [] });
});

test('the way back is kept short', () => {
  let s = { cur: e('notifications'), back: [] as PanelEntry[] };
  for (let i = 0; i < 20; i++) s = navigate(s, e('question', `q${i}`), 'push');
  assert.equal(s.back.length, 8);
  assert.deepEqual(s.cur, e('question', 'q19'));
  assert.deepEqual(s.back.at(-1), e('question', 'q18'));
});

test('a form that has done its work is replaced: Back skips it', () => {
  let s = navigate({ cur: null, back: [] }, { panel: 'tasks', arg: null }, 'root');
  s = navigate(s, { panel: 'task', arg: 'new' }, 'push');
  s = navigate(s, { panel: 'task', arg: 't-11' }, 'replace');
  assert.deepEqual(s.cur, { panel: 'task', arg: 't-11' });
  assert.deepEqual(s.back, [{ panel: 'tasks', arg: null }], 'Back goes to the list, not to the filled form');
});

test('a form opened again is a new, empty one; any other window keeps its place (S03: New task after "It was created")', async () => {
  const { entryKey } = await import('../src/lib/panel-nav.ts');
  const form = { panel: 'task' as const, arg: 'new' };
  assert.notEqual(entryKey(form, 1), entryKey(form, 2), 'New task pressed again starts an empty form');
  assert.equal(entryKey({ panel: 'tasks' as const, arg: null }, 1), entryKey({ panel: 'tasks' as const, arg: null }, 2), 'the task list keeps its filter');
  assert.equal(entryKey({ panel: 'task' as const, arg: 'T-1' }, 1), entryKey({ panel: 'task' as const, arg: 'T-1' }, 2));
});
