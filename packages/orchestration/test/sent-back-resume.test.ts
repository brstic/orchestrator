/**
 * Work sent back to its author waits on the board (READY, still theirs) until their turn ends — but the author reads
 * the reviewer's words in that very turn and does the change there. Handing it in then must work (2026-12-20: three
 * tasks in one night were stuck — complete_task "no task in progress", claim_task "not an unassigned ready task").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, Host, Project, Task } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const link: AgentLink = { rpc: () => Promise.reject(new Error('this test host runs nothing')), isOnline: () => true, respondHook: () => false, disconnect: () => undefined };

async function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  const shop: Project = await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } });
  const [alex, sarah, bo] = (['Alex', 'Sarah', 'Bo'] as const).map((name) => eng.employees.create({ name, roleKey: 'backend', projectId: shop.id, hostId: host.id, workingDir: '/tmp/x' })) as [Employee, Employee, Employee];
  const t = eng.tasks.createTask({ projectId: shop.id, title: 'Round prices to cents', kind: 'research', released: false, reviewBy: 'peer' });
  eng.core.put('task', { ...eng.core.tasks.require(t.id), assigneeId: alex.id, status: 'REVIEW', startedAt: new Date().toISOString(), requiresReview: true, reviewBy: 'peer', reviewStage: 'peer', reviewerId: sarah.id } as Task);
  await eng.tasks.submitReview(sarah, eng.core.tasks.require(t.id).key, 'request_changes', 'Totals are off by a cent.');
  return { eng, alex, bo, task: () => eng.core.tasks.require(t.id) };
}

test('sent back and fixed in the same turn: complete_task takes it up again and hands it in', async () => {
  const o = await office();
  assert.equal(o.task().status, 'READY');
  const r = await o.eng.tasks.completeFromAgent(o.alex, { summary: 'Rounded half up; totals match now.', no_code_changes: true });
  assert.doesNotMatch(r.text, /no task in progress/, r.text);
  assert.notEqual(o.task().status, 'READY');
  assert.ok(o.task().history.some((h) => /taken up again/i.test(h.note)), 'the record does not say it was taken up again');
});

test('sent back: nobody else hands it in, and a task never started is not taken up this way', async () => {
  const o = await office();
  const r = await o.eng.tasks.completeFromAgent(o.bo, { summary: 'mine?', no_code_changes: true });
  assert.match(r.text, /no task in progress/);
  assert.equal(o.task().status, 'READY');
});
