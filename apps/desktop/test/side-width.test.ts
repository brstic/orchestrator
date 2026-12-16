import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sideWidthFrom } from '../src/lib/theme.ts';

test('the side panel width dragged before is used again after a reload, kept between 360 and 520', () => {
  assert.equal(sideWidthFrom('452px'), '452px');
  assert.equal(sideWidthFrom('900px'), '520px');
  assert.equal(sideWidthFrom('100px'), '360px');
  assert.equal(sideWidthFrom(null), null);
  assert.equal(sideWidthFrom('wide'), null);
});
