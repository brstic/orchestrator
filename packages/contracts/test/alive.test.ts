import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALIVE_PACE, PAIR_HALF_LIFE_MS, familiarity, personalityOf } from '../src/alive.ts';

/** Alive v2: an employee's style and how well two know each other (docs/ALIVE-V2.md, "Personality"). */
test('a style of their own: the same everywhere for the same employee, in range, different from the next one', () => {
  const a = personalityOf('emp-1', 'backend');
  assert.deepEqual(personalityOf('emp-1', 'backend'), a);
  for (const v of Object.values(a)) assert.ok(v >= 0 && v <= 1);
  const many = Array.from({ length: 200 }, (_v, k) => personalityOf(`e${k}`));
  const soc = many.map((p) => p.sociability);
  assert.ok(Math.min(...soc) < 0.35 && Math.max(...soc) > 0.65, 'people differ');
  assert.ok(Object.keys(a).every((k) => ['sociability', 'expressiveness', 'focus', 'conciseness'].includes(k)), 'four values, no feelings');
  // A role leans a little.
  const pm = many.reduce((s, _p, k) => s + personalityOf(`e${k}`, 'pm').sociability, 0) / 200;
  const plain = soc.reduce((s, v) => s + v, 0) / 200;
  assert.ok(pm > plain + 0.1);
});

test('how well two know each other: each visit counts, halving every 14 days; the budget per intensity', () => {
  const now = 1_000 * PAIR_HALF_LIFE_MS;
  assert.equal(familiarity([], now), 0);
  assert.equal(familiarity([now], now), 1);
  assert.ok(Math.abs(familiarity([now - PAIR_HALF_LIFE_MS], now) - 0.5) < 1e-9);
  assert.ok(Math.abs(familiarity([now, now - 2 * PAIR_HALF_LIFE_MS], now) - 1.25) < 1e-9);
  assert.equal(ALIVE_PACE.calm.turnsPerHour, 0);
  assert.ok(ALIVE_PACE.social.turnsPerHour > ALIVE_PACE.natural.turnsPerHour);
});

test('a style an owner set: the values they chose win, the rest stays the employee\'s own; out of range is held in range', () => {
  const own = personalityOf('emp-1', 'backend');
  const set = personalityOf('emp-1', 'backend', { sociability: 0.9, conciseness: 0 });
  assert.equal(set.sociability, 0.9);
  assert.equal(set.conciseness, 0);
  assert.equal(set.focus, own.focus);
  assert.equal(set.expressiveness, own.expressiveness);
  assert.equal(personalityOf('emp-1', 'backend', { focus: 7 } as any).focus, 1);
  assert.equal(personalityOf('emp-1', 'backend', { focus: 'x' } as any).focus, own.focus);
  assert.deepEqual(personalityOf('emp-1', 'backend', null), own);
});
