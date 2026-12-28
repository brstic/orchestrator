import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

/** The app opens with Windows, and a room that did not come up is tried again (electron/start-with-windows.cjs, docs/BACK-TO-WORK.md). */
const require = createRequire(import.meta.url);
const { loginItem, roomRetry } = require('../electron/start-with-windows.cjs');
const { startPersonalHostInWsl } = require('../electron/wsl-host.cjs');
const wait = async (ok: () => boolean, ms = 8000) => {
  for (const until = Date.now() + ms; !ok() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 20));
  return ok();
};

function windows(isPackaged = true) {
  let item: { path: string; args: string[] } | null = null;
  let allowed = true;
  const app = {
    isPackaged,
    getAppPath: () => 'C:\\My code\\office',
    setLoginItemSettings: (s: any) => (item = s.openAtLogin ? { path: s.path, args: s.args } : null),
    getLoginItemSettings: (q: any) => ({ openAtLogin: !!item && item.path === q.path && item.args.join() === q.args.join(), executableWillLaunchAtLogin: !!item && allowed }),
  };
  return { app, item: () => item, forbid: () => (allowed = false) };
}

test('the switch: off until it is turned on, for this program, and off again', () => {
  const w = windows();
  const it = loginItem(w.app, { platform: 'win32', exe: 'C:\\Apps\\Orchestrator.exe' });
  assert.deepEqual(it.get(), { on: false, blocked: false });
  assert.deepEqual(it.set(true), { on: true, blocked: false });
  assert.deepEqual(w.item(), { path: 'C:\\Apps\\Orchestrator.exe', args: ['--at-login'] });
  w.forbid();
  assert.deepEqual(it.get(), { on: true, blocked: true }, 'switched off in Windows itself: said');
  assert.deepEqual(it.set(false), { on: false, blocked: false });
  assert.equal(w.item(), null);
});

test('from the repository the program is told which app; other systems have no switch', () => {
  const w = windows(false);
  loginItem(w.app, { platform: 'win32', exe: 'electron.exe' }).set(true);
  assert.deepEqual(w.item()!.args, ['"C:\\My code\\office"', '--at-login']);
  const mac = loginItem(w.app, { platform: 'darwin' });
  assert.equal(mac.get(), null);
  assert.equal(mac.set(true), null);
});

test('a room that did not come up is tried again, later each time; without WSL only where it once worked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-retry-'));
  let tries = 0;
  let clock = 0;
  const r = roomRetry({ dir, again: () => tries++, delays: [10, 5000], now: () => clock });
  const none = { state: 'unavailable', reason: 'WSL2 did not start.', fix: 'wsl' };
  assert.equal(r.seen(none), none, 'WSL has to be set up here first: as before');
  await new Promise((x) => setTimeout(x, 40));
  assert.equal(tries, 0);
  r.seen({ state: 'online', reason: null, hostId: 'h' });
  assert.match(r.seen(none).reason, /did not start\. Trying again by itself in 0 seconds/);
  assert.ok(await wait(() => tries === 1));
  assert.match(r.seen(none).reason, /in 5 seconds/, 'the second time later');
  r.stop();
  // In the office for a while: counted from the beginning.
  r.seen({ state: 'online', reason: null, hostId: 'h' });
  clock = 6 * 60_000;
  r.seen({ state: 'unavailable', reason: 'The host in WSL stopped (1).' });
  assert.ok(await wait(() => tries === 2));
  r.stop();
});

test('WSL that is slow to start does not hold the app, and is waited for', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-wsl-'));
  // A stand-in for wsl.exe: takes a second to be up, then says what the host in it says.
  fs.writeFileSync(path.join(dir, 'wsl.exe'), `#!/bin/bash\nif [ "$2" = true ]; then sleep 1; exit 0; fi\ncat >/dev/null &\necho '{"state":"online","reason":null,"hostId":"h1"}'\nsleep 1\nexit 3\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'agent.mjs'), '');
  const before = process.env.PATH;
  process.env.PATH = `${dir}:${before}`;
  try {
    const states: any[] = [];
    const t = Date.now();
    startPersonalHostInWsl({ address: 'https://x', token: 't', fingerprint: 'f', agentEntry: path.join(dir, 'agent.mjs'), onState: (s: any) => states.push(s) });
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(Date.now() - t < 700, 'the app went on meanwhile');
    assert.ok(await wait(() => states.some((s) => s.state === 'online')));
    assert.ok(await wait(() => states.at(-1).state === 'unavailable'));
    assert.match(states.at(-1).reason, /host in WSL stopped \(3\)/);
  } finally {
    process.env.PATH = before;
  }
});
