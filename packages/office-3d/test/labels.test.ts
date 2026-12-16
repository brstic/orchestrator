import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenLabels, type LabelBox } from '../src/labels.ts';

const box = (id: string, tier: number, dist: number, x: number, y = 0): LabelBox => ({ id, tier, dist, x, y, w: 100, h: 40 });

test('a covered tag of somebody further away is hidden; the nearer one stays', () => {
  const h = hiddenLabels([box('far', 2, 9, 20), box('near', 2, 5, 0)], new Set());
  assert.deepEqual([...h], ['far']);
  assert.equal(hiddenLabels([box('a', 2, 5, 0), box('b', 2, 6, 150)], new Set()).size, 0, 'side by side: both shown');
});

test('focus and a waiting request are never hidden, and come first', () => {
  const h = hiddenLabels([box('near', 2, 3, 0), box('asks', 1, 12, 10), box('picked', 0, 15, 5)], new Set());
  assert.deepEqual([...h], ['near']);
  assert.equal(hiddenLabels([box('asks', 1, 3, 0), box('asks2', 1, 4, 5)], new Set()).size, 0, 'two requests: both stay');
});

test('no flicker: two tags at almost the same distance do not take turns', () => {
  let hidden = new Set<string>();
  const seen: string[] = [];
  // The camera moves a little each time: "a" and "b" swap which is nearer by a few centimetres.
  for (let i = 0; i < 20; i++) {
    const wobble = i % 2 ? 0.05 : -0.05;
    hidden = hiddenLabels([box('a', 2, 6 + wobble, 0), box('b', 2, 6 - wobble, 10)], hidden);
    seen.push([...hidden].join(','));
  }
  assert.equal(new Set(seen).size, 1, `the hidden one changed: ${seen.join(' ')}`);
  // A clear metre nearer does win.
  hidden = hiddenLabels([box('a', 2, 6, 0), box('b', 2, 4.5, 10)], new Set(['b']));
  assert.deepEqual([...hidden], ['a']);
});

test('a hidden tag comes back only when nearly clear', () => {
  const was = new Set(['b']);
  assert.deepEqual([...hiddenLabels([box('a', 2, 5, 0), box('b', 2, 8, 85)], was)], ['b'], '15 % covered: still hidden');
  assert.equal(hiddenLabels([box('a', 2, 5, 0), box('b', 2, 8, 95)], was).size, 0, '5 % covered: back');
  assert.equal(hiddenLabels([box('a', 2, 5, 0), box('b', 2, 8, 85)], new Set()).size, 0, 'shown and 15 % covered: stays');
});
