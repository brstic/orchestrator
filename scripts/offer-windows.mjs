#!/usr/bin/env node
/**
 * Offer the Windows app of a version that has just gone live (Put live, scripts/self-update.sh; docs/DOWNLOADS.md,
 * "Windows: offered by every Put live"): each zip that was built is checked, put in the office's downloads folder and
 * named in its `latest.json`, from which every Windows app updates itself.
 *
 *   node scripts/offer-windows.mjs --from <build folder> --version <v> --build "<commit> <time>" --downloads <folder>
 *   node scripts/offer-windows.mjs --put-back --downloads <folder>     the offer before this one, back at once
 *
 * A zip is offered only when it is whole (`unzip -t`), is this version (its package.json), has the app and the agent
 * in it, holds no `docs/private`, and — beside the app's own code (`resources/app`) — has the same files of the same
 * size as the zip offered before it (Electron, its DLLs, the Linux node and tmux for WSL), unless Electron itself changed. A processor whose zip was not built or did not pass keeps what was offered
 * before, and the line printed says so — it is never left behind without a word. What was offered before is kept
 * (`latest.json.prev` and its zips), so the offer can be put back at once: `mv latest.json.prev latest.json`.
 * Prints one line for the release's status; exits 0 unless it was called wrongly.
 */
import { execFileSync } from 'node:child_process';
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
const from = arg('from');
const version = arg('version');
const build = arg('build') ?? '';
const downloads = arg('downloads');
if (!from || !version || !downloads || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('usage: offer-windows.mjs --from <dir> --version <v> --build "<b>" --downloads <dir>');
  process.exit(2);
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
  // Orchestrator.exe carries the version in its details; the Linux tools' own list of versions may change.
  const loose = new Set(['Orchestrator.exe', 'resources/app/vendor/linux/VERSIONS']);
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
  } else if ((why = refusal(zip, dirName))) {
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
  said.push(`Windows ${arch} ${version} offered`);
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
