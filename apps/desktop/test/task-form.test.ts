import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinationLine, madeSince, startProject } from '../src/lib/task-form.ts';

const P = (id: string, status = 'active') => ({ id, status });

test('a new task starts on the project asked for, the only one, or the last one used — never an archived one', () => {
  assert.equal(startProject([P('a'), P('b')], 'b', 'a'), 'b');
  assert.equal(startProject([P('a'), P('b', 'archived')], null, null), 'a', 'one live project is already chosen');
  assert.equal(startProject([P('a'), P('b'), P('c')], null, 'c'), 'c', 'with several, the last one used');
  assert.equal(startProject([P('a'), P('b')], null, 'gone'), '', 'a last choice that no longer exists is not kept');
  assert.equal(startProject([P('a'), P('b', 'archived')], 'b', null), 'a', 'an archived project is not offered');
});

test('the line before Create task says where it goes', () => {
  assert.equal(destinationLine({ project: 'Billing', who: 'Ana', review: 'you', held: false, files: 0 }), 'In Billing · for Ana · checked, then reviewed by you');
  assert.equal(destinationLine({ project: 'Billing', who: null, review: 'none', held: true, files: 2 }), 'In Billing · for whoever fits and is free · checked, no review · 2 files · kept as proposed');
  assert.match(destinationLine({ project: null, who: 'Ana', review: 'you', held: false, files: 0 }), /Choose a project/);
});

test('after a dropped connection, the office record says whether the task was made', () => {
  const now = Date.parse('2026-12-16T10:00:00Z');
  const tasks = [
    { id: 't1', projectId: 'p', title: 'Fix duplicate invoices', createdAt: '2026-12-16T09:00:00Z' },
    { id: 't2', projectId: 'p', title: 'Fix duplicate invoices ', createdAt: '2026-12-16T10:00:01Z' },
  ];
  assert.equal(madeSince(tasks, { projectId: 'p', title: 'Fix duplicate invoices' }, now)?.id, 't2', 'the older one with the same title is not it');
  assert.equal(madeSince(tasks, { projectId: 'q', title: 'Fix duplicate invoices' }, now), null);
  assert.equal(madeSince(tasks.slice(0, 1), { projectId: 'p', title: 'Fix duplicate invoices' }, now), null);
});
