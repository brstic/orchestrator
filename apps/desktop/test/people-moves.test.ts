import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PersonPresence } from '@orchestrator/contracts';
import { onlyMoved } from '../src/lib/people-moves.ts';

const ana = (over: Partial<PersonPresence> = {}): PersonPresence => ({ id: 'a', name: 'Ana', role: 'colleague', x: 1, z: 2, rot: 0, moving: true, at: 5, hue: 10, ...over });
const ben = (over: Partial<PersonPresence> = {}): PersonPresence => ({ ...ana(), id: 'b', name: 'Ben', ...over });

test('a step is only a step; coming, going, sitting down, another look or name is more', () => {
  const was = [ana(), ben()];
  assert.equal(onlyMoved(was, [ana({ x: 9, z: 3, rot: 1, at: 6, moving: false }), ben()]), true);
  assert.equal(onlyMoved(was, [ana()]), false);
  assert.equal(onlyMoved(was, [ben(), ana()]), false);
  assert.equal(onlyMoved(was, [ana({ sit: true }), ben()]), false);
  assert.equal(onlyMoved(was, [ana({ name: 'Anna' }), ben()]), false);
  assert.equal(onlyMoved(was, [ana({ look: { hair: 'short' } as any }), ben()]), false);
});

test('out in the city: driving on is a step, getting out of the car is not', () => {
  const car = (over = {}) => ana({ out: { phase: 'car', x: 1, y: 0, z: 1, rot: 0, car: { kind: 'taxi', paint: [1, 1, 0], speed: 3, steer: 0 }, ...over } as any });
  assert.equal(onlyMoved([car()], [car({ x: 40, car: { kind: 'taxi', paint: [1, 1, 0], speed: 12, steer: 1 } })]), true);
  assert.equal(onlyMoved([car()], [car({ phase: 'foot', car: undefined })]), false);
  assert.equal(onlyMoved([car()], [ana()]), false);
});
