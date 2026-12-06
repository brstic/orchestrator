import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doorAllows } from '../src/door.ts';

test("a page employees made opens through the door too (the owner's app comes in through it: the page was a 404 there)", () => {
  assert.equal(doorAllows('/view/GP_hX0abcdefghijklmnopqrstuvwxyz012345/uplatnice.html'), true);
  assert.equal(doorAllows('/view/GP_hX0abcdefghijklmnopqrstuvwxyz012345/Uplatnice%20novembar.html'), true);
  assert.equal(doorAllows('/view/x/../api/state'), false);
  assert.equal(doorAllows('/view/'), false);
  assert.equal(doorAllows('/api/state'), true);
  assert.equal(doorAllows('/server-status'), false);
});

test("a website's chat passes the door (docs/EMBED.md): the loader, the chat's page, its API — nothing else under /embed", () => {
  assert.equal(doorAllows('/embed.js'), true);
  assert.equal(doorAllows('/embed/orch_pk_j7HwDe8iuYIfkXxxSREIUASe'), true);
  for (const p of ['config', 'visitors', 'chat', 'visitor']) assert.equal(doorAllows(`/embed/v1/orch_pk_j7HwDe8iuYIfkXxxSREIUASe/${p}`), true, p);
  assert.equal(doorAllows('/embed/v1/orch_pk_j7HwDe8iuYIfkXxxSREIUASe/other'), false);
  assert.equal(doorAllows('/embed/v1/orch_pk_x/../../api/state'), false);
  assert.equal(doorAllows('/embed/a/b'), false);
});
