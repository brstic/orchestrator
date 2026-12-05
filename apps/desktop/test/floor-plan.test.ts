import { test } from 'node:test';
import assert from 'node:assert/strict';
import { floorPlanView } from '../src/lib/visitor-panels.ts';

/**
 * The floor plan is changed only by an owner (`/layout/...` is not listed in the office's access.ts, so it needs one).
 * A colleague who opens it sees who sits where, and nothing that would only be refused: no tables to add or take
 * away, no seats, no labels to write, no rooms and furniture to move.
 */
test('a colleague sees the floor plan, not the controls that change it', () => {
  const colleague = floorPlanView('colleague', true);
  assert.deepEqual(colleague.tabs, ['seats', 'earned']);
  assert.equal(colleague.arrange, false);
  const owner = floorPlanView('owner', true);
  assert.deepEqual(owner.tabs, ['seats', 'plan', 'earned']);
  assert.equal(owner.arrange, true);
  // Without XP and milestones there is nothing earned to show.
  assert.deepEqual(floorPlanView('owner', false).tabs, ['seats', 'plan']);
});
