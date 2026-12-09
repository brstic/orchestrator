/** Claude Code's "This session belongs to another account" question, read from the screen (2026-12-09). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountCopyKeys } from '../src/comms.ts';

const screen = (marked: number) => [
  '────────────────────────────────────────────────────────────',
  ' This session belongs to another account',
  '',
  ' Started as    another account',
  ' Logged in as  someone@example.test (Example)',
  '',
  ...['Exit Claude Code', 'Change login', 'Copy to someone@example.test (Example) and continue'].map((l, i) => `${i === marked ? ' ❯ ' : '   '}${l}`),
  '',
  ' Enter to confirm · Esc to exit',
];

test('from "Exit Claude Code" (chosen first) two down to "Copy to … and continue", then Enter', () => {
  assert.deepEqual(accountCopyKeys(screen(0)), ['Down', 'Down', 'Enter']);
  assert.deepEqual(accountCopyKeys(screen(1)), ['Down', 'Enter']);
  assert.deepEqual(accountCopyKeys(screen(2)), ['Enter']);
});

test('nothing is pressed blind: no question, no marked answer, or the words of it in a conversation', () => {
  assert.equal(accountCopyKeys(screen(-1)), null);
  assert.equal(accountCopyKeys(screen(0).slice(0, 5)), null);
  assert.equal(accountCopyKeys(['> what does "This session belongs to another account" mean?', '⏺ It is a question Claude Code asks.']), null);
});
