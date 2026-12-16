/**
 * Connecting ChatGPT from the office (docs/CODEX.md, "Connecting ChatGPT from the office"): a machine without Codex
 * cannot take a ChatGPT employee; once Codex is there, the owner signs in from Company → AI Providers — the machine runs
 * Codex's device-code sign-in, the office shows the page and the code, the sign-in finishes by itself — and the
 * machine can take ChatGPT employees at once, without being restarted. Who is signed in is shown by email and plan;
 * no token leaves the machine. A colleague cannot do it on the office's machines.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mayCall } from '../../apps/server/src/access.ts';

// A home of its own: the "machine's" Codex login lives in it.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-home-')));
process.env.HOME = home;
delete process.env.CODEX_HOME;
const { createHarness, waitFor } = await import('./harness.ts');
type Harness = Awaited<ReturnType<typeof createHarness>>;

const fake = fileURLToPath(new URL('../fixtures/fake-codex-login.mjs', import.meta.url));
// Where this "machine" will have Codex: not there yet.
const bin = path.join(home, 'bin', 'codex');
let h: Harness;
const host = async () => (await h.state()).hosts.find((x) => x.id === h.hostId)!;
const screen = () => h.api<any>('GET', `/hosts/${h.hostId}/codex/login`);

before(async () => {
  h = await createHarness({ codexBin: bin });
});
after(async () => {
  await h?.cleanup();
  fs.rmSync(home, { recursive: true, force: true });
});

test('without Codex the machine says so, and offers no ChatGPT employees', async () => {
  const info = (await host()).info!;
  assert.equal(info.runtimes?.includes('codex_managed'), false);
  assert.equal(info.codex?.installed, false);
  assert.equal(info.codex?.signedIn, false);
  const r = await h.apiRaw('POST', `/hosts/${h.hostId}/codex/login`, { op: 'start' });
  assert.ok(r.status >= 400, String(r.status));
  assert.match(JSON.stringify(r.body), /not installed/);
});

test('with Codex there, the owner signs in from the office: the page and the code are shown, it finishes by itself, and the machine can take ChatGPT employees at once', async () => {
  // Codex arrives on the machine (as the office's own install would put it there).
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.symlinkSync(fake, bin);
  const before = await screen();
  assert.deepEqual([before.codex.installed, before.codex.version, before.codex.signedIn, before.running], [true, 'codex-cli 9.9.9', false, false]);
  assert.ok((await host()).info!.runtimes!.includes('codex_managed'), 'known at once, not at the next connection');

  const started = await h.api<any>('POST', `/hosts/${h.hostId}/codex/login`, { op: 'start' });
  assert.equal(started.what, 'sign-in');
  const shown = await waitFor(async () => { const l = await screen(); return l.lines.some((x: string) => /TEST-CODE1/.test(x)) ? l : null; }, { label: 'the code is shown', timeout: 15000 });
  assert.ok(shown.lines.some((x: string) => x.includes('https://auth.openai.com/codex/device')));
  assert.equal(shown.codex.signedIn, false);

  const done = await waitFor(async () => { const l = await screen(); return l.codex.signedIn && !l.running ? l : null; }, { label: 'signed in', timeout: 15000 });
  assert.deepEqual([done.codex.via, done.codex.email, done.codex.plan], ['chatgpt', 'codex@example.test', 'plus']);
  const info = (await host()).info!;
  assert.deepEqual([info.codex?.signedIn, info.codex?.email], [true, 'codex@example.test']);
  // No token of the login left the machine: not in the answer, not in the office's state.
  const all = JSON.stringify([done, await h.state()]);
  for (const secret of ['secret-access', 'secret-refresh']) assert.equal(all.includes(secret), false, secret);
  // Put away: nothing left running.
  await h.api('DELETE', `/hosts/${h.hostId}/codex/login`);
  assert.deepEqual([(await screen()).running, (await screen()).lines], [false, []]);
  const audit = await h.api<any[]>('GET', '/audit');
  assert.ok(audit.some((a) => a.action === 'codex.login_started' && a.target === h.hostId));
});

test('several ChatGPT accounts on one machine: a new one is signed in to from the office, an employee works on it, and is moved off it', async () => {
  const started = await h.api<any>('POST', `/hosts/${h.hostId}/codex/login`, { op: 'start', fresh: true });
  assert.equal(started.account.dir, '~/.codex-2');
  assert.deepEqual((await host()).codexAccounts, ['~/.codex-2']);
  await waitFor(async () => { const l = await h.api<any>('GET', `/hosts/${h.hostId}/codex/login?dir=${encodeURIComponent('~/.codex-2')}`); return l.account.signedIn && !l.running ? l : null; }, { label: 'the second account signed in', timeout: 15000 });
  assert.equal(fs.statSync(path.join(home, '.codex-2')).mode & 0o777, 0o700);
  const rows = await h.api<any[]>('GET', `/hosts/${h.hostId}/codex/accounts`);
  assert.deepEqual(rows.map((r) => [r.dir, r.email, r.listed]), [[null, 'codex@example.test', false], ['~/.codex-2', 'codex-2@example.test', true]]);

  // A ChatGPT employee hired on the second account works with its login.
  const e = await h.employee('Second Reviewer', 'reviewer', { executionMode: 'codex_managed', workingDir: h.makeRepo('second-account'), codexHome: '~/.codex-2' });
  assert.equal(e.codexHome, '~/.codex-2');
  await h.api('POST', `/employees/${e.id}/start`, {});
  await waitFor(async () => { const s = await h.session(e.id); return s?.status === 'running' && s.codexThreadId ? s : null; }, { label: 'the ChatGPT employee runs', timeout: 30000 });
  const link = await waitFor(async () => {
    const found = (await import('node:child_process')).execFileSync('find', [h.tmp, home, '-path', '*codex-home/auth.json'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    return found[0] ? fs.readlinkSync(found[0]) : null;
  }, { label: 'its login', timeout: 10000 });
  assert.equal(link, path.join(home, '.codex-2', 'auth.json'));
  assert.deepEqual((await h.api<any[]>('GET', `/hosts/${h.hostId}/codex/accounts`)).find((r) => r.dir === '~/.codex-2').employeeIds, [e.id]);

  // Not taken off the list while somebody is on it; moved to the machine's own account, then it can be.
  const refused = await h.apiRaw('DELETE', `/hosts/${h.hostId}/codex/accounts?dir=${encodeURIComponent('~/.codex-2')}`);
  assert.ok(refused.status >= 400 && /Second Reviewer/.test(JSON.stringify(refused.body)));
  assert.deepEqual(await h.api('POST', `/hosts/${h.hostId}/codex/accounts/move`, { from: '~/.codex-2', to: null }), { moved: 1 });
  assert.equal((await h.state()).employees.find((x) => x.id === e.id)!.codexHome ?? null, null);
  await h.api('DELETE', `/hosts/${h.hostId}/codex/accounts?dir=${encodeURIComponent('~/.codex-2')}`);
  assert.deepEqual((await host()).codexAccounts, []);
  // A folder that is not an account folder is refused.
  for (const bad of ['~/.ssh', '../x', '~/.codex-2/../../etc']) assert.ok((await h.apiRaw('POST', `/hosts/${h.hostId}/codex/login`, { op: 'start', dir: bad })).status >= 400, bad);
});

test('an employee is switched from Claude to ChatGPT and back in their profile: their session starts again with the other one', async () => {
  const e = await h.employee('Switcher', 'reviewer', { workingDir: h.makeRepo('switcher') });
  await h.api('POST', `/employees/${e.id}/start`, {});
  const first = await waitFor(async () => { const s = await h.session(e.id); return s?.status === 'running' ? s : null; }, { label: 'they run with Claude', timeout: 30000 });
  assert.equal(first.mode, 'interactive_cli');
  await h.api('PATCH', `/employees/${e.id}`, { executionMode: 'codex_managed' });
  const codex = await waitFor(async () => { const s = await h.session(e.id); return s?.status === 'running' && s.mode === 'codex_managed' && s.codexThreadId ? s : null; }, { label: 'they run with ChatGPT', timeout: 30000 });
  assert.notEqual(codex.id, first.id, 'a new session, not the old one');
  await h.api('PATCH', `/employees/${e.id}`, { executionMode: 'interactive_cli' });
  await waitFor(async () => { const s = await h.session(e.id); return s?.status === 'running' && s.mode === 'interactive_cli' ? s : null; }, { label: 'and with Claude again', timeout: 30000 });
  // A self-driven employee is not put on ChatGPT (it takes no work by itself).
  const driven = await h.employee('Driven', 'reviewer', { workingDir: h.makeRepo('driven'), selfDriven: true });
  assert.ok((await h.apiRaw('PATCH', `/employees/${driven.id}`, { executionMode: 'codex_managed' })).status >= 400);
});

test('a ChatGPT employee\'s model and effort: chosen from what the machine\'s Codex offers, and Codex is started with them', async () => {
  // The machine says which models its Codex offers, with the efforts each takes (Codex's own `model/list`).
  const models = await waitFor(async () => { const x = (await h.state()).hosts.find((y) => y.id === h.hostId)?.info?.codex?.models; return x?.length ? x : null; }, { label: 'the machine lists its Codex models', timeout: 30000 });
  assert.deepEqual(models.map((m) => m.id), ['fake-pro', 'fake-mini']);
  assert.deepEqual(models[0]!.efforts.map((x) => x.value), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.equal(models[0]!.isDefault, true);
  // A Claude employee on Opus, switched to ChatGPT: Claude's model does not go with them.
  const e = await h.employee('Painter', 'reviewer', { workingDir: h.makeRepo('painter'), model: 'opus', effort: 'high' });
  await h.api('PATCH', `/employees/${e.id}`, { executionMode: 'codex_managed' });
  let now = (await h.state()).employees.find((x) => x.id === e.id)!;
  assert.equal(now.model ?? null, null);
  assert.equal(now.effort ?? null, null);
  // Chosen: a model it lists and one of its efforts — Codex's own words, not only Claude's five.
  await h.api('PATCH', `/employees/${e.id}`, { model: 'fake-mini', effort: 'ultra' });
  now = (await h.state()).employees.find((x) => x.id === e.id)!;
  assert.equal(now.model, 'fake-mini');
  assert.equal(now.effort, 'ultra');
  assert.ok((await h.apiRaw('PATCH', `/employees/${e.id}`, { effort: 'not one word' })).status >= 400);
  await h.api('POST', `/employees/${e.id}/start`, {});
  const s = await waitFor(async () => { const x = await h.session(e.id); return x?.status === 'running' && x.mode === 'codex_managed' && x.codexThreadId ? x : null; }, { label: 'they run with ChatGPT', timeout: 30000 });
  // Codex was started with them (the fake Codex says what it was given).
  const sent = await h.api('POST', `/employees/${e.id}/message`, { body: 'say your model' });
  void sent;
  const said = await waitFor(async () => (await h.api('GET', `/events?employeeId=${e.id}&limit=100`)).find((x: any) => x.type === 'agent.turn_finished' && /^model=/.test(x.data?.lastMessage ?? '')), { label: 'Codex says its model', timeout: 30000 });
  assert.equal(said.data.lastMessage, 'model=fake-mini effort=ultra');
  // A project manager may change it too, within what that Codex offers (`set_model`).
  void s;
  const { handleMcpPost } = await import('@orchestrator/integrations');
  const pm = await h.employee('Planner', 'pm', { workingDir: h.makeRepo('planner') });
  const setModel = async (args: Record<string, unknown>) => {
    const eng = h.server.engine;
    const employee = eng.core.employees.require(pm.id);
    const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'set_model', arguments: { employee: 'Painter', reason: 'The pictures need the stronger one.', ...args } } }, eng.mcp, { employee, session: { id: `none-${pm.id}`, employeeId: pm.id, hostId: employee.hostId } as any });
    return { text: String(res.body.result?.content?.[0]?.text ?? ''), isError: res.body.result?.isError === true };
  };
  assert.match((await setModel({ model: 'opus' })).text, /not a model to choose: fake-pro, fake-mini/);
  assert.match((await setModel({ model: 'fake-mini', effort: 'max' })).text, /not an effort: low, medium, high, ultra/);
  const ok = await setModel({ model: 'fake-pro', effort: 'xhigh' });
  assert.equal(ok.isError, false, ok.text);
  now = (await h.state()).employees.find((x) => x.id === e.id)!;
  assert.deepEqual([now.model, now.effort], ['fake-pro', 'xhigh']);
});

test('a colleague or a visitor cannot connect ChatGPT on the office\'s machines', () => {
  for (const role of ['colleague', 'visitor'] as const) {
    for (const [m, p] of [['POST', `/hosts/${h.hostId}/codex/login`], ['GET', `/hosts/${h.hostId}/codex/login`], ['DELETE', `/hosts/${h.hostId}/codex/login`], ['GET', `/hosts/${h.hostId}/codex/accounts`], ['DELETE', `/hosts/${h.hostId}/codex/accounts`], ['POST', `/hosts/${h.hostId}/codex/accounts/move`]] as const) {
      assert.equal(mayCall(h.server.engine, { kind: 'guest', id: 'm1', name: 'M', role }, m, p, { op: 'install' }).ok, false, `${role} ${m} ${p}`);
    }
  }
});
