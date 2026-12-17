import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { systemPromptFor } from '../src/prompts.ts';

// The owner, 2026-12-17, after an employee's search over the whole disk ran for an hour and slowed the office for
// everyone: "do not search my whole hard disk any more — ask me".
test('every employee is told: never search the whole disk — ask the boss where it is; anything heavy is gentle', () => {
  const link: AgentLink = { rpc: async () => ({}) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'h', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true } as never);
  const e = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'h', workingDir: '/tmp/a' });
  for (const mcp of [true, false]) {
    const p = systemPromptFor(e, undefined, 'Office', mcp);
    assert.match(p, /Never search the whole disk/);
    assert.match(p, /ask the boss where it is/);
    assert.match(p, /nice -n 19 ionice -c3/);
  }
});
