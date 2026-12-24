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

test('only what was added to a transcript is read again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-'));
  const f = path.join(dir, 't.jsonl');
  const step = (id: string, out: number) => JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T10:00:00.000Z', message: { id, model: 'claude-x', usage: { input_tokens: 1, output_tokens: out } } }) + '\n';
  const said = (content: unknown) => JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';
  const total = async () => { const u = (await readTranscriptUsage(f))!; return [u.turns, u.inputTokens, u.outputTokens]; };
  try {
    // Sixty megabytes of what tools gave back, with a word of two bytes across every boundary a reader could have.
    const result = said([{ type: 'tool_result', content: 'č'.repeat(500_000) }]);
    fs.writeFileSync(f, said('Say "tool_result", please') + step('m1', 10) + result.repeat(60));
    assert.deepEqual(await total(), [1, 1, 10]);
    const cpu = process.cpuUsage();
    for (let i = 0; i < 20; i++) {
      fs.appendFileSync(f, step(`n${i}`, 1));
      await total();
    }
    const { user, system } = process.cpuUsage(cpu);
    assert.ok((user + system) / 1000 < 400, `twenty more steps took ${Math.round((user + system) / 1000)} ms of processor`);
    assert.deepEqual(await total(), [1, 21, 30]);
    // The same message again, with its final figure: instead of the first, not added to it.
    fs.appendFileSync(f, step('n19', 5));
    assert.deepEqual(await total(), [1, 21, 34]);
    // A line half written counts when it is whole; asked twice at once, it counts once.
    const line = step('late', 100);
    fs.appendFileSync(f, line.slice(0, 40));
    assert.deepEqual(await total(), [1, 21, 34]);
    fs.appendFileSync(f, line.slice(40));
    assert.deepEqual(await Promise.all([total(), total()]), [[1, 22, 134], [1, 22, 134]]);
    // Written anew: from the start.
    fs.writeFileSync(f, step('x', 7));
    assert.deepEqual(await total(), [0, 1, 7]);
    fs.rmSync(f);
    assert.equal(await readTranscriptUsage(f), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
