/**
 * What a person said to an employee in the middle of a turn, handed to its machine to be shown after the next tool call
 * (`session.notes`), is not lost when the office restarts meanwhile — every Put live restarts it. Before, the office
 * kept only in memory what it had handed over: after a restart the message stayed "sent" for ever, never confirmed,
 * and never given again if the machine did not show it (seen live, 2026-12-18: owners' messages "sent" for days).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };

function office(store: Store) {
  const calls: Array<{ method: string; params: any }> = [];
  const link: AgentLink = { rpc: async (_h, rpc) => (calls.push(rpc as never), { ok: true } as never), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
  const eng = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0 } }, { send: () => undefined });
  return { eng, calls };
}

async function midTurn() {
  const store = new Store(':memory:');
  const a = office(store);
  a.eng.core.put('host', host);
  const kira = a.eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: host.id, workingDir: '/work/kira' });
  a.eng.core.put('session', { id: 's-1', employeeId: kira.id, hostId: host.id, mode: 'interactive_cli', status: 'running', activity: 'working', activitySince: new Date().toISOString(), inTurn: true, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false } } as never);
  const m = a.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Ana' }, fromOwner: true, personId: 'g-ana', toEmployeeId: kira.id, body: 'Use the blue logo.' } as never);
  await new Promise((r) => setTimeout(r, 50));
  const handed = a.calls.find((c) => c.method === 'session.notes' && c.params.notes.length)!;
  assert.ok(handed, 'handed to the machine for after the next tool call');
  assert.equal(a.eng.core.messages.get(m.id)!.delivery.via, 'tool_hook');
  // The office restarts (a new version): the same store, a new engine.
  const b = office(store);
  b.eng.comms.restore();
  return { b, m, kira, noteId: handed.params.notes[0].id as string };
}

test('shown after the restart: the machine says so with the id it was given — confirmed', async () => {
  const { b, m, noteId } = await midTurn();
  b.eng.comms.notesShown('s-1', [noteId]);
  assert.equal(b.eng.core.messages.get(m.id)!.delivery.status, 'confirmed');
});

test('the turn ends without it being shown: it goes again, the usual way — not left "sent" for ever', async () => {
  const { b, m } = await midTurn();
  b.eng.core.put('session', { ...b.eng.core.sessions.get('s-1')!, inTurn: false, activity: 'waiting_input' } as never);
  await new Promise((r) => setTimeout(r, 1200));
  const d = b.eng.core.messages.get(m.id)!.delivery;
  assert.notEqual(d.via, 'tool_hook', `given again (it is ${d.status} via ${d.via})`);
  assert.ok(b.calls.some((c) => c.method === 'session.notes' && c.params.notes.length === 0), 'and taken off the machine');
});

test('one handed over long ago (stuck before this was fixed) is not brought up again after a restart', async () => {
  const store = new Store(':memory:');
  const a = office(store);
  a.eng.core.put('host', host);
  const kira = a.eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: host.id, workingDir: '/work/kira' });
  a.eng.core.put('session', { id: 's-1', employeeId: kira.id, hostId: host.id, mode: 'interactive_cli', status: 'running', activity: 'idle', activitySince: new Date().toISOString(), inTurn: false, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false } } as never);
  const m = a.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Ana' }, fromOwner: true, personId: 'g-ana', toEmployeeId: kira.id, body: 'Old words.' } as never);
  await new Promise((r) => setTimeout(r, 50));
  const yesterday = new Date(Date.now() - 26 * 3600_000).toISOString();
  a.eng.core.put('message', { ...a.eng.core.messages.get(m.id)!, createdAt: yesterday, delivery: { status: 'sent', via: 'tool_hook', ts: yesterday, detail: 'Handed to Claude Code' } } as never);
  const b = office(store);
  b.eng.comms.restore();
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(b.eng.core.messages.get(m.id)!.delivery.status, 'sent');
  assert.ok(!b.calls.some((c) => JSON.stringify(c.params ?? {}).includes('Old words')), 'not given again');
});

test('handed over, and the session ends before it was taken: it waits for the next session — not "sent" for ever', async () => {
  // (Seen live, 2026-12-18: an owner's message handed to a Codex session at 07:18 — "waiting for turn acceptance" — and
  // the session ended 40 s later. The office forgot it: never taken, never given again.)
  const store = new Store(':memory:');
  const a = office(store);
  a.eng.core.put('host', host);
  const ceda = a.eng.employees.create({ name: 'Ceda', roleKey: 'backend', hostId: host.id, workingDir: '/work/ceda' });
  a.eng.core.put('session', { id: 's-c', employeeId: ceda.id, hostId: host.id, mode: 'interactive_cli', status: 'running', activity: 'waiting_input', activitySince: new Date().toISOString(), inTurn: false, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false } } as never);
  const m = a.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Lazar' }, fromOwner: true, personId: 'g-lazar', toEmployeeId: ceda.id, body: 'Do it again, properly.' } as never);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(a.eng.core.messages.get(m.id)!.delivery.status, 'sent', 'handed over, not taken yet');
  a.eng.comms.employeeSessionGone(ceda.id);
  assert.equal(a.eng.core.messages.get(m.id)!.delivery.status, 'queued', 'waits for the next session');
  assert.ok(a.eng.comms.pending(ceda.id));
});

test('a task\'s prompt handed to a session that ends is not kept for the next one: that one is told its task anyway', async () => {
  const store = new Store(':memory:');
  const a = office(store);
  a.eng.core.put('host', host);
  const ceda = a.eng.employees.create({ name: 'Ceda', roleKey: 'backend', hostId: host.id, workingDir: '/work/ceda' });
  a.eng.core.put('session', { id: 's-c', employeeId: ceda.id, hostId: host.id, mode: 'interactive_cli', status: 'running', activity: 'waiting_input', activitySince: new Date().toISOString(), inTurn: false, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false } } as never);
  a.eng.comms.deliver(ceda.id, 'TASK', 't-1', { kind: 'task', id: 't-1' }, 'New task from the boss — T-1: build it');
  await new Promise((r) => setTimeout(r, 300));
  a.eng.comms.employeeSessionGone(ceda.id);
  assert.equal(a.eng.comms.pending(ceda.id), false);
});
