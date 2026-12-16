import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WITNESS_REACH, witnessReaction, workReaction } from '../src/character/reactions.ts';
import { SEATED_GESTURES } from '../src/character/motion.ts';

/** How the body answers what comes of the work (docs/ALIVE-V2.md "Reactions"). */
test('their own work: a thumbs up for a check that passed, a hand to the face for one that failed, the chin when stuck', () => {
  const keys = Array.from({ length: 300 }, (_v, k) => `e:${k}`);
  const of = (o: Parameters<typeof workReaction>[0], ex: number, sitting = false) => new Set(keys.map((k) => workReaction(o, ex, sitting, k)));
  assert.deepEqual([...of('passed', 0.5)].sort(), ['nod', 'thumbsUp']);
  assert.deepEqual([...of('failed', 0.5)].sort(), ['facepalm', 'headShake']);
  assert.deepEqual([...of('blocked', 0.5)], ['think']);
  assert.ok(!of('done', 1, true).has('cheer'), 'no arms up from a chair');
  for (const g of of('done', 0.5, true)) assert.ok(SEATED_GESTURES.has(g!), g!);
  // Expressive people show more.
  const count = (ex: number) => keys.filter((k) => workReaction('passed', ex, false, k) === 'thumbsUp').length;
  assert.ok(count(1) > count(0));
  assert.equal(workReaction('passed', 0.5, false, 'same'), workReaction('passed', 0.5, false, 'same'), 'the same in every window');
});

test('a colleague near: good news gets a clap or a thumbs up now and then; a failure gets no show; far is not near', () => {
  const keys = Array.from({ length: 400 }, (_v, k) => `w:${k}`);
  const shown = (ex: number) => keys.filter((k) => witnessReaction('done', ex, 2, k)).length;
  assert.ok(shown(0.5) > 0 && shown(0.5) < keys.length * 0.7, 'now and then');
  assert.ok(shown(1) > shown(0));
  assert.equal(keys.filter((k) => witnessReaction('failed', 1, 1, k) || witnessReaction('blocked', 1, 1, k)).length, 0);
  assert.equal(keys.filter((k) => witnessReaction('done', 1, WITNESS_REACH + 0.1, k)).length, 0);
});
