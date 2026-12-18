import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onDisk } from '../src/agent.ts';

/**
 * The agent's state file is written again about every second while sessions work. Ended sessions carried their whole
 * instructions and the office's context in it: on the office's server 78 of them made it 5.4 MB — about 1 MB/s onto a
 * worn disk (2026-12-18). An ended one is written without them; one at work keeps everything.
 */
test('an ended session is written without its instructions and context; one at work keeps them', () => {
  const big = 'x'.repeat(40_000);
  const pack = { version: 'v', sections: [{ title: 'Office', body: big }] };
  const t = (gone: boolean) => ({ sessionId: 's', launchId: 'l', origin: 'managed', mode: 'interactive_cli', gone, alive: !gone, hookToken: 'h', spec: { appendSystemPrompt: big, context: pack, highRiskPatterns: ['a'], mcp: { url: 'u', token: 't' } }, context: pack, contextGiven: pack }) as any;
  const ended = onDisk(t(true)) as any;
  assert.equal(ended.spec.appendSystemPrompt, '');
  assert.equal(ended.spec.context, null);
  assert.equal(ended.context, undefined);
  assert.equal(ended.contextGiven, undefined);
  assert.deepEqual([ended.sessionId, ended.hookToken, ended.spec.highRiskPatterns, ended.spec.mcp.url], ['s', 'h', ['a'], 'u'], 'what identifies it stays');
  assert.ok(JSON.stringify(ended).length < 1000);
  const working = t(false);
  assert.equal(onDisk(working), working, 'a session at work is written whole');
});
