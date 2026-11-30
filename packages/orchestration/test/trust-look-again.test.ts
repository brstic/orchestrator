import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * The question about the added folder, seen while Claude Code was still drawing it (its answers not on the screen yet):
 * the office waited for the next screen — and a question that stands still sends none. A woken session stood 22
 * minutes in front of it (2026-11-30), until the owner opened its terminal. The office looks again itself.
 */
const PROMPT = [
  ' Adding a new directory:',
  '',
  ' /home/office/.orchestrator-office/agent/files',
  '',
  " This session hasn't worked here before. Is this a directory you created or one you trust?",
  " Claude Code'll be able to read, edit, and execute files here.",
  '',
  ' ❯ No, exit',
  '   Yes, add it',
  '',
  ' Enter to confirm · Esc to cancel',
];

test('a question first seen half drawn is looked at again by the office, and answered', async () => {
  const keys: string[][] = [];
  const link: AgentLink = {
    rpc: async (_h, rpc) => {
      const p = (rpc as any).params;
      if (rpc.method === 'term.history') return { text: PROMPT.join('\n') } as any;
      if (rpc.method === 'session.keys') keys.push(p.keys);
      return { ok: true } as any;
    },
    isOnline: () => true,
    respondHook: () => true,
    disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { terminalPromptMs: 10 } }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true } as Host);
  const e = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'h', workingDir: '/home/office/shop' });
  const now = new Date().toISOString();
  eng.core.put('session', { id: 's', employeeId: e.id, hostId: 'h', origin: 'managed', mode: 'interactive_cli', tmuxSession: 'orch-ava', tmuxPane: '%1', cwd: '/home/office/shop', repoRoot: null, branch: null, claudeSessionId: 'c', status: 'running', activity: 'unknown', activityDetail: null, activitySince: now, inTurn: null, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, cols: 120, rows: 34, pid: 1, usage: null, startedAt: now, endedAt: null, lastEventAt: null, exitReason: null } as AgentSession);
  // The first screen: the question without its answers yet.
  eng.sessions.onScreen('s', { cols: 120, rows: 34, lines: PROMPT.slice(0, 6), cursor: { x: 0, y: 0, visible: false }, ts: now, hash: 'a' });
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(keys, [['Down', 'Enter']], 'answered "Yes, add it" without another screen coming');
});
