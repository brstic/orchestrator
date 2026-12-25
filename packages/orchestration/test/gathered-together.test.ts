/**
 * What colleagues wrote while somebody sat idle goes in one prompt, not the first alone and the rest at the end of its
 * turn: each turn reads the whole conversation again (docs/EFFICIENCY.md).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const until = async (ok: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 10));
};

async function office() {
  const pasted: string[] = [];
  let fail = 0;
  const link: AgentLink = {
    rpc: async (_h, rpc) => {
      if (rpc.method === 'session.paste') {
        if (fail-- > 0) throw new Error('the link dropped');
        pasted.push(String((rpc.params as { text: string }).text));
      }
      return { ok: true, via: 'terminal' } as never;
    },
    isOnline: () => true,
    respondHook: () => true,
    disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0 } }, { send: () => undefined });
  const now = new Date().toISOString();
  eng.core.put('host', { id: 'h1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: now, lastSeenAt: null, revokedAt: null, local: true } as Host);
  const shop = await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } });
  const [alex, sarah] = (['Alex', 'Sarah'] as const).map((name) => eng.employees.create({ name, roleKey: 'backend', projectId: shop.id, hostId: 'h1', workingDir: '/work' })) as [Employee, Employee];
  const s = eng.core.put('session', {
    id: 's1', employeeId: sarah.id, hostId: 'h1', origin: 'managed', mode: 'interactive_cli', status: 'running', activity: 'idle', inTurn: true, control: 'AGENT_CONTROLLED', tmuxSession: 'orch-sarah', cwd: '/work',
    capabilities: { hooks: true }, startedAt: new Date(Date.now() - 3_600_000).toISOString(), activitySince: now, lastEventAt: now,
  } as unknown as AgentSession);
  const say = (body: string, more: Record<string, unknown> = {}) => eng.comms.sendMessage({ from: { kind: 'employee', id: alex.id, name: 'Alex' }, toEmployeeId: sarah.id, body, kind: 'comment', ...more } as never);
  /** Everything written is due, and she sits idle. */
  const idle = async () => {
    for (const d of eng.comms.queued(sarah.id)) if (d.holdUntil) d.holdUntil = 1;
    eng.core.put('session', { ...eng.core.sessions.get(s.id)!, inTurn: false });
    await eng.comms.pump(sarah.id);
  };
  return { eng, sarah, say, idle, pasted, failNext: (n: number) => (fail = n), state: (id: string) => eng.core.messages.require(id).delivery.status };
}

test('three words from colleagues are one prompt, and each is confirmed by it', async () => {
  const o = await office();
  const sent = ['One.', 'Two.', 'Three.'].map((b) => o.say(b));
  await o.idle();
  assert.equal(o.pasted.length, 1);
  for (const b of ['One.', 'Two.', 'Three.']) assert.ok(o.pasted[0]!.includes(b), b);
  assert.equal(o.eng.comms.queued(o.sarah.id).length, 0);
  assert.deepEqual(sent.map((m) => o.state(m.id)), ['sent', 'sent', 'sent']);
  const before = o.eng.core.store.queryEvents({ types: ['agent.message_delivered'], limit: 50 }).length;
  for (const m of sent) o.eng.comms.confirmMarker(o.sarah.id, 'MSG', m.id);
  assert.deepEqual(sent.map((m) => o.state(m.id)), ['confirmed', 'confirmed', 'confirmed']);
  assert.equal(o.eng.core.store.queryEvents({ types: ['agent.message_delivered'], limit: 50 }).length - before, 3, 'each is said to be delivered once');
});

test("a person's words, and what the office says, are a prompt of their own", async () => {
  const o = await office();
  o.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'The boss' }, toEmployeeId: o.sarah.id, body: 'Look at production.' });
  o.say('One.');
  await o.idle();
  assert.equal(o.pasted.length, 1);
  assert.ok(o.pasted[0]!.includes('Look at production.') && !o.pasted[0]!.includes('One.'));
  assert.equal(o.eng.comms.queued(o.sarah.id).length, 1);
});

test('what was not sent, or was lost with the session, waits again: every one of them', async () => {
  const o = await office();
  const sent = ['One.', 'Two.'].map((b) => o.say(b));
  o.failNext(1);
  await o.idle();
  assert.equal(o.eng.comms.queued(o.sarah.id).length, 2);
  await o.eng.comms.pump(o.sarah.id);
  await until(() => o.pasted.length === 1);
  assert.ok(o.pasted[0]!.includes('One.') && o.pasted[0]!.includes('Two.'));
  o.eng.comms.employeeSessionGone(o.sarah.id);
  assert.deepEqual(o.eng.comms.queued(o.sarah.id).map((d) => d.markerId), sent.map((m) => m.id));
  assert.deepEqual(sent.map((m) => o.state(m.id)), ['queued', 'queued']);
});

test('a great deal is not put into one prompt', async () => {
  const o = await office();
  for (let i = 0; i < 6; i++) o.say(`${i} ${'word '.repeat(1500)}`);
  await o.idle();
  assert.equal(o.pasted.length, 1);
  assert.ok(o.pasted[0]!.length < 26_000, String(o.pasted[0]!.length));
  assert.ok(o.eng.comms.queued(o.sarah.id).length > 0);
});
