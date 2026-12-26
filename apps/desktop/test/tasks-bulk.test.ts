import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '@orchestrator/contracts';
import { between, eachOf, fits, requestOf } from '../src/lib/tasks-bulk.ts';

const task = (id: string, over: Partial<Task> = {}) => ({ id, key: `T-${id}`, title: id, kind: 'feature', status: 'BACKLOG', released: true, personId: null, ...over }) as Task;
const keys = (list: Task[]) => list.map((t) => t.id).join('');

test('each act takes only the tasks it can be done to', () => {
  const all = [
    task('a', { status: 'REVIEW' }),
    task('b', { status: 'REVIEW', kind: 'review' }),
    task('c', { status: 'BLOCKED' }),
    task('d', { status: 'BLOCKED', waitingFor: { kind: 'parts' } as Task['waitingFor'] }),
    task('e', { released: false }),
    task('f', { status: 'IN_PROGRESS' }),
    task('g', { status: 'IN_PROGRESS', personId: 'p1' }),
    task('h', { status: 'DONE' }),
  ];
  assert.equal(keys(fits('approve', all)), 'a');
  assert.equal(keys(fits('back', all)), 'a');
  assert.equal(keys(fits('unblock', all)), 'c');
  assert.equal(keys(fits('release', all)), 'e');
  assert.equal(keys(fits('priority', all)), 'acdefg');
  assert.equal(keys(fits('assign', all)), 'acdeg');
  assert.equal(keys(fits('delete', all)), 'abcdefgh');
});

test('a task somebody is working on is stopped and then deleted; any other is deleted', () => {
  assert.deepEqual(requestOf('delete', task('f', { status: 'IN_PROGRESS' })), ['POST', '/tasks/f/stop', { then: 'delete' }]);
  assert.deepEqual(requestOf('delete', task('g', { status: 'IN_PROGRESS', personId: 'p1' })), ['DELETE', '/tasks/g']);
  assert.deepEqual(requestOf('delete', task('h', { status: 'DONE' })), ['DELETE', '/tasks/h']);
  assert.deepEqual(requestOf('back', task('a'), { note: 'Smaller' }), ['POST', '/tasks/a/send-back', { note: 'Smaller' }]);
});

test('one refused task does not stop the others, and is said with its reason', async () => {
  const steps: number[] = [];
  const r = await eachOf([task('a'), task('b'), task('c')], async (t) => { if (t.id === 'b') throw new Error('T-b is being verified right now'); }, (n) => steps.push(n));
  assert.deepEqual(r, { done: ['a', 'c'], refused: [{ id: 'b', key: 'T-b', why: 'T-b is being verified right now' }] });
  assert.deepEqual(steps, [1, 2, 3]);
});

test('a few at a time: never more than asked, all of them done, refusals in the order of the list', async () => {
  let now = 0;
  let most = 0;
  const r = await eachOf(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => task(id)), async (t) => {
    most = Math.max(most, ++now);
    await new Promise((ok) => setTimeout(ok, t.id === 'b' ? 20 : 2));
    now--;
    if (t.id === 'b' || t.id === 'f') throw new Error('no');
  }, undefined, undefined, 3);
  assert.equal(most, 3);
  assert.deepEqual(r.done, ['a', 'c', 'd', 'e', 'g']);
  assert.deepEqual(r.refused.map((x) => x.id), ['b', 'f']);
});

test('a task that is gone already counts as deleted', async () => {
  const r = await eachOf([task('a')], () => Promise.reject(Object.assign(new Error('not found'), { status: 404 })), undefined, (e) => (e as { status?: number }).status === 404);
  assert.deepEqual(r, { done: ['a'], refused: [] });
});

test('shift takes everything between the two, either way; without a first one only the one pressed', () => {
  const order = ['a', 'b', 'c', 'd'];
  assert.deepEqual(between(order, 'b', 'd'), ['b', 'c', 'd']);
  assert.deepEqual(between(order, 'd', 'b'), ['b', 'c', 'd']);
  assert.deepEqual(between(order, null, 'c'), ['c']);
  assert.deepEqual(between(order, 'gone', 'c'), ['c']);
});
