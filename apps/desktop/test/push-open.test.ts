import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpen, pushHurdle } from '../src/lib/push-open.ts';

test('what a tap opens: a request, a ticket, a talk — and nothing else a link may say', () => {
  assert.deepEqual(parseOpen('question:4f1c-22'), { kind: 'question', id: '4f1c-22' });
  assert.deepEqual(parseOpen('talk:ab'), { kind: 'talk', id: 'ab' });
  for (const no of ['settings:account', 'task:', 'task:a b', 'task:a:b', 'task:' + 'x'.repeat(81), '', null, 7]) assert.equal(parseOpen(no), null, String(no));
});

test('why a browser cannot have them: an iPhone only from its Home Screen, and it is told that before anything else', () => {
  const ok = { app: false, iphone: false, homeScreen: false, supported: true, permission: 'default' };
  assert.equal(pushHurdle(ok), null);
  assert.equal(pushHurdle({ ...ok, iphone: true, supported: false }), 'home-screen');
  assert.equal(pushHurdle({ ...ok, iphone: true, homeScreen: true }), null);
  assert.equal(pushHurdle({ ...ok, supported: false }), 'unsupported');
  assert.equal(pushHurdle({ ...ok, permission: 'denied' }), 'denied');
  assert.equal(pushHurdle({ ...ok, app: true }), 'app');
});
