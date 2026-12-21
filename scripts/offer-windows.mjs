#!/usr/bin/env node
/**
 * Offer the Windows app of a version that has just gone live (Put live, scripts/self-update.sh; docs/DOWNLOADS.md,
 * "Windows: offered by every Put live"): each zip that was built is checked, put in the office's downloads folder and
 * named in its `latest.json`, from which every Windows app updates itself.
 *
 *   node scripts/offer-windows.mjs --from <build folder> --version <v> --build "<commit> <time>" --downloads <folder>
 *       [--office <address>] [--try-with <script>]
 *   node scripts/offer-windows.mjs --again --downloads <folder>        check, try and offer again the live version's zips
 *   node scripts/offer-windows.mjs --put-back --downloads <folder>     the offer before this one, back at once
 *
 * A zip is offered only when it is whole (`unzip -t`), is this version (its package.json), has the app and the agent
 * in it, holds no `docs/private`, and — beside the app's own code (`resources/app`) — has the same files of the same
 * size as the zip offered before it (Electron, its DLLs, the Linux node and tmux for WSL), unless Electron itself changed. A processor whose zip was not built or did not pass keeps what was offered
 * before, and the line printed says so — it is never left behind without a word. What was offered before is kept
 * (`latest.json.prev` and its zips), so the offer can be put back at once: `mv latest.json.prev latest.json`.
 * Before a zip is offered it is also tried on the Windows test computer (scripts/try-windows.mjs, or `--try-with`
 * for tests: exit 0 passed, 3 could not be tried, other failed): a zip not tried, or that failed, is not offered.
 * `--again` takes the version and build from the office's release.json (it must be live) and the zips Put live kept
 * beside the downloads (`windows-built/`), for when the test computer was away during Put live. The office's
 * address: `--office`, else ORCH_PUBLIC_URL, else the `--address` of the office's systemd unit.
 * Prints one line for the release's status; exits 0 unless it was called wrongly.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
if (argv.includes('--put-back')) {
  const d = arg('downloads');
  const prev = d && path.join(d, 'latest.json.prev');
  if (!prev || !fs.existsSync(prev)) {
    console.error('nothing to put back: no latest.json.prev');
    process.exit(1);
  }
  fs.renameSync(prev, path.join(d, 'latest.json'));
  console.log(`put back: ${JSON.stringify(JSON.parse(fs.readFileSync(path.join(d, 'latest.json'), 'utf8')).windows?.map((w) => `${w.arch} ${w.version}`))}`);
  process.exit(0);
}
const downloads = arg('downloads');
let from = arg('from');
let version = arg('version');
let build = arg('build') ?? '';
if (argv.includes('--again') && downloads) {
  // The live version, from what Put live wrote; its zips, from where Put live kept them.
  let rel = null;
  try {
    rel = JSON.parse(fs.readFileSync(arg('status') ?? path.join(downloads, '..', 'release.json'), 'utf8'));
  } catch {
    /* none */
  }
  if (rel?.phase !== 'live' || !rel.version) {
    console.error('no live version to offer (release.json is not "live")');
    process.exit(1);
  }
  version = rel.version;
  build = rel.build ?? '';
  from = from ?? path.join(downloads, '..', 'windows-built');
}
if (!from || !version || !downloads || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('usage: offer-windows.mjs --from <dir> --version <v> --build "<b>" --downloads <dir> | --again --downloads <dir>');
  process.exit(2);
}
const tryWith = arg('try-with') ?? path.join(path.dirname(new URL(import.meta.url).pathname), 'try-windows.mjs');
function officeAddress() {
  if (arg('office')) return arg('office');
  if (process.env.ORCH_PUBLIC_URL) return process.env.ORCH_PUBLIC_URL;
  try {
    const unit = execFileSync('systemctl', ['--user', 'cat', process.env.ORCH_SELF_UNIT || 'orchestrator-office'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return /--address\s+(https?:\/\/\S+)/.exec(unit)?.[1] ?? null;
  } catch {
    return null;
  }
}
/** The trial run on the Windows test computer: null when it passed, else why the zip is not offered. */
function trial(zip) {
  const office = officeAddress();
  if (!office) return 'not tried (the office\'s address is not known)';
  const r = spawnSync('node', [tryWith, '--office', office, zip], { encoding: 'utf8', timeout: 30 * 60_000 });
  const line = (r.stdout || '').trim().split('\n').pop() || (r.error ? r.error.message : `exit ${r.status}`);
  if (r.status === 0) return null;
  return r.status === 3 ? `not tried (${line})` : line;
}

const ARCHES = ['x64', 'arm64'];
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const latestFile = path.join(downloads, 'latest.json');
const before = readJson(latestFile) ?? {};
const offeredBefore = (arch) => (Array.isArray(before.windows) ? before.windows : []).find((w) => w?.arch === arch) ?? null;

/** Why a built zip may not be offered, or null when it may. */
function refusal(zip, dirName) {
  try {
    execFileSync('unzip', ['-tq', zip], { stdio: 'ignore' });
  } catch {
    return 'the zip is broken';
  }
  const names = execFileSync('unzip', ['-Z1', zip], { maxBuffer: 64 * 1024 * 1024 }).toString().split('\n');
  for (const need of [`${dirName}/Orchestrator.exe`, `${dirName}/resources/app/apps/host-agent/dist/orchestrator-agent.mjs`, `${dirName}/resources/app/package.json`]) {
    if (!names.includes(need)) return `${need.slice(dirName.length + 1)} is missing`;
  }
  if (names.some((n) => n.includes('/docs/private/'))) return 'it holds docs/private';
  let pkg;
  try {
    pkg = JSON.parse(execFileSync('unzip', ['-p', zip, `${dirName}/resources/app/package.json`]).toString());
  } catch {
    return 'its package.json is not readable';
  }
  if (pkg?.version !== version) return `it is version ${pkg?.version}, not ${version}`;
  return differs(zip, dirName);
}

/** The files of a zip beside the app's own code, with their sizes (and Electron's version, from its `version` file). */
function shell(zip) {
  const out = execFileSync('unzip', ['-l', zip], { maxBuffer: 64 * 1024 * 1024 }).toString().split('\n');
  const files = new Map();
  for (const line of out) {
    //  188824576  2026-12-21 07:03   orchestrator-desktop-…-windows-x64/Orchestrator.exe
    const m = /^\s*(\d+)\s+\d{2,4}-\d{2}-\d{2,4}\s+\d{2}:\d{2}\s+(.+)$/.exec(line);
    if (!m) continue;
    const name = m[2].includes('/') ? m[2].slice(m[2].indexOf('/') + 1) : m[2];
    if (!name || name.endsWith('/') || (name.startsWith('resources/app/') && !name.startsWith('resources/app/vendor/'))) continue;
    files.set(name, Number(m[1]));
  }
  let electron = null;
  try {
    electron = execFileSync('unzip', ['-p', zip, '*/version']).toString().trim();
  } catch {
    /* none */
  }
  return { files, electron };
}

/** Beside the code: anything that is not as in the zip offered before (null when it is, or nothing to compare with). */
function differs(zip, dirName) {
  const old = offeredBefore(arch_);
  const prev = old && path.join(downloads, old.file);
  if (!prev || !fs.existsSync(prev)) return null;
  let a;
  let b;
  try {
    execFileSync('unzip', ['-tq', prev], { stdio: 'ignore' });
    a = shell(prev);
  } catch {
    return null; // nothing readable to compare with
  }
  b = shell(zip);
  if (a.electron !== b.electron) return null; // Electron itself changed: its files may
  // Orchestrator.exe carries the version in its details, README-WINDOWS.txt in its first line; the Linux tools' own
  // list of versions may change.
  const loose = new Set(['Orchestrator.exe', 'README-WINDOWS.txt', 'resources/app/vendor/linux/VERSIONS']);
  const diff = [];
  for (const [name, size] of b.files) if (!a.files.has(name)) diff.push(`new ${name}`);
  else if (a.files.get(name) !== size && !loose.has(name)) diff.push(`${name} changed size`);
  for (const name of a.files.keys()) if (!b.files.has(name)) diff.push(`no ${name}`);
  return diff.length ? `beside the code it differs from ${old.version}: ${diff.slice(0, 3).join(', ')}${diff.length > 3 ? ` (+${diff.length - 3})` : ''}` : null;
}

const windows = [];
const said = [];
let offered = 0;
fs.mkdirSync(downloads, { recursive: true, mode: 0o700 });
let arch_ = null;
for (const arch of ARCHES) {
  arch_ = arch;
  const dirName = `orchestrator-desktop-${version}-windows-${arch}`;
  const zip = path.join(from, `${dirName}.zip`);
  const old = offeredBefore(arch);
  const stays = old ? `, stays at ${old.version}` : ', none offered';
  let why = null;
  if (!fs.existsSync(zip)) {
    const failed = path.join(from, `windows-${arch}.failed`);
    const reason = fs.existsSync(failed) ? fs.readFileSync(failed, 'utf8').trim() : '';
    why = /docker|exec format|qemu/i.test(reason) ? 'no ARM emulation on this server' : reason || 'no zip was built';
    said.push(`Windows ${arch} not built (${why.slice(0, 120)})${stays}`);
  } else if ((why = refusal(zip, dirName) ?? trial(zip))) {
    said.push(`Windows ${arch} not offered: ${why}${stays}`);
  }
  if (why) {
    if (old) windows.push(old);
    continue;
  }
  const name = `${dirName}.zip`;
  const incoming = path.join(downloads, `.incoming-${arch}.zip`);
  fs.copyFileSync(zip, incoming);
  fs.renameSync(incoming, path.join(downloads, name));
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(downloads, name))).digest('hex');
  windows.push({ file: name, version, build, arch, sha256 });
  said.push(`Windows ${arch} ${version} offered (tried on the Windows test computer)`);
  offered++;
}

if (offered) {
  // What was offered before stays, to be put back at once; then the note that names the new zips.
  if (fs.existsSync(latestFile)) fs.copyFileSync(latestFile, `${latestFile}.prev`);
  fs.writeFileSync(`${latestFile}.new`, JSON.stringify({ ...before, windows }));
  fs.renameSync(`${latestFile}.new`, latestFile);
  // Older zips go, except those the note before this one named.
  const keep = new Set([...windows, ...(Array.isArray(before.windows) ? before.windows : [])].map((w) => w?.file));
  for (const f of fs.readdirSync(downloads)) if (/^orchestrator-desktop-.*-windows-.*\.zip$/.test(f) && !keep.has(f)) fs.rmSync(path.join(downloads, f), { force: true });
}
console.log(said.join('; '));
