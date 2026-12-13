import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GREET_REST_MS, gestureFor, greetNow, walkPace } from '../src/alive.ts';

/** Employees as living people (alive.ts): their own pace, a greeting when the boss comes near, a gesture with words. */
test('everyone walks at their own pace, within a tenth of the usual, always the same for them', () => {
  const paces = Array.from({ length: 50 }, (_, i) => walkPace(i * 7919));
  for (const p of paces) assert.ok(p >= 0.9 && p <= 1.1, String(p));
  assert.ok(new Set(paces).size > 10);
  assert.equal(walkPace(12345), walkPace(12345));
});

test('a greeting when the boss comes near — once, not while they stay, and not again soon', () => {
  const t = 10_000_000;
  assert.equal(greetNow(2, false, 0, t), true);
  assert.equal(greetNow(2, true, 0, t), false, 'still near: no second greeting');
  assert.equal(greetNow(5, false, 0, t), false, 'too far');
  assert.equal(greetNow(2, false, t - 60_000, t), false, 'greeted a minute ago');
  assert.equal(greetNow(2, false, t - GREET_REST_MS - 1, t), true);
});

test('a gesture goes with some words, and with most none', () => {
  assert.equal(gestureFor('Zdravo šefe!', 0), 'wave');
  assert.ok(['cheer', 'thumbsUp'].includes(gestureFor('Login je gotovo, super.', 1)!));
  assert.equal(gestureFor('Ne znam još, izvini.', 0), 'shrug');
  assert.equal(gestureFor('Radim na izveštaju za prodaju.', 0), null);
  const asked = [0, 1, 2, 3].map((s) => gestureFor('Hoćeš kafu?', s));
  assert.ok(asked.includes('shrug') && asked.includes(null), 'a question: sometimes a shrug, sometimes nothing');
});

test('on a break, now and then over to a colleague at their desk — the same one for a while, and not every time', async () => {
  const { visitWhom, VISIT_TURN_MS } = await import('../src/alive.ts');
  const mates = ['b', 'c', 'd'];
  let went = 0;
  for (let k = 0; k < 200; k++) {
    const t = k * VISIT_TURN_MS;
    const w = visitWhom('a', mates, t);
    if (w) {
      went++;
      assert.ok(mates.includes(w));
      assert.equal(visitWhom('a', mates, t + VISIT_TURN_MS - 1), w, 'the same colleague for the whole turn');
    }
  }
  assert.ok(went > 20 && went < 90, String(went));
  assert.equal(visitWhom('a', [], 0), null);
});

test('two coming the same way: each steps aside, to opposite sides; nobody ahead, nobody steps', async () => {
  const { sidestep } = await import('../src/alive.ts');
  // Walking along +z (rot 0): somebody 0.6 m ahead, a little to one side.
  const me = { x: 0, z: 0, rot: 0 };
  const a = sidestep(me, new Map([['o', { x: 0.2, z: 0.6 }]]), 'me');
  const b = sidestep(me, new Map([['o', { x: -0.2, z: 0.6 }]]), 'me');
  assert.ok(a !== 0 && b !== 0 && Math.sign(a) !== Math.sign(b));
  // The step moves me away from them: drawn at (cos rot, -sin rot) * step = (step, 0).
  assert.ok(Math.sign(a) !== Math.sign(0.2));
  assert.equal(sidestep(me, new Map([['o', { x: 0, z: -0.6 }]]), 'me'), 0, 'behind me');
  assert.equal(sidestep(me, new Map([['o', { x: 0, z: 3 }]]), 'me'), 0, 'far ahead');
});

test('a gesture is answered in kind — not always; a listener reacts to glad news; a little dance to the music now and then', async () => {
  const { answerTo, listenerTakes, dancesNow, DANCE_TURN_MS } = await import('../src/alive.ts');
  assert.equal(answerTo('wave', 0), 'wave');
  assert.equal(answerTo('dance', 1), 'dance');
  assert.ok(['clap', 'cheer'].includes(answerTo('cheer', 1)!));
  assert.equal(answerTo('wave', 3), null, 'one in four not at all');
  assert.equal(answerTo('whip', 0), null);
  assert.ok(['clap', 'thumbsUp'].includes(listenerTakes('Login je gotovo, super!', 1)!));
  assert.equal(listenerTakes('Radim na izveštaju.', 1), null);
  const turns = Array.from({ length: 300 }, (_, k) => dancesNow(7, k * DANCE_TURN_MS));
  const n = turns.filter(Boolean).length;
  assert.ok(n > 60 && n < 140, String(n));
  assert.equal(dancesNow(7, 5), dancesNow(7, DANCE_TURN_MS - 1), 'the same for the whole turn');
});
