import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatOf } from '../src/lib/office-chat.ts';

/** An employee in the office chat (docs/OFFICE-CHAT.md): its last words over its head, and "in a conversation" while one goes on. */
const line = (at: number, extra: Record<string, unknown>) => ({ id: String(at), fromId: 'x', name: 'x', role: 'colleague' as const, text: `said at ${at}`, ts: '', at, ...extra });

test('what an employee said lately, and whether it is in a conversation', () => {
  const now = 1_000_000;
  const chat = [line(now - 200_000, { employeeId: 'ava' }), line(now - 30_000, { heard: ['bo'] }), line(now - 5_000, { employeeId: 'ava' }), line(now - 1_000, { employeeId: 'cy' })];
  assert.deepEqual(chatOf(chat, 'ava', now), { says: { text: `said at ${now - 5_000}`, at: now - 5_000 }, chatting: true });
  assert.deepEqual(chatOf(chat, 'bo', now), { says: null, chatting: true }, 'told something: in a conversation, nothing said yet');
  assert.deepEqual(chatOf(chat, 'dee', now), { says: null, chatting: false });
  // A minute and a half after the last line, the conversation is over.
  assert.deepEqual(chatOf(chat, 'bo', now + 70_000), { says: null, chatting: false });
  // What came before this window walked in (at 0) is not over anybody's head.
  assert.deepEqual(chatOf([line(0, { employeeId: 'ava' })], 'ava', now), { says: null, chatting: false });
});
