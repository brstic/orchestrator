import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlOnConn } from '../src/lib/control.ts';

test('when the connection goes, nobody here holds a keyboard any more (S09): typing stops at once', () => {
  const held = { s1: { control: 'OWNER_CONTROLLED', you: true } };
  assert.deepEqual(controlOnConn('offline', held), {});
  assert.deepEqual(controlOnConn('connecting', held), {});
  assert.equal(controlOnConn('online', held), held, 'online: what the office said stands');
});
