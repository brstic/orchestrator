import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

/**
 * The room kept online after the app closes (electron/room-background.cjs, docs/MY-ROOM-BACKGROUND.md): handed to a
 * process of its own that outlives the app, found again and stopped when the app takes the room back.
 */
const require = createRequire(import.meta.url);
const room = require('../electron/room-background.cjs');

/** A stand-in for personal-host-cli.cjs: reads and deletes what it is given, says so, and stays until stopped. */
function standIn(dir: string): string {
  const cli = path.join(dir, 'personal-host-cli.cjs');
  fs.writeFileSync(
    cli,
    `const fs = require('fs'); const f = process.argv[process.argv.indexOf('--background') + 1];
     const o = JSON.parse(fs.readFileSync(f, 'utf8')); fs.unlinkSync(f);
     console.log('joined ' + o.address + ' token-length ' + o.token.length + ' path ' + process.env.PATH.split(':')[0]);
     process.on('SIGTERM', () => { console.log('stopped'); process.exit(0); }); setInterval(() => {}, 1000);`,
  );
  return cli;
}
const wait = async (ok: () => boolean, ms = 5000) => {
  const until = Date.now() + ms;
  while (!ok() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  return ok();
};

test('kept online: a process of its own, given the office by a file only it reads (then gone), found again, and stopped', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-room-'));
  const cli = standIn(dir);
  assert.equal(room.backgroundRoom(dir), null);
  const pid = room.startBackground({ dir, node: process.execPath, cli, opts: { address: 'https://office.test:4610', token: 'orch_member_secret', fingerprint: 'AB:CD', agentEntry: '/x/agent.mjs' }, env: { ...process.env, PATH: '/tools/bin:/usr/bin' } });
  const log = path.join(dir, 'room-background.log');
  assert.ok(await wait(() => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('joined')), 'it started');
  assert.match(fs.readFileSync(log, 'utf8'), /joined https:\/\/office\.test:4610 token-length 18 path \/tools\/bin/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => /^room-\d/.test(f)), [], 'the file with the token is gone');
  assert.doesNotMatch(require('node:child_process').execSync(`ps -p ${pid} -o command=`, { encoding: 'utf8' }), /orch_member_secret/, 'never on its command line');
  assert.equal(room.backgroundRoom(dir)?.pid, pid);
  assert.equal(room.backgroundRoom(dir)?.address, 'https://office.test:4610');
  // The app takes the room back.
  assert.equal(room.stopBackground(dir), true);
  assert.ok(await wait(() => fs.readFileSync(log, 'utf8').includes('stopped')));
  assert.equal(room.backgroundRoom(dir), null);
  assert.equal(room.stopBackground(dir), false, 'nothing left to stop');
});

test('a pid that is not our room (reused after a restart) is not taken for it, and not stopped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-room-'));
  fs.writeFileSync(path.join(dir, 'room-background.json'), JSON.stringify({ pid: process.pid, address: 'x' }));
  assert.equal(room.backgroundRoom(dir), null);
  assert.equal(room.stopBackground(dir), false);
});

test('the choice on leaving: ask unless the person chose', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-room-'));
  assert.equal(room.roomChoice(dir), 'ask');
  room.setRoomChoice(dir, 'keep');
  assert.equal(room.roomChoice(dir), 'keep');
  room.setRoomChoice(dir, 'stop');
  assert.equal(room.roomChoice(dir), 'stop');
  fs.writeFileSync(path.join(dir, 'room-choice.json'), '{"onLeave":"rm -rf"}');
  assert.equal(room.roomChoice(dir), 'ask');
});

test('the real personal-host-cli in the background: reads its file, deletes it, and says when it was not told where to go', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-room-'));
  const file = path.join(dir, 'room-x.json');
  fs.writeFileSync(file, 'not json', { mode: 0o600 });
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(import.meta.dirname, '../electron/personal-host-cli.cjs'), '--background', file], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^\d{4}-\d\d-\d\dT.* \{"state":"unavailable","reason":"The desktop app did not say which office to join\."/);
  assert.equal(fs.existsSync(file), false);
});
