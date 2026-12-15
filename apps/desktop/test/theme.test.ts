import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themeOf } from '../src/lib/theme.ts';

test("the theme follows the computer until the person chooses one", () => {
  assert.equal(themeOf('system', true), 'dark');
  assert.equal(themeOf('system', false), 'light');
  assert.equal(themeOf('light', true), 'light');
  assert.equal(themeOf('dark', false), 'dark');
});
