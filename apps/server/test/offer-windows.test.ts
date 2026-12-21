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
  const dir = path.join(out, 'stage', dirName);
  fs.mkdirSync(path.join(dir, 'resources/app/apps/host-agent/dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Orchestrator.exe'), 'exe');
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
const offer = (s: ReturnType<typeof setup>) => execFileSync('node', [script, '--from', s.out, '--version', V, '--build', 'abc1234 2026-12-21T09:00Z', '--downloads', s.downloads]).toString().trim();
const latestOf = (s: ReturnType<typeof setup>) => JSON.parse(fs.readFileSync(path.join(s.downloads, 'latest.json'), 'utf8'));

test('the x64 zip is offered; ARM, not built here, keeps the old one, and the line says why', () => {
  const s = setup();
  zipOf(s.out, V, 'x64');
  fs.writeFileSync(path.join(s.out, 'windows-arm64.failed'), 'Command failed: docker run --rm --platform linux/arm64 …\n');
  const line = offer(s);
  assert.equal(line, `Windows x64 ${V} offered; Windows arm64 not built (no ARM emulation on this server), stays at 2026.1217.1117`);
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
