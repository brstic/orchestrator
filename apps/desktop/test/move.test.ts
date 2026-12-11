import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EmployeeMoving, MoveStage } from '@orchestrator/contracts';
import { moveLine, movePercent, moveSteps, stageDetail } from '../src/lib/move.ts';

const m = (over: Partial<EmployeeMoving>): EmployeeMoving => ({ id: 'm1', fromHostId: 'a', toHostId: 'b', phase: 'sending', sent: 0, total: 0, startedAt: '', by: 'owner', error: null, ...over });

test('how far a move is: packing the first 30 by its bytes, carrying 30–95, unpacking 95–99 — never 100 before they are there', () => {
  const stage = (kind: MoveStage['kind'], done = 0, of = 0) => ({ kind, step: kind, done, of, unit: 'bytes' as const, since: new Date().toISOString() });
  assert.equal(movePercent(null), null);
  assert.equal(movePercent(m({ phase: 'packing' })), 0, 'a move begun before machines said how far: 0 while packed');
  assert.equal(movePercent(m({ phase: 'packing', stage: stage('list') })), 1);
  assert.equal(movePercent(m({ phase: 'packing', stage: stage('pack', 50, 100) })), 14);
  assert.equal(movePercent(m({ phase: 'packing', stage: stage('check', 100, 100) })), 29);
  assert.equal(movePercent(m({ sent: 0, total: 200 })), 30);
  assert.equal(movePercent(m({ sent: 100, total: 200 })), 62);
  assert.equal(movePercent(m({ sent: 200, total: 200 })), 95);
  assert.equal(movePercent(m({ phase: 'unpacking', stage: { ...stage('unpack', 400, 800), unit: 'files' } })), 98);
  assert.equal(movePercent(m({ phase: 'unpacking' })), 95);
  assert.equal(movePercent(m({ phase: 'failed', error: 'x' })), null);
});

test('the step at hand in detail: how much of how much, how fast, how long is left', () => {
  const since = Date.parse('2026-12-11T10:00:00Z');
  const s = { kind: 'pack' as const, step: 'Packing the folder', done: 300 * 1024 ** 2, of: 1200 * 1024 ** 2, unit: 'bytes' as const, since: new Date(since).toISOString() };
  assert.equal(stageDetail(s, since + 100_000), '300 MB of 1.2 GB (25 %) · 3 MB/s · about 5 min 00 s left · 1 min 40 s on this step');
  assert.equal(stageDetail({ ...s, unit: 'files', done: 4000, of: 12538 }, since + 2000), '4,000 of 12,538 files (31 %) · 2 s on this step');
  assert.equal(stageDetail({ ...s, kind: 'list', unit: 'files', done: 8200, of: 0 }, since + 5000), '8,200 files · 5 s on this step');
  assert.deepEqual(moveSteps(m({ phase: 'sending' }), 'the server', 'My laptop').map((x) => `${x.state}:${x.label}`), ['done:Pack on the server', 'now:Carry it to My laptop', 'next:Unpack on My laptop']);
});

test('the move in words', () => {
  assert.equal(moveLine(m({ phase: 'packing' }), 'My laptop'), 'Packing their desk for My laptop…');
  assert.equal(moveLine(m({ sent: 3 * 1024 ** 2, total: 12 * 1024 ** 2 }), 'My laptop'), 'Carrying it to My laptop: 25 % (3 MB of 12 MB)');
  assert.equal(moveLine(m({ phase: 'failed', error: 'tar failed' }), 'My laptop'), 'Moving to My laptop failed: tar failed');
});
