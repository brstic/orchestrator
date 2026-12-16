import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLANCE_ARC, PASS_LOOK_MS, REST_MS, WORKING_SHARE, lookAngle, nextGlance, type Glance, type Seen } from '../src/attention.ts';

/** Where the eyes go when nothing holds them (docs/ALIVE-V2.md "Glances"). */
const me = { id: 'me', x: 0, z: 0, rot: 0, working: false };
const none: Glance = { id: null, until: 0 };
const walker = (x: number, z: number, id = 'w'): Seen => ({ id, x, z, speed: 1.2, speaking: false });

test('not over the shoulder: what is behind is not looked at', () => {
  assert.ok(Math.abs(lookAngle(0, 0, 0, 1, 1)! - Math.PI / 4) < 1e-9);
  assert.equal(lookAngle(0, 0, 0, 0, -2), null);
  assert.equal(lookAngle(0, 0, 0, -0.2, -2), null);
  assert.ok(GLANCE_ARC < Math.PI);
  assert.deepEqual(nextGlance(me, [walker(0.3, -2)], none, 1000), none);
});

test('somebody walking past gets a short look, then they stay with their work a while', () => {
  const g = nextGlance(me, [walker(1, 2)], none, 10_000);
  assert.equal(g.id, 'w');
  assert.ok(g.until - 10_000 >= PASS_LOOK_MS[0] && g.until - 10_000 <= PASS_LOOK_MS[1]);
  assert.equal(nextGlance(me, [walker(1.1, 2)], g, 10_300), g, 'held');
  const rest = nextGlance(me, [walker(1.2, 2)], g, g.until + 1);
  assert.equal(rest.id, null);
  assert.ok(rest.until - g.until >= REST_MS[0] && rest.until - g.until <= REST_MS[1] + 1);
  assert.equal(nextGlance(me, [walker(1.2, 2)], rest, rest.until - 1), rest, 'back at work: not straight back to the walker');
  // Standing still is not walking past; far is not near.
  assert.equal(nextGlance(me, [{ ...walker(1, 2), speed: 0 }], none, 10_000).id, null);
  assert.equal(nextGlance(me, [walker(1, 6)], none, 10_000).id, null);
});

test('someone talking near holds the eyes, even right after a look elsewhere; deep in work only some passers-by get one', () => {
  const talk: Seen = { id: 't', x: -1, z: 1.5, speed: 0, speaking: true };
  const rest: Glance = { id: null, until: 50_000 };
  assert.equal(nextGlance(me, [talk], rest, 10_000).id, 't');
  assert.equal(nextGlance({ ...me, working: true }, [talk], none, 10_000).id, 't');
  let looked = 0;
  const n = 400;
  for (let k = 0; k < n; k++) if (nextGlance({ ...me, working: true }, [walker(1, 2, `w${k}`)], none, k * 4000).id) looked++;
  assert.ok(Math.abs(looked / n - WORKING_SHARE) < 0.1, `${looked}/${n}`);
  // The same moment gives the same glance (every window shows the same).
  assert.deepEqual(nextGlance(me, [walker(1, 2), walker(-1, 2, 'v')], none, 123_456), nextGlance(me, [walker(-1, 2, 'v'), walker(1, 2)], none, 123_456));
});
