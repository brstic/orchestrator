/**
 * A move is carried by the office while it runs (`Moves.run`, in memory). When the office restarted half way
 * (2026-12-11: a deploy two minutes into moving an employee with a 4 GB folder), nobody carried it on — and it stood at
 * "packing", 0 %, for good: not failed, so neither *Try again* nor *Dismiss* was offered, and no new move could begin.
 * At start, a move left under way is ended as failed, with the reason; the employee is where they were.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const link: AgentLink = { rpc: () => Promise.reject(new Error('this test host runs nothing')), isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
const host = (id: string): Host => ({ id, name: id, status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: id === 'a' });

test('a move the office was carrying when it restarted is ended as failed, and can be tried again', () => {
  const store = new Store(':memory:');
  const before = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  before.core.put('host', host('a'));
  before.core.put('host', host('b'));
  const e = before.employees.create({ name: 'Tess', roleKey: 'backend', hostId: 'a', workingDir: '/tmp/tess' });
  before.core.put('employee', { ...before.core.employees.require(e.id), moving: { id: 'm1', fromHostId: 'a', toHostId: 'b', phase: 'packing', sent: 0, total: 0, startedAt: new Date().toISOString(), by: 'owner', error: null } });

  const after = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  after.moves.heal(); // (what `Engine.start` does)
  const now = after.core.employees.require(e.id);
  assert.equal(now.moving?.phase, 'failed');
  assert.match(now.moving?.error ?? '', /restarted/);
  assert.equal(now.hostId, 'a');
  assert.equal(after.moves.isMoving(now), false);
  assert.equal(after.moves.dismiss(e.id).moving, null);
});
