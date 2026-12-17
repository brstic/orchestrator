import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepChat } from '../src/lib/chat-channels.ts';

// The owner, 2026-12-17: "let them talk, but in a channel of their own, as in WoW, so it does not mix with our conversations".
test("what employees say among themselves does not push the people's lines out of the chat: 50 of each are kept", () => {
  const line = (i: number, among: boolean) => ({ id: `${among ? 'e' : 'p'}${i}`, fromId: 'x', name: 'x', role: 'owner' as const, text: `${i}`, ts: '', at: i, ...(among ? { among: true } : {}) });
  const chat = [...Array.from({ length: 5 }, (_, i) => line(i, false)), ...Array.from({ length: 80 }, (_, i) => line(i, true))];
  const kept = keepChat(chat);
  assert.equal(kept.filter((c) => !c.among).length, 5, 'the five people lines stay');
  assert.equal(kept.filter((c) => c.among).length, 50);
  assert.equal(kept.filter((c) => c.among)[0]!.id, 'e30', 'the oldest among-lines go first');
});
