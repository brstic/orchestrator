import { test } from 'node:test';
import assert from 'node:assert/strict';
import { helperLabel, helperLook, helperSpot } from '../src/helpers.ts';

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
