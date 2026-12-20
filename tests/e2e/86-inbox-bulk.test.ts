/**
 * The Inbox, all at once (an owner's request, 2026-12-20: "let me mark everything in the inbox read, or delete it"):
 * Mark all read, Dismiss all, and Delete the dismissed — only what is that person's.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, type Harness } from './harness.ts';

let h: Harness;
before(async () => {
  h = await createHarness();
});
after(async () => {
  await h?.cleanup();
});

test('dismiss all, then delete the dismissed; somebody else\'s notification is left alone', async () => {
  const comms = h.server.engine.comms;
  const mine = [1, 2, 3].map((i) => comms.notify({ kind: 'info', severity: 'info', title: `News ${i}` }).id);
  const theirs = comms.notify({ kind: 'info', severity: 'info', title: 'For a colleague', for: ['someone-else'] }).id;
  const state = async () => (await h.state()).notifications;
  await h.api('POST', '/notifications/read', { ids: 'all' });
  assert.ok((await state()).filter((n) => mine.includes(n.id)).every((n) => n.readAt));
  await h.api('POST', '/notifications/resolve', { ids: mine.slice(0, 2) });
  let now = await state();
  assert.deepEqual(mine.map((id) => !!now.find((n) => n.id === id)!.resolvedAt), [true, true, false]);
  await h.api('POST', '/notifications/resolve', { ids: 'all' });
  const res = await h.api<{ deleted: number }>('POST', '/notifications/delete', { ids: 'all' });
  now = await state();
  assert.ok(res.deleted >= 3);
  assert.ok(!now.some((n) => mine.includes(n.id)), 'deleted');
  // Not this owner's to clear: it is a colleague's own (`notificationFor`).
  const kept = h.server.engine.core.notifications.find((n) => n.id === theirs)!;
  assert.equal(kept.resolvedAt, null);
});

test('only what was dismissed is deleted', async () => {
  const id = h.server.engine.comms.notify({ kind: 'info', severity: 'info', title: 'Still open' }).id;
  await h.api('POST', '/notifications/delete', { ids: [id] });
  assert.ok((await h.state()).notifications.some((n) => n.id === id));
});
