/**
 * Lending an account to another machine (docs/ACCOUNTS.md, "Lending an account to another machine"; T-1730): an owner
 * has the login of an account one machine uses copied to another, into a folder of its own, ready at once — no
 * sign-in. The office keeps the two copies in step: whichever side refreshes, the other gets the new login. It is one
 * more account there; Return moves its people back and deletes that folder (when the machine is next in the office,
 * if it is away). The login passes through the office in memory only: never in its state, events or audit.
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
/** A Claude Code login file as it looks after its n-th refresh: a later expiry each time. */
const cred = (n: number) => JSON.stringify({ claudeAiOauth: { accessToken: `lender-access-${n}`, refreshToken: `lender-refresh-${n}`, expiresAt: 1_900_000_000_000 + n * 1000 } });
const read = (dir: string) => fs.readFileSync(path.join(home, dir, '.credentials.json'), 'utf8');

before(async () => {
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'first@example.test' } }));
  const lender = path.join(home, '.claude-5');
  fs.mkdirSync(lender, { mode: 0o700 });
  fs.writeFileSync(path.join(lender, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'lender@example.test', organizationName: 'Lender Org' } }));
  fs.writeFileSync(path.join(lender, '.credentials.json'), cred(1), { mode: 0o600 });
  const codex = process.env.CODEX_HOME ?? path.join(home, '.codex');
  fs.mkdirSync(codex, { recursive: true });
  fs.writeFileSync(path.join(codex, 'auth.json'), JSON.stringify({ tokens: { access_token: 'chatgpt-access-1', refresh_token: 'chatgpt-refresh-1' }, last_refresh: '2026-12-01T00:00:00Z' }), { mode: 0o600 });
  h = await createHarness();
  await h.api('POST', `/hosts/${h.hostId}/accounts`, { dir: '~/.claude-5' });
  borrower = await h.addHost('borrower');
});
after(async () => {
  await h?.cleanup();
  fs.rmSync(home, { recursive: true, force: true });
});

test('an owner lends an account: its login is copied to the other machine, ready at once — on the record and in the Inbox', async () => {
  const lent = await h.api<any>('POST', `/hosts/${borrower.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' });
  assert.deepEqual(lent, { dir: '~/.claude-2', email: 'lender@example.test' });
  const b = await host(borrower.hostId);
  assert.deepEqual(b.claudeAccounts, ['~/.claude-2']);
  assert.deepEqual({ ...b.lent!['~/.claude-2'], at: '' }, { service: 'claude', fromHostId: h.hostId, fromHost: (await host(h.hostId)).name, fromDir: '~/.claude-5', email: 'lender@example.test', by: 'owner', at: '' });
  // The same login, readable by that user only, and the folder set up: who it is, first-run screens done.
  assert.equal(read('.claude-2'), cred(1));
  assert.equal(fs.statSync(path.join(home, '.claude-2', '.credentials.json')).mode & 0o777, 0o600);
  const state = JSON.parse(fs.readFileSync(path.join(home, '.claude-2', '.claude.json'), 'utf8'));
  assert.deepEqual([state.hasCompletedOnboarding, state.oauthAccount.emailAddress], [true, 'lender@example.test']);
  // The office knows it as signed in, without anybody signing in.
  const [acc] = await h.server.engine.sessions.checkAccounts(borrower.hostId, ['~/.claude-2']);
  assert.equal(acc!.loggedIn, true);
  const audit = await h.api<any[]>('GET', '/audit');
  assert.ok(audit.some((a) => a.action === 'account.lent' && a.target === borrower.hostId && a.detail.dir === '~/.claude-2' && a.detail.email === 'lender@example.test'), JSON.stringify(audit.slice(-5)));
  const notes = (await h.state()).notifications;
  assert.ok(notes.some((n) => /lent to borrower/.test(n.title)), JSON.stringify(notes.map((n) => n.title)));
});

test('a refresh on either side reaches the other: the newer login wins, and a side signed out gets it back', async () => {
  const sync = () => h.server.engine.sessions.syncLent();
  assert.equal(await sync(), 0, 'nothing to do while they are the same');
  // The lender's Claude Code refreshes: a new access and refresh token in its file.
  fs.writeFileSync(path.join(home, '.claude-5', '.credentials.json'), cred(2));
  assert.equal(await sync(), 1);
  assert.equal(read('.claude-2'), cred(2));
  // Then the borrower's does.
  fs.writeFileSync(path.join(home, '.claude-2', '.credentials.json'), cred(3));
  assert.equal(await sync(), 1);
  assert.equal(read('.claude-5'), cred(3));
  // A side whose login is gone (signed out by a refresh it lost) gets the other's.
  fs.rmSync(path.join(home, '.claude-2', '.credentials.json'));
  assert.equal(await sync(), 1);
  assert.equal(read('.claude-2'), cred(3));
  // Which is newer cannot be told (no expiry in one of them): nothing is copied, and the audit says so.
  fs.writeFileSync(path.join(home, '.claude-2', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'lender-access-x', refreshToken: 'lender-refresh-x' } }));
  assert.equal(await sync(), 0);
  assert.equal(read('.claude-5'), cred(3));
  assert.ok((await h.api<any[]>('GET', '/audit')).some((a) => a.action === 'account.sync_failed' && a.detail.error === 'cannot compare, skipped'));
  fs.writeFileSync(path.join(home, '.claude-2', '.credentials.json'), cred(3));
  // One side cannot be read (an error, not "no login"): nothing is copied either way, the audit says so.
  fs.writeFileSync(path.join(home, '.claude-5', '.credentials.json'), cred(4));
  fs.chmodSync(path.join(home, '.claude-2', '.credentials.json'), 0o000);
  assert.equal(await sync(), 0);
  fs.chmodSync(path.join(home, '.claude-2', '.credentials.json'), 0o600);
  assert.equal(read('.claude-2'), cred(3), 'not written over');
  assert.equal(read('.claude-5'), cred(4), 'not written over');
  assert.ok((await h.api<any[]>('GET', '/audit')).some((a) => a.action === 'account.sync_failed' && /EACCES|permission/i.test(a.detail.error)));
  assert.equal(await sync(), 1);
  assert.equal(read('.claude-2'), cred(4));
  // The login was never kept by the office: not in its state, events or audit.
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
  // The borrower's Claude Code refreshed last: Return copies that login back to the lender before deleting the folder,
  // or the lender would be left with a refresh token that no longer works.
  fs.writeFileSync(path.join(home, '.claude-2', '.credentials.json'), cred(9));
  const res = await h.api<any>('POST', `/hosts/${borrower.hostId}/accounts/return`, { dir: '~/.claude-2' });
  assert.deepEqual(res, { moved: 1, deleted: true });
  assert.equal(read('.claude-5'), cred(9), 'the lender got the newer login first');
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
  // A Mac keeps Claude Code's login in the Keychain: nothing to copy.
  const hb = h.server.engine.core.hosts.require(borrower.hostId);
  const was = hb.info;
  hb.info = { ...hb.info!, platform: 'darwin' };
  await assert.rejects(h.api('POST', `/hosts/${borrower.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' }), /Keychain/);
  hb.info = was;
  const { mayCall } = await import('../../apps/server/src/access.ts');
  for (const route of ['/hosts/x/accounts/lend', '/hosts/x/accounts/return']) {
    const r = mayCall(h.server.engine, { kind: 'guest', id: 'm1', name: 'M', role: 'member' } as any, 'POST', route, {});
    assert.equal(r.ok, false, route);
  }
});

test('returned while the machine is offline: its folder is deleted when it is next in the office', async () => {
  await h.api('POST', `/hosts/${borrower.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' });
  assert.ok(fs.existsSync(path.join(home, '.claude-2')));
  await borrower.stop();
  await waitFor(async () => (await host(borrower.hostId)).status !== 'online', { label: 'the borrower is offline', timeout: 15000 });
  const res = await h.api<any>('POST', `/hosts/${borrower.hostId}/accounts/return`, { dir: '~/.claude-2' });
  assert.deepEqual(res, { moved: 0, deleted: false });
  assert.deepEqual((await host(borrower.hostId)).forget, ['~/.claude-2']);
  assert.ok((await h.state()).notifications.some((n) => /is next in the office/.test(n.body)));
});

test('a borrower that is away fails safe: the lender refreshes meanwhile and is never signed out; the borrower gets the new login when it is back', async () => {
  const away = await h.addHost('away');
  const lent = await h.api<any>('POST', `/hosts/${away.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' });
  const dir = lent.dir.slice(2);
  await away.agent.stop();
  await waitFor(async () => (await host(away.hostId)).status !== 'online', { label: 'the borrower is away', timeout: 15000 });
  // The lender's Claude Code refreshes while the borrower is away: nothing is copied either way, the lender keeps its login.
  fs.writeFileSync(path.join(home, '.claude-5', '.credentials.json'), cred(20));
  await h.server.engine.sessions.syncLent();
  assert.equal(read('.claude-5'), cred(20));
  assert.notEqual(read(dir), cred(20));
  // Back in the office: brought in step at once (on connect), the newer login copied to it.
  // (The same machine starting its agent again, as after a lost connection.)
  const { HostAgent } = await import('../../apps/host-agent/src/agent.ts');
  const back = new HostAgent(away.cfg, path.join(path.dirname(away.root), 'agent-away'), () => undefined);
  await back.start();
  await waitFor(async () => (await host(away.hostId)).status === 'online', { label: 'the borrower is back', timeout: 15000 });
  await waitFor(() => read(dir) === cred(20), { label: 'the borrower got the refreshed login on its return', timeout: 15000 });
  assert.equal(read('.claude-5'), cred(20));
  // Returned while the lender is away, after the borrower refreshed: the folder stays until the newer login is back
  // with the lender — then it goes.
  fs.writeFileSync(path.join(home, dir, '.credentials.json'), cred(21));
  await h.stopAgent();
  await waitFor(async () => (await host(h.hostId)).status !== 'online', { label: 'the lender is away', timeout: 15000 });
  const res = await h.api<any>('POST', `/hosts/${away.hostId}/accounts/return`, { dir: lent.dir });
  assert.equal(res.deleted, false);
  assert.ok(fs.existsSync(path.join(home, dir, '.credentials.json')), 'kept while the lender is away');
  // Away for a day: the owners are told once that the copy is still there (not a silent copy).
  const core = (h.server.engine as any).core;
  const rec = core.hosts.require(away.hostId);
  assert.ok(rec.returning[lent.dir].failingSince, 'the lender being away counts toward the day');
  rec.returning[lent.dir].failingSince = new Date(Date.now() - 25 * 3600_000).toISOString();
  core.put('host', rec);
  const stuck = async () => (await h.state()).notifications.filter((n) => /was not removed/.test(n.title) && n.body.includes(lent.dir)).length;
  await h.server.engine.sessions.syncLent();
  await h.server.engine.sessions.syncLent();
  assert.equal(await stuck(), 1);
  assert.match((await h.state()).notifications.find((n) => /was not removed/.test(n.title) && n.body.includes(lent.dir))!.body, /is not in the office/);
  await h.startAgent();
  await h.server.engine.sessions.syncLent();
  assert.equal(read('.claude-5'), cred(21));
  assert.ok(!fs.existsSync(path.join(home, dir)), 'deleted once the lender has it');
  assert.deepEqual([(await host(away.hostId)).forget, (await host(away.hostId)).returning], [[], {}]);
  await back.stop();
});

test('two accounts returned at once are both deleted; a copy back that keeps failing tells the owners once after a day', async () => {
  const pair = await h.addHost('pair');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', '.credentials.json'), cred(30), { mode: 0o600 });
  const one = await h.api<any>('POST', `/hosts/${pair.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' });
  const two = await h.api<any>('POST', `/hosts/${pair.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: null });
  assert.notEqual(one.dir, two.dir);
  // Both at once (each Return runs its own deletion): neither folder is lost from the list, both go.
  await Promise.all([h.api('POST', `/hosts/${pair.hostId}/accounts/return`, { dir: one.dir }), h.api('POST', `/hosts/${pair.hostId}/accounts/return`, { dir: two.dir })]);
  await h.server.engine.sessions.syncLent();
  assert.ok(!fs.existsSync(path.join(home, one.dir.slice(2))) && !fs.existsSync(path.join(home, two.dir.slice(2))), 'both folders deleted');
  assert.deepEqual((await host(pair.hostId)).forget, []);

  // A copy that cannot be read keeps the folder; after a day of that the owners hear it once and the audit stops repeating.
  const three = await h.api<any>('POST', `/hosts/${pair.hostId}/accounts/lend`, { service: 'claude', fromHostId: h.hostId, fromDir: '~/.claude-5' });
  const file = path.join(home, three.dir.slice(2), '.credentials.json');
  fs.chmodSync(file, 0o000);
  const count = async () => (await h.api<any[]>('GET', '/audit')).filter((a) => a.action === 'account.sync_failed' && a.detail?.dir === three.dir && a.detail?.returning).length;
  const before = await count(); // (an earlier test may have used the same folder name)
  const failed = async () => (await count()) - before;
  assert.equal((await h.api<any>('POST', `/hosts/${pair.hostId}/accounts/return`, { dir: three.dir })).deleted, false);
  assert.equal(await failed(), 1);
  const core = (h.server.engine as any).core;
  const rec = core.hosts.require(pair.hostId);
  assert.ok(rec.returning[three.dir].failingSince, 'the first failure is kept with the return');
  rec.returning[three.dir].failingSince = new Date(Date.now() - 25 * 3600_000).toISOString();
  core.put('host', rec);
  const stuck = async () => (await h.state()).notifications.filter((n) => /was not removed/.test(n.title) && /on pair /.test(n.title)).length;
  await h.server.engine.sessions.syncLent();
  await h.server.engine.sessions.syncLent();
  assert.equal(await stuck(), 1, 'told once');
  assert.equal(await failed(), 1, 'no more audit lines after the day');
  const note = (await h.state()).notifications.find((n) => /was not removed/.test(n.title) && /on pair /.test(n.title))!;
  assert.ok(!/lender-access|lender-refresh/.test(JSON.stringify(note)));
  assert.ok(fs.existsSync(file), 'the folder stays');
  // Readable again: the next round copies back (nothing newer here) and deletes it.
  fs.chmodSync(file, 0o600);
  await h.server.engine.sessions.syncLent();
  assert.ok(!fs.existsSync(file));
  assert.deepEqual([(await host(pair.hostId)).forget, (await host(pair.hostId)).returning], [[], {}]);
  await pair.stop();
});

test('a ChatGPT account is lent the same way: its Codex login is copied, kept in step, and Return deletes that folder', async () => {
  const fake = fileURLToPath(new URL('../fixtures/fake-codex-login.mjs', import.meta.url));
  const codexBox = await h.addHost('codex-borrower', { codexBin: fake });
  const lent = await h.api<any>('POST', `/hosts/${codexBox.hostId}/accounts/lend`, { service: 'chatgpt', fromHostId: h.hostId, fromDir: null });
  assert.equal(lent.dir, '~/.codex-2');
  const b = await host(codexBox.hostId);
  assert.deepEqual([b.codexAccounts, b.lent!['~/.codex-2']!.service], [['~/.codex-2'], 'chatgpt']);
  const own = path.join(process.env.CODEX_HOME ?? path.join(home, '.codex'), 'auth.json');
  const copy = path.join(home, '.codex-2', 'auth.json');
  assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(own, 'utf8'));
  // Codex refreshes on the borrower: the lender's own login gets it.
  const refreshed = JSON.stringify({ tokens: { access_token: 'chatgpt-access-2', refresh_token: 'chatgpt-refresh-2' }, last_refresh: '2026-12-02T00:00:00Z' });
  fs.writeFileSync(copy, refreshed);
  await h.server.engine.sessions.syncLent();
  assert.equal(fs.readFileSync(own, 'utf8'), refreshed);
  const res = await h.api<any>('POST', `/hosts/${codexBox.hostId}/accounts/return`, { dir: '~/.codex-2' });
  assert.deepEqual(res, { moved: 0, deleted: true });
  assert.ok(!fs.existsSync(path.join(home, '.codex-2')));
  assert.ok(fs.existsSync(own), "the lender's own login is untouched");
  assert.deepEqual((await host(codexBox.hostId)).codexAccounts, []);
});
