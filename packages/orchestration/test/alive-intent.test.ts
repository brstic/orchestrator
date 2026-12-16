import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARRIVE_MS, DEFER_MS, KEEP_MS, MAX_DEFERRALS, propose, step, type Intent } from '../src/alive/intent.ts';
import { interruption, unavailable, visitRefused, type Facts } from '../src/alive/policy.ts';
import { PER_ACTOR, SILENCE, choose, pairKey, score, type Candidate } from '../src/alive/attention.ts';

/**
 * Alive v2 (docs/ALIVE-V2.md, the owner's plan "Alive Engine v2"): a visit is a thing that is meant, set off on,
 * interrupted, kept and taken up again — the same story in every window, decided by the office alone.
 */
const T = 1_000_000;
const fresh = (): Intent => propose({ id: 'i1', actorId: 'ana', targetId: 'marko', causeId: 't42', line: 'Marko, "T42" is done.', now: T });
const walking = (): Intent => step(step(fresh(), { kind: 'reserve', now: T, ok: true }), { kind: 'lease', now: T + 100, leaseId: 'L1', holder: 'w1' });

test('a visit from the decision to the end: reserved, walking, there, said, done — each a new revision', () => {
  let i = fresh();
  assert.equal(i.phase, 'proposed');
  i = step(i, { kind: 'reserve', now: T, ok: true });
  assert.equal(i.phase, 'reserved');
  i = step(i, { kind: 'lease', now: T + 100, leaseId: 'L1', holder: 'w1' });
  assert.equal(i.phase, 'walking');
  assert.equal(i.holder, 'w1');
  const rev = i.revision;
  i = step(i, { kind: 'arrived', now: T + 5000, revision: rev, leaseId: 'L1' });
  assert.equal(i.phase, 'arrived');
  i = step(step(i, { kind: 'speak', now: T + 5100 }), { kind: 'spoken', now: T + 6000 });
  assert.equal(i.phase, 'done');
  assert.equal(i.revision, 6);
  assert.equal(step(i, { kind: 'busy', now: T + 7000, reason: 'working' }), i, 'over is over');
});

test('nothing is said from the corridor: only an arrival for this revision and this lease counts, and only in time', () => {
  const i = walking();
  assert.equal(step(i, { kind: 'arrived', now: T + 1000, revision: i.revision - 1, leaseId: 'L1' }), i, 'a late word about an older walk');
  assert.equal(step(i, { kind: 'arrived', now: T + 1000, revision: i.revision, leaseId: 'L0' }), i, 'a window without the lease');
  assert.equal(step(i, { kind: 'arrived', now: T + 100 + ARRIVE_MS + 1, revision: i.revision, leaseId: 'L1' }), i, 'too late');
  assert.equal(step(i, { kind: 'speak', now: T + 1000 }), i, 'not there yet: nothing to say');
  // Nobody saw them get there in time: put off, not said.
  const late = step(i, { kind: 'tick', now: T + 100 + ARRIVE_MS + 1 });
  assert.equal(late.phase, 'deferred');
  assert.equal(late.holder, undefined, 'the lease goes with the walk');
});

test('interrupted on the way: put off and kept, taken up again when both are free — not before', () => {
  const i = step(walking(), { kind: 'busy', now: T + 3000, reason: 'marko: working' });
  assert.equal(i.phase, 'deferred');
  assert.equal(i.reason, 'marko: working');
  assert.equal(i.deferrals, 1);
  assert.equal(step(i, { kind: 'resume', now: T + 3000 + DEFER_MS - 1 }), i, 'not straight away');
  const again = step(i, { kind: 'resume', now: T + 3000 + DEFER_MS });
  assert.equal(again.phase, 'reserved');
  assert.equal(again.line, i.line, 'the same thing to say');
  // Kept only so long, and not for ever tried.
  assert.equal(step(i, { kind: 'tick', now: T + KEEP_MS + 1 }).phase, 'cancelled');
  let j = fresh();
  for (let k = 0; k <= MAX_DEFERRALS; k++) {
    j = step(j, { kind: 'reserve', now: T + k, ok: false, reason: 'busy' });
    if (j.phase === 'deferred') j = { ...j, phase: 'proposed' };
  }
  assert.equal(j.phase, 'cancelled');
  assert.equal(step(walking(), { kind: 'revoked', now: T, reason: 'let go' }).phase, 'cancelled');
  // Once said, it is said: interrupted while speaking, it is over — never put off to be said again.
  const there = walking();
  const speaking = step(step(there, { kind: 'arrived', now: T + 1000, revision: there.revision, leaseId: 'L1' }), { kind: 'speak', now: T + 1100, holdMs: 5000 });
  assert.equal(speaking.expiresAt, T + 6100);
  assert.equal(step(speaking, { kind: 'busy', now: T + 2000, reason: 'working' }).phase, 'done');
  assert.equal(step(speaking, { kind: 'tick', now: T + 6101 }).phase, 'done');
});

const free = (id: string, over: Partial<Facts> = {}): Facts => ({ id, freeTime: true, breakChat: true, archived: false, sessionUp: true, busy: false, task: false, waiting: false, chatting: false, meeting: false, callingOn: false, rented: false, watched: true, room: null, ...over });

test('who is free for something social: one check, with the reason why not', () => {
  assert.equal(unavailable(free('a')), null);
  assert.equal(unavailable(free('a', { task: true })), 'has a task going', 'idle between turns with a task going is not free');
  assert.equal(unavailable(free('a', { waiting: true })), 'waiting on somebody');
  assert.equal(unavailable(free('a', { watched: false })), 'nobody is in to see it');
  assert.equal(unavailable(free('a', { meeting: true, busy: true })), 'in a meeting');
  assert.equal(visitRefused(free('a'), free('b')), null);
  assert.match(visitRefused(free('a'), free('b', { busy: true }))!, /b: working/);
  assert.equal(visitRefused(free('a'), free('b', { room: 'g-ana' })), 'works in another room');
  assert.equal(visitRefused(free('a', { breakChat: false }), free('b')), 'talking on breaks is switched off');
  // Under way: work puts it off; a lost right ends it.
  assert.deepEqual(interruption(free('a'), free('b', { busy: true })), { reason: 'working', final: false });
  assert.equal(interruption(free('a'), free('b', { archived: true }))!.final, true);
  assert.equal(interruption(free('a', { freeTime: false }), free('b'))!.final, true);
  assert.equal(interruption(free('a'), free('b')), null);
});

const cand = (actorId: string, targetId: string, over: Partial<Candidate> = {}): Candidate => ({ actorId, targetId, kind: 'news', causeId: 't1', line: '…', waitedMs: 0, pairRecent: false, ...over });

test('what matters: news beats a pause, silence beats a weak reason, the same pair lately counts against', () => {
  assert.ok(score(cand('a', 'b')) > score(cand('a', 'b', { kind: 'pause' })));
  assert.ok(score(cand('a', 'b', { kind: 'pause' })) < SILENCE, 'a pause alone is not worth a visit');
  assert.ok(score(cand('a', 'b', { kind: 'topic', pairRecent: true })) < SILENCE, 'the same talk again: no');
  assert.equal(choose([cand('a', 'b', { kind: 'pause' })]).length, 0);
});

test('A chooses B, B chooses A, C chooses B: one meeting, nobody in two; the list order never decides', () => {
  const list = [cand('a', 'b'), cand('b', 'a', { kind: 'topic' }), cand('c', 'b', { waitedMs: 10 * 60_000 })];
  const one = choose(list);
  const two = choose([...list].reverse());
  assert.deepEqual(one, two);
  const pairs = one.map((c) => pairKey(c.actorId, c.targetId));
  assert.equal(new Set(pairs).size, pairs.length);
  const people = one.flatMap((c) => [c.actorId, c.targetId]);
  assert.equal(new Set(people).size, people.length, 'nobody in two meetings');
  assert.equal(one.length, 1);
  assert.deepEqual([one[0]!.actorId, one[0]!.targetId], ['c', 'b'], 'the one who waited longest with equal news goes');
  // Each employee weighs a few of its reasons, not all.
  const many = Array.from({ length: 10 }, (_v, k) => cand('a', `t${k}`, { causeId: `c${k}` }));
  assert.equal(choose(many).length, 1);
  assert.ok(PER_ACTOR >= 1);
});

test('promises: open until the condition holds, then ready; said once; run out; a task that is gone cancels them', async () => {
  const { OPEN_MS, READY_MS, delivered, promiseLine, queued, requeue, watch } = await import('../src/alive/commitments.ts');
  const c = { id: 'p1', ownerId: 'ana', toId: 'bo', taskId: 't1', condition: 'check_passed' as const, status: 'open' as const, createdAt: T };
  const inReview = { status: 'REVIEW', checkPassed: false };
  assert.equal(watch(c, inReview, T + 1000), c, 'nothing yet');
  assert.equal(watch(c, { status: 'REVIEW', checkPassed: true }, T + 2000).status, 'ready');
  assert.equal(watch(c, { status: 'DONE', checkPassed: false }, T + 2000).outcome, 'passed', 'done means its checks passed');
  assert.equal(watch({ ...c, condition: 'task_closed' }, { status: 'REVIEW', checkPassed: true }, T + 2000).status, 'open', '"done" waits for done');
  assert.equal(watch(c, inReview, T + OPEN_MS + 1).status, 'expired');
  assert.equal(watch(c, null, T + 1).status, 'cancelled');
  const ready = watch(c, { status: 'DONE', checkPassed: true }, T + 2000);
  assert.equal(watch(ready, null, T + 3000).status, 'cancelled');
  assert.equal(watch(ready, inReview, T + 2000 + READY_MS + 1).status, 'expired');
  const q = queued(ready, 'v1');
  assert.equal(q.status, 'queued');
  assert.equal(requeue(q).status, 'ready');
  assert.equal(delivered(q).status, 'delivered');
  assert.equal(delivered(delivered(q)).status, 'delivered');
  assert.equal(queued(c, 'v1'), c, 'not before it holds');
  assert.equal(promiseLine('Bo Lane', 'Checkout', 'passed'), 'Bo, as promised: "Checkout" passed its check.');
});
