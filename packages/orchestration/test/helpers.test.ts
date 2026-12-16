import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { HELPER_STALE_MS, MAX_HELPERS, nextHelpers, type HelperState } from '../src/helpers.ts';

/** Subagents as small helpers beside an employee (docs/plans/BUILDERS.md, phase 1). */
const T = Date.parse('2026-12-16T22:00:00Z');
const run = (events: Array<Record<string, unknown>>, from: HelperState = { helpers: [], pending: [] }, at = T) => events.reduce((s, e, k) => nextHelpers(s, e as never, at + k), from);

test('started with what it was sent to do, in order; stopped by its id', () => {
  const s = run([
    { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'Find the room code', subagent_type: 'Explore' } },
    { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'Review the change' } },
    { hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' },
    { hook_event_name: 'SubagentStart', agent_id: 'a2', agent_type: 'general-purpose' },
  ]);
  assert.deepEqual(s.helpers.map((h) => [h.id, h.type, h.description]), [['a1', 'Explore', 'Find the room code'], ['a2', 'general-purpose', 'Review the change']]);
  assert.deepEqual(s.pending, []);
  const after = run([{ hook_event_name: 'SubagentStop', agent_id: 'a1' }], s);
  assert.deepEqual(after.helpers.map((h) => h.id), ['a2']);
});

test('other tools are not helpers; a turn end drops what never started but keeps helpers in the background; a session end clears', () => {
  let s = run([{ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { description: 'ls' } }]);
  assert.deepEqual(s, { helpers: [], pending: [] });
  s = run([{ hook_event_name: 'PreToolUse', tool_name: 'Task', tool_input: { description: 'x' } }, { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'y' } }, { hook_event_name: 'SubagentStart', agent_id: 'b' }, { hook_event_name: 'Stop' }]);
  assert.deepEqual([s.helpers.length, s.pending.length], [1, 0]);
  assert.deepEqual(run([{ hook_event_name: 'SessionEnd' }], s), { helpers: [], pending: [] });
});

test('at most eight; one never stopped is taken off after a while', () => {
  const many = run(Array.from({ length: 12 }, (_v, k) => ({ hook_event_name: 'SubagentStart', agent_id: `s${k}` })));
  assert.equal(many.helpers.length, MAX_HELPERS);
  const later = nextHelpers(many, { hook_event_name: 'PostToolUse' }, T + HELPER_STALE_MS + 100);
  assert.equal(later.helpers.length, 0);
});

const answers: Array<Record<string, unknown> | null> = [];
const link: AgentLink = {
  rpc: () => Promise.reject(new Error('this test host runs nothing')),
  isOnline: () => true,
  respondHook: (_h, _r, output) => {
    answers.push(output);
    return true;
  },
  disconnect: () => undefined,
};
const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };

function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 1 } }, { send: () => undefined });
  eng.core.put('host', host);
  const alex = eng.employees.create({ name: 'Alex', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/x' });
  const now = new Date().toISOString();
  const session = eng.core.put('session', {
    id: 'sess-alex', employeeId: alex.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxSession: 'orch-alex', tmuxPane: '%1', cwd: '/tmp/x', repoRoot: null, branch: null, claudeSessionId: 'c',
    status: 'running', activity: 'idle', activityDetail: null, activitySince: now, inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null,
    capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false },
    permissionMode: null, model: null, cols: 120, rows: 34, pid: 4242, usage: null, startedAt: now, endedAt: null, lastEventAt: now, exitReason: null,
  } as AgentSession);
  let n = 0;
  const hook = (payload: Record<string, unknown>) => eng.hooks.onHook(host.id, { id: `h-${++n}`, ts: new Date().toISOString(), hostSeq: n, sessionId: session.id, tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', ...payload } as any });
  const s = () => eng.core.sessions.require(session.id);
  return { eng, alex, hook, s };
}

test('through the hooks: the session carries its helpers for every window to draw', () => {
  const { hook, s } = office();
  hook({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'x1', tool_input: { description: 'Map the scene code', subagent_type: 'Explore' } });
  hook({ hook_event_name: 'SubagentStart', agent_id: 'ag1', agent_type: 'Explore' });
  assert.deepEqual(s().helpers?.map((h) => [h.id, h.description]), [['ag1', 'Map the scene code']]);
  hook({ hook_event_name: 'SubagentStop', agent_id: 'ag1', agent_type: 'Explore' });
  assert.deepEqual(s().helpers, []);
});
