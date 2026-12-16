import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatRows } from '../src/lib/conversation.ts';

/** The conversation tab's rows (docs/plans/BUILDERS.md, phase 3). */
test('a result goes under its tool call, with its first line; a call still running has none; a stray result is left out', () => {
  const rows = chatRows([
    { kind: 'user', at: null, text: 'Fix it', side: false },
    { kind: 'tool', at: null, id: 't1', name: 'Bash', summary: 'pnpm test', input: '{}', side: false },
    { kind: 'result', at: null, toolId: 't1', text: '\n  12 passed\nmore', error: false, side: false },
    { kind: 'tool', at: null, id: 't2', name: 'Read', summary: 'a.ts', input: '{}', side: true },
    { kind: 'result', at: null, toolId: 'nope', text: 'x', error: true, side: false },
    { kind: 'assistant', at: null, text: 'Done.', side: false },
  ]);
  assert.deepEqual(rows.map((r) => r.kind), ['user', 'tool', 'tool', 'assistant']);
  const [, a, b] = rows as any[];
  assert.deepEqual([a.result, a.firstLine, a.error], ['\n  12 passed\nmore', '  12 passed', false]);
  assert.deepEqual([b.result, b.firstLine, b.side], [null, null, true]);
});
