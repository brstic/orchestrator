import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POSE_KEYS, newPose, poseAt } from '../src/character/motion.ts';

/**
 * A Builder at the drawing board (docs/plans/BUILDERS.md): seated, bent over the sheet, the pen hand always moving
 * while they draw, and now and then sitting back to look the drawing over — never still for long, never asleep.
 */
test('drawing: seated, the pen moves, and every so often they sit back to look', () => {
  const o = newPose();
  let sitBack = 0;
  let prev: number | null = null;
  let still = 0;
  for (let t = 0; t < 120; t += 0.05) {
    poseAt('drawing', t, 0.37, o);
    for (const k of POSE_KEYS) assert.ok(Number.isFinite(o[k]), `${k} at ${t}`);
    assert.ok(o.lean < 0.3 && o.lean > -0.1, 'sits at the desk');
    if (o.lean < 0.05) sitBack++;
    if (prev != null && Math.abs(o.sRz - prev) < 1e-4 && o.lean > 0.2) still++;
    prev = o.sRz;
  }
  assert.ok(sitBack > 20, 'they sit back to look the drawing over now and then');
  assert.ok(still < 30, 'while bent over the sheet the pen hand keeps moving');
  // Two Builders do not draw in step.
  const a = newPose();
  const b = newPose();
  poseAt('drawing', 10, 0.1, a);
  poseAt('drawing', 10, 0.8, b);
  assert.notEqual(a.sRz, b.sRz);
});
