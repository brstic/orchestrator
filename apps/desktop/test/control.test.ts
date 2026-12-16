import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlOnConn, controlWords } from '../src/lib/control.ts';

test('when the connection goes, nobody here holds a keyboard any more (S09): typing stops at once', () => {
  const held = { s1: { control: 'OWNER_CONTROLLED', you: true } };
  assert.deepEqual(controlOnConn('offline', held), {});
  assert.deepEqual(controlOnConn('connecting', held), {});
  assert.equal(controlOnConn('online', held), held, 'online: what the office said stands');
});

test('without a connection the terminal bar says so — not "someone else is typing" (S09, seen through a cut proxy)', () => {
  // The session's own record still says HUMAN_CONTROLLED (it was this window): that is not somebody else.
  const off = controlWords({ conn: 'offline', state: 'HUMAN_CONTROLLED', mine: false });
  assert.match(off.label, /connection/i);
  assert.doesNotMatch(off.label, /someone else/);
  assert.equal(off.mayTake, false, 'the keyboard cannot be taken while the office cannot hear the page');
  assert.equal(controlWords({ conn: 'online', state: 'HUMAN_CONTROLLED', mine: false }).label, 'someone else is typing');
  assert.equal(controlWords({ conn: 'online', state: 'HUMAN_CONTROLLED', mine: true }).label, 'You are typing');
  assert.equal(controlWords({ conn: 'online', state: 'HUMAN_OBSERVING', mine: false }).mayTake, true);
});
