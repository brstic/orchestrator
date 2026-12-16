import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { hasConversation, listConversations } from '../src/conversations.ts';
import { claudeProjectDir } from '../src/move.ts';

/** A folder's Claude Code conversations, to pick one for an employee (docs/plans/BUILDERS.md, phase 4). Written by hand. */
test('newest first, with how each began; not a conversation file, not listed; the office envelope left out', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-'));
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'folder-'));
  const dir = claudeProjectDir(base, cwd);
  await fs.mkdir(dir, { recursive: true });
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  await fs.writeFile(path.join(dir, `${a}.jsonl`), [JSON.stringify({ type: 'user', isMeta: true, message: { content: 'meta' } }), JSON.stringify({ type: 'user', message: { content: 'Build the office' } })].join('\n') + '\n');
  await fs.writeFile(path.join(dir, `${b}.jsonl`), JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: '[ORCH:MSG:x] Message from the boss: Fix the room' }] } }) + '\n');
  await fs.utimes(path.join(dir, `${a}.jsonl`), new Date('2026-12-01'), new Date('2026-12-01'));
  await fs.writeFile(path.join(dir, 'notes.txt'), 'x');
  await fs.mkdir(path.join(dir, 'memory'));
  const list = await listConversations(base, cwd);
  assert.deepEqual(list.map((c) => [c.id, c.title]), [[b, 'Message from the boss: Fix the room'], [a, 'Build the office']]);
  assert.equal(await hasConversation(base, cwd, a), true);
  assert.equal(await hasConversation(base, cwd, '../x'), false);
  assert.deepEqual(await listConversations(base, path.join(cwd, 'none')), []);
  await fs.rm(base, { recursive: true });
  await fs.rm(cwd, { recursive: true });
});
