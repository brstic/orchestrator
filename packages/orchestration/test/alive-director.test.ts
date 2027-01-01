import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Host } from '@orchffice/contracts';
import { Store } from '@orchffice/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { PAIR_SKIP_MS, RETURN_MS, START_EVERY_MS, speakHold } from '../src/alive/director.ts';
import { DEFER_MS, RESERVE_MS } from '../src/alive/intent.ts';
import type { SaidLine } from '../src/office-chat.ts';

/**
 * Alive v2's director (docs/ALIVE-V2.md; the owner's plan "Alive Engine v2", §13: two people, one visit, one
 * interruption — put off, taken up again and finished, the same in every window, without a model turn).
 */
const link: AgentLink = { rpc: async () => ({ ok: true }) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
let eng: Engine;
let said: SaidLine[];
const id: Record<string, string> = {};
// (Close to the real clock: the director's own timer may tick in between.)
const T = Date.now();

const session = (who: string, activity = 'idle', inTurn = false) =>
  eng.core.put('session', { id: `s-${who}`, employeeId: id[who], hostId: 'box', status: 'running', activity, inTurn, activitySince: new Date(T - 600_000).toISOString(), runtime: 'interactive_cli', startedAt: new Date(T - 600_000).toISOString() } as any);
const task = (tid: string, who: string, status: string, at: number) =>
  eng.core.put('task', { id: tid, projectId: 'p', title: `Checkout ${tid}`, status, assigneeId: id[who], updatedAt: new Date(at).toISOString(), createdAt: new Date(at).toISOString() } as never);
const cue = (who: string) => eng.core.employees.require(id[who]!).alive ?? null;

beforeEach(() => {
  eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'box', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  id.Ava = eng.employees.create({ name: 'Ava Stone', roleKey: 'backend', hostId: 'box', workingDir: '/tmp/ava' }).id;
  id.Bo = eng.employees.create({ name: 'Bo', roleKey: 'frontend', hostId: 'box', workingDir: '/tmp/bo' }).id;
  session('Ava');
  session('Bo');
  eng.comms.people = () => [{ id: 'owner', name: 'Root', owner: true }];
  eng.callOn.here = (p) => p === 'owner';
  said = [];
  eng.officeChat.onSaid = (l) => said.push(l);
  eng.alive.pickWindow = () => 'w1';
  task('t2', 'Bo', 'DONE', T - 3600_000);
  task('t1', 'Ava', 'DONE', T - 60_000);
});

test('off (the default): it only notes what it would do — no cue, nothing said, a log without any text', () => {
  eng.alive.tick(T);
  assert.equal(eng.alive.active().length, 0);
  assert.equal(cue('Ava'), null);
  assert.deepEqual(said, []);
  const would = eng.alive.log.filter((l) => l.what === 'would-visit');
  assert.equal(would.length, 1);
  assert.deepEqual([would[0]!.actorId, would[0]!.targetId], [id.Ava, id.Bo]);
  assert.ok(!JSON.stringify(eng.alive.log).includes('Checkout'), 'no text in the log');
});

test('one visit, one interruption: walks over, turns back when Bo gets work, comes again later, says it once — only when there', () => {
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  eng.alive.tick(T);
  const walk = cue('Ava')!;
  assert.equal(walk.action, 'walk');
  assert.equal(walk.targetId, id.Bo);
  assert.equal(walk.holder, 'w1');
  assert.deepEqual(said, [], 'nothing is said from the corridor');
  // Only the window with the lease, for this walk, counts.
  assert.equal(eng.alive.arrived('w2', walk.id, walk.revision, walk.leaseId!, T + 3000), false);
  assert.equal(eng.alive.arrived('w1', walk.id, walk.revision - 1, walk.leaseId!, T + 3000), false);
  // Bo gets work on the way: Ava turns back, and the visit is kept.
  session('Bo', 'working', true);
  eng.alive.tick(T + 4000);
  assert.equal(cue('Ava')!.action, 'return');
  assert.equal(eng.alive.active()[0]!.phase, 'deferred');
  assert.match(eng.alive.active()[0]!.reason!, /working/);
  assert.equal(eng.alive.arrived('w1', walk.id, walk.revision, walk.leaseId!, T + 4500), false, 'the old walk is over');
  eng.alive.tick(T + 4000 + RETURN_MS + 1);
  assert.equal(cue('Ava'), null, 'back to what the picture shows');
  // Free again — but not taken up straight away.
  session('Bo');
  eng.alive.tick(T + 10_000);
  assert.equal(eng.alive.active()[0]!.phase, 'deferred');
  eng.alive.tick(T + 4000 + DEFER_MS + 1);
  const again = cue('Ava')!;
  assert.equal(again.action, 'walk');
  assert.equal(again.id, walk.id, 'the same visit');
  assert.ok(again.revision > walk.revision);
  assert.notEqual(again.leaseId, walk.leaseId);
  // There: said once, by the office, no model turn.
  assert.equal(eng.alive.arrived('w1', again.id, again.revision, again.leaseId!, T + DEFER_MS + 9000), true);
  assert.equal(said.length, 1);
  assert.equal((said as SaidLine[])[0]!.employeeId, id.Ava);
  assert.equal((said as SaidLine[])[0]!.text, 'Bo, "Checkout t1" is done.');
  assert.equal(eng.core.messages.filter((m) => m.channel === 'office').length, 0, 'nobody was asked anything');
  // It stays while the line is read — its own line does not count as an interruption — then goes on its way.
  const at = T + DEFER_MS + 9000;
  assert.equal(cue('Ava')!.action, 'speak');
  eng.alive.tick(at + 2000);
  assert.equal(cue('Ava')!.action, 'speak');
  eng.alive.tick(at + speakHold((said as SaidLine[])[0]!.text) + 1);
  assert.equal(eng.alive.active().length, 0);
  assert.equal(cue('Ava'), null);
  // Not again: delivered once.
  eng.alive.tick(T + DEFER_MS + 9000 + START_EVERY_MS + 1);
  assert.equal(eng.alive.active().length, 0);
  assert.equal(said.length, 1);
});

test('no window to see it arrive: it does not set off; nobody in the office: nothing starts; switched off: it ends', () => {
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  eng.alive.pickWindow = () => null;
  eng.alive.tick(T);
  assert.equal(eng.alive.active()[0]!.phase, 'reserved');
  assert.equal(cue('Ava'), null, 'no walk nobody would report');
  eng.alive.tick(T + RESERVE_MS + 1);
  assert.equal(eng.alive.active()[0]!.phase, 'deferred');
  eng.core.updateSettings({ aliveV2: false });
  eng.alive.tick(T + RESERVE_MS + 2);
  assert.equal(eng.alive.active().length, 0);
  // Nobody in.
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  eng.callOn.here = () => false;
  eng.alive.tick(T + 10 * START_EVERY_MS);
  assert.equal(eng.alive.active().length, 0);
});

test('a busy colleague does not hide a free one: the visit goes to whoever is free to hear it', () => {
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  // Cy works on the same project too, but has a task going — and sorts before Bo.
  eng.core.put('employee', { ...eng.employees.create({ name: 'Cy', roleKey: 'qa', hostId: 'box', workingDir: '/tmp/cy' }), id: '0-cy' });
  id.Cy = '0-cy';
  session('Cy', 'working', true);
  eng.core.put('task', { id: 't3', projectId: 'p', title: 'Tests', status: 'IN_PROGRESS', assigneeId: id.Cy, updatedAt: new Date(T - 1000).toISOString(), createdAt: new Date(T - 1000).toISOString(), startedAt: new Date(T - 1000).toISOString() } as never);
  eng.core.put('task', { id: 't2', projectId: 'p', title: 'Old', status: 'DONE', assigneeId: id.Bo, updatedAt: new Date(T - 3600_000).toISOString(), createdAt: new Date(T - 3600_000).toISOString() } as never);
  // (Cy's id sorts first: it wins every tie.)
  eng.alive.tick(T);
  assert.equal(cue('Ava')?.targetId, id.Bo);
});

test('a restart forgets nothing: what was said is not said again, and a visit under way is put off and taken up again', () => {
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  const store = eng.core.store;
  eng.alive.tick(T);
  const walk = cue('Ava')!;
  eng.alive.arrived('w1', walk.id, walk.revision, walk.leaseId!, T + 2000);
  assert.equal(said.length, 1);
  // A second task of Ava's, finished: Ava sets off again — and the office restarts while she walks.
  task('t4', 'Ava', 'REVIEW', T + 300_000);
  eng.alive.tick(T + 300_000);
  assert.equal(cue('Ava')?.action, 'walk');
  const again = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  again.comms.people = eng.comms.people;
  again.callOn.here = eng.callOn.here;
  again.alive.pickWindow = () => 'w9';
  const heard: SaidLine[] = [];
  again.officeChat.onSaid = (l) => heard.push(l);
  again.alive.tick(T + 301_000);
  const kept = again.alive.active();
  assert.equal(kept.length, 1, 'the visit under way is remembered');
  assert.equal(kept[0]!.phase, 'deferred', 'its window and lease are gone: put off');
  assert.equal(kept[0]!.causeId, 't4:REVIEW');
  // Taken up again later, with a new window; the first news is not brought again.
  again.alive.tick(T + 301_000 + DEFER_MS + 1);
  const c = again.core.employees.require(id.Ava!).alive!;
  assert.equal(c.holder, 'w9');
  again.alive.arrived('w9', c.id, c.revision, c.leaseId!, T + 301_000 + DEFER_MS + 3000);
  assert.deepEqual(heard.map((l) => l.text), ['Bo, "Checkout t4" is ready for review.']);
  again.alive.tick(T + 301_000 + DEFER_MS + 30_000);
  again.alive.tick(T + 301_000 + DEFER_MS + 60_000);
  assert.equal(heard.length, 1);
});

test('a promise with a condition: kept by the office, said in person when it holds — before plain news, and once', async () => {
  const { handleMcpPost } = await import('@orchffice/integrations');
  const tool = async (name: string, args: Record<string, unknown>) => {
    const employee = eng.core.employees.require(id.Ava!);
    const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session: { id: 's-Ava', employeeId: employee.id, hostId: 'box' } as any });
    return { text: String(res.body.result?.content?.[0]?.text ?? JSON.stringify(res.body)), isError: res.body.result?.isError === true };
  };
  const listed = async () => {
    const employee = eng.core.employees.require(id.Ava!);
    const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, eng.mcp, { employee, session: { id: 's-Ava', employeeId: employee.id, hostId: 'box' } as any });
    return (res.body.result?.tools ?? []).map((t: { name: string }) => t.name) as string[];
  };
  task('t1', 'Ava', 'DONE', T - 2 * 3600_000); // (no other news)
  task('t5', 'Ava', 'IN_PROGRESS', T);
  assert.ok((await listed()).includes('promise_to_tell') && (await listed()).includes('choose_alive_action'), 'offered even while v2 is off: a session keeps the list it started with, and v2 may be switched on after');
  assert.equal((await tool('promise_to_tell', { colleague: 'Bo', task: 't5', when: 'check_passes' })).isError, true);
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  assert.ok((await listed()).includes('promise_to_tell'));
  const made = await tool('promise_to_tell', { colleague: 'bo', task: 'Checkout t5', when: 'check_passes' });
  assert.equal(made.isError, false, made.text);
  assert.match(made.text, /walk over to Bo/);
  assert.match((await tool('promise_to_tell', { colleague: 'Bo', task: 't5', when: 'check_passes' })).text, /already/);
  assert.equal((await tool('promise_to_tell', { colleague: 'Nobody', task: 't5', when: 'done' })).isError, true);
  assert.match((await tool('promise_to_tell', { colleague: 'Bo', task: 't2', when: 'done' })).text, /already: tell Bo now/);
  // Nothing yet: the check has not passed (and Ava has her task going).
  eng.alive.tick(T + 1000);
  assert.equal(cue('Ava'), null);
  assert.equal(eng.alive.promises()[0]!.status, 'open');
  // Handed in, its check passed: the promise holds — said as promised, not as plain "ready for review" news.
  eng.core.put('task', { ...eng.core.tasks.require('t5'), status: 'REVIEW', updatedAt: new Date(T + 60_000).toISOString(), evidence: { verification: { passed: true } } } as never);
  eng.alive.tick(T + 60_000);
  assert.equal(eng.alive.promises()[0]!.status, 'queued');
  const w = cue('Ava')!;
  assert.equal(w.targetId, id.Bo);
  // Bo gets busy on the way: the promise waits for the next chance, the visit is kept.
  session('Bo', 'working', true);
  eng.alive.tick(T + 62_000);
  assert.equal(eng.alive.promises()[0]!.status, 'ready');
  session('Bo');
  eng.alive.tick(T + 62_000 + DEFER_MS + 1);
  const again = cue('Ava')!;
  assert.equal(again.id, w.id);
  eng.alive.arrived('w1', again.id, again.revision, again.leaseId!, T + 62_000 + DEFER_MS + 3000);
  assert.deepEqual(said.map((l) => l.text), ['Bo, as promised: "Checkout t5" passed its check.']);
  assert.equal(eng.alive.promises().length, 0, 'kept');
  for (let k = 1; k <= 4; k++) eng.alive.tick(T + 62_000 + DEFER_MS + k * START_EVERY_MS);
  assert.equal(said.length, 1, 'not again, and no plain news about it either');
});

test('natural: the employee\'s own model decides — asked once, its own words said on arrival, its turn never said out loud; within a budget', async () => {
  const { handleMcpPost } = await import('@orchffice/integrations');
  const { ALIVE_PACE } = await import('@orchffice/contracts');
  const tool = async (who: string, args: Record<string, unknown>) => {
    const employee = eng.core.employees.require(id[who]!);
    const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'choose_alive_action', arguments: args } }, eng.mcp, { employee, session: { id: `s-${who}`, employeeId: employee.id, hostId: 'box' } as any });
    return { text: String(res.body.result?.content?.[0]?.text ?? JSON.stringify(res.body)), isError: res.body.result?.isError === true };
  };
  eng.core.updateSettings({ aliveV2: true });
  assert.equal(eng.alive.intensity, 'natural');
  assert.equal((await tool('Ava', { action: 'go', line: 'Hi' })).isError, true, 'nothing to decide yet');
  eng.alive.tick(T);
  const asked = eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && m.channel === 'office');
  assert.equal(asked.length, 1);
  assert.match(asked[0]!.body, /choose_alive_action/);
  assert.match(asked[0]!.body, /"Checkout t1" is done — Bo works on the same project/);
  assert.match(asked[0]!.chat!, /^alive:/);
  // (Live, 2026-12-17: asked whether "not worth it", employees answered SKIP nearly every time. Going is the usual answer.)
  assert.match(asked[0]!.body, /People here usually go/);
  assert.doesNotMatch(asked[0]!.body, /not worth it/);
  assert.equal(cue('Ava'), null, 'not on the way before deciding');
  // Ava's turn: it decides (in a turn, so "busy" — that does not cancel its own decision).
  session('Ava', 'thinking', true);
  eng.alive.tick(T + 2000);
  assert.equal(eng.alive.active()[0]!.phase, 'proposed');
  assert.match((await tool('Ava', { action: 'go', line: '"Bo — checkout is in, have a look when you can."' })).text, /you go over to Bo/);
  // Its turn ends with NO_REPLY or words: nothing of it is said out loud.
  eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id.Ava, data: { turnParty: `office:${asked[0]!.chat}`, lastMessage: 'Going over now.' } } as any);
  assert.deepEqual(said, []);
  eng.alive.tick(T + 3000);
  assert.equal(cue('Ava'), null, 'still in its turn: sets off when it ends');
  session('Ava');
  eng.alive.tick(T + 4000);
  const w = cue('Ava')!;
  assert.equal(w.action, 'walk');
  eng.alive.arrived('w1', w.id, w.revision, w.leaseId!, T + 8000);
  assert.deepEqual((said as SaidLine[]).map((l) => l.text), ['Bo — checkout is in, have a look when you can.'], 'its own words, without the quotes');
  // The budget: past it, the office's own words, at once, without asking.
  assert.equal(ALIVE_PACE.natural.turnsPerHour, 24);
  eng.core.updateSettings({ aliveIntensity: 'calm' });
  task('t6', 'Ava', 'DONE', T + 400_000);
  eng.alive.tick(T + 400_000);
  assert.equal(cue('Ava')!.action, 'walk', 'calm: no question, straight off');
  assert.equal(eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && m.channel === 'office').length, 1);
});

test('natural: "later" puts it off, "skip" lets it go for good; no answer in time puts it off', async () => {
  const { handleMcpPost } = await import('@orchffice/integrations');
  const choose = async (args: Record<string, unknown>) => {
    const employee = eng.core.employees.require(id.Ava!);
    await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'choose_alive_action', arguments: args } }, eng.mcp, { employee, session: { id: 's-Ava', employeeId: employee.id, hostId: 'box' } as any });
  };
  eng.core.updateSettings({ aliveV2: true });
  eng.alive.tick(T);
  await choose({ action: 'later' });
  assert.equal(eng.alive.active()[0]!.phase, 'deferred');
  assert.equal(eng.alive.active()[0]!.reason, 'chose to wait');
  // Taken up again later — in the office's words now, without asking again.
  // (The tool's clock is the real one: a second's margin.)
  eng.alive.tick(T + DEFER_MS + 1000);
  assert.equal(cue('Ava')?.action, 'walk');
  eng.alive.tick(T + DEFER_MS + 1001);
  // A new reason: skipped — never proposed again.
  const before = eng.core.messages.filter((m) => m.channel === 'office').length;
  task('t7', 'Bo', 'DONE', T + 2 * 3600_000);
  task('t1', 'Ava', 'DONE', T - 3 * 3600_000);
  session('Ava');
  eng.core.employees.all().forEach((e) => e.alive && eng.core.put('employee', { ...e, alive: null }));
  eng.alive.tick(T + 2 * 3600_000 + 1);
  const ask = eng.core.messages.filter((m) => m.channel === 'office').slice(before);
  assert.equal(ask.length, 1);
  assert.equal(ask[0]!.toEmployeeId, id.Bo);
  const employee = eng.core.employees.require(id.Bo!);
  await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'choose_alive_action', arguments: { action: 'skip' } } }, eng.mcp, { employee, session: { id: 's-Bo', employeeId: employee.id, hostId: 'box' } as any });
  assert.equal(eng.alive.active().filter((i) => i.actorId === id.Bo).length, 0);
  eng.alive.tick(T + 2 * 3600_000 + 60_000);
  assert.equal(eng.core.messages.filter((m) => m.channel === 'office').slice(before).length, 1, 'not asked again about it');
  // No answer within the time: put off.
  task('t8', 'Bo', 'DONE', T + 3 * 3600_000);
  eng.alive.tick(T + 3 * 3600_000);
  const pending = eng.alive.active().find((i) => i.actorId === id.Bo)!;
  assert.equal(pending.asked, true);
  // (It reached Bo: Claude Code took it.)
  const ask2 = eng.core.messages.find((x) => x.toEmployeeId === id.Bo && x.chat === `alive:${pending.id}`)!;
  eng.core.put('message', { ...ask2, delivery: { status: 'confirmed', via: 'terminal_paste', ts: new Date().toISOString(), detail: null } } as any);
  eng.alive.tick(T + 3 * 3600_000 + 121_000);
  assert.equal(eng.alive.active().find((i) => i.actorId === id.Bo)!.reason, 'did not decide in time');
  // What each answered is kept, per kind of reason (to see who keeps saying no, and to what).
  const answers = eng.alive.inspect(T + 3 * 3600_000 + 122_000).answers;
  assert.deepEqual(answers[id.Ava!], { news: { later: 1 } });
  assert.deepEqual(answers[id.Bo!], { news: { skip: 1, none: 1 } });
});

test('reasons besides news: a hand offered to a stuck teammate, small talk, and a coffee that takes both to the break room', () => {
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  task('t1', 'Ava', 'DONE', T - 3 * 3600_000); // (no news)
  // Bo is stuck (and waits on the boss): Ava, on the same project, goes over to offer a hand.
  task('t2', 'Bo', 'BLOCKED', T - 60_000);
  eng.core.put('session', { ...eng.core.sessions.get('s-Bo')!, waitingOn: { kind: 'answer' } } as any);
  eng.alive.tick(T);
  const help = cue('Ava')!;
  assert.equal(help.targetId, id.Bo);
  eng.alive.arrived('w1', help.id, help.revision, help.leaseId!, T + 3000);
  assert.deepEqual((said as SaidLine[]).map((l) => l.text), ['Bo, I saw "Checkout t2" is stuck — want a hand?']);
  eng.alive.tick(T + 20_000);
  // Later, both idle a long while: small talk about Bo's work, or a coffee — whichever matters more to them.
  session('Bo');
  eng.core.put('session', { ...eng.core.sessions.get('s-Bo')!, waitingOn: null } as any);
  task('t2', 'Bo', 'IN_PROGRESS', T + 3 * 3600_000);
  eng.core.put('task', { ...eng.core.tasks.require('t2'), status: 'REVIEW' } as never);
  const later = T + 3 * 3600_000 + 30 * 60_000;
  const reasons = eng.alive.inspect(later).candidates.map((c) => c.causeId.split(':')[0]);
  assert.ok(reasons.includes('topic') && reasons.includes('pause'), reasons.join(','));
  // A coffee: said, Bo nods, both go to the break room for coffee once it has been said.
  eng.core.put('task', { ...eng.core.tasks.require('t2'), status: 'DONE', updatedAt: new Date(T - 86400_000).toISOString() } as never);
  eng.alive.tick(later);
  const c = cue('Ava') ?? cue('Bo')!;
  const walker = cue('Ava') ? 'Ava' : 'Bo';
  const other = walker === 'Ava' ? 'Bo' : 'Ava';
  eng.alive.arrived('w1', c.id, c.revision, c.leaseId!, later + 4000);
  assert.match((said as SaidLine[]).at(-1)!.text, /, coffee\?$/);
  assert.equal(eng.core.employees.require(id[other]!).gesture?.name, 'nod');
  eng.alive.tick(later + 20_000);
  for (const who of [walker, other]) assert.deepEqual([eng.core.employees.require(id[who]!).doing?.kind, eng.core.employees.require(id[who]!).doing?.act], ['break', 'coffee']);
});

/** Ava, asked by the office, goes over to Bo and says `line`; what Bo is brought by it. */
const avaSays = (line: string) => {
  const ask = eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && m.channel === 'office').at(-1)!;
  eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id.Ava, data: { turnParty: `office:${ask.chat}`, lastMessage: `GO: ${line}` } } as any);
  eng.alive.tick(T + 2000);
  const w = cue('Ava')!;
  eng.alive.arrived('w1', w.id, w.revision, w.leaseId!, T + 6000);
  return eng.core.messages.filter((m) => m.toEmployeeId === id.Bo);
};

test('the colleague hears what is said at their desk: a question is answered out loud, once, and the one who asked learns the answer', () => {
  eng.core.updateSettings({ aliveV2: true });
  eng.alive.tick(T);
  const [heard, ...more] = avaSays('Bo, checkout is in. Do you still need the old form?');
  assert.deepEqual([heard?.from.id, heard?.body, heard?.channel, heard?.fyi, more.length], [id.Ava, 'Bo, checkout is in. Do you still need the old form?', 'office', undefined, 0]);
  // Ava stays while Bo thinks of the answer (longer than her own line takes to read).
  session('Bo', 'working', true);
  eng.alive.tick(T + 20_000);
  assert.equal(cue('Ava')?.action, 'speak');
  eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id.Bo, data: { turnParty: `office:${heard!.chat}`, lastMessage: 'No, take it out.' } } as any);
  assert.deepEqual(said.map((l) => [l.name, l.text, l.among]).at(-1), ['Bo', 'No, take it out.', true]);
  const back = eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && m.from.id === id.Bo);
  assert.equal(back.length, 1);
  assert.equal(back[0]!.fyi, true, 'it wakes nobody: the talk ends there');
  assert.match(back[0]!.body, /No, take it out\./);
  session('Bo');
  eng.alive.tick(T + 60_000);
  assert.equal(cue('Ava'), null, 'and then she goes');
});

test('the colleague hears what is said at their desk: news that asks nothing wakes nobody', () => {
  eng.core.updateSettings({ aliveV2: true });
  eng.alive.tick(T);
  const heard = avaSays('Bo, checkout is in.');
  assert.deepEqual([heard.length, heard[0]?.fyi, heard[0]?.channel], [1, true, undefined]);
  assert.match(heard[0]!.body, /"Bo, checkout is in\."/);
});

test('calm: the colleague hears the office\'s sentence without a turn of its own', () => {
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'calm' });
  task('t1', 'Ava', 'DONE', T - 3 * 3600_000);
  task('t2', 'Bo', 'BLOCKED', T - 60_000);
  eng.alive.tick(T);
  const w = cue('Ava')!;
  eng.alive.arrived('w1', w.id, w.revision, w.leaseId!, T + 3000);
  const heard = eng.core.messages.filter((m) => m.toEmployeeId === id.Bo);
  assert.deepEqual([heard.length, heard[0]?.fyi], [1, true], 'want a hand? — but no turn is spent on it');
});

test('natural, a session without the tool: the decision as the last line of its turn — GO: words, LATER, SKIP', async () => {
  const { decisionIn } = await import('../src/alive/director.ts');
  assert.deepEqual(decisionIn('Sure.\nGO: Bo, checkout is in!'), { action: 'go', line: 'Bo, checkout is in!' });
  assert.deepEqual(decisionIn('**LATER**'), { action: 'later', line: '' });
  assert.deepEqual(decisionIn('skip'), { action: 'skip', line: '' });
  assert.equal(decisionIn('NO_REPLY'), null);
  assert.equal(decisionIn('I will go later today'), null);
  eng.core.updateSettings({ aliveV2: true });
  eng.alive.tick(T);
  const asked = eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && m.channel === 'office');
  assert.match(asked[0]!.body, /GO: <your own words>/);
  eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id.Ava, data: { turnParty: `office:${asked[0]!.chat}`, lastMessage: 'GO: Bo, the checkout is in — have a look.' } } as any);
  assert.deepEqual(said, [], 'its turn is not said out loud');
  eng.alive.tick(T + 2000);
  const w = cue('Ava')!;
  assert.equal(w.action, 'walk');
  eng.alive.arrived('w1', w.id, w.revision, w.leaseId!, T + 6000);
  assert.deepEqual((said as SaidLine[]).map((l) => l.text), ['Bo, the checkout is in — have a look.']);
});

test('natural: one who said no is not asked again at once — not about another task for the same colleague, not by anyone for a while', async () => {
  eng.core.updateSettings({ aliveV2: true });
  task('t11', 'Ava', 'DONE', T - 60_000);
  task('t12', 'Ava', 'DONE', T - 30_000);
  const asks = () => eng.core.messages.filter((m) => m.toEmployeeId === id.Ava && m.channel === 'office' && !!m.chat?.startsWith('alive:'));
  eng.alive.tick(T);
  assert.equal(asks().length, 1);
  eng.core.bus.emit('event', { type: 'agent.turn_finished', employeeId: id.Ava, data: { turnParty: `office:${asks()[0]!.chat}`, lastMessage: 'SKIP' } } as any);
  assert.equal(eng.alive.active().length, 0);
  for (let k = 1; k <= 10; k++) eng.alive.tick(T + k * START_EVERY_MS);
  assert.equal(asks().length, 1, 'the other finished tasks for Bo are not asked about one by one');
  // After a rest it may be asked again (another reason, another time).
  task('t13', 'Ava', 'DONE', T + 3 * 3600_000);
  task('t2', 'Bo', 'REVIEW', T + 3 * 3600_000);
  eng.alive.tick(T + 3 * 3600_000);
  assert.equal(eng.core.messages.filter((m) => m.channel === 'office' && !!m.chat?.startsWith('alive:')).length, 2, 'the two may be brought together again');
});

test('the same two left alone longer each time one of them says "skip" again — and as usual once they really meet', () => {
  // (Seen live, 2026-12-18: the same two were offered a coffee together four times in a day; "skip" rested the pair two hours.)
  const d = eng.alive as any;
  const pair = [id.Ava, id.Bo].sort().join('|');
  const restFor = (now: number) => (d.rest.get(pair) ?? now) - now;
  d.skipped(id.Ava, id.Bo, T);
  assert.equal(restFor(T), PAIR_SKIP_MS);
  d.skipped(id.Bo, id.Ava, T + PAIR_SKIP_MS + 1);
  assert.equal(restFor(T + PAIR_SKIP_MS + 1), 2 * PAIR_SKIP_MS);
  d.skipped(id.Ava, id.Bo, T + 9 * 3600_000);
  assert.equal(restFor(T + 9 * 3600_000), 4 * PAIR_SKIP_MS);
  for (let k = 0; k < 5; k++) d.skipped(id.Ava, id.Bo, T + 30 * 3600_000);
  assert.equal(restFor(T + 30 * 3600_000), 24 * 3600_000, 'a day at most');
  // Kept across a restart of the office.
  d.dirty = true;
  d.save(T + 30 * 3600_000);
  assert.deepEqual(eng.core.store.kvGet<any>('alive.v2', null).skips, [[pair, 8]]);
  // They met (a visit was made): the next "skip" rests them the usual time again.
  d.met(id.Bo, id.Ava, T + 31 * 3600_000);
  d.skipped(id.Ava, id.Bo, T + 32 * 3600_000);
  assert.equal(restFor(T + 32 * 3600_000), PAIR_SKIP_MS);
});

test('an employee that keeps saying no to one kind of reason is asked about it less and less often', () => {
  // (Seen live, 2026-12-18: about a hundred asks a day, two thirds of them not taken up — each a turn of the model.)
  eng.core.updateSettings({ aliveV2: true });
  const kept = eng.alive as unknown as { answers: Map<string, Array<{ at: number; kind: string; choice: string }>> };
  const t0 = T;
  kept.answers.set(id.Ava!, [
    { at: t0 - 60 * 60_000, kind: 'news', choice: 'skip' },
    { at: t0 - 20 * 60_000, kind: 'news', choice: 'none' },
  ]);
  assert.equal(eng.alive.saysNo(id.Ava!, 'news', t0), true, 'two noes in a row, the last 20 minutes ago: not asked about news for now');
  assert.equal(eng.alive.saysNo(id.Ava!, 'pause', t0), false, 'another kind of reason is still asked');
  assert.equal(eng.alive.saysNo(id.Ava!, 'news', t0 + 11 * 60_000), false, 'after a while (30 min for two noes) it is asked again');
  kept.answers.get(id.Ava!)!.push({ at: t0, kind: 'news', choice: 'later' });
  assert.equal(eng.alive.saysNo(id.Ava!, 'news', t0 + 31 * 60_000), true, 'a third no: the rest doubles');
  kept.answers.get(id.Ava!)!.push({ at: t0 + 2 * 3600_000, kind: 'news', choice: 'go' });
  assert.equal(eng.alive.saysNo(id.Ava!, 'news', t0 + 2 * 3600_000 + 1), false, 'once it goes, it is asked as usual again');
});

test('an ask that never reached the employee (still waiting to be delivered) is not counted as a no when its time runs out', () => {
  eng.core.updateSettings({ aliveV2: true });
  task('t1', 'Ava', 'DONE', T);
  eng.alive.tick(T);
  const asked = eng.alive.active().find((i) => i.actorId === id.Ava);
  assert.equal(asked?.asked, true);
  const m = eng.core.messages.find((x) => x.toEmployeeId === id.Ava && x.chat === `alive:${asked!.id}`)!;
  eng.core.put('message', { ...m, delivery: { status: 'queued', via: null, ts: new Date(T).toISOString(), detail: null } } as any);
  eng.alive.tick(T + 121_000);
  assert.equal(eng.alive.active().find((i) => i.actorId === id.Ava)!.reason, 'did not decide in time');
  assert.deepEqual(eng.alive.inspect(T + 122_000).answers[id.Ava!] ?? {}, {}, 'not a no: it never saw the question');
});

test('no news the colleague has already: a finished review, or work ready for the very colleague who reviews it', () => {
  // (Seen live, 2026-12-19: "Review T-1440 … is done" offered to tell its author, and "ready for review" to its own
  // reviewer — the office tells both of them itself; the employees said skip, three noes to every go.)
  const news = () => eng.alive.candidates(T).filter((c) => c.kind === 'news' && c.actorId === id.Ava);
  assert.equal(news().length, 1, 'plain news of Ava\'s finished work: Bo may hear it');
  eng.core.put('task', { ...eng.core.tasks.get('t1')!, kind: 'review' } as never);
  assert.equal(news().length, 0, 'a review Ava finished: its verdict reaches the author anyway');
  eng.core.put('task', { ...eng.core.tasks.get('t1')!, kind: 'feature', status: 'REVIEW', reviewerId: id.Bo } as never);
  assert.equal(news().length, 0, 'ready for review, and Bo is its reviewer: the office asked Bo already');
  eng.core.put('task', { ...eng.core.tasks.get('t1')!, reviewerId: null } as never);
  assert.equal(news().length, 1);
});

test('nobody is asked about a visit when it would pay for a long conversation again; without a model\'s turn (calm) it goes on', () => {
  const cold = () => eng.core.put('session', { ...eng.core.sessions.get('s-Ava')!, usage: { context: { tokens: 200_000, at: new Date(T - 7200_000).toISOString(), cachedUntil: new Date(T - 3600_000).toISOString() } } } as any);
  cold();
  eng.core.updateSettings({ aliveV2: true, aliveIntensity: 'social' });
  eng.alive.tick(T);
  assert.equal(eng.alive.active().filter((i) => i.actorId === id.Ava).length, 0);
  assert.match(eng.alive.inspect(T).candidates.find((c) => c.actorId === id.Ava)!.refused!, /no longer cached/);
  eng.core.updateSettings({ aliveIntensity: 'calm' });
  assert.equal(eng.alive.inspect(T).candidates.find((c) => c.actorId === id.Ava)!.refused, null);
});
