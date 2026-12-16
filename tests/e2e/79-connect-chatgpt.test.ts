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
  assert.deepEqual([done.codex.via, done.codex.email, done.codex.plan], ['chatgpt', 'chatgpt@example.test', 'plus']);
  const info = (await host()).info!;
  assert.deepEqual([info.codex?.signedIn, info.codex?.email], [true, 'chatgpt@example.test']);
  // No token of the login left the machine: not in the answer, not in the office's state.
  const all = JSON.stringify([done, await h.state()]);
  for (const secret of ['secret-access', 'secret-refresh']) assert.equal(all.includes(secret), false, secret);
  // Put away: nothing left running.
  await h.api('DELETE', `/hosts/${h.hostId}/codex/login`);
  assert.deepEqual([(await screen()).running, (await screen()).lines], [false, []]);
  const audit = await h.api<any[]>('GET', '/audit');
  assert.ok(audit.some((a) => a.action === 'codex.login_started' && a.target === h.hostId));
});

test('a colleague or a visitor cannot connect ChatGPT on the office\'s machines', () => {
  for (const role of ['colleague', 'visitor'] as const) {
    for (const [m, p] of [['POST', `/hosts/${h.hostId}/codex/login`], ['GET', `/hosts/${h.hostId}/codex/login`], ['DELETE', `/hosts/${h.hostId}/codex/login`]] as const) {
      assert.equal(mayCall(h.server.engine, { kind: 'guest', id: 'm1', name: 'M', role }, m, p, { op: 'install' }).ok, false, `${role} ${m} ${p}`);
    }
  }
});
