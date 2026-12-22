import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linesUnderFinger } from '../src/terminal/finger.ts';

const at = { lineHeight: 16, panelTop: 0, older: false };

test('pulling down at the top brings older lines, a whole line at a time', () => {
  assert.deepEqual(linesUnderFinger({ ...at, from: 100, to: 110 }), { lines: 0, from: 100 }, 'less than a line waits for the rest');
  assert.deepEqual(linesUnderFinger({ ...at, from: 100, to: 135 }), { lines: -2, from: 132 }, 'what is left over counts for the next move');
});

test('while the panel itself can still slide, the lines stay', () => {
  assert.deepEqual(linesUnderFinger({ ...at, panelTop: 40, from: 100, to: 132 }), { lines: 0, from: 132 });
});

test('pushing up returns to the newest lines, and no further', () => {
  assert.deepEqual(linesUnderFinger({ ...at, older: true, from: 132, to: 100 }), { lines: 2, from: 100 });
  assert.deepEqual(linesUnderFinger({ ...at, from: 132, to: 100 }), { lines: 0, from: 100 });
});

test('a terminal not drawn yet does not move', () => {
  assert.deepEqual(linesUnderFinger({ ...at, lineHeight: 0, from: 100, to: 300 }), { lines: 0, from: 100 });
});
