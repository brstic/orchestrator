import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowKeyApplies } from '../src/lib/window-keys.ts';

test('Tab moves the focus in a window or on a control; it opens the overview only in the office itself (S11)', () => {
  assert.equal(windowKeyApplies('Tab', { panelOpen: true, onControl: false }), false, 'a window is open: Tab goes through its buttons');
  assert.equal(windowKeyApplies('Tab', { panelOpen: false, onControl: true }), false, 'on the bar: Tab goes to the next button');
  assert.equal(windowKeyApplies('Tab', { panelOpen: false, onControl: false }), true, 'in the office: the overview, as before');
  assert.equal(windowKeyApplies('KeyT', { panelOpen: true, onControl: true }), true, 'letter keys are unchanged');
});
