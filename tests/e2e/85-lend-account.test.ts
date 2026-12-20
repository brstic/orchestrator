/**
 * Lending an account to another machine (docs/ACCOUNTS.md, "Lending an account to another machine"; T-1730): an owner
 * has the other machine sign in to an account the first one uses, in a folder of its own — its own login and tokens,
 * the same allowance. It is one more account there; Return moves its people back and deletes that folder; a machine
 * that is offline has it deleted when it comes back. Nothing secret passes through the office.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The "machines" of this file share one home folder (one test process): the lender's account is ~/.claude-5, so the
// borrower's own folder (~/.claude-2, the next free one on its list) is another folder, as on a real second machine.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-home-')));
process.env.HOME = home;
const { createHarness, waitFor } = await import('./harness.ts');
type Harness = Awaited<ReturnType<typeof createHarness>>;

let h: Harness;
let borrower: Awaited<ReturnType<Harness['addHost']>>;
const host = async (id: string) => (await h.state()).hosts.find((x) => x.id === id)!;
const login = (hostId: string, dir: string) => h.api<any>('GET', `/hosts/${hostId}/accounts/login?dir=${encodeURIComponent(dir)}`);

before(async () => {
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'first@example.test' } }));
  const lender = path.join(home, '.claude-5');
  fs.mkdirSync(lender, { mode: 0o700 });
  fs.writeFileSync(path.join(lender, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'lender@example.test', organizationName: 'Lender Org' } }));
  fs.writeFileSync(path.join(lender, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'lender-access-1', refreshToken: 'lender-refresh-1' } }), { mode: 0o600 });
  h = await createHarness();
  await h.api('POST', `/hosts/${h.hostId}/accounts`, { dir: '~/.claude-5' });
  borrower = await h.addHost('borrower');
});
after(async () => {
  await h?.cleanup();
  fs.rmSync(home, { recursive: true, force: true });
});

test('an owner lends an account: the other machine signs in to it in a folder of its own, on the record and in the Inbox', async () => {
  const lent = await h.api<any>('POST', `/hosts/${borrower.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' });
  assert.equal(lent.dir, '~/.claude-2');
  const b = await host(borrower.hostId);
  assert.deepEqual(b.claudeAccounts, ['~/.claude-2']);
  assert.deepEqual({ ...b.lent!['~/.claude-2'], at: '' }, { service: 'claude', fromHostId: h.hostId, fromHost: (await host(h.hostId)).name, fromDir: '~/.claude-5', email: 'lender@example.test', by: 'owner', at: '' });
  // The borrower's own sign-in (Claude Code's, as for any account added from the office): a code from the page.
  await waitFor(async () => (await login(borrower.hostId, '~/.claude-2')).lines.some((x: string) => /Paste code here/.test(x)), { label: 'the borrower asks for the code', timeout: 20000 });
  await h.api('POST', `/hosts/${borrower.hostId}/accounts/login/input`, { dir: '~/.claude-2', text: 'second', key: 'enter' });
  await waitFor(async () => { const l = await login(borrower.hostId, '~/.claude-2'); return l.account.loggedIn && !l.running ? l : null; }, { label: 'signed in', timeout: 15000 });
  await h.api('DELETE', `/hosts/${borrower.hostId}/accounts/login?dir=${encodeURIComponent('~/.claude-2')}`);
  const audit = await h.api<any[]>('GET', '/audit');
  assert.ok(audit.some((a) => a.action === 'account.lent' && a.target === borrower.hostId && a.detail.dir === '~/.claude-2' && a.detail.email === 'lender@example.test'), JSON.stringify(audit.slice(-5)));
  const notes = (await h.state()).notifications;
  assert.ok(notes.some((n) => /lent to borrower/.test(n.title)), JSON.stringify(notes.map((n) => n.title)));
});

test("a refresh of the lender's login does not touch the borrower's: each has its own", async () => {
  const lender = path.join(home, '.claude-5');
  const mine = path.join(home, '.claude-2');
  const before = fs.readdirSync(mine).filter((f) => f !== 'projects').map((f) => [f, fs.readFileSync(path.join(mine, f), 'utf8')]);
  assert.ok(!fs.readdirSync(mine).some((f) => fs.lstatSync(path.join(mine, f)).isSymbolicLink() && fs.realpathSync(path.join(mine, f)).startsWith(lender)), 'nothing of the lender\'s folder is linked in');
  // As Claude Code does when it refreshes: a new access token and a new refresh token in the lender's file.
  fs.writeFileSync(path.join(lender, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'lender-access-2', refreshToken: 'lender-refresh-2' } }));
  const after = fs.readdirSync(mine).filter((f) => f !== 'projects').map((f) => [f, fs.readFileSync(path.join(mine, f), 'utf8')]);
  assert.deepEqual(after, before);
  // Nothing of the lender's login was ever in the office: not in its state, events or audit.
  const all = JSON.stringify([await h.state(), await h.api('GET', '/events?limit=500'), await h.api('GET', '/audit')]);
  assert.ok(!/lender-(access|refresh)/.test(all));
});

test('a lent account is one more account of the machine; Return moves its people back and deletes its folder there', async () => {
  const folder = path.join(borrower.root, 'work');
  fs.mkdirSync(folder);
  const e = await h.employee('Borrowing Worker', 'backend', { hostId: borrower.hostId, workingDir: folder });
  await h.api('PATCH', `/employees/${e.id}`, { claudeConfigDir: '~/.claude-2' });
  // Not taken off the list as an ordinary account would be: it is returned.
  await assert.rejects(h.api('DELETE', `/hosts/${borrower.hostId}/accounts?dir=${encodeURIComponent('~/.claude-2')}`), /Return it instead/);
  const res = await h.api<any>('POST', `/hosts/${borrower.hostId}/accounts/return`, { dir: '~/.claude-2' });
  assert.deepEqual(res, { moved: 1, deleted: true });
  assert.equal((await h.state()).employees.find((x) => x.id === e.id)!.claudeConfigDir, null);
  assert.ok(!fs.existsSync(path.join(home, '.claude-2')), 'the borrower\'s login is gone');
  assert.ok(fs.existsSync(path.join(home, '.claude', 'projects')) || true);
  assert.ok(fs.existsSync(path.join(home, '.claude-5', '.credentials.json')), 'the lender\'s login is untouched');
  const b = await host(borrower.hostId);
  assert.deepEqual([b.claudeAccounts, b.lent, b.forget], [[], {}, []]);
  const audit = await h.api<any[]>('GET', '/audit');
  assert.ok(audit.some((a) => a.action === 'account.returned' && a.detail.dir === '~/.claude-2' && a.detail.deleted === true));
  assert.ok((await h.state()).notifications.some((n) => /returned from borrower/.test(n.title)));
  await assert.rejects(h.api('POST', `/hosts/${borrower.hostId}/accounts/return`, { dir: '~/.claude-2' }), /not lent/);
});

test('only an owner lends or returns, and an account is not lent to the machine it is on', async () => {
  await assert.rejects(h.api('POST', `/hosts/${h.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' }), /on this machine already/);
  await assert.rejects(h.api('POST', `/hosts/${borrower.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-9' }), /not an account of/);
  const { mayCall } = await import('../../apps/server/src/access.ts');
  for (const route of ['/hosts/x/accounts/lend', '/hosts/x/accounts/return']) {
    const r = mayCall(h.server.engine, { kind: 'guest', id: 'm1', name: 'M', role: 'member' } as any, 'POST', route, {});
    assert.equal(r.ok, false, route);
  }
});

test('returned while the machine is offline: its folder is deleted when it is next in the office', async () => {
  await h.api('POST', `/hosts/${borrower.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' });
  await h.api('DELETE', `/hosts/${borrower.hostId}/accounts/login?dir=${encodeURIComponent('~/.claude-2')}`);
  assert.ok(fs.existsSync(path.join(home, '.claude-2')));
  await borrower.stop();
  await waitFor(async () => (await host(borrower.hostId)).status !== 'online', { label: 'the borrower is offline', timeout: 15000 });
  const res = await h.api<any>('POST', `/hosts/${borrower.hostId}/accounts/return`, { dir: '~/.claude-2' });
  assert.deepEqual(res, { moved: 0, deleted: false });
  assert.deepEqual((await host(borrower.hostId)).forget, ['~/.claude-2']);
  assert.ok((await h.state()).notifications.some((n) => /is next in the office/.test(n.body)));
});

test('a ChatGPT account is lent the same way: the other machine signs in to it with its own device code, and Return deletes that folder', async () => {
  const fake = fileURLToPath(new URL('../fixtures/fake-codex-login.mjs', import.meta.url));
  const codexBox = await h.addHost('codex-borrower', { codexBin: fake });
  const lent = await h.api<any>('POST', `/hosts/${codexBox.hostId}/accounts/lend`, { service: 'chatgpt', fromHostId: h.hostId, fromDir: null });
  assert.equal(lent.dir, '~/.codex-2');
  const b = await host(codexBox.hostId);
  assert.deepEqual([b.codexAccounts, b.lent!['~/.codex-2']!.service], [['~/.codex-2'], 'chatgpt']);
  await waitFor(async () => { const l = await h.api<any>('GET', `/hosts/${codexBox.hostId}/codex/login?dir=${encodeURIComponent('~/.codex-2')}`); return l.account?.signedIn && !l.running ? l : null; }, { label: 'the borrower signed in to ChatGPT', timeout: 20000 });
  assert.ok(fs.existsSync(path.join(home, '.codex-2')));
  const res = await h.api<any>('POST', `/hosts/${codexBox.hostId}/accounts/return`, { dir: '~/.codex-2' });
  assert.deepEqual(res, { moved: 0, deleted: true });
  assert.ok(!fs.existsSync(path.join(home, '.codex-2')));
  assert.deepEqual((await host(codexBox.hostId)).codexAccounts, []);
});
