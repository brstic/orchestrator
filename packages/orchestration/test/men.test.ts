import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * Who gets MEN, the persistent memory (`docs/MEN.md`; the owner, 2026-12-17: "the Builder and my own employees").
 * The office's own employees on a machine that has it; never one on a member's computer, never a rented one or a
 * website's (a client or a visitor must not reach what the owner's memory holds) — and one rented out while their
 * session runs with it is started again, without it.
 */
const link: AgentLink = { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
const now = () => new Date().toISOString();
const info = (men: boolean) => ({ hostname: 'box', platform: 'linux', arch: 'x64', agentVersion: '0.1.0', tmuxVersion: null, claudeVersion: '2.1.302', ...(men ? { men: { version: '0.1.0' } } : {}) }) as never;
const box: Host = { id: 'host-1', name: 'box', status: 'online', info: info(true), resources: null, enrolledAt: now(), lastSeenAt: null, revokedAt: null, local: true };
const bare: Host = { ...box, id: 'host-3', name: 'bare', info: info(false) };
const member: Host = { ...box, id: 'host-2', name: 'mila-mac', memberId: 'm-1', memberName: 'Mila' };

function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 1 } }, { send: () => undefined });
  for (const h of [box, bare, member]) eng.core.put('host', h);
  const make = (name: string, hostId = box.id, roleKey = 'backend') => eng.employees.create({ name, roleKey, hostId, workingDir: `/work/${name.toLowerCase()}` });
  return { eng, make };
}

test("the office's own employees on a machine with MEN get it; nobody else does", () => {
  const { eng, make } = office();
  const kira = make('Kira');
  const builder = make('Rafe', box.id, 'builder');
  assert.equal(eng.sessions.menFor(kira, box.id), true);
  assert.equal(eng.sessions.menFor(builder, box.id), true, 'a Builder');
  assert.equal(eng.sessions.menFor(kira, bare.id), false, 'a machine without MEN');
  assert.equal(eng.sessions.menFor(make('Own', member.id), member.id), false, "a member's computer");
  assert.equal(eng.sessions.menFor(kira, box.id, 'managed_sdk'), false, 'an SDK-managed worker');
  assert.equal(eng.sessions.menFor(kira, box.id, 'codex_managed'), false, 'a Codex-managed worker');
  // Rented to a client, or put on a website: not theirs.
  const lea = make('Lea');
  eng.rent.create({ name: 'Ana', employeeIds: [lea.id] }, 'owner', () => false);
  assert.equal(eng.sessions.menFor(lea, box.id), false, 'rented');
  const zed = make('Zed');
  eng.rent.createSite({ name: 'Shop chat', employeeId: zed.id, origins: ['shop.example.com'], brief: 'Answer questions.' }, 'owner');
  assert.equal(eng.sessions.menFor(zed, box.id), false, "a website's");
  // The owner's switch.
  eng.core.updateSettings({ employeesMen: false });
  assert.equal(eng.sessions.menFor(kira, box.id), false, 'switched off');
  eng.core.updateSettings({ employeesMen: true });
  assert.equal(eng.sessions.menFor(kira, box.id), true);
});

test("on another company's service (Z.AI, DeepSeek…) nobody gets MEN: what the office remembers would go to it", () => {
  const { eng, make } = office();
  const put = (configDir: string | null, provider: string | null) =>
    (eng.sessions as unknown as { accounts: Map<string, unknown> }).accounts.set(`${box.id}|${configDir ?? 'default'}`, { key: `${box.id}|${configDir ?? 'default'}`, hostId: box.id, configDir, provider, employeeIds: [] });
  eng.sessions.serviceOf(box.id, null); // (the kept accounts are read first)
  put('~/.claude-zai', 'zai');
  put('~/.claude-2', 'anthropic');
  put('~/.claude-3', null);
  const kira = make('Kira');
  const on = (dir: string | null) => eng.sessions.menFor({ ...kira, claudeConfigDir: dir }, box.id);
  assert.equal(on('~/.claude-zai'), false, 'Z.AI');
  assert.equal(on('~/.claude-2'), true, 'another account of Claude');
  assert.equal(on('~/.claude-3'), true, 'an account kept from before the service was noted');
  assert.equal(on(null), true, "the machine's own login");
  assert.equal(on('~/.claude-new'), false, 'a folder nobody has said anything about yet');
  put(null, 'zai');
  assert.equal(on(null), false, "the machine's own login is another service's");
});

test('rented out while their session runs with MEN: started again, without it', () => {
  const { eng, make } = office();
  const kira = make('Kira');
  const bob = make('Bob');
  const restarted: Array<[string, string]> = [];
  (eng.sessions as unknown as { restartForChange: (id: string, why: string) => void }).restartForChange = (id, why) => void restarted.push([id, why]);
  const running = (employeeId: string, men: boolean) =>
    eng.core.put('session', { id: `s-${employeeId}`, employeeId, hostId: box.id, origin: 'managed', mode: 'interactive_cli', status: 'running', men, cwd: '/w', startedAt: now() } as unknown as AgentSession);
  running(kira.id, true);
  running(bob.id, false);
  eng.rent.create({ name: 'Ana', employeeIds: [kira.id, bob.id] }, 'owner', () => false);
  assert.deepEqual(restarted.map(([id]) => id), [kira.id], 'only the one that has MEN');
  assert.match(restarted[0]![1], /MEN/);
});
