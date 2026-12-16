import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/** Taking up a Claude Code conversation of an employee's folder (docs/plans/BUILDERS.md, phase 4). The machine is faked. */
const CONV = '33333333-3333-4333-8333-333333333333';
const calls: Array<{ method: string; params: any }> = [];
const link: AgentLink = {
  rpc: async (_h: string, r: any) => {
    calls.push(r);
    if (r.method === 'claude.conversations') return r.params.id ? { there: r.params.id === CONV } : { conversations: [{ id: CONV, at: '2026-12-16T20:00:00Z', bytes: 10, title: 'Build the office' }] };
    throw new Error(`not in this test: ${r.method}`);
  },
  isOnline: () => true,
  respondHook: () => true,
  disconnect: () => undefined,
} as any;

test('their folder\'s conversations are listed; one taken up becomes theirs — their next start resumes it; refused while running or when it is not there', async () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'h', name: 'mac', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: false };
  eng.core.put('host', host);
  const e = eng.employees.create({ name: 'Iris', roleKey: 'builder', hostId: 'h', workingDir: '/work/office' });
  const list = await eng.sessions.conversations(e.id);
  assert.deepEqual(list.map((c) => [c.id, c.title, c.current]), [[CONV, 'Build the office', false]]);
  assert.equal(calls[0]!.params.cwd, '/work/office');
  await assert.rejects(eng.sessions.adoptConversation(e.id, '44444444-4444-4444-8444-444444444444'), /no such conversation/);
  const s = await eng.sessions.adoptConversation(e.id, CONV);
  assert.deepEqual([s.claudeSessionId, s.status, s.cwd, !!s.lastEventAt], [CONV, 'exited', '/work/office', true]);
  assert.equal((await eng.sessions.conversations(e.id))[0]!.current, true, 'now theirs');
  // Running: not now.
  eng.core.put('session', { ...s, id: 'live', status: 'running', claudeSessionId: 'other' } as any);
  await assert.rejects(eng.sessions.adoptConversation(e.id, CONV), /stop their session first/);
});
