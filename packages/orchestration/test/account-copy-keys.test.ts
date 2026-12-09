/** Claude Code's "This session belongs to another account" question, read from the screen, and its questions not typed into (2026-12-09). */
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

test('a question of Claude Code on the screen is seen as one, so nothing is typed into it; the input box is not', async () => {
  const { dialogOnScreen } = await import('../src/comms.ts');
  assert.equal(dialogOnScreen(screen(0)), true);
  assert.equal(dialogOnScreen([' Do you trust this folder?', ' ❯ 1. Yes, proceed', '   2. No, exit', '', ' Enter to confirm · Esc to cancel']), true);
  const idle = ['⏺ Done. "Enter to confirm" is what the dialog says.', '', '─'.repeat(60), '❯ ', '─'.repeat(60), '  ? for shortcuts'];
  assert.equal(dialogOnScreen(idle), false);
  assert.equal(dialogOnScreen(['⏺ All done.']), false);
});

test('the confirmation after the copy ("Copy this session to …?", "Go Back" chosen): one up to "Continue", then Enter', async () => {
  const { accountCopyConfirmKeys } = await import('../src/comms.ts');
  const confirm = (marked: 'Continue' | 'Go Back' | null) => [
    '▔'.repeat(60),
    '  Copy this session to someone@example.test (Example)?',
    "  Continuing this conversation in a new account shares its history, including the files that Claude read, with that account. Its organization's admins may be able to read it.",
    `  ${marked === 'Continue' ? '❯' : ' '} Continue`,
    `  ${marked === 'Go Back' ? '❯' : ' '} Go Back`,
    '  Enter to confirm · Esc to cancel',
  ];
  assert.deepEqual(accountCopyConfirmKeys(confirm('Go Back')), ['Up', 'Enter']);
  assert.deepEqual(accountCopyConfirmKeys(confirm('Continue')), ['Enter']);
  assert.equal(accountCopyConfirmKeys(confirm(null)), null);
  assert.equal(accountCopyConfirmKeys(screen(0)), null, 'not the first question');
});
