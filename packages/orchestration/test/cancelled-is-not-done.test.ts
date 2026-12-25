/** A cancelled ticket is closed (DONE) but its work was not done: nobody is told otherwise, and nothing is learned from it (docs/TASKS.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { promiseLine, watch, type Commitment } from '../src/alive/commitments.ts';
import { measurable } from '../src/learning/outcomes.ts';
import { taskPrompt } from '../src/prompts.ts';

async function office() {
  const link: AgentLink = { rpc: () => Promise.reject(new Error('no')), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const p = await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } });
  const make = (title: string, more: object = {}) => eng.tasks.createTask({ projectId: p.id, title, description: `${title}, in full.`, released: false, ...more }, 'owner');
  const save = (t: Task, more: Partial<Task>) => eng.core.put('task', { ...eng.core.tasks.require(t.id), ...more } as Task);
  const now = (t: Task) => eng.core.tasks.require(t.id);
  return { eng, p, make, save, now };
}
const finish = (t: Task, summary: string): Partial<Task> => ({ status: 'DONE', completedAt: '2026-12-25T10:00:00.000Z', evidence: { ...t.evidence, summary } });

test('a task that builds on a cancelled one is told that work does not exist', async () => {
  const o = await office();
  const a = o.make('Price list');
  const b = o.make('Photo upload');
  const c = o.make('Order page', { dependsOn: [a.id, b.id] });
  o.save(a, finish(a, 'The list is there.'));
  o.eng.tasks.cancel(b.id, 'Nobody uploads photos.', 'owner', 'The boss');
  const text = taskPrompt(o.now(c), o.p, [o.now(a), o.now(b)], null);
  assert.match(text, new RegExp(`Already completed and merged dependencies: ${a.key} \\(Price list\\)\\.`));
  assert.match(text, new RegExp(`Cancelled, so its work does not exist[^\\n]*${b.key} \\(Photo upload\\) — Nobody uploads photos`));
});

test('who waits for a cancelled task hears it was cancelled, not that it is done', async () => {
  const o = await office();
  const a = o.make('Price list');
  o.eng.tasks.cancel(a.id, 'Not needed.', 'owner', 'The boss');
  const end = (o.eng as any).waits.taskEnd(a.id);
  assert.match(end.text, /CANCELLED, not done: The boss closed it \(Not needed\.\)/);
});

test('a promise to tell about a task says that it was cancelled', () => {
  const c = { id: 'p1', ownerId: 'a', toId: 'b', taskId: 't', condition: 'check_passed', status: 'open', createdAt: 1000 } as Commitment;
  const next = watch(c, { status: 'DONE', checkPassed: false, cancelled: true }, 2000);
  assert.deepEqual([next.status, next.outcome], ['ready', 'cancelled']);
  assert.match(promiseLine('Bo Lee', 'Price list', next.outcome!), /^Bo, as promised: "Price list" was cancelled/);
  assert.equal(watch(c, { status: 'DONE', checkPassed: false }, 2000).outcome, 'passed');
});

test('a ticket whose parts are over names the cancelled one apart from the done', async () => {
  const o = await office();
  const whole = o.make('Shop');
  const a = o.make('Price list', { parentId: whole.id });
  const b = o.make('Photo upload', { parentId: whole.id });
  o.save(whole, { status: 'BLOCKED', waitingFor: { kind: 'parts' } as Task['waitingFor'] });
  const told: string[] = [];
  (o.eng.tasks as any).unblock = (_: string, text: string) => void told.push(text);
  o.eng.tasks.cancel(a.id, 'Not needed.', 'owner', 'The boss');
  assert.equal(told.length, 0);
  o.save(b, finish(b, 'Photos go up.'));
  o.eng.talk.partSettled(o.now(b), 'done');
  assert.equal(told.length, 1);
  assert.match(told[0]!, new RegExp(`The other parts of ${whole.key} are done:\\n- ${b.key}`));
  assert.doesNotMatch(told[0]!, new RegExp(`- ${a.key} `));
  assert.match(told[0]!, new RegExp(`Cancelled, so not done: ${a.key} "Price list" \\(Not needed\\.\\)`));
});

test('nothing is learned from a cancelled task as if it had gone well, not even one that was handed in before', async () => {
  const o = await office();
  const a = o.make('Price list');
  o.save(a, { assigneeId: 'x', evidence: { ...a.evidence, summary: 'Handed in.' } });
  o.eng.tasks.cancel(a.id, 'Not needed.', 'owner', 'The boss');
  assert.equal(measurable(o.now(a)), false);
  assert.equal(measurable({ ...o.now(a), cancelled: null }), true);
});

test('a cancelled ticket sent back to work is not cancelled any more', async () => {
  const o = await office();
  const a = o.make('Price list');
  o.eng.tasks.cancel(a.id, 'Not now.', 'owner', 'The boss');
  o.eng.tasks.reopen(a.id, 'Now it is wanted.', { kind: 'owner', id: 'owner', name: 'The boss' } as any);
  assert.equal(o.now(a).cancelled ?? null, null);
});
