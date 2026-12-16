import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tasksViewFrom } from '../src/lib/tasks-view.ts';

test('Tasks opens as the board unless the list was chosen', () => {
  assert.equal(tasksViewFrom(null), 'board');
  assert.equal(tasksViewFrom('board'), 'board');
  assert.equal(tasksViewFrom('list'), 'list');
  assert.equal(tasksViewFrom('something old'), 'board');
});
