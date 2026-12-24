import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readTranscriptUsage } from '../src/host.ts';

test('the usage says how long the conversation is, and until when it is cached', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-'));
  const f = path.join(dir, 't.jsonl');
  const step = (id: string, timestamp: string, read: number, hour: boolean, over = {}) => ({
    type: 'assistant', timestamp, message: { id, model: 'claude-x', usage: { input_tokens: 5, output_tokens: 100, cache_read_input_tokens: read, cache_creation_input_tokens: 1000, cache_creation: hour ? { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 } : { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 1000 } } }, ...over,
  });
  const write = (...rows: object[]) => fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n'));
  try {
    const a = step('m1', '2026-01-01T10:00:00.000Z', 120_000, true);
    write(a, step('m2', '2026-01-01T10:10:00.000Z', 9, true, { isSidechain: true }));
    assert.deepEqual((await readTranscriptUsage(f))!.context, { tokens: 121_105, at: '2026-01-01T10:00:00.000Z', cachedUntil: '2026-01-01T11:00:00.000Z' });
    write(a, step('m3', '2026-01-01T10:20:00.000Z', 121_000, false));
    assert.equal((await readTranscriptUsage(f))!.context!.cachedUntil, '2026-01-01T10:25:00.000Z');
    write(a, { type: 'system', subtype: 'compact_boundary' });
    assert.equal((await readTranscriptUsage(f))!.context, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
