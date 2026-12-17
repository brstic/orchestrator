import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * A Builder never sleeps (the owner, 2026-12-17; docs/plans/BUILDERS.md): the office's sleep stops an idle session
 * after a while, but never a Builder's — their conversation is the one the office is developed in, and it is there to
 * be gone on with at once. Anyone else in the same state is put to sleep as before.
 */
const link: AgentLink = { rpc: () => Promise.reject(new Error('this test host runs nothing')), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };

test('a Builder\'s idle session is never put to sleep; a colleague\'s in the same state is', () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 1 } }, { send: () => undefined });
  eng.core.put('host', host);
  const now = new Date(Date.now() - 3_600_000).toISOString();
  const sessionOf = (id: string, employeeId: string) =>
    eng.core.put('session', {
      id, employeeId, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxSession: `orch-${id}`, tmuxPane: '%1', cwd: '/tmp/x', repoRoot: null, branch: null, claudeSessionId: id,
      status: 'running', activity: 'idle', activityDetail: null, activitySince: now, inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null,
      capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false },
      permissionMode: null, model: null, cols: 120, rows: 34, pid: 4242, usage: null, startedAt: now, endedAt: null, lastEventAt: now, exitReason: null,
    } as AgentSession);
  const builder = eng.employees.create({ name: 'Builder', roleKey: 'builder', hostId: host.id, workingDir: '/tmp/x' });
  const colleague = eng.employees.create({ name: 'Dana', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/x' });
  const b = sessionOf('sess-b', builder.id);
  const c = sessionOf('sess-c', colleague.id);
  const later = Date.now() + 3_600_000;
  assert.equal(eng.sleeper.keptAwake(builder, b, later), 'a Builder never sleeps');
  assert.equal(eng.sleeper.keptAwake(builder, b, later, true), 'a Builder never sleeps');
  assert.equal(eng.sleeper.keptAwake(colleague, c, later), null);
});
