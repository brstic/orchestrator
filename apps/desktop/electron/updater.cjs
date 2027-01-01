/**
 * The desktop app updates itself from the office it is in (docs/DOWNLOADS.md, "Updating by itself"; the owner,
 * 2026-12-13: "make an update system, so that when we make these changes, all the other apps installed at other
 * people's update automatically — Windows or Mac alike").
 *
 * - The office offers its newest app at `/download` (what `pnpm deploy:server` put there, with each file's sha256 and
 *   the commit it was built from, `build`). The app asks there when it opens the office and every half hour after —
 *   over the same checked connection as the office itself (the certificate its invitation names, or one the system
 *   trusts for that name).
 * - A different build for this system (macOS, or Windows; this processor) is downloaded in the background to the
 *   app's own folder and checked against its sha256. Nothing is changed while the app runs.
 * - It is put in place when the app closes, or at once with "Restart" (the window is told that one is ready): a small
 *   script of its own waits for the app to be gone, swaps the new app in where the old one is, and — for "Restart" —
 *   opens it again. The old one is kept until the new one is in place.
 *
 * Only a packaged app updates (one run from the repository is the developer's), only where it may write its own
 * folder, and never to the build it already is.
 */
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const CHECK_EVERY_MS = 30 * 60_000;

/** The commit a build is (the first word of latest.json's "build": "<commit>[+uncommitted] <time>"). */
const commitOf = (build) => String(build || '').split(' ')[0];

/** What the office offers for this system, or null. */
function pickAsset(listing, platform = process.platform, arch = process.arch) {
  if (!listing) return null;
  if (platform === 'darwin') return listing.mac && listing.mac.arch === arch ? listing.mac : null;
  if (platform === 'win32') return (listing.windows || []).find((w) => w.arch === arch) || null;
  return null;
}

/** Whether `asset` is another build than this app is (and a real one: an unknown build never replaces anything). */
function needsUpdate(asset, ownBuild) {
  const theirs = commitOf(asset && asset.build);
  const mine = commitOf(ownBuild);
  return !!asset && /^[0-9a-f]{7,40}(\+uncommitted)?$/.test(theirs) && /^[0-9a-f]{7,40}(\+uncommitted)?$/.test(mine) && theirs !== mine && /^[0-9a-f]{64}$/.test(asset.sha256 || '');
}

/** Where the app that is running lives: the .app bundle on a Mac, the folder of Orchestrator.exe on Windows. */
function installedAt(execPath = process.execPath, platform = process.platform) {
  if (platform === 'darwin') {
    const m = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath);
    return m ? m[1] : null;
  }
  if (platform === 'win32') return path.win32.dirname(execPath);
  return null;
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const pq = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * The script that swaps a new macOS app in from its disk image, once the app (pid) is gone. Whatever the swap did, an
 * app that is to come back comes back: a failure leaves the old app in place, and opens that one (it used to stop at
 * the failure, and the person's app stayed closed).
 */
function macScript({ pid, dmg, app, reopen, log }) {
  return [
    '#!/bin/bash',
    `exec >>${q(log)} 2>&1`,
    `echo "$(date) update: waiting for the app to close"`,
    `for i in $(seq 1 600); do kill -0 ${Number(pid)} 2>/dev/null || break; sleep 0.5; done`,
    'put_in_place() {',
    `  MNT="$(mktemp -d)"`,
    `  hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" ${q(dmg)} || return 1`,
    `  NEW="$(ls -d "$MNT"/*.app | head -1)"`,
    `  [ -d "$NEW" ] || { hdiutil detach "$MNT" -force; return 1; }`,
    `  rm -rf ${q(`${app}.new`)} ${q(`${app}.old`)}`,
    `  ditto "$NEW" ${q(`${app}.new`)} || { hdiutil detach "$MNT" -force; return 1; }`,
    `  hdiutil detach "$MNT" -force`,
    `  xattr -dr com.apple.quarantine ${q(`${app}.new`)} 2>/dev/null`,
    `  mv ${q(app)} ${q(`${app}.old`)} && mv ${q(`${app}.new`)} ${q(app)} || { [ -d ${q(app)} ] || mv ${q(`${app}.old`)} ${q(app)}; return 1; }`,
    `  rm -rf ${q(`${app}.old`)} ${q(dmg)}`,
    `  echo "$(date) update: in place"`,
    '}',
    `put_in_place || { rm -rf ${q(`${app}.new`)}; echo "$(date) update: failed — the app as it was"; }`,
    reopen ? `open ${q(app)}` : '',
    'exit 0',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The PowerShell script that swaps a new Windows app in from its zip, once the app (pid) is gone — and the app's own
 * helpers from its folder (its office, its agent), which can hold files a moment longer. Unzipped with .NET, not
 * Expand-Archive (minutes over a 170 MB zip on Windows PowerShell 5: the app looked dead meanwhile). An app that is to
 * come back is started in `finally`: a failure leaves the old app — running, not closed (the owner, 2026-12-16).
 * `args`: what it is started with. `holdWsl`: this computer's room runs in WSL, which shuts down a little after the last
 * Windows program using it is gone, with every session in it: held awake (ten minutes at most) until the app is back.
 */
function winScript({ pid, zip, dir, reopen, log, args = [], holdWsl = null }) {
  const exe = path.win32.join(dir, 'Orchestrator.exe');
  return [
    `$ErrorActionPreference = 'Stop'`,
    `Start-Transcript -Append -Path ${pq(log)} | Out-Null`,
    `$tmp = $null`,
    `try {`,
    holdWsl ? `  try { Start-Process -FilePath 'wsl.exe' -ArgumentList ${[...holdWsl, '-e', 'sleep', '600'].map(pq).join(',')} -WindowStyle Hidden } catch {}` : '',
    `  try { Wait-Process -Id ${Number(pid)} -Timeout 300 -ErrorAction SilentlyContinue } catch {}`,
    `  $own = { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like (${pq(dir)} + '\*') }) }`,
    `  for ($i = 0; $i -lt 30 -and (& $own).Count -gt 0; $i++) { Start-Sleep -Seconds 1 }`,
    `  & $own | Stop-Process -Force -ErrorAction SilentlyContinue`,
    `  Start-Sleep -Seconds 1`,
    `  $tmp = Join-Path $env:TEMP ('orchestrator-update-' + [guid]::NewGuid())`,
    `  Add-Type -AssemblyName System.IO.Compression.FileSystem`,
    `  [System.IO.Compression.ZipFile]::ExtractToDirectory(${pq(zip)}, $tmp)`,
    // The zip holds one folder (orchestrator-desktop-<version>-windows-<arch>) with Orchestrator.exe in it.
    `  $src = (Get-ChildItem -LiteralPath $tmp -Directory | Select-Object -First 1).FullName`,
    `  if (-not (Test-Path (Join-Path $src 'Orchestrator.exe'))) { throw 'not an Orchffice app' }`,
    `  robocopy $src ${pq(dir)} /E /R:30 /W:2 /NFL /NDL /NJH /NJS | Out-Null`,
    `  if ($LASTEXITCODE -ge 8) { throw "copy failed: $LASTEXITCODE" }`,
    `  Remove-Item -LiteralPath ${pq(zip)} -Force`,
    `  Write-Output "update: in place"`,
    `} catch {`,
    `  Write-Output "update: failed - the app as it was: $_"`,
    `} finally {`,
    `  if ($tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }`,
    reopen ? `  Write-Output "update: starting the app"` : '',
    reopen ? `  Start-Process -FilePath ${pq(exe)}${args.length ? ` -ArgumentList ${args.map(pq).join(',')}` : ''}` : '',
    `  Stop-Transcript | Out-Null`,
    `}`,
  ]
    .filter(Boolean)
    .join('\r\n');
}

/**
 * Writes the Windows script where it is run from. With a byte-order mark: Windows PowerShell 5 reads a script without
 * one as the system's ANSI code page, so a path with a letter outside it (C:\\Users\\Đorđe\\…) — or the dash that
 * once was in its text, whose last byte reads as a quote — broke the whole script before it ran (seen on Windows in CI).
 */
function writeWinScript(file, opts) {
  fs.writeFileSync(file, '\ufeff' + winScript(opts), 'utf8');
}

/**
 * Starts the Windows script so that it outlives the app. Not as a detached child of the app: Windows PowerShell started
 * that way (no console) does not run its script at all — seen on a real Windows 10 laptop, 2026-12-16: the app closed
 * for its update, wrote the script, and nothing ran, so the app stayed closed. Through `cmd /c start`, which gives it a
 * console of its own (minimised, the window hidden by -WindowStyle), it runs, whether the app is still there or not.
 */
function startWinScript(script) {
  const line = `/d /c start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${script}"`;
  const child = spawn('cmd.exe', [line], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  child.on('error', () => undefined);
  child.unref();
}

/** GET from the office over a checked connection: its pinned certificate, or one the system trusts. */
function getChecked(url, pin, onResponse, onError) {
  const u = new URL(url);
  const lib = u.protocol === 'https:' ? https : http;
  const req = lib.request({ host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method: 'GET', timeout: 30_000, agent: false, ...(u.protocol === 'https:' ? { rejectUnauthorized: false } : {}) });
  let ok = u.protocol !== 'https:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  req.on('socket', (socket) => {
    socket.on('secureConnect', () => {
      const seen = String(socket.getPeerCertificate().fingerprint256 || '');
      if (!socket.authorized && !(pin && seen === pin)) return req.destroy(new Error('the office\'s certificate is not the one expected'));
      ok = true;
    });
  });
  req.on('response', (res) => (ok ? onResponse(res) : (res.destroy(), onError(new Error('unchecked connection')))));
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', onError);
  req.end();
}

const getJson = (url, pin) =>
  new Promise((resolve, reject) =>
    getChecked(
      url,
      pin,
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (body.length < 100_000 ? (body += d) : res.destroy()));
        res.on('end', () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(body) : null);
          } catch {
            resolve(null);
          }
        });
      },
      reject,
    ),
  );

const download = (url, pin, file, sha256) =>
  new Promise((resolve, reject) =>
    getChecked(
      url,
      pin,
      (res) => {
        if (res.statusCode !== 200) return res.destroy(), reject(new Error(`the office answered ${res.statusCode}`));
        const part = `${file}.part`;
        const out = fs.createWriteStream(part, { mode: 0o600 });
        const hash = crypto.createHash('sha256');
        res.on('data', (d) => hash.update(d));
        res.pipe(out);
        out.on('finish', () => {
          if (hash.digest('hex') !== sha256) {
            fs.rmSync(part, { force: true });
            return reject(new Error('the download is not what the office said it is (sha256)'));
          }
          fs.renameSync(part, file);
          resolve(file);
        });
        res.on('error', reject);
        out.on('error', reject);
      },
      reject,
    ),
  );

/**
 * Keep this app up to date with `office` ({ url, pin }). `onState(state)`: { state: 'none'|'downloading'|'ready'|'error',
 * version, build, reason }. Returns { check, stop, applyOnQuit(reopen) }.
 */
function startUpdates({ office, ownBuild, dir, onState, log = () => undefined, packaged = true, at = installedAt() }) {
  let state = { state: 'none', version: null, build: null, reason: null };
  let ready = null;
  let busy = false;
  // (Closing the last window while the app quits makes it quit once more: in place once, and opened once.)
  let applied = false;
  const set = (next) => {
    state = { ...state, ...next };
    try {
      onState(state);
    } catch {
      /* the window is gone */
    }
  };
  const writable = (() => {
    if (!at) return false;
    try {
      fs.accessSync(path.dirname(at), fs.constants.W_OK);
      fs.accessSync(at, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  })();
  async function check() {
    if (!packaged || !at || busy || ready) return;
    busy = true;
    try {
      const asset = pickAsset(await getJson(`${office.url}/download`, office.pin));
      if (!needsUpdate(asset, ownBuild)) return;
      if (!writable) return set({ state: 'error', version: asset.version, build: commitOf(asset.build), reason: `A newer Orchffice is out, but this app cannot replace itself where it is (${at}). Download it from the office's front page.` });
      fs.mkdirSync(dir, { recursive: true });
      for (const f of fs.readdirSync(dir)) if (f !== asset.file && f !== 'update.log') fs.rmSync(path.join(dir, f), { force: true, recursive: true });
      const file = path.join(dir, asset.file);
      set({ state: 'downloading', version: asset.version, build: commitOf(asset.build), reason: null });
      if (!fs.existsSync(file)) await download(`${office.url}/download/${encodeURIComponent(asset.file)}`, office.pin, file, asset.sha256);
      ready = { file, asset };
      set({ state: 'ready' });
      log(`update ${commitOf(asset.build)} downloaded: put in place when the app closes`);
    } catch (e) {
      log(`update check: ${e.message}`);
      if (state.state === 'downloading') set({ state: 'none', reason: null });
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(() => void check(), CHECK_EVERY_MS);
  timer.unref?.();
  void check();
  return {
    check,
    get state() {
      return state;
    },
    stop: () => clearInterval(timer),
    /** The app is closing: put the downloaded update in place once it is gone (and open it again when `reopen`). */
    applyOnQuit(reopen = false, { args = [], holdWsl = null } = {}) {
      if (!ready || !at || applied) return false;
      applied = true;
      const logFile = path.join(dir, 'update.log');
      if (process.platform === 'darwin') {
        const script = path.join(dir, 'apply-update.sh');
        fs.writeFileSync(script, macScript({ pid: process.pid, dmg: ready.file, app: at, reopen, log: logFile }), { mode: 0o700 });
        spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' }).unref();
        return true;
      }
      if (process.platform === 'win32') {
        const script = path.join(dir, 'apply-update.ps1');
        writeWinScript(script, { pid: process.pid, zip: ready.file, dir: at, reopen, log: logFile, args, holdWsl: reopen ? holdWsl : null });
        startWinScript(script);
        return true;
      }
      return false;
    },
  };
}

module.exports = { startUpdates, pickAsset, needsUpdate, installedAt, macScript, winScript, writeWinScript, startWinScript, commitOf };
