import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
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
  assert.equal(spawnSync('hdiutil', ['create', '-quiet', '-srcfolder', stage, '-volname', 'Orchestrator', '-format', 'UDZO', dmg]).status, 0);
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
