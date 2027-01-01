import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

/** The app updates itself from its office (electron/updater.cjs, docs/DOWNLOADS.md "Updating by itself"). */
const require = createRequire(import.meta.url);
const up = require('../electron/updater.cjs');

const listing = {
  mac: { file: 'Orchestrator-0.1.0-arm64.dmg', version: '0.1.0', build: 'abc1234 2026-12-13T10:00Z', arch: 'arm64', sha256: 'a'.repeat(64) },
  windows: [
    { file: 'orchestrator-desktop-0.1.0-windows-x64.zip', version: '0.1.0', build: 'abc1234 2026-12-13T10:00Z', arch: 'x64', sha256: 'b'.repeat(64) },
    { file: 'orchestrator-desktop-0.1.0-windows-arm64.zip', version: '0.1.0', build: 'abc1234 2026-12-13T10:00Z', arch: 'arm64', sha256: 'c'.repeat(64) },
  ],
};

test('what this system takes from the office, and only another real build', () => {
  assert.equal(up.pickAsset(listing, 'darwin', 'arm64').file, 'Orchestrator-0.1.0-arm64.dmg');
  assert.equal(up.pickAsset(listing, 'darwin', 'x64'), null, 'no Intel image: nothing');
  assert.equal(up.pickAsset(listing, 'win32', 'x64').file, 'orchestrator-desktop-0.1.0-windows-x64.zip');
  assert.equal(up.pickAsset(listing, 'win32', 'arm64').arch, 'arm64');
  assert.equal(up.pickAsset(listing, 'linux', 'x64'), null);
  const mac = listing.mac;
  assert.equal(up.needsUpdate(mac, 'abc1234'), false, 'the same build');
  assert.equal(up.needsUpdate(mac, 'def5678'), true);
  assert.equal(up.needsUpdate(mac, null), false, 'run from the repository: never');
  assert.equal(up.needsUpdate({ ...mac, build: 'unknown 2026' }, 'def5678'), false);
  assert.equal(up.needsUpdate({ ...mac, sha256: '' }, 'def5678'), false, 'nothing to check it by: not taken');
  assert.equal(up.installedAt('/Applications/Orchestrator.app/Contents/MacOS/Electron', 'darwin'), '/Applications/Orchestrator.app');
  assert.equal(up.installedAt('/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', 'darwin'), '/x/node_modules/electron/dist/Electron.app');
  assert.equal(up.installedAt('C:\\Users\\a\\Orchestrator\\Orchestrator.exe', 'win32').endsWith('Orchestrator'), true);
});

test('the Windows script: waits for the app, unpacks, copies over without deleting, opens it again only when asked', () => {
  const s = up.winScript({ pid: 4242, zip: "C:\\Users\\o'neil\\u.zip", dir: 'C:\\Apps\\Orchestrator', reopen: true, log: 'C:\\l.log' });
  assert.match(s, /Wait-Process -Id 4242/);
  assert.match(s, /ExtractToDirectory\('C:\\Users\\o''neil\\u\.zip'/, 'a quote in a path is doubled, not a way out');
  assert.match(s, /robocopy \$src 'C:\\Apps\\Orchestrator' \/E /);
  assert.doesNotMatch(s, /\/MIR|\/PURGE/);
  assert.match(s, /Start-Process -FilePath 'C:\\Apps\\Orchestrator\\Orchestrator\.exe'/);
  assert.doesNotMatch(up.winScript({ pid: 1, zip: 'z', dir: 'd', reopen: false, log: 'l' }), /Start-Process/);
});

test('Windows: the app comes back even when putting the update in place fails, and nothing waits minutes on a slow unzip', () => {
  const s = up.winScript({ pid: 4242, zip: 'C:\\u.zip', dir: 'C:\\Apps\\Orchestrator', reopen: true, log: 'C:\\l.log' });
  assert.doesNotMatch(s, /Expand-Archive/, 'Windows PowerShell 5 takes minutes over a 170 MB zip');
  assert.match(s, /ZipFile\]::ExtractToDirectory/);
  // The app's own helpers (its office, its agent) out of its folder before anything is copied over them.
  assert.match(s, /Get-Process[^\n]*\.Path[^\n]*-like/);
  assert.match(s, /robocopy [^\n]*\/R:30 \/W:2/);
  // Reopened in `finally`: a failed copy leaves the app as it was — and running, not closed.
  const fin = s.indexOf('finally');
  assert.ok(fin > 0 && s.indexOf('Start-Process', fin) > fin, 'Start-Process is in the finally block');
  assert.ok(s.indexOf('Start-Process') > fin, 'and only there');
});

test('Windows: an app closed with its room online comes back to that room alone, and WSL is held awake meanwhile', () => {
  const o = { pid: 4242, zip: 'C:\\u.zip', dir: 'C:\\Apps\\Orchestrator', reopen: true, log: 'C:\\l.log' };
  const s = up.winScript({ ...o, args: ['--room-only=abc-1'], holdWsl: ['-d', 'Ubuntu'] });
  assert.match(s, /Start-Process -FilePath 'C:\\Apps\\Orchestrator\\Orchestrator\.exe' -ArgumentList '--room-only=abc-1'/);
  const hold = s.indexOf("Start-Process -FilePath 'wsl.exe' -ArgumentList '-d','Ubuntu','-e','sleep','600' -WindowStyle Hidden");
  assert.ok(hold > 0 && hold < s.indexOf('Wait-Process'), 'held before the app is gone');
  assert.doesNotMatch(up.winScript(o), /wsl\.exe|ArgumentList/, 'neither without a room');
});

test('Windows: the script is ASCII of its own, and written with a byte-order mark (Windows PowerShell 5 reads it as ANSI otherwise)', () => {
  const s = up.winScript({ pid: 1, zip: 'C:\\u.zip', dir: 'C:\\Apps\\Orchestrator', reopen: true, log: 'C:\\l.log' });
  assert.match(s, /^[\x00-\x7f]*$/, 'no letter outside ASCII in its own text');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-ps-'));
  const file = path.join(dir, 'a.ps1');
  up.writeWinScript(file, { pid: 1, zip: 'C:\\Users\\Đorđe\\u.zip', dir: 'C:\\Apps\\Orchestrator', reopen: false, log: 'C:\\l.log' });
  const bytes = fs.readFileSync(file);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(bytes.toString('utf8'), /Đorđe/);
});

test('macOS: the app comes back even when putting the update in place fails', () => {
  const s = up.macScript({ pid: 4242, dmg: '/u.dmg', app: '/Applications/Orchestrator.app', reopen: true, log: '/l.log' });
  assert.doesNotMatch(s, /exit 1/, 'no step leaves the script before the reopen');
  const open = s.lastIndexOf("open '/Applications/Orchestrator.app'");
  assert.ok(open > s.indexOf('put_in_place ||'), 'the reopen comes after the swap, whatever it did');
});

test('macOS, for real: a disk image that cannot be used leaves the old app in place, and the script ends well', { skip: process.platform !== 'darwin' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-upd-'));
  const app = path.join(dir, 'Apps', 'Orchestrator.app');
  fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'which'), 'old');
  const dmg = path.join(dir, 'broken.dmg');
  fs.writeFileSync(dmg, 'not a disk image');
  const script = path.join(dir, 'apply.sh');
  fs.writeFileSync(script, up.macScript({ pid: 999999, dmg, app, reopen: false, log: path.join(dir, 'update.log') }), { mode: 0o700 });
  const r = spawnSync('/bin/bash', [script], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0);
  assert.equal(fs.readFileSync(path.join(app, 'Contents', 'which'), 'utf8'), 'old');
  assert.match(fs.readFileSync(path.join(dir, 'update.log'), 'utf8'), /update: failed/);
});

test('macOS, for real: the new app goes in place from its disk image once the old one is gone', { skip: process.platform !== 'darwin' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-upd-'));
  const app = path.join(dir, 'Apps', 'Orchestrator.app');
  fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'which'), 'old');
  const stage = path.join(dir, 'stage');
  fs.mkdirSync(path.join(stage, 'Orchestrator.app', 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(stage, 'Orchestrator.app', 'Contents', 'which'), 'new');
  const dmg = path.join(dir, 'new.dmg');
  assert.equal(spawnSync('hdiutil', ['create', '-quiet', '-srcfolder', stage, '-volname', 'Orchffice', '-format', 'UDZO', dmg]).status, 0);
  // "The app": a process that is still there when the script starts.
  // (Not this test's child — a child that ends stays a zombie until reaped, and still "is there" — as the app is not the script's.)
  const pid = Number(spawnSync('/bin/bash', ['-c', 'sleep 1.5 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim());
  const running = { pid };
  const script = path.join(dir, 'apply.sh');
  fs.writeFileSync(script, up.macScript({ pid: running.pid, dmg, app, reopen: false, log: path.join(dir, 'update.log') }), { mode: 0o700 });
  const r = spawnSync('/bin/bash', [script], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, fs.readFileSync(path.join(dir, 'update.log'), 'utf8'));
  assert.throws(() => process.kill(pid, 0), 'it waited for the app to be gone');
  assert.equal(fs.readFileSync(path.join(app, 'Contents', 'which'), 'utf8'), 'new');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'Apps')), ['Orchestrator.app'], 'no old copy left behind');
  assert.equal(fs.existsSync(dmg), false);
});

test('downloaded from the office and checked: a file that is not what the office said is not kept', async () => {
  const good = Buffer.from('the new app');
  const server = http.createServer((req, res) => {
    if (req.url === '/download') return res.end(JSON.stringify({ ...listing, mac: { ...listing.mac, build: 'fff0000 t', sha256: crypto.createHash('sha256').update(good).digest('hex') }, windows: listing.windows.map((w) => ({ ...w, build: 'fff0000 t', sha256: crypto.createHash('sha256').update(good).digest('hex') })) }));
    if (req.url?.startsWith('/download/')) return res.end(good);
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-upd-'));
  const states: string[] = [];
  const at = path.join(dir, 'Orchestrator.app');
  fs.mkdirSync(at);
  const u = up.startUpdates({ office: { url, pin: null }, ownBuild: 'abc1234', dir: path.join(dir, 'updates'), packaged: true, at, onState: (s: any) => states.push(s.state) });
  await new Promise((r) => setTimeout(r, 800));
  u.stop();
  server.close();
  const asset = up.pickAsset(listing);
  if (!asset) return; // (No app for this system: nothing to download.)
  assert.deepEqual(states, ['downloading', 'ready']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'updates')), [asset.file]);
  assert.equal(fs.readFileSync(path.join(dir, 'updates', asset.file), 'utf8'), 'the new app');
});

test('a download that is not what the office said is thrown away, and nothing is ready', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/download') {
      const sum = crypto.createHash('sha256').update('the real one').digest('hex');
      return res.end(JSON.stringify({ mac: { ...listing.mac, build: 'fff0000 t', sha256: sum }, windows: listing.windows.map((w) => ({ ...w, build: 'fff0000 t', sha256: sum })) }));
    }
    res.end('something else');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-upd-'));
  const at = path.join(dir, 'Orchestrator.app');
  fs.mkdirSync(at);
  const states: string[] = [];
  const u = up.startUpdates({ office: { url: `http://127.0.0.1:${(server.address() as any).port}`, pin: null }, ownBuild: 'abc1234', dir: path.join(dir, 'updates'), packaged: true, at, onState: (s: any) => states.push(s.state) });
  await new Promise((r) => setTimeout(r, 800));
  u.stop();
  server.close();
  if (!up.pickAsset(listing)) return;
  assert.deepEqual(states, ['downloading', 'none']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'updates')), [], 'nothing kept');
  assert.equal(u.applyOnQuit(false), false, 'nothing to put in place');
});

/**
 * Seen on Windows, 2027-01-01: closing the last window while the app quits makes Electron quit once more, `before-quit`
 * came twice, and so did the script: the second one opened the app again, with the window its person had closed.
 */
test('an app that is asked to quit twice puts the update in place once', async () => {
  const file = Buffer.from('the new app');
  const sum = crypto.createHash('sha256').update(file).digest('hex');
  const server = http.createServer((req, res) => res.end(req.url === '/download' ? JSON.stringify({ windows: [{ ...listing.windows[0], build: 'fff0000 t', sha256: sum }] }) : file));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-upd-'));
  const cp = require('node:child_process');
  const was = { spawn: cp.spawn, platform: process.platform, arch: process.arch };
  const started: string[] = [];
  const as = (platform: string, arch: string) => (Object.defineProperty(process, 'platform', { value: platform }), Object.defineProperty(process, 'arch', { value: arch }));
  const at = require.resolve('../electron/updater.cjs');
  try {
    cp.spawn = (command: string) => (started.push(command), { unref() {}, on() {} });
    delete require.cache[at];
    as('win32', 'x64');
    const ready = new Promise<void>((ok) => {
      const u = require(at).startUpdates({ office: { url: `http://127.0.0.1:${(server.address() as any).port}`, pin: null }, ownBuild: 'abc1234', dir: path.join(dir, 'updates'), packaged: true, at: dir, onState: (s: any) => s.state === 'ready' && setImmediate(() => (u.stop(), u.applyOnQuit(true), u.applyOnQuit(true), ok())) });
    });
    await ready;
  } finally {
    cp.spawn = was.spawn;
    as(was.platform, was.arch);
    delete require.cache[at];
    server.close();
  }
  assert.equal(started.length, 1);
});

/**
 * Windows, for real (CI on windows-latest: .github/workflows/windows-update.yml). "The app" is a copy of node.exe in its
 * own folder; a helper from that folder outlives it by seconds and holds Orchestrator.exe (as the app's own office and
 * agent can). The owner, 2026-12-16: on Windows the app updated itself and stayed closed.
 */
function winApp() {
  // (A user's folder with a letter outside the ANSI code page: the script must still be read as it was written.)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-upd-Đorđe-'));
  const dir = path.join(root, 'Apps', 'Orchffice');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(process.execPath, path.join(dir, 'Orchestrator.exe'));
  fs.writeFileSync(path.join(dir, 'which'), 'old');
  // What the app is started with again: a script that only says it ran (NODE_OPTIONS reaches it through Start-Process).
  const started = path.join(root, 'started');
  const mark = path.join(root, 'mark.cjs');
  fs.writeFileSync(mark, `require('fs').writeFileSync(${JSON.stringify(started)}, 'yes'); process.exit(0);`);
  return { root, dir, started, mark };
}
function zipOf(root: string, files: Record<string, string | null>): string {
  const stage = path.join(root, 'stage', 'orchestrator-desktop-9.9.9-windows-x64');
  fs.mkdirSync(stage, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    if (body === null) fs.copyFileSync(process.execPath, path.join(stage, name));
    else fs.writeFileSync(path.join(stage, name), body);
  }
  const zip = path.join(root, 'new.zip');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${path.join(root, 'stage', '*')}' -DestinationPath '${zip}'`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return zip;
}
function runWin(app: ReturnType<typeof winApp>, zip: string, helperMs: number) {
  const exe = path.join(app.dir, 'Orchestrator.exe');
  const main = spawn(exe, ['-e', 'setTimeout(() => {}, 1500)'], { detached: true, stdio: 'ignore' });
  const helper = spawn(exe, ['-e', `setTimeout(() => {}, ${helperMs})`], { detached: true, stdio: 'ignore' });
  main.unref();
  helper.unref();
  const script = path.join(app.root, 'apply.ps1');
  const log = path.join(app.root, 'update.log');
  up.writeWinScript(script, { pid: main.pid, zip, dir: app.dir, reopen: true, log });
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', timeout: 240_000, env: { ...process.env, NODE_OPTIONS: `--require ${app.mark}` } });
  return { r, log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
}
async function startedAgain(file: string): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(file)) return true;
    await new Promise((res) => setTimeout(res, 250));
  }
  return false;
}

test('Windows, for real: with a helper of the app still holding its files, the update goes in place and the app starts again', { skip: process.platform !== 'win32' }, async () => {
  const app = winApp();
  const zip = zipOf(app.root, { 'Orchestrator.exe': null, which: 'new' });
  const { r, log } = runWin(app, zip, 12_000);
  assert.equal(r.status, 0, r.stderr + log);
  assert.match(log, /update: in place/, log);
  assert.equal(fs.readFileSync(path.join(app.dir, 'which'), 'utf8'), 'new', log);
  assert.ok(await startedAgain(app.started), `the app was started again\n${log}`);
});

test('Windows, for real: a zip that is not an app leaves the old one in place — and starts it again', { skip: process.platform !== 'win32' }, async () => {
  const app = winApp();
  const zip = zipOf(app.root, { 'readme.txt': 'not an app' });
  const { r, log } = runWin(app, zip, 500);
  assert.equal(r.status, 0, r.stderr + log);
  assert.match(log, /update: failed/, log);
  assert.equal(fs.readFileSync(path.join(app.dir, 'which'), 'utf8'), 'old');
  assert.ok(await startedAgain(app.started), `the old app was started again\n${log}`);
});

test('Windows, for real: the script is started the way the app starts it — from a process that is gone a moment later — and it runs', { skip: process.platform !== 'win32' }, async () => {
  // (Started as a detached child, Windows PowerShell never ran it: the app closed for its update and stayed closed.)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-start-Đorđe-'));
  const marker = path.join(root, 'ran');
  const script = path.join(root, 'apply-update.ps1');
  fs.writeFileSync(script, `\ufeffSet-Content -LiteralPath '${marker.replace(/'/g, "''")}' -Value ran\r\n`, 'utf8');
  const updater = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../electron/updater.cjs');
  const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(updater)}).startWinScript(${JSON.stringify(script)}); setTimeout(() => process.exit(0), 50)`], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
  for (let i = 0; i < 60 && !fs.existsSync(marker); i++) await new Promise((res) => setTimeout(res, 250));
  assert.ok(fs.existsSync(marker), 'the script ran after the process that started it was gone');
});
