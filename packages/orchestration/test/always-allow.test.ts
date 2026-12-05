/** "Always allow" on a held high-risk command (`always-allow.ts`, docs/HELD-REQUESTS.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { DEFAULT_HIGH_RISK_PATTERNS, Engine, HIGH_RISK_LABELS, alwaysAllows, riskPatternsFor, risksOf, type AgentLink } from '../src/index.ts';

const link: AgentLink = { rpc: () => Promise.reject(new Error('this test host runs nothing')), isOnline: () => true, respondHook: () => false, disconnect: () => undefined };

test('why a command is high-risk: every pattern it matches, in words; allowed only when all of them are', () => {
  const all = riskPatternsFor(undefined);
  assert.equal(all.length, DEFAULT_HIGH_RISK_PATTERNS.length);
  // Each default pattern has its words.
  assert.equal(HIGH_RISK_LABELS.length, DEFAULT_HIGH_RISK_PATTERNS.length);
  assert.deepEqual(risksOf('PW=$(vault get x); echo "$PW" | sudo -S -p "" test -r /etc/x', all).map((r) => r.label), ['sudo']);
  assert.deepEqual(risksOf('git push origin main && sudo systemctl restart web', all).map((r) => r.label), ['git push', 'sudo']);
  assert.deepEqual(risksOf('ls -la', all), []);
  assert.deepEqual(risksOf('deploy-thing --now', riskPatternsFor({ policy: { highRiskPatterns: ['deploy-thing'] } } as never)).map((r) => r.label), ["the project's pattern deploy-thing"]);
  const sudo = DEFAULT_HIGH_RISK_PATTERNS.find((p) => p.includes('sudo'))!;
  const e = { alwaysAllowed: [{ pattern: sudo, label: 'sudo', by: 'An owner', at: '' }] };
  assert.equal(alwaysAllows(e, risksOf('sudo -n true', all)), true);
  assert.equal(alwaysAllows(e, risksOf('git push && sudo -n true', all)), false, 'another reason is still asked about');
  assert.equal(alwaysAllows(e, []), false, 'nothing matched: asked');
  assert.equal(alwaysAllows({}, risksOf('sudo -n true', all)), false);
});

test('only an owner, on a held high-risk request, and only with allow; a manager in the boss\'s place may not', async () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  const p = (await eng.tasks.createProject({ name: 'Ops', policy: { autoAssign: false } })).id;
  const una = eng.employees.create({ name: 'Una', roleKey: 'devops', projectId: p, hostId: host.id, workingDir: '/tmp/x' }) as Employee;
  const risks = risksOf('sudo -n true', riskPatternsFor(undefined));
  const ask = () => eng.comms.createQuestion({ kind: 'permission', channel: 'system', employee: una, session: null, text: 'Una wants to run: sudo -n true', tool: { name: 'Bash', input: { command: 'sudo -n true' } }, risks });
  const q = ask();
  await assert.rejects(eng.comms.answer(q.id, { decision: 'allow', always: true }, 'member:Cole', null, { owner: false }), /Only an owner/);
  await assert.rejects(eng.comms.answer(q.id, { decision: 'deny', always: true }, 'owner'), /Only a held high-risk command/);
  const plain = eng.comms.createQuestion({ kind: 'permission', channel: 'system', employee: una, session: null, text: 'Una wants to run: ls', tool: { name: 'Bash', input: { command: 'ls' } } });
  await assert.rejects(eng.comms.answer(plain.id, { decision: 'allow', always: true }, 'owner'), /Only a held high-risk command/);
  // Patching the employee cannot set it.
  eng.employees.update(una.id, { alwaysAllowed: [{ pattern: '.*', label: 'everything', by: 'me', at: '' }] } as never, 'member:Cole');
  assert.equal(eng.core.employees.require(una.id).alwaysAllowed, undefined);
  const done = await eng.comms.answer(q.id, { decision: 'allow', always: true }, 'member:Ana', null, { owner: true });
  assert.equal(done.always, true);
  assert.deepEqual(eng.core.employees.require(una.id).alwaysAllowed?.map((a) => [a.label, a.by]), [['sudo', 'Ana']]);
  // Said again: kept once.
  await eng.comms.answer(ask().id, { decision: 'allow', always: true }, 'owner');
  assert.deepEqual(eng.core.employees.require(una.id).alwaysAllowed?.map((a) => [a.label, a.by]), [['sudo', 'The boss']]);
  eng.comms.forgetAlwaysAllowed(una.id, null, 'owner');
  assert.deepEqual(eng.core.employees.require(una.id).alwaysAllowed, []);
});
