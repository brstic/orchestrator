/**
 * A Project Manager is almost the owner (the owner, 2026-12-06: "the project manager approves the other agents'
 * requests and reviews, always — and its own too"): its own permission requests go through at once, on the record —
 * except what names the office's own files, which stays the owner's. Any other employee is asked as before.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const answered: Array<{ requestId: string; output: any }> = [];
const link: AgentLink = {
  rpc: async () => ({ ok: true }) as never,
  isOnline: () => true,
  respondHook: (_h, requestId, output) => (answered.push({ requestId, output }), true),
  disconnect: () => undefined,
};
const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };

function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 0 } }, { send: () => undefined });
  eng.core.put('host', host);
  const at = new Date().toISOString();
  const seat = (e: Employee, mode: string) =>
    eng.core.put('session', {
      id: `s-${e.name}`, employeeId: e.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxSession: `orch-${e.name}`, tmuxPane: '%1', cwd: '/tmp/x', repoRoot: null, branch: null, claudeSessionId: 'c',
      status: 'running', activity: 'idle', activityDetail: null, activitySince: at, inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null,
      capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false },
      permissionMode: mode, model: null, cols: 120, rows: 34, pid: 1, usage: null, startedAt: at, endedAt: null, lastEventAt: at, exitReason: null,
    } as AgentSession);
  const mia = eng.employees.create({ name: 'Mia', roleKey: 'pm', hostId: host.id, workingDir: '/tmp/x' });
  const alex = eng.employees.create({ name: 'Alex', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/x' });
  seat(mia, 'default');
  seat(alex, 'default');
  let n = 0;
  const raw = (who: Employee, payload: Record<string, unknown>) => ({ id: `r-${++n}`, ts: new Date().toISOString(), hostSeq: n, sessionId: `s-${who.name}`, tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', ...payload } as any });
  /** The employee asks to run a command: the answer the machine is given at once, or null (it waits for somebody). */
  const ask = (who: Employee, command: string, pre: Record<string, unknown> = {}) => {
    eng.hooks.onHook(host.id, raw(who, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: `t-${n}`, tool_input: { command }, ...pre }));
    const id = `req-${n}`;
    eng.hooks.onHookRequest(host.id, id, raw(who, { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command } }));
    return answered.find((a) => a.requestId === id)?.output?.hookSpecificOutput?.decision?.behavior ?? null;
  };
  /** Bypass mode: the machine holds a high-risk command for the office. */
  const held = (who: Employee, command: string, heldFor: 'pattern' | 'office_files') => {
    const id = `held-${++n}`;
    eng.hooks.onHookRequest(host.id, id, raw(who, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, orch_policy: 'high_risk_held', orch_held_for: heldFor }));
    return answered.find((a) => a.requestId === id)?.output?.hookSpecificOutput?.permissionDecision ?? null;
  };
  return { eng, mia, alex, ask, held };
}

test("a project manager's own requests go through at once, on the record; the office's own files stay the owner's; anybody else is asked", () => {
  const o = office();
  assert.equal(o.ask(o.mia, 'npm run deploy'), 'allow');
  assert.equal(o.ask(o.mia, 'rm -rf dist', { orch_policy: 'high_risk', orch_ask_for: 'pattern' }), 'allow', 'the high-risk list too');
  assert.equal(o.held(o.mia, 'git push --force', 'pattern'), 'allow');
  assert.ok(o.eng.core.store.recentAudit(50).some((a) => a.action === 'approval.own'), 'written down');
  assert.ok(o.eng.core.store.queryEvents({ types: ['agent.permission_decided'], limit: 10 }).some((e) => /Mia \(project manager\) approved its own request/.test(e.summary)), 'said in the feed');

  // The office's own files, or a machine that does not say which kind of ask it is: the owner's.
  assert.equal(o.ask(o.mia, 'cat ~/.orchestrator/agent/token', { orch_policy: 'high_risk', orch_ask_for: 'office_files' }), null);
  assert.equal(o.ask(o.mia, 'rm -rf build', { orch_policy: 'high_risk' }), null);
  assert.equal(o.held(o.mia, 'cat ~/.orchestrator/agent/token', 'office_files'), null);
  // Somebody who is not a manager is asked as before.
  assert.equal(o.ask(o.alex, 'npm run deploy'), null);
  assert.ok(!!o.eng.core.questions.find((q) => q.employeeId === o.alex.id && q.kind === 'permission' && q.status === 'open'));
});
