/**
 * What an employee brings to "the boss" — a tag, a question, a permission request, work to review — goes to the people
 * who work with it, not to every owner (the owner's word of 2026-12-18: requests about another owner's work reached
 * them). `CommunicationHub.peopleOf`; docs/TASKS.md.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const link: AgentLink = { rpc: () => Promise.reject(new Error('this test host runs nothing')), isOnline: () => true, respondHook: () => false, disconnect: () => undefined };

async function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.comms.people = () => [
    { id: 'owner', name: 'The boss', owner: true },
    { id: 'p-ana', name: 'Ana', owner: true },
    { id: 'p-ivo', name: 'Ivo', owner: true },
  ];
  const shared: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  const ivos: Host = { ...shared, id: 'host-ivo', name: "Ivo's computer", local: false, memberId: 'p-ivo', memberName: 'Ivo' };
  eng.core.put('host', shared);
  eng.core.put('host', ivos);
  const p = (await eng.tasks.createProject({ name: 'Ops', policy: { autoAssign: false } })).id;
  const hire = (name: string, hostId: string) => eng.employees.create({ name, roleKey: 'devops', projectId: p, hostId, workingDir: '/tmp/x' }) as Employee;
  return { eng, hire };
}

test('the person who talks to an employee gets what it brings to the boss; the others do not', async () => {
  const { eng, hire } = await office();
  const una = hire('Una', 'host-1');
  eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Ana (an owner of this office)' }, fromOwner: true, personId: 'p-ana', toEmployeeId: una.id, body: 'Look at the logs.' });
  assert.deepEqual(eng.comms.peopleOf(una.id), ['p-ana']);
  assert.deepEqual(eng.comms.notify({ kind: 'mention', severity: 'info', title: 'Una tagged you on T-1', employeeId: una.id }).for, ['p-ana']);
  assert.deepEqual(eng.comms.notify({ kind: 'review', severity: 'info', title: 'T-1 needs your review', employeeId: una.id }).for, ['p-ana']);
  const q = eng.comms.createQuestion({ kind: 'permission', channel: 'system', employee: una, session: null, text: 'Una wants to run: rm -rf build' });
  assert.deepEqual(q.for, ['p-ana']);
  // The last person to talk to it is the one: Ivo takes over.
  eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Ivo (an owner of this office)' }, fromOwner: true, personId: 'p-ivo', toEmployeeId: una.id, body: 'I have this now.' });
  assert.deepEqual(eng.comms.peopleOf(una.id), ['p-ivo']);
});

test("an employee on a member's own computer: that member, and whoever talks to it", async () => {
  const { eng, hire } = await office();
  // (Moved there as a whole: its project's folder is on that computer.)
  const vuk = eng.core.put('employee', { ...hire('Vuk', 'host-1'), hostId: 'host-ivo' });
  assert.deepEqual(eng.comms.peopleOf(vuk.id), ['p-ivo']);
  eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Ana' }, fromOwner: true, personId: 'p-ana', toEmployeeId: vuk.id, body: 'Help me with this.' });
  assert.deepEqual(eng.comms.peopleOf(vuk.id).sort(), ['p-ana', 'p-ivo']);
});

test('nobody in particular: every owner, as before; what only an owner decides and the office\'s own news stay everyone\'s', async () => {
  const { eng, hire } = await office();
  const una = hire('Una', 'host-1');
  assert.deepEqual(eng.comms.peopleOf(una.id), []);
  assert.equal(eng.comms.notify({ kind: 'mention', severity: 'info', title: 'Una tagged you', employeeId: una.id }).for, undefined);
  eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Ana' }, fromOwner: true, personId: 'p-ana', toEmployeeId: una.id, body: 'Hi.' });
  assert.equal(eng.comms.createQuestion({ kind: 'permission', channel: 'system', employee: una, session: null, text: 'Una wants to run: swaks --to x', ownerOnly: true }).for, undefined);
  assert.equal(eng.comms.notify({ kind: 'session_lost', severity: 'warning', title: 'Una went offline', employeeId: una.id }).for, undefined);
  // Somebody the office no longer knows (their invitation was taken back) is nobody to send it to.
  eng.comms.people = () => [{ id: 'owner', name: 'The boss', owner: true }];
  assert.deepEqual(eng.comms.peopleOf(una.id), []);
});
