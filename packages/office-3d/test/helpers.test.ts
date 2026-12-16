import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEAVE_S, helperLabel, helperLook, helperSpot, helperWork, shownHelpers } from '../src/helpers.ts';

/** Subagents as small helpers beside an employee (docs/plans/BUILDERS.md, phase 1). */
test('helpers stand beside and behind the chair, never in front of the desk, each in its own place', () => {
  const spots = Array.from({ length: 8 }, (_v, i) => helperSpot(i));
  for (const s of spots) assert.ok(s.z <= 0, `z ${s.z}`);
  assert.equal(new Set(spots.map((s) => `${s.x},${s.z}`)).size, 8);
});

test('a helper looks like a smaller one of theirs: their skin and hair, a shirt of its own — the same in every window', () => {
  const parent = { skin: '#c68642', hair: '#2b1b0e', hairStyle: 'short', shirt: '#123456', pants: '#222222', accessory: 'none', build: 1 } as any;
  const a = helperLook(parent, 'agent-1');
  assert.equal(a.skin, parent.skin);
  assert.equal(a.hair, parent.hair);
  assert.notEqual(a.shirt, parent.shirt);
  assert.deepEqual(helperLook(parent, 'agent-1'), a);
  assert.ok(new Set(['a1', 'a2', 'a3', 'a4'].map((k) => helperLook(parent, k).shirt)).size >= 3, 'ids close to each other get different shirts');
  assert.equal(helperLabel({ type: 'Explore', description: null }), 'Explore');
  assert.equal(helperLabel({ type: 'Explore', description: 'Find the room code' }), 'Find the room code');
});

test('one that is done stays a moment to wave and walk off, then is gone; its work is the same rhythm everywhere', () => {
  const a = { id: 'a', type: null, description: 'x' };
  const b = { id: 'b', type: null, description: 'y' };
  let s = shownHelpers([], [a, b], 0);
  assert.deepEqual(s.map((h) => [h.id, !!h.leftAt]), [['a', false], ['b', false]]);
  s = shownHelpers(s, [b], 1000);
  assert.deepEqual(s.map((h) => [h.id, h.leftAt ?? null]), [['b', null], ['a', 1000]]);
  s = shownHelpers(s, [b], 1000 + LEAVE_S * 1000 - 1);
  assert.equal(s.length, 2, 'still waving');
  s = shownHelpers(s, [b], 1000 + LEAVE_S * 1000 + 1);
  assert.deepEqual(s.map((h) => h.id), ['b']);
  // Each keeps its place: b stays where it stood when a went; a new one takes the free place.
  assert.equal(s[0]!.slot, 1);
  s = shownHelpers(s, [b, { id: 'c', type: null, description: null }], 5000);
  assert.deepEqual(s.map((h) => [h.id, h.slot]), [['b', 1], ['c', 0]]);
  const work = Array.from({ length: 40 }, (_v, k) => helperWork('a', k));
  assert.deepEqual(work, Array.from({ length: 40 }, (_v, k) => helperWork('a', k)));
  assert.ok(new Set(work).size >= 3, 'it does more than one thing');
});
