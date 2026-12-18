/**
 * The central context's "person" layer (docs/CONTEXT.md): what one employee learns about how a person of the office
 * works, every colleague that person talks to knows — given with what the person says, not in the pack.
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
  ];
  const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  const p = (await eng.tasks.createProject({ name: 'Ops', policy: { autoAssign: false } })).id;
  const hire = (name: string) => eng.employees.create({ name, roleKey: 'devops', projectId: p, hostId: 'host-1', workingDir: '/tmp/x' }) as Employee;
  const fromAna = (to: Employee, body: string) => eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Ana (an owner of this office)' }, fromOwner: true, personId: 'p-ana', toEmployeeId: to.id, body });
  return { eng, hire, fromAna };
}

test('what one employee learns about a person, the next one they talk to knows', async () => {
  const { eng, hire, fromAna } = await office();
  const una = hire('Una');
  const vuk = hire('Vuk');
  fromAna(una, 'Too long. Give me ten short options next time.');
  // Una keeps it; without a name it is about whoever talked to her last.
  const fact = eng.context.propose(una, { layer: 'person', title: 'Wants options', text: 'Ana wants about ten short options to choose from, not one at a time.' }, null);
  assert.deepEqual([fact.layer, fact.scope, fact.status], ['person', 'p-ana', 'active']);
  // Vuk has never talked to Ana: what she says to him comes with it.
  fromAna(vuk, 'Name the new page.');
  const text = eng.comms.queued(vuk.id).map((d) => d.text).join('\n');
  assert.match(text, /What the office knows about Ana[\s\S]*Wants options[\s\S]*ten short options/);
  // A long job: a word to her first, so that she knows she was heard.
  assert.match(text, /first tell them in one line — message_person to "Ana" — that you saw it/);
  // Not in anybody's pack: it goes with her words only.
  assert.equal(eng.context.packFor(vuk).items.some((i) => i.id === fact.id), false);
  // By name too; an unknown name is refused.
  assert.equal(eng.context.propose(vuk, { layer: 'person', person: 'ana', title: 'Writes Serbian', text: 'Answer her in Serbian.' }, null).scope, 'p-ana');
  assert.throws(() => eng.context.propose(vuk, { layer: 'person', person: 'Zed', title: 'x', text: 'y' }, null), /Nobody of the office's people is called "Zed"/);
});

test('nobody talked to it: a person has to be named; a client on the portal and the office itself get no such lines', async () => {
  const { eng, hire } = await office();
  const una = hire('Una');
  assert.throws(() => eng.context.propose(una, { layer: 'person', title: 'x', text: 'y' }, null), /nobody has talked to you lately/);
  eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: una.id, body: 'Free time.', kind: 'system' });
  assert.doesNotMatch(eng.comms.queued(una.id).map((d) => d.text).join('\n'), /propose_context, layer "person"/);
});
