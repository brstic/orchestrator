import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { handleMcpPost } from '@orchestrator/integrations';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * A running session sees the tools it listed when it started: Claude Code fetches the list again only when it
 * reconnects (2026-12-17: office_help and watch_video went live and nobody at work had them; a colleague waited for
 * a restart to watch a video). When the office has a tool for a session that it did not list, the session is started
 * again with the same conversation, between turns — one at a time.
 */
test('a session that lacks a tool the office now has for it is started again, between turns, one at a time', async () => {
  const link: AgentLink = { rpc: async () => ({}) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'h', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true } as Host);
  const now = new Date().toISOString();
  const mk = (name: string) => {
    const e = eng.employees.create({ name, roleKey: 'backend', hostId: 'h', workingDir: `/tmp/${name}` });
    const s = { id: `s-${name}`, employeeId: e.id, hostId: 'h', origin: 'managed', mode: 'interactive_cli', status: 'running', inTurn: false, activity: 'idle', startedAt: now } as unknown as AgentSession;
    eng.core.put('session', s);
    return { e, s };
  };
  const ava = mk('Ava');
  const bo = mk('Bo');
  const restarted: string[] = [];
  eng.sessions.restartForChange = (id: string, why: string) => void restarted.push(`${eng.core.employees.require(id).name}: ${why}`);
  // They list their tools as they start.
  for (const x of [ava, bo]) await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, eng.mcp, { employee: x.e, session: eng.core.sessions.require(x.s.id) });
  assert.ok(eng.core.sessions.require(ava.s.id).tools?.includes('office_help'), 'what it listed is kept');
  eng.sessions.newTools(Date.now());
  assert.deepEqual(restarted, [], 'nothing new');
  // The office gets a tool for them (here: it can look at videos now).
  eng.attachments.looker = async () => ({}) as never;
  (eng.attachments as any).dir = '/tmp/x';
  eng.core.put('session', { ...eng.core.sessions.require(bo.s.id), inTurn: true });
  const t = Date.now();
  eng.sessions.newTools(t);
  assert.equal(restarted.length, 1, 'one, between turns');
  assert.match(restarted[0]!, /^Ava: the office has new tools for you \(.*watch_video.*\)$/);
  eng.sessions.newTools(t + 5_000);
  assert.equal(restarted.length, 1, 'one at a time');
  eng.core.put('session', { ...eng.core.sessions.require(bo.s.id), inTurn: false });
  eng.sessions.newTools(t + 31_000);
  assert.match(restarted.at(-1)!, /^Bo: the office has new tools for you \(.*watch_video.*\)$/);
});
