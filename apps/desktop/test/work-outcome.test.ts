import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workOutcomeOf } from '../src/lib/work-outcome.ts';

/** What just came of an employee's work, for its body to answer (docs/ALIVE-V2.md "Reactions"). */
test('the most recently changed task, only while fresh: done, check passed or failed, stuck', () => {
  const now = Date.parse('2026-12-16T20:00:00Z');
  const at = (s: number) => new Date(now - s * 1000).toISOString();
  assert.deepEqual(workOutcomeOf([{ id: 'a', status: 'DONE', updatedAt: at(10) }], now), { id: 'a:done', outcome: 'done', at: now - 10_000 });
  assert.equal(workOutcomeOf([{ id: 'a', status: 'REVIEW', updatedAt: at(5), evidence: { verification: { passed: true } } }], now)!.outcome, 'passed');
  assert.equal(workOutcomeOf([{ id: 'a', status: 'IN_PROGRESS', updatedAt: at(5), evidence: { verification: { passed: false } } }], now)!.outcome, 'failed');
  assert.equal(workOutcomeOf([{ id: 'a', status: 'BLOCKED', updatedAt: at(5) }], now)!.outcome, 'blocked');
  assert.equal(workOutcomeOf([{ id: 'a', status: 'DONE', updatedAt: at(200) }], now), null, 'old news');
  assert.equal(workOutcomeOf([{ id: 'a', status: 'IN_PROGRESS', updatedAt: at(5) }], now), null, 'nothing came of it yet');
  assert.equal(workOutcomeOf([{ id: 'old', status: 'DONE', updatedAt: at(30) }, { id: 'new', status: 'BLOCKED', updatedAt: at(3) }], now)!.id, 'new:blocked');
  assert.equal(workOutcomeOf([], now), null);
});
