import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chatEntries, readChat } from '../src/transcript.ts';

/** A Claude Code conversation as the Builder window shows it (docs/plans/BUILDERS.md, phase 3). Records written by hand. */
const rec = (o: Record<string, unknown>) => JSON.stringify({ timestamp: '2026-12-16T22:00:00Z', ...o });
const LINES = [
  rec({ type: 'user', message: { role: 'user', content: '[ORCH:MSG:abc-1] Message from the boss: Add a room for the builders' } }),
  rec({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Look at member rooms first.' }, { type: 'text', text: 'I will look at the rooms.' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'grep -n withMemberRooms -r packages\nsecond line', description: 'Find' } }] } }),
  rec({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'member-rooms.ts:404: export function withMemberRooms', is_error: false }] } }),
  rec({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'TodoWrite', input: { todos: [{ content: 'Room', status: 'in_progress' }, { content: 'Tests', status: 'pending' }] } }] } }),
  rec({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'A helper speaking' }] } }),
  rec({ type: 'user', isMeta: true, message: { content: 'Caveat: meta' } }),
  rec({ type: 'user', message: { content: '<system-reminder>internal</system-reminder>' } }),
  rec({ type: 'assistant', message: { content: [{ type: 'text', text: 'The token is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH done' }] } }),
  'not json',
  rec({ type: 'summary', summary: 'x' }),
];

test('what the person wrote, what the agent said and thought, each tool with its one line and result, the todo list; helpers marked; Claude Code\'s own notes left out', () => {
  const e = chatEntries(LINES);
  assert.deepEqual(e.map((x) => x.kind), ['user', 'thinking', 'assistant', 'tool', 'result', 'todos', 'assistant', 'assistant']);
  assert.equal((e[0] as any).text, 'Message from the boss: Add a room for the builders', 'the office envelope left out');
  const tool = e[3] as Extract<(typeof e)[number], { kind: 'tool' }>;
  assert.deepEqual([tool.name, tool.summary], ['Bash', 'grep -n withMemberRooms -r packages']);
  assert.equal((e[4] as any).toolId, 't1');
  assert.deepEqual((e[5] as any).todos, [{ content: 'Room', status: 'in_progress' }, { content: 'Tests', status: 'pending' }]);
  assert.equal(e[6]!.side, true);
  assert.doesNotMatch((e[7] as any).text, /sk-ant-api03-abcdef/, 'secrets redacted');
});

test('read in pieces: from the end first, then on from where it stopped; a line not yet ended waits', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-'));
  const file = path.join(dir, 't.jsonl');
  await fs.writeFile(file, LINES.slice(0, 3).join('\n') + '\n');
  const a = await readChat(file, null);
  assert.equal(a.entries.length, 5);
  await fs.appendFile(file, LINES[3] + '\n' + LINES[4]!.slice(0, 20));
  const b = await readChat(file, a.next);
  assert.deepEqual(b.entries.map((x) => x.kind), ['todos']);
  await fs.appendFile(file, LINES[4]!.slice(20) + '\n');
  const c = await readChat(file, b.next);
  assert.deepEqual(c.entries.map((x) => x.kind), ['assistant']);
  // Only the end of a large file at first: the broken first line is dropped.
  const d = await readChat(file, null, 300);
  assert.ok(d.start > 0 && d.entries.length >= 1);
  await fs.rm(dir, { recursive: true });
});

test('a transcript that is not there (any more) is no conversation, not an error', async () => {
  const r = await readChat(path.join(os.tmpdir(), 'no-such-dir', 'gone.jsonl'), null);
  assert.deepEqual(r, { entries: [], next: 0, size: 0, start: 0, none: true });
});
