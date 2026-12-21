import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Put live offers the Windows app of the version it put live (scripts/offer-windows.mjs; docs/DOWNLOADS.md, "Windows:
 * offered by every Put live"): a built zip is checked and named in latest.json; a processor that was not built keeps
 * what was offered before, and the line says so; what was offered before can be put back.
 */
const script = path.resolve(import.meta.dirname, '../../../scripts/offer-windows.mjs');
const V = '2026.1221.900';

function zipOf(out: string, version: string, arch: string, opts: { agent?: boolean; private?: boolean; claims?: string } = {}): string {
  const dirName = `orchestrator-desktop-${version}-windows-${arch}`;
  fs.mkdirSync(out, { recursive: true });
  const dir = path.join(out, 'stage', dirName);
  fs.mkdirSync(path.join(dir, 'resources/app/apps/host-agent/dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Orchestrator.exe'), 'exe');
  // (Its first line names the version, so its size changes with the version's length: 2026.1220.2014 → 2026.1221.809.)
  fs.writeFileSync(path.join(dir, 'README-WINDOWS.txt'), `Orchestrator ${version} — Windows desktop app (${arch})\n`);
  fs.writeFileSync(path.join(dir, 'resources/app/package.json'), JSON.stringify({ version: opts.claims ?? version }));
  if (opts.agent !== false) fs.writeFileSync(path.join(dir, 'resources/app/apps/host-agent/dist/orchestrator-agent.mjs'), '// agent');
  if (opts.private) {
    fs.mkdirSync(path.join(dir, 'resources/app/docs/private'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'resources/app/docs/private/notes.md'), 'x');
  }
  const zip = path.join(out, `${dirName}.zip`);
  execFileSync('zip', ['-qr', zip, dirName], { cwd: path.join(out, 'stage') });
  return zip;
}
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'offer-windows-'));
  const out = path.join(root, 'out');
  const downloads = path.join(root, 'downloads');
  fs.mkdirSync(out);
  fs.mkdirSync(downloads);
  // What was offered: a Mac image and two older Windows zips.
  const old = (arch: string) => ({ file: `orchestrator-desktop-2026.1217.1117-windows-${arch}.zip`, version: '2026.1217.1117', build: 'old', arch, sha256: 'aa' });
  for (const arch of ['x64', 'arm64']) fs.writeFileSync(path.join(downloads, old(arch).file), 'old');
  fs.writeFileSync(path.join(downloads, 'orchestrator-desktop-2026.1101.100-windows-x64.zip'), 'older still');
  const latest = { mac: { file: 'Orchestrator-2026.1217.1117-arm64.dmg', version: '2026.1217.1117' }, windows: [old('x64'), old('arm64')] };
  fs.writeFileSync(path.join(downloads, 'latest.json'), JSON.stringify(latest));
  return { root, out, downloads, latest };
}
// The trial run on the Windows test computer, faked (the real one is scripts/try-windows.mjs over `ssh win`):
// TRY=pass|fail|away decides; what it was given is written down.
const fakeTry = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fake-try-')), 'try.mjs');
fs.writeFileSync(
  fakeTry,
  `import fs from 'node:fs';
fs.appendFileSync(process.env.TRIED, JSON.stringify(process.argv.slice(2)) + '\\n');
const t = process.env.TRY || 'pass';
if (t === 'pass') { console.log('tried on the Windows test computer: it started and reached the office'); process.exit(0); }
if (t === 'away') { console.log('the Windows test computer does not answer'); process.exit(3); }
console.log('the trial run on the Windows test computer failed: the app closed by itself (exit 1)'); process.exit(1);
`,
);
const tried = (s: { root: string }) => path.join(s.root, 'tried.log');
const run = (s: { root: string }, args: string[], t = 'pass') => execFileSync('node', [script, ...args, '--office', 'https://office.test', '--try-with', fakeTry], { env: { ...process.env, TRY: t, TRIED: tried(s) } }).toString().trim();
const offer = (s: ReturnType<typeof setup>, t = 'pass') => run(s, ['--from', s.out, '--version', V, '--build', 'abc1234 2026-12-21T09:00Z', '--downloads', s.downloads], t);
const OFFERED = '(tried on the Windows test computer)';
const latestOf = (s: ReturnType<typeof setup>) => JSON.parse(fs.readFileSync(path.join(s.downloads, 'latest.json'), 'utf8'));

test('the x64 zip is offered; ARM, not built here, keeps the old one, and the line says why', () => {
  const s = setup();
  zipOf(s.out, V, 'x64');
  fs.writeFileSync(path.join(s.out, 'windows-arm64.failed'), 'Command failed: docker run --rm --platform linux/arm64 …\n');
  const line = offer(s);
  assert.equal(line, `Windows x64 ${V} offered ${OFFERED}; Windows arm64 not built (no ARM emulation on this server), stays at 2026.1217.1117`);
  const l = latestOf(s);
  assert.deepEqual(l.mac, s.latest.mac);
  assert.deepEqual(l.windows.map((w: any) => [w.arch, w.version]), [['x64', V], ['arm64', '2026.1217.1117']]);
  const x64 = l.windows[0];
  const sum = execFileSync('sha256sum', [path.join(s.downloads, x64.file)]).toString().split(' ')[0];
  assert.deepEqual([x64.sha256, x64.build], [sum, 'abc1234 2026-12-21T09:00Z']);
  // What was offered before is there to put back: its note and its zips; anything older is gone.
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.downloads, 'latest.json.prev'), 'utf8')), s.latest);
  assert.deepEqual(fs.readdirSync(s.downloads).filter((f) => f.endsWith('.zip')).sort(), ['orchestrator-desktop-2026.1217.1117-windows-arm64.zip', 'orchestrator-desktop-2026.1217.1117-windows-x64.zip', `orchestrator-desktop-${V}-windows-x64.zip`]);
});

test('a zip that is not this version, lacks the agent or holds docs/private is not offered; with nothing offered nothing changes', () => {
  for (const [opts, why] of [
    [{ claims: '2026.1220.100' }, 'it is version 2026.1220.100, not ' + V],
    [{ agent: false }, 'resources/app/apps/host-agent/dist/orchestrator-agent.mjs is missing'],
    [{ private: true }, 'it holds docs/private'],
  ] as const) {
    const s = setup();
    zipOf(s.out, V, 'x64', opts);
    const line = offer(s);
    assert.match(line, new RegExp(`^Windows x64 not offered: ${why.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}, stays at 2026\\.1217\\.1117; Windows arm64 not built \\(no zip was built\\)`));
    assert.deepEqual(latestOf(s), s.latest);
    assert.ok(!fs.existsSync(path.join(s.downloads, 'latest.json.prev')));
  }
});

test('a broken zip is not offered', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.out, `orchestrator-desktop-${V}-windows-x64.zip`), 'not a zip');
  assert.match(offer(s), /^Windows x64 not offered: the zip is broken/);
  assert.deepEqual(latestOf(s), s.latest);
});

test('beside the code, a zip must match the one offered before (same Electron); put back undoes an offer at once', () => {
  const s = setup();
  // The zip offered before, a real one: it had a DLL the new one lacks.
  const prevOut = path.join(s.root, 'prev');
  fs.mkdirSync(prevOut);
  const prev = zipOf(prevOut, '2026.1217.1117', 'x64');
  execFileSync('zip', ['-qj', prev, execFileSync('mktemp').toString().trim()]);
  fs.copyFileSync(prev, path.join(s.downloads, 'orchestrator-desktop-2026.1217.1117-windows-x64.zip'));
  zipOf(s.out, V, 'x64');
  assert.match(offer(s), /^Windows x64 not offered: beside the code it differs from 2026\.1217\.1117: no tmp\./);
  assert.deepEqual(latestOf(s), s.latest);
  // The same files beside the code: offered; then put back with one command.
  const s2 = setup();
  const prev2 = zipOf(path.join(s2.root, 'p2'), '2026.1217.1117', 'x64');
  fs.copyFileSync(prev2, path.join(s2.downloads, 'orchestrator-desktop-2026.1217.1117-windows-x64.zip'));
  zipOf(s2.out, V, 'x64');
  assert.match(offer(s2), new RegExp(`^Windows x64 ${V} offered`));
  const back = execFileSync('node', [script, '--put-back', '--downloads', s2.downloads]).toString();
  assert.match(back, /put back: \["x64 2026\.1217\.1117","arm64 2026\.1217\.1117"\]/);
  assert.deepEqual(latestOf(s2), s2.latest);
});

test('the trial run decides: a zip that failed it, or could not be tried, is not offered and the line says why', () => {
  const s = setup();
  const zip = zipOf(s.out, V, 'x64');
  assert.match(offer(s, 'fail'), /^Windows x64 not offered: the trial run on the Windows test computer failed: the app closed by itself \(exit 1\), stays at 2026\.1217\.1117; /);
  assert.deepEqual(latestOf(s), s.latest);
  assert.match(offer(s, 'away'), /^Windows x64 not offered: not tried \(the Windows test computer does not answer\), stays at 2026\.1217\.1117; /);
  assert.deepEqual(latestOf(s), s.latest);
  // It was given the office's address and this zip; a zip refused by the checks is never tried.
  assert.deepEqual(fs.readFileSync(tried(s), 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [['--office', 'https://office.test', zip], ['--office', 'https://office.test', zip]]);
  const s2 = setup();
  zipOf(s2.out, V, 'x64', { private: true });
  assert.match(offer(s2), /not offered: it holds docs\/private/);
  assert.ok(!fs.existsSync(tried(s2)));
});

test('--again checks, tries and offers the live version from the zips Put live kept', () => {
  const s = setup();
  const kept = path.join(s.root, 'windows-built');
  zipOf(kept, V, 'x64');
  // Not live yet: nothing.
  fs.writeFileSync(path.join(s.root, 'release.json'), JSON.stringify({ phase: 'building', version: V }));
  assert.throws(() => run(s, ['--again', '--downloads', s.downloads]), /no live version/);
  // The computer was away at Put live; now it is back.
  fs.writeFileSync(path.join(s.root, 'release.json'), JSON.stringify({ phase: 'live', version: V, build: 'abc1234 2026-12-21T09:00Z' }));
  assert.match(run(s, ['--again', '--downloads', s.downloads], 'away'), /^Windows x64 not offered: not tried/);
  assert.match(run(s, ['--again', '--downloads', s.downloads]), new RegExp(`^Windows x64 ${V} offered`));
  const x64 = latestOf(s).windows[0];
  assert.deepEqual([x64.version, x64.build], [V, 'abc1234 2026-12-21T09:00Z']);
});
