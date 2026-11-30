import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coalesced } from '../src/config.ts';

/** The agent's state was written on every change — 4 GB in twelve minutes on a busy server. Asked many times, written once. */
test('many asks in a moment are one write; flush writes what waits, and nothing when nothing does', async () => {
  let writes = 0;
  const w = coalesced(() => writes++, 30);
  for (let i = 0; i < 50; i++) w.request();
  assert.equal(writes, 0);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(writes, 1);
  w.request();
  w.flush();
  assert.equal(writes, 2, 'flushed at once (shutdown)');
  w.flush();
  assert.equal(writes, 2);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(writes, 2, 'the timer was cleared by the flush');
});
