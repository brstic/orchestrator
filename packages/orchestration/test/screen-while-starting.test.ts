import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, AgentSessionReport, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * The machine sends a session's screens as soon as it watches the pane, and says the start is done only after that.
 * A question of Claude Code's start drawn in between was not looked at — the session was still "starting" — and a
 * question that stands still sends no more screens (2026-12-10: a session in the home folder stood 36 s in front of
 * "Accessing workspace", the machine's word 4 s late on a busy server). Looked at once the start is done.
 */
const PROMPT = [
  ' Accessing workspace:',
  '',
  ' /home/office',
  '',
  ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team).',
  " Claude Code'll be able to read, edit, and execute files here. This is your home folder, so Yes lasts for this session only.",
  '',
  ' ⚠ This folder configures hooks that can run commands without asking, declared in .claude/settings.json',
  '',
  ' ❯ No, exit',
  '   Yes, I trust this folder',
  '',
  ' enter to confirm · esc to cancel',
];

function office() {
  const keys: string[][] = [];
  const link: AgentLink = {
    rpc: async (_h, rpc) => {
      if (rpc.method === 'session.keys') keys.push((rpc as any).params.keys);
      if (rpc.method === 'term.history') return { text: '' } as any;
      return { ok: true } as any;
    },
    isOnline: () => true,
    respondHook: () => true,
    disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { terminalPromptMs: 10_000, startLookMs: 3_600_000 } }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true } as Host);
  const e = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'h', workingDir: '/home/office' });
  const startedAt = new Date(Date.now() - 1000).toISOString();
  eng.core.put('session', { id: 's', employeeId: e.id, hostId: 'h', origin: 'managed', mode: 'interactive_cli', tmuxSession: 'orch-ava', tmuxPane: '%1', cwd: '/home/office', repoRoot: null, branch: null, claudeSessionId: 'c', status: 'starting', activity: 'unknown', activityDetail: null, activitySince: startedAt, inTurn: null, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, cols: 160, rows: 44, pid: 1, usage: null, startedAt, endedAt: null, lastEventAt: null, exitReason: null } as AgentSession);
  const report = { sessionId: 's', origin: 'managed', mode: 'interactive_cli', tmuxSession: 'orch-ava', tmuxPane: '%1', cwd: '/home/office', repoRoot: null, branch: null, pid: 1, cols: 160, rows: 44, alive: true, startedAt, claudeSessionId: 'c', capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: 'default', employeeId: e.id } as unknown as AgentSessionReport;
  const screen = (ts: string) => ({ cols: 160, rows: 44, lines: PROMPT, cursor: { x: 0, y: 0, visible: false }, ts, hash: ts });
  return { eng, keys, report, screen, startedAt };
}

test('the question drawn before the machine said the start was done is answered once it says so — no new screen needed', async () => {
  const { eng, keys, report, screen } = office();
  const shown = screen(new Date().toISOString());
  eng.core.gateway.onScreen('s', shown);
  eng.sessions.onScreen('s', shown);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(keys, [], 'not while it is starting');
  eng.sessions.onReport('h', report);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(keys, [['Down', 'Enter']], '"Yes, I trust this folder"');
});

test('a screen from before this start is not answered', async () => {
  const { eng, keys, report, screen, startedAt } = office();
  const old = screen(new Date(Date.parse(startedAt) - 60_000).toISOString());
  eng.core.gateway.onScreen('s', old);
  eng.sessions.onReport('h', report);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(keys, []);
});
