import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * A Builder is held by nothing of the office's (the owner, 2026-12-17: "he has to have ALL permissions and do
 * everything — not ask me about permissions and allow"): not the high-risk list, not the release gate, not the fence
 * around the office's own files. Only on the office's own machines and while not rented out; everybody else as before.
 */
const link: AgentLink = { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
const now = () => new Date().toISOString();
const box: Host = { id: 'host-1', name: 'box', status: 'online', info: { hostname: 'box', platform: 'linux', arch: 'x64', agentVersion: '0.1.0', tmuxVersion: null, claudeVersion: '2.1.302' } as never, resources: null, enrolledAt: now(), lastSeenAt: null, revokedAt: null, local: true };
const member: Host = { ...box, id: 'host-2', name: 'their-mac', memberId: 'm-1', memberName: 'A colleague' };

function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0 } }, { send: () => undefined });
  for (const h of [box, member]) eng.core.put('host', h);
  // The release gate on, the high-risk list held on Unrestricted (the defaults an owner may have).
  eng.core.updateSettings({ releaseGate: { on: true }, unrestrictedAsksHighRisk: true } as never);
  const make = (name: string, roleKey: string, hostId = box.id) => eng.employees.create({ name, roleKey, hostId, workingDir: `/work/${name.toLowerCase()}`, autonomy: 'unrestricted' } as never);
  const spec = (e: ReturnType<typeof make>) => {
    const s = { id: `s-${e.id}`, employeeId: e.id, hostId: e.hostId, origin: 'managed', mode: 'interactive_cli', status: 'starting', cwd: e.workingDir, startedAt: now() } as unknown as AgentSession;
    return eng.sessions.buildSpec(e, s, e.workingDir!, false, 'tok');
  };
  return { eng, make, spec };
}

test('a Builder on the office\'s machine is held by nothing of the office\'s; a colleague on Unrestricted still is', () => {
  const { eng, make, spec } = office();
  const builder = spec(make('Rafe', 'builder'));
  assert.deepEqual(builder.highRiskPatterns, [], 'no high-risk list');
  assert.equal(builder.release ?? null, null, 'no release gate');
  assert.equal(builder.officeOpen, true, "the office's own files open to it");
  assert.equal(builder.permissionMode, 'bypassPermissions');
  const colleague = spec(make('Kira', 'backend'));
  assert.ok(colleague.highRiskPatterns.length > 0, 'a colleague on Unrestricted is held');
  assert.equal(colleague.officeOpen ?? false, false);
  assert.ok(eng.release.rulesFor(make('Lee', 'backend')), 'the release gate holds a colleague');
  assert.equal(eng.release.rulesFor(make('Bo', 'builder')), null, 'and not a Builder');
});

test('not on a member\'s computer, and not while rented out', () => {
  const { eng, make, spec } = office();
  assert.equal(spec(make('Own', 'builder', member.id)).officeOpen ?? false, false, "a member's computer");
  const rented = make('Lea', 'builder');
  eng.rent.create({ name: 'Ana', employeeIds: [rented.id] }, 'owner', () => false);
  assert.equal(spec(rented).officeOpen ?? false, false, 'rented');
});

test('a Builder puts a version live itself (`put_live`); nobody else has the tool', async () => {
  const { handleMcpPost } = await import('@orchestrator/integrations');
  const { eng, make } = office();
  const started: Array<[string, string]> = [];
  eng.release.putLive = (id, actor) => {
    started.push([id, actor]);
    return { phase: 'building' };
  };
  eng.release.liveStatus = () => ({ live: { version: '2026.1217.1' } });
  const builder = make('Rafe', 'builder');
  const colleague = make('Kira', 'backend');
  const listed = (who: typeof builder) => eng.mcp.tools.filter((t) => eng.mcp.listed?.(t, { employee: who, session: null as never }) ?? true).map((t) => t.name);
  assert.ok(listed(builder).includes('put_live'));
  assert.ok(!listed(colleague).includes('put_live'));
  assert.ok(!listed(make('Own', 'builder', member.id)).includes('put_live'), "a Builder on a member's computer");
  const call = (who: typeof builder, args: Record<string, unknown>) =>
    handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'put_live', arguments: args } }, eng.mcp, { employee: who, session: { id: `s-${who.id}`, employeeId: who.id, hostId: who.hostId } as never }) as Promise<any>;
  const status = await call(builder, { status_only: true });
  assert.match(JSON.stringify(status), /2026\.1217\.1/);
  assert.equal(started.length, 0);
  await call(builder, {});
  assert.deepEqual(started, [[builder.id, `builder:${builder.name}`]]);
  const refused = await call(colleague, {});
  assert.match(JSON.stringify(refused), /isError|not/);
  assert.equal(started.length, 1);
});
