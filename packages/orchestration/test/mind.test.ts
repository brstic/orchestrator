import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Host, Message } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { handleMcpPost } from '@orchestrator/integrations';
import { Engine, type AgentLink } from '../src/index.ts';
import { FREE_AFTER_MS, FREE_EVERY_MS, DOING_MS } from '../src/mind.ts';
import type { SaidLine } from '../src/office-chat.ts';

/**
 * Employees decide for themselves what to do with their free time, with their own model as the mind (docs/ALIVE.md; the
 * owner, 2026-12-13: "really use their LLM as a brain — owners must have the impression the agents are alive").
 */
const link: AgentLink = { rpc: async () => ({ ok: true }) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
let eng: Engine;
let here: Set<string>;
let said: SaidLine[];
const id: Record<string, string> = {};
const T0 = Date.parse('2026-12-13T12:00:00Z');

const session = (who: string, activity = 'idle', since = T0 - 10 * 60_000) =>
  eng.core.put('session', { id: `s-${who}`, employeeId: id[who], hostId: eng.core.employees.require(id[who]!).hostId, status: 'running', activity, activitySince: new Date(since).toISOString(), runtime: 'interactive_cli', startedAt: new Date(since).toISOString() } as any);
const office = (to: string) => eng.core.messages.filter((m) => m.toEmployeeId === id[to] && m.channel === 'office');
const emp = (who: string) => eng.core.employees.require(id[who]!);
const tool = async (who: string, name: string, args: Record<string, unknown> = {}) => {
  const employee = emp(who);
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session: { id: `s-${who}`, employeeId: employee.id, hostId: employee.hostId } as any });
  return { text: String(res.body.result?.content?.[0]?.text ?? JSON.stringify(res.body)), isError: res.body.result?.isError === true };
};
const ends = (who: string, m: Message, words: string) => eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id[who], data: { turnParty: eng.comms.partyOfMessage(m), lastMessage: words } } as any);

beforeEach(() => {
  eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'box', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  // (Free time one at a time, apart, is its own test: here several may begin together.)
  eng.core.timings.freeSpacingMs = 0;
  eng.core.put('host', host);
  eng.core.put('host', { ...host, id: 'pc', name: "Ana's computer", local: false, memberId: 'g-ana', memberName: 'Ana' } as Host);
  id.Ava = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'box', workingDir: '/tmp/ava' }).id;
  id.Bo = eng.employees.create({ name: 'Bo', roleKey: 'frontend', hostId: 'box', workingDir: '/tmp/bo' }).id;
  id.Mil = eng.employees.create({ name: 'Mil', roleKey: 'backend', hostId: 'pc', workingDir: '/tmp/mil' }).id;
  for (const n of ['Ava', 'Bo', 'Mil']) session(n);
  eng.comms.people = () => [
    { id: 'owner', name: 'Root', owner: true },
    { id: 'g-ana', name: 'Ana', owner: true },
  ];
  here = new Set(['owner']);
  said = [];
  eng.callOn.here = (p) => here.has(p);
  eng.officeChat.onSaid = (l) => said.push(l);
});

test('free time: an employee idle for a while, while somebody is in, is asked what it does — once in a while, not when nobody sees it', () => {
  const asked = eng.mind.tick(T0);
  assert.deepEqual(asked.sort(), [id.Ava, id.Bo].sort(), 'Mil works on Ana\'s computer, and Ana is not in');
  assert.match(office('Ava').at(-1)!.body, /this is your free time in the office/);
  assert.match(office('Ava').at(-1)!.body, /Bo \(frontend\) — free/);
  assert.deepEqual(eng.mind.tick(T0 + 60_000), [], 'not again so soon');
  here.clear();
  assert.deepEqual(eng.mind.tick(T0 + FREE_EVERY_MS + 1), [], 'nobody in the office to see it');
  here.add('g-ana');
  assert.ok(eng.mind.tick(T0 + FREE_EVERY_MS + 2).includes(id.Mil!), 'Ana is in now: her own employee has its free time');
});

test('free time: real Claude Code rests at its prompt as waiting_input — free too, unless it waits on someone or has a task going', () => {
  session('Ava', 'waiting_input');
  session('Bo', 'waiting_input');
  eng.core.put('session', { ...eng.core.sessions.get('s-Bo')!, waitingOn: { kind: 'answer' } } as any);
  assert.deepEqual(eng.mind.tick(T0), [id.Ava]);
});

test('free time: not while working, not idle long enough, not when switched off', () => {
  session('Ava', 'working');
  session('Bo', 'idle', T0 - FREE_AFTER_MS + 30_000);
  assert.deepEqual(eng.mind.tick(T0), []);
  session('Ava');
  eng.core.updateSettings({ freeTime: false } as any);
  assert.deepEqual(eng.mind.tick(T0), []);
});

test('go: where it decides — the break room, a colleague, a person who is in, back to its desk; not into another member\'s room', async () => {
  assert.match((await tool('Ava', 'go', { where: 'break room' })).text, /You go to the break room/);
  assert.equal(emp('Ava').doing?.kind, 'break');
  assert.match((await tool('Ava', 'go', { where: 'Bo' })).text, /They are free/);
  assert.deepEqual([emp('Ava').doing?.kind, emp('Ava').doing?.targetId], ['visit', id.Bo]);
  assert.match((await tool('Ava', 'go', { where: 'Root' })).text, /You walk up to Root/);
  assert.equal(emp('Ava').doing?.kind, 'person');
  const away = await tool('Ava', 'go', { where: 'Ana' });
  assert.equal(away.isError, true);
  assert.match(away.text, /Ana is not in the office now/);
  const other = await tool('Ava', 'go', { where: 'Mil' });
  assert.equal(other.isError, true);
  assert.match(other.text, /another member's room/);
  assert.match((await tool('Ava', 'go', { where: 'desk' })).text, /back to your desk/);
  assert.equal((await tool('Ava', 'go', { where: 'the moon' })).isError, true);
});

test('gone over to a free colleague, what it says starts a real talk between the two', async () => {
  eng.mind.tick(T0);
  await tool('Ava', 'go', { where: 'Bo' });
  ends('Ava', office('Ava').at(-1)!, 'Hey Bo — that retry trick you used on the importer saved me an hour.');
  assert.equal(said.at(-1)!.text, 'Hey Bo — that retry trick you used on the importer saved me an hour.');
  const toBo = office('Bo').at(-1)!;
  assert.equal(toBo.from.kind, 'employee');
  assert.match(toBo.body, /retry trick/);
  ends('Bo', toBo, 'Glad it helped! Back off exponentially, never in a tight loop.');
  assert.match(office('Ava').at(-1)!.body, /Back off exponentially/, 'and Ava hears the answer');
});

test('a gesture it decides is put on it for every window; what it went to do is over after a while', async () => {
  assert.match((await tool('Ava', 'gesture', { name: 'wave' })).text, /You wave/);
  assert.equal(emp('Ava').gesture?.name, 'wave');
  assert.equal((await tool('Ava', 'gesture', { name: 'moonwalk' })).isError, true);
  await tool('Ava', 'go', { where: 'break room' });
  eng.mind.tick(Date.now() + DOING_MS + 1000);
  assert.equal(emp('Ava').doing, null);
});

test('a person walks up to an employee: it is told who, and reacts as it likes — not twice in a row, not when switched off', () => {
  assert.equal(eng.mind.approached({ id: 'owner', name: 'Root', owner: true, boss: true }, id.Ava!, T0), true);
  assert.match(office('Ava').at(-1)!.body, /The boss just walked up to you/);
  assert.equal(eng.mind.approached({ id: 'owner', name: 'Root', owner: true, boss: true }, id.Ava!, T0 + 60_000), false);
  session('Bo', 'working');
  assert.equal(eng.mind.approached({ id: 'owner', name: 'Root', owner: true, boss: true }, id.Bo!, T0), false, 'busy working: no');
  eng.core.updateSettings({ freeTime: false } as any);
  assert.equal(eng.mind.approached({ id: 'g-ana', name: 'Ana', owner: true, boss: false }, id.Ava!, T0), false);
});

test('go: something to do in the break room — darts, coffee, the plant…; the picture puts it there, and it is reminded next time what it did', async () => {
  assert.match((await tool('Ava', 'go', { where: 'darts' })).text, /dartboard/);
  assert.equal(emp('Ava').doing?.kind, 'break');
  assert.equal(emp('Ava').doing?.act, 'darts');
  assert.match((await tool('Bo', 'go', { where: 'water the plant' })).text, /water the big plant/);
  assert.equal(emp('Bo').doing?.act, 'plant', '"water the plant" is the plant, not the cooler');
  assert.equal((await tool('Bo', 'go', { where: 'kafa' })).isError, false);
  assert.equal(emp('Bo').doing?.act, 'coffee');
  assert.equal((await tool('Bo', 'go', { where: 'break room' })).isError, false);
  assert.equal(emp('Bo').doing?.act, undefined, 'just the break room: the picture chooses what it does there');
  // Next free time, Ava is told who is in the break room and at what, and what it did itself last time.
  await tool('Bo', 'go', { where: 'darts' });
  const prompt = eng.mind.freeTimePrompt(emp('Ava'), Date.now() + 5 * 60_000);
  assert.match(prompt, /In the break room now: Bo \(darts\)/);
  assert.match(prompt, /What you did with your last free time: played darts in the break room \(5 min ago\)/);
});

test('gesture: the small things people do too — a nod, a laugh, a look at the watch; nothing that is not one', async () => {
  for (const name of ['nod', 'laugh', 'headShake', 'facepalm', 'stretch', 'think', 'checkWatch']) {
    const r = await tool('Ava', 'gesture', { name });
    assert.equal(r.isError, false, name);
    assert.equal(emp('Ava').gesture?.name, name);
  }
  assert.match((await tool('Ava', 'gesture', { name: 'checkWatch' })).text, /look at your watch/);
  assert.equal((await tool('Ava', 'gesture', { name: 'yawn' })).isError, true, 'no tired looks: they work at full (the owner, 2026-12-16)');
});

test('free time leans toward the others: it names a free colleague to go to — one of the same project first — and something real to talk about; quiet only with nothing at all', () => {
  // (The live office, 2026-12-17: told "nothing is required of you … end with NO_REPLY to stay quiet", nearly every
  // employee answered NO_REPLY every time — an office where nobody speaks. The owner: "agents must be alive, talk to
  // each other, plan, improve".)
  const p = { id: 'p-co', name: 'Checkout' };
  eng.core.put('project', { id: p.id, name: p.name, status: 'active', createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() } as never);
  eng.core.put('employee', { ...emp('Ava'), projectId: p.id });
  eng.core.put('employee', { ...emp('Bo'), projectId: p.id });
  eng.core.put('task', { id: 't-cp', projectId: p.id, title: 'Card payments', status: 'DONE', assigneeId: id.Bo, updatedAt: new Date(T0 - 60_000).toISOString(), createdAt: new Date(T0 - 60_000).toISOString() } as never);
  const prompt = eng.mind.freeTimePrompt(emp('Ava'), T0);
  assert.doesNotMatch(prompt, /Nothing is required of you/);
  assert.match(prompt, /Someone to go to: Bo/);
  assert.match(prompt, /also works on Checkout/);
  assert.match(prompt, /"Card payments"/, 'something real: what Bo worked on last');
  assert.match(prompt, /what comes next|could be better/, 'to plan and to improve, not only to chat');
  assert.match(prompt, /NO_REPLY only if/);
  // Nobody free: no colleague is named; going somewhere is still said.
  session('Bo', 'working');
  assert.doesNotMatch(eng.mind.freeTimePrompt(emp('Ava'), T0), /Someone to go to/);
});

test('free at the same time: each is told about the other — being told of one\'s own free time is not being in a conversation', () => {
  // (Live, 2026-12-17: told one after another in the same tick, the later ones were given nobody to go to — the
  // earlier ones counted as already talking because the office had just told them their own free time.)
  eng.mind.tick(T0);
  assert.match(office('Ava').at(-1)!.body, /Someone to go to: Bo/);
  assert.match(office('Bo').at(-1)!.body, /Someone to go to: Ava/);
});

test('free, with nothing open in their project: they are asked to look at it and propose one thing it needs — once a day, never over open work', () => {
  // (The owner, 2026-12-17: "agents must be more and more autonomous, work by themselves".)
  eng.core.put('project', { id: 'p-shop', name: 'Shop', status: 'active', createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() } as never);
  eng.core.put('employee', { ...emp('Ava'), projectId: 'p-shop' });
  eng.core.put('task', { id: 't-old', projectId: 'p-shop', title: 'Old', status: 'DONE', assigneeId: id.Ava, updatedAt: new Date(T0 - 3600_000).toISOString(), createdAt: new Date(T0 - 3600_000).toISOString() } as never);
  // (What it was told is taken as delivered: no tmux here.)
  eng.comms.pending = () => 0 as never;
  eng.mind.tick(T0);
  const first = office('Ava').at(-1)!.body;
  assert.match(first, /Nothing is open in Shop/);
  assert.match(first, /propose_tasks/);
  const asked = () => office('Ava').filter((m) => /Nothing is open in Shop/.test(m.body)).length;
  // Not again the same day (though asked about its free time again).
  const before = office('Ava').length;
  eng.mind.tick(T0 + FREE_EVERY_MS + 1);
  assert.equal(office('Ava').length, before + 1, 'asked about its free time again');
  assert.equal(asked(), 1);
  // Open work in the project: not asked, whatever the day.
  eng.core.put('task', { id: 't-new', projectId: 'p-shop', title: 'New', status: 'BACKLOG', released: false, assigneeId: null, updatedAt: new Date(T0).toISOString(), createdAt: new Date(T0).toISOString() } as never);
  eng.mind.tick(T0 + 2 * 86_400_000);
  assert.equal(office('Ava').length, before + 2);
  assert.equal(asked(), 1);
});

test('nobody in the office: no free time is spent on a show — but one with nothing open in its project still looks for work, once a day', () => {
  eng.comms.pending = () => 0 as never;
  here.clear();
  eng.core.put('project', { id: 'p-shop', name: 'Shop', status: 'active', createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() } as never);
  eng.core.put('employee', { ...emp('Ava'), projectId: 'p-shop' });
  const asked = eng.mind.tick(T0);
  assert.deepEqual(asked, [id.Ava], 'Bo has no project: nothing for it while nobody is in');
  const body = office('Ava').at(-1)!.body;
  assert.match(body, /Nothing is open in Shop/);
  assert.doesNotMatch(body, /break room|Someone to go to/, 'no show for nobody');
  assert.deepEqual(eng.mind.tick(T0 + FREE_EVERY_MS + 1), [], 'once a day');
});

test("free, while ready work in its project waits for a colleague who is busy: told it may take it over — once a day per task", () => {
  // (The owner, 2026-12-17: "agents must be more and more autonomous, work by themselves" — ready work sat for hours
  // behind one busy colleague while others of the same project were free.)
  eng.comms.pending = () => 0 as never;
  eng.core.put('project', { id: 'p-shop', name: 'Shop', status: 'active', createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() } as never);
  for (const n of ['Ava', 'Bo']) eng.core.put('employee', { ...emp(n), projectId: 'p-shop' });
  session('Bo', 'working', T0 - 60_000);
  const t = (key: string, ago: number, extra = {}) => eng.core.put('task', { id: key, key, projectId: 'p-shop', title: `Work ${key}`, status: 'READY', released: true, assigneeId: id.Bo, personId: null, kind: 'feature', priority: 'normal', updatedAt: new Date(T0 - ago).toISOString(), createdAt: new Date(T0 - ago).toISOString(), ...extra } as never);
  t('T-1', 3 * 3600_000);
  t('T-2', 10 * 60_000); // only just ready: Bo may be at it soon
  // The owner keeps the board to themselves: not a word of it.
  eng.core.settings.employeesManageBoard = false;
  eng.mind.tick(T0);
  assert.ok(office('Ava').length && !office('Ava').some((m) => /has waited/.test(m.body)));
  eng.core.settings.employeesManageBoard = true;
  eng.mind.tick(T0 + FREE_EVERY_MS + 1);
  const body = office('Ava').at(-1)!.body;
  assert.match(body, /T-1 "Work T-1" has waited 3 h for Bo, who is busy/);
  assert.match(body, /give_task/);
  assert.doesNotMatch(body, /T-2/);
  // Not again for the same task the same day.
  eng.mind.tick(T0 + 2 * FREE_EVERY_MS + 2);
  assert.equal(office('Ava').filter((m) => /has waited/.test(m.body)).length, 1);
});

test('once a day holds across a restart of the office (every new version restarts it)', () => {
  eng.comms.pending = () => 0 as never;
  here.clear();
  eng.core.put('project', { id: 'p-shop', name: 'Shop', status: 'active', createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() } as never);
  eng.core.put('employee', { ...emp('Ava'), projectId: 'p-shop' });
  assert.deepEqual(eng.mind.tick(T0), [id.Ava]);
  // The office restarts on the same store.
  const store = eng.core.store;
  eng = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.comms.pending = () => 0 as never;
  eng.core.put('session', { ...eng.core.sessions.require('s-Ava') });
  assert.deepEqual(eng.mind.tick(T0 + FREE_EVERY_MS + 1), [], 'not asked again the same day');
});

test('ready work is offered only to one whose role takes that kind of work (seen live: SEO offered to the documentation engineer)', () => {
  eng.comms.pending = () => 0 as never;
  eng.core.put('project', { id: 'p-shop', name: 'Shop', status: 'active', createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() } as never);
  for (const n of ['Ava', 'Bo']) eng.core.put('employee', { ...emp(n), projectId: 'p-shop' });
  eng.core.put('employee', { ...emp('Ava'), roleKey: 'docs' });
  session('Bo', 'working', T0 - 60_000);
  eng.core.put('task', { id: 'T-9', key: 'T-9', projectId: 'p-shop', title: 'Search Console and feeds', status: 'READY', released: true, assigneeId: id.Bo, personId: null, kind: 'feature', priority: 'normal', updatedAt: new Date(T0 - 3 * 3600_000).toISOString(), createdAt: new Date(T0 - 3 * 3600_000).toISOString() } as never);
  eng.mind.tick(T0);
  assert.ok(office('Ava').length, 'still told about its free time');
  assert.ok(!office('Ava').some((m) => /has waited/.test(m.body)), 'not a documentation engineer’s feature');
  // Docs work, though, is.
  eng.core.put('task', { id: 'T-10', key: 'T-10', projectId: 'p-shop', title: 'Write the setup guide', status: 'READY', released: true, assigneeId: id.Bo, personId: null, kind: 'docs', priority: 'normal', updatedAt: new Date(T0 - 3 * 3600_000).toISOString(), createdAt: new Date(T0 - 3 * 3600_000).toISOString() } as never);
  eng.mind.tick(T0 + FREE_EVERY_MS + 1);
  assert.match(office('Ava').at(-1)!.body, /T-10 "Write the setup guide" has waited/);
});

test('free, with a colleague\'s request to it unanswered for half an hour: reminded to answer it — once a day per request, not for a week-old one', () => {
  // (Seen live, 2026-12-17: a request between two colleagues stood open for hours, and some since November — nothing
  // brought it back to the one it was addressed to once its turn had passed.)
  eng.comms.pending = () => 0 as never;
  const req = (cid: string, ago: number, status = 'open') => eng.core.put('collab', { id: cid, fromEmployeeId: id.Bo, toEmployeeId: id.Ava, projectId: null, taskId: null, summary: `Need the render ${cid}`, detail: '', status, response: null, responderTaskId: null, createdAt: new Date(T0 - ago).toISOString(), resolvedAt: null } as never);
  req('c-new', 10 * 60_000); // just asked: may come yet
  req('c-old', 9 * 86_400_000); // left for a week: not brought up
  req('c-done', 3 * 3600_000, 'resolved');
  eng.mind.tick(T0);
  assert.ok(!office('Ava').some((m) => /unanswered/.test(m.body)));
  req('c-1', 2 * 3600_000);
  eng.mind.tick(T0 + FREE_EVERY_MS + 1);
  const body = office('Ava').at(-1)!.body;
  assert.match(body, /Bo asked you 2 h ago: "Need the render c-1"/);
  assert.match(body, /respond_to_request/);
  assert.match(body, /c-1/);
  assert.doesNotMatch(body, /c-new|c-old|c-done/);
  eng.mind.tick(T0 + 2 * FREE_EVERY_MS + 2);
  assert.equal(office('Ava').filter((m) => /render c-1"/.test(m.body)).length, 1, 'not again the same day');
});

test('a request to a colleague who stays busy: after two hours it is told between its turns — once a day per request', () => {
  eng.comms.pending = () => 0 as never;
  session('Ava', 'working', T0 - 60_000);
  const sys = () => eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && /has no answer yet/.test(m.body));
  eng.core.put('collab', { id: 'c-9', fromEmployeeId: id.Bo, toEmployeeId: id.Ava, projectId: null, taskId: null, summary: 'Send me the original shots', detail: '', status: 'open', response: null, responderTaskId: null, createdAt: new Date(T0 - 90 * 60_000).toISOString(), resolvedAt: null } as never);
  eng.mind.tick(T0);
  assert.equal(sys().length, 0, 'not yet: an hour and a half');
  eng.mind.tick(T0 + 31 * 60_000);
  assert.equal(sys().length, 1);
  assert.match(sys()[0]!.body, /Bo asked you 2 h ago.*Send me the original shots.*respond_to_request/s);
  eng.mind.tick(T0 + 3 * 3600_000);
  assert.equal(sys().length, 1, 'once a day');
});

test('free time left unspent again and again (NO_REPLY, nothing done): asked less and less often — back to usual once it does something or has had work', async () => {
  // (Seen live, 2026-12-18: three employees asked every hour, all day, answered NO_REPLY every time — a turn each, for nothing.)
  session('Bo', 'working');
  // (Each question is taken in at once here: what was told is not still on its way at the next one.)
  eng.comms.pending = () => false;
  // (What it says is stamped with the real clock, this test runs on its own: not a talk still going on.)
  eng.officeChat.chatting = () => [];
  const ask = async (at: number) => eng.mind.tick(at).includes(id.Ava!);
  const quiet = () => ends('Ava', office('Ava').at(-1)!, 'NO_REPLY');
  let t = T0;
  assert.ok(await ask(t));
  quiet();
  t += FREE_EVERY_MS + 1;
  assert.ok(await ask(t), 'once quiet: still the usual gap');
  quiet();
  t += FREE_EVERY_MS + 1;
  assert.ok(!(await ask(t)), 'twice quiet: not after the usual gap');
  t += FREE_EVERY_MS;
  assert.ok(await ask(t), 'twice quiet: after twice the gap');
  quiet();
  t += 3 * FREE_EVERY_MS;
  assert.ok(!(await ask(t)), 'three times quiet: four times the gap');
  t += FREE_EVERY_MS + 1;
  assert.ok(await ask(t));
  // It does something with it this time (a word out loud): back to the usual gap.
  ends('Ava', office('Ava').at(-1)!, 'Anyone up for darts?');
  t += FREE_EVERY_MS + 1;
  assert.ok(await ask(t), 'spoke: the usual gap again');
  quiet();
  t += FREE_EVERY_MS + 1;
  assert.ok(await ask(t));
  quiet();
  // Real work in between: it has something new to talk about — the usual gap again.
  eng.core.put('task', { id: 't-login', projectId: 'p-shop', title: 'Fix the login', status: 'DONE', assigneeId: id.Ava, updatedAt: new Date(t + 60_000).toISOString(), createdAt: new Date(t).toISOString() } as never);
  t += FREE_EVERY_MS + 1;
  assert.ok(await ask(t), 'had work since: the usual gap again');
});

test('what it said in its free time is told back to it next time, with what it did: not the same words to the same person again', () => {
  session('Bo', 'working');
  eng.comms.pending = () => false;
  eng.officeChat.chatting = () => [];
  assert.ok(eng.mind.tick(T0).includes(id.Ava!));
  ends('Ava', office('Ava').at(-1)!, 'Root, T-12 still waits for you: one sentence on the sign-in page.');
  assert.ok(eng.mind.tick(T0 + FREE_EVERY_MS + 1).includes(id.Ava!));
  const told = office('Ava').at(-1)!.body;
  assert.match(told, /What you did with your last free time: said "Root, T-12 still waits for you/);
  assert.match(told, /nobody says the same thing to the same person twice/);
});

test('ready work nobody of its project can ever take (no role for its kind): whoever put it there is told, once a day — not while somebody fits', () => {
  // (Seen live, 2026-12-18: a security task, made by the only employee of its project — a reverse engineer — stood ready
  // and nobody's for a day; the scheduler gives work only to a role that takes its kind, and nobody said so.)
  eng.core.put('project', { id: 'p-lab', name: 'Lab', status: 'active', hostId: 'box' } as never);
  eng.core.put('employee', { ...emp('Ava'), projectId: 'p-lab', roleKey: 'reverse' } as never);
  eng.core.put('employee', { ...emp('Bo'), projectId: 'p-other' } as never);
  const made = new Date(T0 - 2 * 3600_000).toISOString();
  eng.core.put('task', { id: 't-key', key: 'T-77', projectId: 'p-lab', title: 'Fix the corrupted key', kind: 'security', status: 'READY', released: true, assigneeId: null, updatedAt: made, createdAt: made, history: [{ ts: made, status: 'READY', note: 'Created', by: 'employee:Ava' }] } as never);
  session('Ava', 'working');
  session('Bo', 'working');
  eng.mind.tick(T0);
  const told = eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && /T-77/.test(m.body));
  assert.equal(told.length, 1);
  assert.match(told[0]!.body, /nobody on Lab takes security work/);
  assert.match(told[0]!.body, /give_task/);
  eng.mind.tick(T0 + 3600_000);
  assert.equal(eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && /T-77/.test(m.body)).length, 1, 'once a day');
  // Somebody of the project who takes that kind of work: the scheduler gives it to them when free — nothing to say.
  eng.core.put('employee', { ...emp('Bo'), projectId: 'p-lab', roleKey: 'security' } as never);
  eng.mind.tick(T0 + 2 * 86_400_000);
  assert.equal(eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && /T-77/.test(m.body)).length, 1);
});

test('a person walks up again: it is told what it said to them before (and in its free time) — not the same reminder a third time', () => {
  const ana = { id: 'g-ana', name: 'Ana', owner: true, boss: false };
  assert.ok(eng.mind.approached(ana, id.Ava!, T0));
  ends('Ava', office('Ava').at(-1)!, 'Ana, T-12 still waits for your approval: one sentence on the sign-in page.');
  assert.ok(eng.mind.approached(ana, id.Ava!, T0 + 11 * 60_000));
  const told = office('Ava').at(-1)!.body;
  assert.match(told, /Ana, an owner of this office just walked up to you/);
  assert.match(told, /What you did and said lately: said to Ana "Ana, T-12 still waits for your approval/);
  assert.match(told, /Nobody says the same thing to the same person twice/);
});

test('an owner sets an employee\'s style (Alive v2 personality): kept on the employee, checked, cleared with null', () => {
  const e = eng.employees.update(id.Ava!, { personality: { sociability: 0.8, focus: 0.2 } } as any);
  assert.deepEqual(e.personality, { sociability: 0.8, focus: 0.2 });
  assert.deepEqual(eng.employees.update(id.Ava!, { personality: { conciseness: 2, mood: 1, focus: 'x' } } as any).personality, { conciseness: 1 }, 'only the four values, in range');
  assert.equal(eng.employees.update(id.Ava!, { personality: null } as any).personality, undefined);
});

test('its style (its own, or as an owner set it) is in what it is told of its free time and when a person walks up', () => {
  eng.employees.update(id.Ava!, { personality: { sociability: 0.9, conciseness: 0.9, expressiveness: 0.5, focus: 0.5 } } as any);
  session('Bo', 'working');
  assert.ok(eng.mind.tick(T0).includes(id.Ava!));
  assert.match(office('Ava').at(-1)!.body, /Your manner in the office: sociable · a person of few words\./);
  assert.ok(eng.mind.approached({ id: 'g-ana', name: 'Ana', owner: true, boss: false }, id.Ava!, T0));
  assert.match(office('Ava').at(-1)!.body, /Your manner in the office: sociable · a person of few words\./);
  eng.employees.update(id.Ava!, { personality: { sociability: 0.1, conciseness: 0.1, expressiveness: 0.5, focus: 0.5 } } as any);
  assert.ok(eng.mind.approached({ id: 'owner', name: 'Root', owner: true, boss: true }, id.Ava!, T0 + 1));
  assert.match(office('Ava').at(-1)!.body, /Your manner in the office: keeps to themselves · likes to talk\./);
});

test('free time: it is told that a line said at its own desk reaches nobody — to tell a colleague, go to them or write', () => {
  // (Seen live, 2026-12-18: two employees ended their free time at their desks with words for a colleague — "Hey Marko,
  // nice release…" — which only showed as a bubble at an empty desk; the colleague never heard them.)
  const prompt = eng.mind.freeTimePrompt(emp('Ava'), Date.now());
  assert.match(prompt, /at your own desk.*nobody hears it/i);
  assert.match(prompt, /go to them first.*or write to them/i);
});

test('free time is remembered through a restart: a new version does not make everyone due at once', () => {
  // (Seen live, 2026-12-18: after each restart every free employee was asked in the same second — seven at 17:32:59,
  // five at 18:31:29 — because when each last had free time was kept only in memory.)
  assert.deepEqual(eng.mind.tick(T0).sort(), [id.Ava, id.Bo].sort());
  const store = eng.core.store;
  const again = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  again.callOn.here = (p) => here.has(p);
  again.comms.people = eng.comms.people;
  assert.deepEqual(again.mind.tick(T0 + 60_000), [], 'not again after the restart: their free time a minute ago is remembered');
});

test('several due at once are not asked in the same moment: one at a time, a little apart', () => {
  // (Seen live, 2026-12-18 22:09:03: three employees asked in the same second — they had last had free time together,
  // so they stayed in step all evening.)
  eng.core.timings.freeSpacingMs = 90_000;
  assert.equal(eng.mind.tick(T0).length, 1, 'one now');
  assert.equal(eng.mind.tick(T0 + 30_000).length, 0, 'not the next half minute');
  assert.equal(eng.mind.tick(T0 + 90_000).length, 1, 'the other a minute and a half later');
});

test('free time: a long conversation that is no longer cached is not woken for a break — short ones and cached ones are', () => {
  const holds = (who: string, tokens: number, until: number) =>
    eng.core.put('session', { ...eng.core.sessions.get(`s-${who}`)!, usage: { context: { tokens, at: new Date(until - 3600_000).toISOString(), cachedUntil: new Date(until).toISOString() } } } as any);
  holds('Ava', 200_000, T0 - 1);
  holds('Bo', 200_000, T0 + 60_000);
  assert.deepEqual(eng.mind.tick(T0), [id.Bo]);
  holds('Ava', 20_000, T0 - 1);
  assert.deepEqual(eng.mind.tick(T0 + 1000), [id.Ava], 'and it was not taken for asked meanwhile');
});
