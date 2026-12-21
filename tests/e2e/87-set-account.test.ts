/**
 * A Project Manager moves an employee to another Claude account before theirs runs out (the `set_account` tool,
 * T-1729, docs/ACCOUNTS.md "A project manager moves someone"): offered to and allowed for a PM only; only an account
 * of the same machine and the same service, somebody logged in to it; never a pinned employee; the move is failover's
 * own — at the end of the turn, never mid tool call — with an event, an audit entry and the reason on the record.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-home-')));
process.env.HOME = home;
const { createHarness, waitFor } = await import('./harness.ts');
const { handleMcpPost } = await import('@orchestrator/integrations');
type Harness = Awaited<ReturnType<typeof createHarness>>;

let h: Harness;
const ids: Record<string, string> = {};
const logIn = (dir: string, email: string) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email, organizationName: 'Org' } }));
};
const call = async (who: string, name: string, args: Record<string, unknown> = {}) => {
  const eng = h.server.engine;
  const employee = eng.core.employees.require(ids[who]!);
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session: { id: `s-${who}`, employeeId: employee.id, hostId: employee.hostId } as any });
  return { text: String(res.body.result?.content?.[0]?.text ?? JSON.stringify(res.body)), isError: res.body.result?.isError === true };
};
const listed = async (who: string) => {
  const eng = h.server.engine;
  const employee = eng.core.employees.require(ids[who]!);
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, eng.mcp, { employee, session: { id: `s-${who}`, employeeId: employee.id, hostId: employee.hostId } as any });
  return (res.body.result.tools as Array<{ name: string }>).map((t) => t.name);
};
const dirOf = async (name: string) => (await h.state()).employees.find((e) => e.id === ids[name])!.claudeConfigDir ?? null;

before(async () => {
  logIn(home, 'first@example.test');
  logIn(path.join(home, '.claude-2'), 'second@example.test');
  fs.mkdirSync(path.join(home, '.claude-empty'), { recursive: true });
  h = await createHarness();
  await h.api('PATCH', '/settings', { accountFailover: false });
  for (const d of ['~/.claude-2', '~/.claude-empty']) await h.api('POST', `/hosts/${h.hostId}/accounts`, { dir: d });
  await h.api('POST', `/hosts/${h.hostId}/accounts/provider`, { provider: 'zai', token: 'zai-test-key-0123456789abcdef' });
  const project = (await h.project('Shop', h.makeRepo('shop'))).id;
  ids.Pia = (await h.employee('Pia', 'pm', { projectId: project })).id;
  for (const name of ['Dev', 'Sam', 'Pinned']) ids[name] = (await h.employee(name, 'backend', { projectId: project, autonomy: 'auto' })).id;
  await h.api('PATCH', `/employees/${ids.Pinned}`, { accountPinned: true });
});
after(async () => {
  await h?.cleanup();
  fs.rmSync(home, { recursive: true, force: true });
});

test('only a Project Manager is offered set_account, and a call from anyone else is refused', async () => {
  assert.ok((await listed('Pia')).includes('set_account'));
  assert.ok(!(await listed('Dev')).includes('set_account'), 'not offered to an ordinary employee');
  const r = await call('Dev', 'set_account', { employee: 'Sam', account: '~/.claude-2', reason: 'the default login is near its week' });
  assert.equal(r.isError, true);
  assert.match(r.text, /Only a Project Manager/);
  assert.equal(await dirOf('Sam'), null);
  // get_usage names each account the way set_account takes it.
  assert.match((await call('Pia', 'get_usage')).text, /account (default|~\/\.claude-2)/);
});

test('refused: another service, an account nobody is logged in to, one of no machine of theirs, a pinned employee, no reason', async () => {
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{ employee: 'Sam', account: '~/.claude-zai', reason: 'the default login is near its week' }, /another service \(zai\)/],
    [{ employee: 'Sam', account: '~/.claude-empty', reason: 'the default login is near its week' }, /nobody is logged in/],
    [{ employee: 'Sam', account: '~/.claude-9', reason: 'the default login is near its week' }, /has no Claude account ~\/\.claude-9/],
    [{ employee: 'Pinned', account: '~/.claude-2', reason: 'the default login is near its week' }, /pinned to their Claude account by an owner/],
    [{ employee: 'Sam', account: '~/.claude-2', reason: 'x' }, /Say in "reason" why/],
    [{ employee: 'Sam', account: 'default', reason: 'the default login is near its week' }, /on that account already/],
  ];
  for (const [args, why] of cases) {
    const r = await call('Pia', 'set_account', args);
    assert.equal(r.isError, true, `${JSON.stringify(args)} → ${r.text}`);
    assert.match(r.text, why);
  }
  assert.deepEqual([await dirOf('Sam'), await dirOf('Pinned')], [null, null]);
  assert.ok(!(await h.api<any[]>('GET', '/audit')).some((a) => a.action === 'account.switched'), 'nothing on the record');
});

test('a Project Manager moves someone: at the end of their turn, never mid tool call; an event, an audit entry and the reason on the record; they are told', async () => {
  // Dev is in the middle of a turn: the move waits for its end.
  await h.api('POST', `/employees/${ids.Dev}/message`, { body: '@@fake: sleep 3000; say done@@' });
  await waitFor(async () => (await h.session(ids.Dev!))?.inTurn === true, { label: 'Dev in a turn', timeout: 20000 });
  const before = (await h.session(ids.Dev!))!.startedAt;
  const r = await call('Pia', 'set_account', { employee: 'Dev', account: '~/.claude-2', reason: 'the default login is at 93% of its week' });
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /Dev goes from .* to .*second@example\.test.*at the end of their turn/);
  assert.equal(await dirOf('Dev'), '~/.claude-2');
  const mid = await h.session(ids.Dev!);
  assert.deepEqual([mid?.startedAt, mid?.inTurn], [before, true], 'not stopped mid turn');
  await waitFor(async () => {
    const s = await h.session(ids.Dev!);
    return s?.status === 'running' && s.startedAt !== before && s.claudeConfigDir === '~/.claude-2';
  }, { label: 'Dev started again on the new account after the turn', timeout: 30000 });
  const audit = (await h.api<any[]>('GET', '/audit')).find((a) => a.action === 'account.switched' && a.target === ids.Dev);
  assert.ok(audit, 'audited');
  assert.deepEqual([audit.actor, audit.detail.from, audit.detail.to, audit.detail.reason], ['Pia', null, '~/.claude-2', 'the default login is at 93% of its week']);
  const ev = (await h.api<any[]>('GET', `/events?employeeId=${ids.Dev}&limit=200`)).find((e) => e.type === 'account.switched');
  assert.ok(ev, 'an event');
  assert.match(ev!.summary, /by Pia: the default login is at 93% of its week/);
  assert.equal((ev as any).data.reason, 'the default login is at 93% of its week');
});
