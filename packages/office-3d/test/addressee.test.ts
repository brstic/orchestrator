import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookedAt } from '../src/addressee.ts';

/** Whom the person is looking at (docs/OFFICE-CHAT.md, "Whom you speak to"). */
test('the one straight ahead is looked at; one beside or behind is not; of two ahead, the one more in line', () => {
  const me = { x: 0, z: 0, rot: 0 }; // facing +z
  const ava = { id: 'ava', x: 0.2, z: 2 };
  const bo = { id: 'bo', x: 2, z: 0 }; // to the side
  const cy = { id: 'cy', x: 0, z: -2 }; // behind
  assert.equal(lookedAt(me, [bo, ava, cy]), 'ava');
  assert.equal(lookedAt(me, [bo, cy]), null);
  assert.equal(lookedAt({ x: 0, z: 0, rot: Math.PI / 2 }, [bo, ava, cy]), 'bo', 'turned to +x');
  assert.equal(lookedAt({ x: 0, z: 0, rot: Math.PI }, [bo, ava, cy]), 'cy', 'turned round');
  assert.equal(lookedAt(me, [{ id: 'far', x: 0, z: 3 }, { id: 'off', x: 1.2, z: 2 }]), 'far', 'more in line wins');
});
