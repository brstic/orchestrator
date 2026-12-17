import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takesABreak } from '../src/break-room.ts';

/** Who goes to the break room on their own (`takesABreak`): somebody waiting long for an answer, or idle for a while — but
 * never a Builder (the owner, 2026-12-17: "the Builder never sleeps, always doing something"): it stays at its desk. */
const now = 10_000_000;
const base = { id: 'e1', live: true, chatting: false, meetingSeat: null, atBoard: false, alive: null, doing: null, waitingSince: null, idleSince: null, roleKey: 'developer' };
const ctx = { now, walking: false, awayPlace: undefined, hash: 0 };

test('anyone waiting long for an answer gets up and goes to the break room', () => {
  assert.equal(takesABreak({ ...base, waitingSince: now - 120_000 }, ctx), true);
  assert.equal(takesABreak({ ...base, waitingSince: now - 5_000 }, ctx), false);
  assert.equal(takesABreak({ ...base, idleSince: now - 600_000 }, ctx), true);
  assert.equal(takesABreak({ ...base, doing: { kind: 'break' } }, ctx), true);
});

test('a Builder never goes on a break: waiting, idle, or of its own choosing, it stays at its desk', () => {
  const b = { ...base, roleKey: 'builder' };
  assert.equal(takesABreak({ ...b, waitingSince: now - 120_000 }, ctx), false);
  assert.equal(takesABreak({ ...b, idleSince: now - 600_000 }, ctx), false);
  assert.equal(takesABreak({ ...b, doing: { kind: 'break' } }, ctx), false);
  assert.equal(takesABreak({ ...b, chatting: true }, { ...ctx, awayPlace: 'break' }), false);
});
