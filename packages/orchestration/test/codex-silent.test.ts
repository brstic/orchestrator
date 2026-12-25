import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * Seen on the live office: the connection to a computer dropped while a Codex worker was in a turn, and the end of the
 * turn was lost. An idle Codex worker says nothing by itself (Claude Code does, after a minute), so it was taken for
 * working for hours while two colleagues waited for an answer. Its runner keeps what comes in the middle of a turn for
 * the next one, so after a while without a word the office may write to it.
 */
const pasted: string[] = [];
const link: AgentLink = {
  rpc: async (_host, rpc) => {
    const p = (rpc as any).params;
    if (rpc.method === 'session.create') return { sessionId: p.sessionId, launchId: p.spec.launchId, origin: 'managed', mode: 'codex_managed', tmuxSession: 'orch-x', tmuxPane: '%1', cwd: p.spec.cwd, repoRoot: null, branch: null, pid: 1, alive: true, command: 'codex', cols: 120, rows: 34, codexThreadId: 't1', capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: false, structuredMessaging: true, usage: false }, permissionMode: 'read-only', model: null, startedAt: new Date().toISOString(), exitReason: null } as any;
    if (rpc.method === 'session.paste') { pasted.push(p.text); return { via: 'codex' } as any; }
    return { ok: true } as any;
  },
  isOnline: () => true,
  respondHook: () => false,
  disconnect: () => undefined,
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a Codex worker that has said nothing since its connection came back is written to after a while', async () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0 } }, { send: () => undefined });
  const host: Host = { id: 'box', name: 'box', status: 'online', info: { hostname: 'box', platform: 'linux', runtimes: ['codex_managed'] } as any, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  const shop = (await eng.tasks.createProject({ name: 'Shop' })).id;
  const kim = eng.employees.create({ name: 'Kim', roleKey: 'backend', projectId: shop, hostId: 'box', workingDir: '/tmp/kim', executionMode: 'codex_managed' });
  await eng.sessions.start(kim.id);
  const set = (activity: string, minutes: number, heard = minutes) => {
    const s = eng.core.runningSessionOf(kim.id)!;
    eng.core.put('session', { ...s, mode: 'codex_managed', inTurn: true, activity: activity as any, activitySince: new Date(Date.now() - minutes * 60_000).toISOString(), lastEventAt: new Date(Date.now() - heard * 60_000).toISOString() });
  };
  set('unknown', 1);
  eng.comms.sendMessage({ from: { kind: 'owner', id: 'o', name: 'Boss' } as any, toEmployeeId: kim.id, body: 'Is the page finished?' });
  await sleep(50);
  assert.equal(pasted.length, 0, 'the connection has only just come back: it may still say so itself');

  set('thinking', 30);
  await eng.comms.pump(kim.id);
  assert.equal(pasted.length, 0, 'a turn the office sees is not disturbed, however long');

  set('unknown', 6);
  await eng.comms.pump(kim.id);
  assert.equal(pasted.length, 1);
  assert.match(pasted[0]!, /Is the page finished\?/);

  // A connection that drops every minute starts "unknown" anew each time: what counts is when the worker was last heard.
  const other = eng.employees.create({ name: 'Lee', roleKey: 'backend', projectId: shop, hostId: 'box', workingDir: '/tmp/lee', executionMode: 'codex_managed' });
  await eng.sessions.start(other.id);
  const s = eng.core.runningSessionOf(other.id)!;
  eng.core.put('session', { ...s, mode: 'codex_managed', inTurn: true, activity: 'unknown', activitySince: new Date(Date.now() - 60_000).toISOString(), lastEventAt: new Date(Date.now() - 3600_000).toISOString() });
  eng.comms.sendMessage({ from: { kind: 'owner', id: 'o', name: 'Boss' } as any, toEmployeeId: other.id, body: 'And the menu?' });
  await sleep(50);
  assert.equal(pasted.length, 2);
});
