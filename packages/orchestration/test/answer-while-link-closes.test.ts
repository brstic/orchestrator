/**
 * An answer given in the moment the link to the machine is closing — the office still holds the connection, but it no
 * longer takes a message — is kept, and delivered when the machine sends the held request again (docs/HELD-REQUESTS.md).
 * Before, it was marked "failed: the host is offline" and the machine's re-sent request was turned away.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

function office() {
  let open = true;
  const sent: { requestId: string; output: unknown }[] = [];
  const link: AgentLink = {
    rpc: () => Promise.reject(new Error('this test host runs nothing')),
    isOnline: () => true,
    respondHook: (_host, requestId, output) => (open ? (sent.push({ requestId, output }), true) : false),
    disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  return { eng, sent, close: () => (open = false), reopen: () => (open = true) };
}

async function held(o: ReturnType<typeof office>) {
  const p = (await o.eng.tasks.createProject({ name: 'Ops', policy: { autoAssign: false } })).id;
  const lena = o.eng.employees.create({ name: 'Lena', roleKey: 'devops', projectId: p, hostId: 'host-1', workingDir: '/tmp/x' }) as Employee;
  const session = { id: 's-1', employeeId: lena.id, hostId: 'host-1', status: 'running', runtime: 'interactive_cli' } as unknown as AgentSession;
  o.eng.core.put('session', session);
  const q = o.eng.comms.createQuestion({ kind: 'permission', channel: 'permission_hook', employee: lena, session, text: 'Lena wants to run: touch notes.txt', tool: { name: 'Bash', input: { command: 'touch notes.txt' } } } as never);
  o.eng.comms.holdHook(q, { hostId: 'host-1', requestId: 'r-1', kind: 'permission', toolInput: undefined, eventId: 'ev-1' });
  return q;
}

test('answered while the link is closing: kept, and delivered when the machine sends the request again', async () => {
  const o = office();
  const q = await held(o);
  o.close();
  await o.eng.comms.answer(q.id, { decision: 'allow' }, 'owner');
  assert.equal(o.eng.core.questions.require(q.id).status, 'answered', 'not given up: the machine may still hold it');
  // Then the office sees the link go, and the machine is back with the request it kept holding.
  o.eng.comms.hostGone('host-1');
  o.reopen();
  assert.equal(o.eng.comms.rejoinHook('host-1', 'r-2', { id: 'ev-1', payload: { hook_event_name: 'PermissionRequest' } }), true);
  assert.deepEqual(o.sent.map((s) => s.requestId), ['r-2']);
  assert.match(JSON.stringify(o.sent[0]!.output), /"behavior":"allow"/);
});

test('answered while the link is closing, and the machine never comes back with it: given up as for any held request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const o = office();
  const q = await held(o);
  o.close();
  await o.eng.comms.answer(q.id, { decision: 'allow' }, 'owner');
  o.eng.comms.hostGone('host-1');
  t.mock.timers.tick(o.eng.core.timings.hookRejoinMs ?? 120_000);
  const over = o.eng.core.questions.require(q.id);
  assert.equal(over.status, 'failed');
  assert.match(over.deliveryDetail ?? '', /no longer waiting when its machine came back/);
});
