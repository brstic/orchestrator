import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { RETURN_MS, START_EVERY_MS, speakHold } from '../src/alive/director.ts';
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
  eng.core.updateSettings({ aliveV2: true });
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
  eng.core.updateSettings({ aliveV2: true });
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
  eng.core.updateSettings({ aliveV2: true });
  eng.callOn.here = () => false;
  eng.alive.tick(T + 10 * START_EVERY_MS);
  assert.equal(eng.alive.active().length, 0);
});

test('a busy colleague does not hide a free one: the visit goes to whoever is free to hear it', () => {
  eng.core.updateSettings({ aliveV2: true });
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
  eng.core.updateSettings({ aliveV2: true });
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
