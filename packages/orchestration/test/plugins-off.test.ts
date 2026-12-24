import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/** The plugins of the Claude account go with the owner's connectors: off by default, on the office's machines only (docs/EFFICIENCY.md). */
const now = () => new Date().toISOString();
const link: AgentLink = { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
const box: Host = { id: 'h1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: now(), lastSeenAt: null, revokedAt: null, local: true };
const member: Host = { ...box, id: 'h2', name: 'their-computer', local: false, memberId: 'm-1', memberName: 'A colleague' };

test('an employee starts without the plugins of the account, unless they get the owner’s connectors; a member’s own account is left alone', () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  for (const h of [box, member]) eng.core.put('host', h);
  const spec = (name: string, hostId: string, mode?: 'codex_managed') => {
    const e = eng.core.employees.find((x) => x.name === name) ?? eng.employees.create({ name, roleKey: 'backend', hostId, workingDir: `/work/${name}` });
    return eng.sessions.buildSpec(e, { id: `s-${name}`, employeeId: e.id, hostId } as AgentSession, e.workingDir!, false, 'tok', mode);
  };
  assert.equal(spec('Kira', 'h1').noSyncedPlugins, true);
  assert.equal(spec('Kira', 'h1', 'codex_managed').noSyncedPlugins, undefined, 'ChatGPT has none');
  assert.equal(spec('Mila', 'h2').noSyncedPlugins, undefined);
  assert.equal(spec('Mila', 'h2').strictMcp, true, 'the connectors stay as they were');
  eng.core.updateSettings({ workersInheritMcp: true });
  assert.equal(spec('Kira', 'h1').noSyncedPlugins, undefined);
});
