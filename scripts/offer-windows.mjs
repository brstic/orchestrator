#!/usr/bin/env node
/**
 * Offer the Windows app of a version that has just gone live (Put live, scripts/self-update.sh; docs/DOWNLOADS.md,
 * "Windows: offered by every Put live"): each zip that was built is checked, put in the office's downloads folder and
 * named in its `latest.json`, from which every Windows app updates itself.
 *
 *   node scripts/offer-windows.mjs --from <build folder> --version <v> --build "<commit> <time>" --downloads <folder>
 *
 * A zip is offered only when it is whole (`unzip -t`), is this version (its package.json), has the app and the agent
 * in it, and holds no `docs/private`. A processor whose zip was not built or did not pass keeps what was offered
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
  return null;
}

const windows = [];
const said = [];
let offered = 0;
fs.mkdirSync(downloads, { recursive: true, mode: 0o700 });
for (const arch of ARCHES) {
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
