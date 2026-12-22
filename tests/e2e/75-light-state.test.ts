/**
 * What a window is sent when it comes in (2026-12-22: 40 MB on a busy office, at every opening): a finished task short,
 * the rest of it when its ticket is opened — for whoever may see it. A window from before that is sent everything.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, type Harness } from './harness.ts';

let h: Harness;
let id = '';
before(async () => {
  h = await createHarness();
  const shop = (await h.project('Shop', h.makeRepo('shop'), { verifyCommand: null })).id;
  id = (await h.task({ projectId: shop, title: 'An old change', description: 'Done long ago', released: false })).id;
  const { core } = h.server.engine;
  const t = core.tasks.require(id);
  core.put('task', { ...t, status: 'DONE', comments: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, ts: new Date().toISOString(), from: { kind: 'owner', name: 'the boss' }, body: `Said ${i} ${'word '.repeat(1000)}`, kind: 'note', mentions: [] })) } as any);
});
after(async () => {
  await h?.cleanup();
});

const ready = (query: string, token = h.token): Promise<{ state: any; extensions: string }> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`${h.url.replace(/^http/, 'ws')}/ws/client${query}`, ['orch.v1', `orch.token.${token}`]);
    ws.onerror = () => reject(new Error('no connection'));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.t !== 'ready') return;
      resolve({ state: msg.state, extensions: ws.extensions });
      ws.close();
    };
  });

test('a window that asks for it is sent the short of a finished task, compressed, and reads the whole from the office', async () => {
  const { state, extensions } = await ready('?light=1');
  const short = state.tasks.find((t: any) => t.id === id);
  assert.equal(short.light, true);
  assert.equal(short.commentCount, 40);
  assert.equal(short.comments, undefined);
  assert.match(extensions, /permessage-deflate/);
  const whole = await h.api('GET', `/tasks/${id}`);
  assert.equal(whole.comments.length, 40);
  assert.equal(whole.light, undefined);
});

test('a window that does not ask is sent all of it', async () => {
  const { state } = await ready('');
  const t = state.tasks.find((x: any) => x.id === id);
  assert.equal(t.light, undefined);
  assert.equal(t.comments.length, 40);
});

test('a task that is not there is said so', async () => {
  await assert.rejects(h.api('GET', '/tasks/nothing'));
});
