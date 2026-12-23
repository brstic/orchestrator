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

/** What a machine says of one of its account folders. */
const said = (eng: Engine, dir: string | null, provider: string, hostId = box.id) =>
  (eng.sessions as unknown as { noteAccount: (hostId: string, a: unknown) => void }).noteAccount(hostId, { dir, path: '/x', exists: true, loggedIn: true, email: null, organization: null, provider, login: '' });

function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 1 } }, { send: () => undefined });
  for (const h of [box, bare, member]) eng.core.put('host', h);
  for (const h of [box, bare, member]) said(eng, null, 'anthropic', h.id); // (each machine says it when it connects)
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

test("only an account known to be Claude's gets MEN: what the office remembers would go to another company", () => {
  const { eng, make } = office();
  const kira = make('Kira');
  const on = (dir: string | null) => eng.sessions.menFor({ ...kira, claudeConfigDir: dir }, box.id);
  said(eng, '~/.claude-zai', 'zai');
  said(eng, '~/.claude-other', 'custom');
  said(eng, '~/.claude-2', 'anthropic');
  assert.equal(on(null), true, "the machine's own login");
  assert.equal(on('~/.claude-2'), true, 'another account of Claude');
  assert.equal(on('~/.claude-zai'), false, 'Z.AI');
  assert.equal(on('~/.claude-other'), false, 'an address of their own');
  assert.equal(on('~/.claude-new'), false, 'a folder the machine has said nothing about');
  const accounts = (eng.sessions as unknown as { accounts: Map<string, object> }).accounts;
  accounts.set(`${box.id}|~/.claude-3`, { ...accounts.get(`${box.id}|~/.claude-2`), configDir: '~/.claude-3', provider: null });
  assert.equal(on('~/.claude-3'), false, 'an account whose service is not known');
  accounts.delete(`${box.id}|default`);
  assert.equal(on(null), false, "the machine's own login, before the machine has said whose it is");
});

test("an account folder given to another service while a session runs there with MEN: started again, without it", () => {
  const { eng, make } = office();
  const restarted: string[] = [];
  (eng.sessions as unknown as { restartForChange: (id: string, why: string) => void }).restartForChange = (id) => void restarted.push(id);
  const running = (name: string, dir: string | null, men: boolean) => {
    const e = make(name);
    eng.core.put('session', { id: `s-${e.id}`, employeeId: e.id, hostId: box.id, origin: 'managed', mode: 'interactive_cli', status: 'running', men, claudeConfigDir: dir, cwd: '/w', startedAt: now() } as unknown as AgentSession);
    return e.id;
  };
  said(eng, '~/.claude-2', 'anthropic');
  const there = running('Kira', '~/.claude-2', true);
  running('Bob', '~/.claude-2', false);
  running('Lea', null, true);
  said(eng, '~/.claude-2', 'anthropic');
  assert.deepEqual(restarted, [], 'nothing changed');
  said(eng, '~/.claude-2', 'zai');
  assert.deepEqual(restarted, [there], 'only the one with MEN on that account');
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
