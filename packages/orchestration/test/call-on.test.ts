import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { handleMcpPost } from '@orchestrator/integrations';
import { Engine, type AgentLink } from '../src/index.ts';
import { CALL_SAY_AFTER_MS, CALL_WAIT_MS, CALL_WHIPS, QUESTION_COME_AFTER_MS } from '../src/call-on.ts';
import type { SaidLine } from '../src/office-chat.ts';

/**
 * An employee comes over to a person (docs/OFFICE-CHAT.md, "Coming to you"; the owner, 2026-12-13: "come over to them
 * and say it in the chat… if the owner does not answer, they crack the whip at him… a tool to check which owners are
 * in the office right now").
 */
const link: AgentLink = { rpc: async () => ({ ok: true }) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
let eng: Engine;
let here: Set<string>;
let whips: Array<[string, string]>;
let said: SaidLine[];
const id: Record<string, string> = {};
const call = async (who: string, name: string, args: Record<string, unknown> = {}) => {
  const employee = eng.core.employees.require(id[who]!);
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session: { id: `s-${who}`, employeeId: employee.id, hostId: employee.hostId } as any });
  return { text: String(res.body.result?.content?.[0]?.text ?? JSON.stringify(res.body)), isError: res.body.result?.isError === true };
};
const calling = (who: string) => eng.core.employees.require(id[who]!).callingOn;
const inbox = () => eng.core.notifications.filter((n) => n.kind === 'message');

beforeEach(async () => {
  eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'box', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  eng.core.put('host', { ...host, id: 'pc', name: "Ana's computer", local: false, memberId: 'g-ana', memberName: 'Ana' } as Host);
  id.Ava = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'box', workingDir: '/tmp/ava' }).id;
  id.Mil = eng.employees.create({ name: 'Mil', roleKey: 'backend', hostId: 'pc', workingDir: '/tmp/mil' }).id;
  for (const n of ['Ava', 'Mil']) eng.core.put('session', { id: `s-${n}`, employeeId: id[n], hostId: n === 'Ava' ? 'box' : 'pc', status: 'running', activity: 'idle', runtime: 'interactive_cli', startedAt: new Date().toISOString() } as any);
  eng.comms.people = () => [
    { id: 'owner', name: 'Root', owner: true },
    { id: 'g-ana', name: 'Ana', owner: false },
    { id: 'g-vera', name: 'Vera Owner', owner: true },
  ];
  here = new Set(['owner', 'g-ana']);
  whips = [];
  said = [];
  eng.callOn.here = (p) => here.has(p);
  eng.callOn.whip = (e, p) => (whips.push([e, p]), true);
  eng.officeChat.onSaid = (l) => said.push(l);
});

test('who_is_here: who of the people is in the office now — from anywhere, everyone', async () => {
  const r = await call('Ava', 'who_is_here');
  assert.match(r.text, /In the office now: Root \(the boss\), Ana \(a colleague\)\./);
  assert.match(r.text, /Not in now: Vera Owner \(an owner\)\./);
  const m = await call('Mil', 'who_is_here');
  assert.match(m.text, /In the office now: Root \(the boss\), Ana \(your boss: this is their computer\)\.\nNot in now: Vera Owner \(an owner\)\./);
});

test('in person: it walks over, says it in the chat, and an answer near it ends the call', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = await call('Ava', 'message_person', { to: 'boss', message: 'The release is ready to go.', how: 'in_person' });
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /^On your way to Root/);
  assert.deepEqual([calling('Ava')?.personId, calling('Ava')?.whips], ['owner', 0]);
  assert.equal(inbox().length, 0, 'not in the Inbox: said face to face');
  t.mock.timers.tick(CALL_SAY_AFTER_MS + 10);
  assert.deepEqual(said.map((l) => [l.name, l.text]), [['Ava', 'Root, The release is ready to go.']]);
  eng.officeChat.heard({ id: 'owner', name: 'Root', owner: true, boss: true }, 'Ship it.', [id.Ava!]);
  assert.equal(calling('Ava'), null);
});

test('from a member\'s computer, over in person to another owner who is here', async () => {
  here.add('g-vera');
  const r = await call('Mil', 'message_person', { to: 'Vera Owner', message: 'Lazar waits for you.', how: 'in_person' });
  assert.match(r.text, /^On your way to Vera Owner/);
  assert.equal(calling('Mil')?.personId, 'g-vera');
});

test('no answer: the whip every two minutes, three times, then it is left in the Inbox and the call is over', async () => {
  await call('Ava', 'message_person', { to: 'Ana', message: 'Your login page has a bug.', how: 'in_person' });
  const since = Date.parse(calling('Ava')!.since);
  for (let i = 1; i <= CALL_WHIPS; i++) {
    eng.callOn.tick(since + CALL_SAY_AFTER_MS + i * CALL_WAIT_MS - 1000);
    assert.equal(whips.length, i - 1, 'not before its time');
    eng.callOn.tick(since + CALL_SAY_AFTER_MS + i * CALL_WAIT_MS + 1);
    assert.deepEqual(whips.at(-1), [id.Ava, 'g-ana']);
  }
  eng.callOn.tick(since + CALL_SAY_AFTER_MS + (CALL_WHIPS + 1) * CALL_WAIT_MS + 1);
  assert.equal(whips.length, CALL_WHIPS);
  assert.equal(calling('Ava'), null);
  const n = inbox().at(-1)!;
  assert.deepEqual([n.for, n.title], [['g-ana'], 'Ava came by to tell you: Your login page has a bug.']);
});

test('nobody to go to, or switched off: the Inbox, and it is told why', async () => {
  here.clear();
  const r = await call('Ava', 'message_person', { to: 'boss', message: 'News.', how: 'in_person' });
  assert.match(r.text, /^Sent to the boss: it is in their Inbox.*No owner is in the office now: it went to the Inbox instead/);
  here.add('owner');
  eng.core.updateSettings({ comeToYou: false });
  const s = await call('Ava', 'message_person', { to: 'boss', message: 'News again.', how: 'in_person' });
  assert.match(s.text, /switched off: it went to the Inbox instead/);
  assert.equal(calling('Ava') ?? null, null);
  // The person leaves while it is on its way: in their Inbox at once.
  eng.core.updateSettings({ comeToYou: true });
  await call('Ava', 'message_person', { to: 'boss', message: 'Third.', how: 'in_person' });
  here.clear();
  eng.callOn.tick();
  assert.equal(calling('Ava'), null);
  assert.equal(inbox().at(-1)!.title, 'Ava came by to tell you: Third.');
});

test('a question that waits for an owner who is here: its employee goes over — once — and answering it ends the call', () => {
  const q = eng.comms.createQuestion({ kind: 'question', channel: 'mcp', employee: eng.core.employees.require(id.Ava!), session: null, text: 'Which database should the shop use?' } as any);
  const born = Date.parse(q.createdAt);
  eng.callOn.tick(born + QUESTION_COME_AFTER_MS - 1000);
  assert.equal(calling('Ava') ?? null, null, 'not yet');
  eng.callOn.tick(born + QUESTION_COME_AFTER_MS + 1);
  assert.equal(calling('Ava')?.questionId, q.id);
  assert.match(calling('Ava')!.text, /Which database/);
  eng.core.put('question', { ...eng.core.questions.require(q.id), status: 'answered' });
  eng.callOn.tick(born + QUESTION_COME_AFTER_MS + 20_000);
  assert.equal(calling('Ava'), null);
  assert.equal(inbox().length, 0, 'a question is in the Inbox already: nothing more');
  eng.callOn.tick(born + QUESTION_COME_AFTER_MS + 40_000);
  assert.equal(calling('Ava'), null, 'once a question');
});
