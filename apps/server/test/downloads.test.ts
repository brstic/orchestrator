/** The desktop app for download (docs/DOWNLOADS.md): only the newest image `latest.json` names, through the door too. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadPath, latest, latestMac } from '../src/downloads.ts';
import { doorAllows } from '../src/door.ts';

const dataDir = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-dl-'));
  fs.mkdirSync(path.join(d, 'downloads'));
  return d;
};

test('nothing offered until an image and latest.json are there', () => {
  const d = dataDir();
  assert.equal(latestMac(d), null);
  fs.writeFileSync(path.join(d, 'downloads', 'latest.json'), JSON.stringify({ mac: { file: 'Orchestrator-0.1.0-arm64.dmg' } }));
  assert.equal(latestMac(d), null, 'named but not there');
});

test('the newest image: its size from the file, its arch from its name; only that name is served', () => {
  const d = dataDir();
  fs.writeFileSync(path.join(d, 'downloads', 'Orchestrator-0.1.0-arm64.dmg'), Buffer.alloc(1234));
  fs.writeFileSync(path.join(d, 'downloads', 'Orchestrator-0.0.9-arm64.dmg'), Buffer.alloc(10));
  fs.writeFileSync(path.join(d, 'downloads', 'latest.json'), JSON.stringify({ mac: { file: 'Orchestrator-0.1.0-arm64.dmg', version: '0.1.0', build: 'abc1234 2026-12-11T10:00Z', sha256: 'a'.repeat(64), bytes: 1 } }));
  const mac = latestMac(d)!;
  assert.deepEqual([mac.file, mac.arch, mac.bytes, mac.version], ['Orchestrator-0.1.0-arm64.dmg', 'arm64', 1234, '0.1.0']);
  assert.ok(downloadPath(d, 'Orchestrator-0.1.0-arm64.dmg'));
  assert.equal(downloadPath(d, 'Orchestrator-0.0.9-arm64.dmg'), null, 'an older one is not');
  assert.equal(downloadPath(d, 'latest.json'), null);
  assert.equal(downloadPath(d, '../owner-token'), null);
});

test('latest.json cannot point outside the folder or at another kind of file', () => {
  const d = dataDir();
  fs.writeFileSync(path.join(d, 'owner-token'), 'secret');
  for (const file of ['../owner-token', '/etc/passwd', 'owner-token', 'Orchestrator-0.1.0-arm64.dmg/../../owner-token']) {
    fs.writeFileSync(path.join(d, 'downloads', 'latest.json'), JSON.stringify({ mac: { file } }));
    assert.equal(latestMac(d), null, file);
  }
});

test('the door lets the list and an image through, and nothing beside them', () => {
  assert.equal(doorAllows('/download'), true);
  assert.equal(doorAllows('/download/Orchestrator-0.1.0-arm64.dmg'), true);
  assert.equal(doorAllows('/download/../owner-token'), false);
  assert.equal(doorAllows('/download/a/b'), false);
});

test('Windows too: each zip latest.json names under windows, by its arch; only those names are served', () => {
  const d = dataDir();
  fs.writeFileSync(path.join(d, 'downloads', 'Orchestrator-0.1.0-arm64.dmg'), Buffer.alloc(5));
  fs.writeFileSync(path.join(d, 'downloads', 'orchestrator-desktop-0.1.0-windows-x64.zip'), Buffer.alloc(300));
  fs.writeFileSync(path.join(d, 'downloads', 'orchestrator-desktop-0.1.0-windows-arm64.zip'), Buffer.alloc(200));
  fs.writeFileSync(path.join(d, 'downloads', 'orchestrator-desktop-0.0.9-windows-x64.zip'), Buffer.alloc(10));
  fs.writeFileSync(
    path.join(d, 'downloads', 'latest.json'),
    JSON.stringify({
      mac: { file: 'Orchestrator-0.1.0-arm64.dmg', version: '0.1.0' },
      windows: [
        { file: 'orchestrator-desktop-0.1.0-windows-x64.zip', version: '0.1.0', build: 'abc 2026-12-11T10:00Z' },
        { file: 'orchestrator-desktop-0.1.0-windows-arm64.zip', version: '0.1.0' },
        { file: '../owner-token' },
        { file: 'Orchestrator-0.1.0-arm64.dmg' },
      ],
    }),
  );
  const all = latest(d);
  assert.equal(all.mac?.file, 'Orchestrator-0.1.0-arm64.dmg');
  assert.deepEqual(all.windows.map((w) => [w.file, w.arch, w.bytes]), [['orchestrator-desktop-0.1.0-windows-x64.zip', 'x64', 300], ['orchestrator-desktop-0.1.0-windows-arm64.zip', 'arm64', 200]], 'only zips of the right shape, that are there');
  assert.equal(downloadPath(d, 'orchestrator-desktop-0.1.0-windows-x64.zip')?.kind, 'windows');
  assert.equal(downloadPath(d, 'Orchestrator-0.1.0-arm64.dmg')?.kind, 'mac');
  assert.equal(downloadPath(d, 'orchestrator-desktop-0.0.9-windows-x64.zip'), null, 'an older one is not');
  assert.equal(doorAllows('/download/orchestrator-desktop-0.1.0-windows-x64.zip'), true);
});
