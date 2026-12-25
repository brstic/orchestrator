/**
 * What a colleague says that asks nothing (`fyi: true`) wakes nobody: a turn of its own costs the whole conversation
 * once more. It is read in the turn they are in, or in the next one they have anyway.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { asksSomething } from '../src/task-talk.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function office(store = new Store(':memory:')) {
  const calls: { method: string; params?: any }[] = [];
  const link: AgentLink = { rpc: async (_h: string, c: any) => (calls.push(c), {}) as never, isOnline: () => true, respondHook: () => false, disconnect: () => undefined } as never;
  const eng = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  return { eng, calls, said: (method: string) => calls.filter((c) => c.method === method).map((c) => JSON.stringify(c.params)) };
}

async function pair() {
  const store = new Store(':memory:');
  const o = await office(store);
  const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  o.eng.core.put('host', host);
  const shop = await o.eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false, gatherSec: 0 } });
  const [alex, sarah] = (['Alex', 'Sarah'] as const).map((name) => o.eng.employees.create({ name, roleKey: 'backend', projectId: shop.id, hostId: host.id, workingDir: '/tmp/x' })) as [Employee, Employee];
  const session = (inTurn: boolean) => o.eng.core.put('session', { id: 's-1', employeeId: sarah.id, hostId: host.id, mode: 'interactive_cli', status: 'running', activity: inTurn ? 'thinking' : 'waiting_input', activitySince: new Date().toISOString(), startedAt: new Date(Date.now() - 3600_000).toISOString(), inTurn, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false } } as never);
  const tell = (body: string, fyi: boolean) => o.eng.comms.sendMessage({ from: { kind: 'employee', id: alex.id, name: 'Alex' }, toEmployeeId: sarah.id, body, kind: 'comment', fyi });
  return { ...o, store, alex, sarah, session, tell };
}

test('someone at rest is not woken by it, and nothing takes them for busy; what does ask is typed as ever', async () => {
  const o = await pair();
  o.session(false);
  const m = o.tell('The build is green.', true);
  await wait(100);
  assert.deepEqual(o.said('session.paste'), []);
  assert.equal(o.eng.core.messages.get(m.id)!.delivery.status, 'queued');
  assert.equal(o.eng.comms.pending(o.sarah.id), false);
  o.tell('Please look at the port.', false);
  await wait(100);
  assert.equal(o.said('session.paste').length, 1);
  assert.match(o.said('session.paste')[0]!, /Please look at the port/);
});

test('it is shown in the turn they have, without keeping that turn going', async () => {
  const o = await pair();
  o.session(false);
  o.tell('The build is green.', true);
  await wait(50);
  o.session(true);
  o.eng.comms.showWaiting(o.sarah.id);
  await wait(1800);
  assert.match(o.said('session.notes').join(), /The build is green/);
  assert.equal(o.eng.comms.takeForStopHook(o.sarah.id, 'r-1'), null, 'not shown in time: it waits for the next turn');
  o.tell('Which port?', false);
  const handed = o.eng.comms.takeForStopHook(o.sarah.id, 'r-2')!;
  assert.match(handed, /Which port/);
  assert.match(handed, /The build is green/, 'and goes along with what does keep it going');
});

test('it does not start somebody who is away, and is still there after a restart of the office', async () => {
  const o = await pair();
  const m = o.tell('The build is green.', true);
  await wait(50);
  assert.equal(o.eng.comms.waking(o.sarah.id), false);
  const again = await office(o.store);
  again.eng.comms.restore();
  const d = again.eng.comms.queued(o.sarah.id);
  assert.equal(d.length, 1);
  assert.equal(d[0]!.fyi, true);
  assert.equal(d[0]!.markerId, m.id);
});

test('waited half a day beside someone awake: said by itself after all', async () => {
  const o = await pair();
  o.session(false);
  const m = o.tell('The build is green.', true);
  o.eng.comms.queued(o.sarah.id)[0]!.holdUntil = Date.now() - 1;
  await o.eng.comms.pump(o.sarah.id);
  assert.match(o.said('session.paste').join(), new RegExp(m.id));
});

test('a text that asks something is never one', () => {
  assert.equal(asksSomething('Done, all green.'), false);
  assert.equal(asksSomething('See https://example.com/a?b=c and `x ? y : z`.'), false);
  assert.equal(asksSomething('Which port do you use?'), true);
  assert.equal(asksSomething('**May I go on?** I wait.'), true);
});
