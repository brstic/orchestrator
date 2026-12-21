import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/** How long a conversation may get before Claude Code summarises it (docs/EFFICIENCY.md): the owner's setting, given to a session at its start. */
const now = () => new Date().toISOString();
const link: AgentLink = { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
const host: Host = { id: 'h1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: now(), lastSeenAt: null, revokedAt: null, local: true };

test('a session is started with the size its conversation is summarised at; 0 leaves it to Claude Code; ChatGPT has no such thing', () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', host);
  const e = eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: host.id, workingDir: '/work/kira' });
  const s = { id: 's1', employeeId: e.id, hostId: host.id } as AgentSession;
  const env = (mode?: 'codex_managed') => eng.sessions.buildSpec(e, s, '/work/kira', false, 'tok', mode).env!;
  assert.equal(env().CLAUDE_CODE_AUTO_COMPACT_WINDOW, '250000');
  assert.equal(env('codex_managed').CLAUDE_CODE_AUTO_COMPACT_WINDOW, undefined);
  eng.core.updateSettings({ compactWindow: 0 });
  assert.equal(env().CLAUDE_CODE_AUTO_COMPACT_WINDOW, undefined);
  // Claude Code takes nothing under 100 000.
  assert.equal(eng.core.updateSettings({ compactWindow: 5 }).compactWindow, 100_000);
  assert.equal(eng.core.updateSettings({ compactWindow: 9e9 }).compactWindow, 1_000_000);
  assert.equal(eng.core.updateSettings({ compactWindow: 'big' as never }).compactWindow, 1_000_000, 'what is not a number changes nothing');
  assert.equal(eng.core.updateSettings({ companyName: 'Acme' }).compactWindow, 1_000_000);
});
