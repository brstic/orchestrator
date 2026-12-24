import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, AgentSessionReport, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * Two agents had run on one computer; the one that stayed knew an employee's session only from an earlier start, with a
 * pane long gone ("can't find pane: %117"). The office kept the session as "reconnecting" for good: it could not be
 * started, stopped or woken, though its terminal was still open there. Now the leftover is closed at the next start,
 * and the same conversation goes on.
 */
const AFTER = 40;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function office() {
  const calls: Array<{ method: string; params: any }> = [];
  const report = (over: Partial<AgentSessionReport>): AgentSessionReport =>
    ({ sessionId: 's', launchId: 'earlier', origin: 'managed', mode: 'interactive_cli', tmuxSession: 'orch-ana', tmuxPane: '%117', cwd: '/tmp/ana', repoRoot: null, branch: null, pid: null, alive: false, command: 'claude', cols: 120, rows: 34, claudeSessionId: 'talk', capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, startedAt: new Date().toISOString(), exitReason: 'tmux session ended', ...over }) as AgentSessionReport;
  const link: AgentLink = {
    rpc: async (_host, rpc) => {
      const p = (rpc as any).params;
      calls.push({ method: rpc.method, params: p });
      if (rpc.method === 'session.create') return report({ sessionId: p.sessionId, launchId: p.spec.launchId, tmuxPane: '%130', alive: true, pid: 5, exitReason: null, claudeSessionId: p.spec.claudeSessionId }) as any;
      return { ok: true } as any;
    },
    isOnline: () => true,
    respondHook: () => false,
    disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { lostLaunchMs: AFTER } }, { send: () => undefined });
  const now = new Date().toISOString();
  eng.core.put('host', { id: 'h', name: 'box', status: 'online', info: null, resources: null, enrolledAt: now, lastSeenAt: null, revokedAt: null, local: true } as Host);
  const ana = eng.employees.create({ name: 'Ana', roleKey: 'backend', hostId: 'h', workingDir: '/tmp/ana' });
  eng.core.put('session', { id: 's', launchId: 'latest', employeeId: ana.id, hostId: 'h', origin: 'managed', mode: 'interactive_cli', tmuxSession: 'orch-ana', tmuxPane: '%8', cwd: '/tmp/ana', repoRoot: null, branch: null, claudeSessionId: 'talk', status: 'host_offline', activity: 'unknown', activityDetail: null, activitySince: now, inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: report({}).capabilities, permissionMode: null, model: null, cols: 120, rows: 34, pid: 1, usage: null, startedAt: now, endedAt: null, lastEventAt: now, exitReason: null } as AgentSession);
  const did = () => calls.filter((c) => c.method === 'session.kill' || c.method === 'session.create');
  return { eng, ana, report, did, s: () => eng.core.sessions.require('s') };
}

test('the machine knows only an earlier start of the session: the leftover is closed, then the same conversation goes on', async () => {
  const o = office();
  o.eng.sessions.onSync('h', [o.report({})]);
  await sleep(AFTER + 20);
  assert.equal(o.eng.sessions.cannotStart(o.ana), null);
  await o.eng.sessions.start(o.ana.id);
  assert.deepEqual(o.did().map((c) => [c.method, c.params.sessionId]), [['session.kill', 's'], ['session.create', 's']], 'closed before the new one, never two side by side');
  assert.equal(o.did()[1]!.params.spec.resume, true);
  assert.equal(o.did()[1]!.params.spec.claudeSessionId, 'talk');
  assert.equal(o.s().status, 'running');
  assert.equal(o.s().tmuxPane, '%130');
});

test('it can be stopped too', async () => {
  const o = office();
  o.eng.sessions.onSync('h', [o.report({})]);
  await sleep(AFTER + 20);
  await o.eng.sessions.stop(o.ana.id);
  assert.deepEqual(o.did().map((c) => c.method), ['session.kill']);
  assert.equal(o.s().status, 'lost');
});

test('a machine that has not reported, or has only just come back, is waited for', async () => {
  const o = office();
  await assert.rejects(o.eng.sessions.start(o.ana.id), /reconnecting/);
  o.eng.sessions.onSync('h', [o.report({})]);
  await assert.rejects(o.eng.sessions.start(o.ana.id), /reconnecting/);
  await sleep(AFTER - 15);
  // Two agents taking the connection from each other: every sync starts the wait again.
  o.eng.sessions.onSync('h', [o.report({})]);
  await sleep(AFTER - 15);
  await assert.rejects(o.eng.sessions.start(o.ana.id), /reconnecting/);
  assert.equal(o.did().length, 0);
});

test('the machine drops off after that: what it said counts no more until it reports again', async () => {
  const o = office();
  o.eng.sessions.onSync('h', [o.report({})]);
  await sleep(AFTER + 20);
  o.eng.hosts.disconnected('h');
  await assert.rejects(o.eng.sessions.start(o.ana.id), /reconnecting/);
  assert.equal(o.did().length, 0);
});

test('the agent that knows the session comes back: it is running again, nothing is closed', async () => {
  const o = office();
  o.eng.sessions.onSync('h', [o.report({})]);
  o.eng.sessions.onSync('h', [o.report({ launchId: 'latest', tmuxPane: '%8', alive: true, exitReason: null })]);
  await sleep(AFTER + 20);
  await o.eng.sessions.start(o.ana.id);
  assert.equal(o.s().status, 'running');
  assert.equal(o.did().length, 0);
});

test('a leftover under another terminal name is left alone: the machine would close the wrong one', async () => {
  const o = office();
  o.eng.sessions.onSync('h', [o.report({ tmuxSession: 'orch-old-name' })]);
  await sleep(AFTER + 20);
  await assert.rejects(o.eng.sessions.start(o.ana.id), /reconnecting/);
  assert.equal(o.did().length, 0);
});
