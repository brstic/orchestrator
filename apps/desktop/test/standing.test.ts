import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALWAYS, permissionState } from '../src/lib/standing.ts';

test("a permission switched on for good reads as on with no end; one given for a while shows until when; none is off", () => {
  assert.deepEqual(permissionState(ALWAYS), { on: true, until: null });
  assert.deepEqual(permissionState('2026-12-16T12:00:00.000Z'), { on: true, until: '2026-12-16T12:00:00.000Z' });
  assert.deepEqual(permissionState(null), { on: false, until: null });
});
