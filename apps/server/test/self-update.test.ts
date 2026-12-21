import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

/**
 * Put live's swap (scripts/self-update.sh, docs/plans/BUILDERS.md phase 5): a new version beside the running one,
 * swapped in, the office restarted — and the old one put back when the new one does not answer. The restart is faked
 * (a command that writes down that it ran); "answers" is a small web server here.
 */
const script = path.resolve(import.meta.dirname, '../../../scripts/self-update.sh');

function office(): { dir: string; status: string; restarts: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'self-update-'));
  fs.mkdirSync(path.join(dir, 'app/apps/server/dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app/apps/server/dist/orchestrator-server.mjs'), '// old');
  fs.writeFileSync(path.join(dir, 'app/VERSION'), '2026.1216.1000\n');
  return { dir, status: path.join(dir, 'status/release.json'), restarts: path.join(dir, 'restarts') };
}
function pkg(dir: string, version: string, withOffice = true): string {
  const stage = path.join(dir, `stage-${version}`, `orchestrator-${version}`);
  fs.mkdirSync(path.join(stage, 'apps/server/dist'), { recursive: true });
  if (withOffice) fs.writeFileSync(path.join(stage, 'apps/server/dist/orchestrator-server.mjs'), `// ${version}`);
  fs.writeFileSync(path.join(stage, 'VERSION'), `${version}\n`);
  const out = path.join(dir, `orchestrator-${version}.tar.gz`);
  execFileSync('tar', ['czf', out, '-C', path.dirname(stage), path.basename(stage)]);
  return out;
}
// (Not spawnSync: the web server that answers is in this process, and must go on answering meanwhile.)
function swap(o: ReturnType<typeof office>, tarball: string, url: string, wait = 6): Promise<{ status: number | null; stderr: string }> {
  const child = spawn('sh', [script, 'swap', tarball, 'abc1234 2026-12-16T23:00Z'], {
    env: { ...process.env, ORCH_SELF_DIR: o.dir, ORCH_SELF_STATUS: o.status, ORCH_SELF_URL: url, ORCH_SELF_WAIT: String(wait), ORCH_SELF_RESTART: `echo restarted >> ${o.restarts}` },
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  return new Promise((resolve) => child.on('close', (status) => resolve({ status, stderr })));
}
const read = (f: string) => fs.readFileSync(f, 'utf8');

test('a version that answers is live: swapped in, the office restarted once, the old one kept beside it', async () => {
  const server = http.createServer((_q, r) => r.end('ok')).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as any).port}/`;
  const o = office();
  const r = await swap(o, pkg(o.dir, '2026.1216.2300'), url);
  server.close();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(o.dir, 'app/apps/server/dist/orchestrator-server.mjs')), '// 2026.1216.2300');
  assert.equal(read(path.join(o.dir, 'app/BUILD')).trim(), 'abc1234 2026-12-16T23:00Z');
  assert.equal(read(path.join(o.dir, 'app.old/apps/server/dist/orchestrator-server.mjs')), '// old');
  assert.equal(read(o.restarts).trim().split('\n').length, 1);
  const s = JSON.parse(read(o.status));
  assert.deepEqual([s.phase, s.version, s.build, !!s.endedAt], ['live', '2026.1216.2300', 'abc1234 2026-12-16T23:00Z', true]);
});

test('a version that does not answer is taken back: the old one runs again, and the status says so', async () => {
  const o = office();
  const r = await swap(o, pkg(o.dir, '2026.1216.2301'), 'http://127.0.0.1:9/', 4);
  assert.equal(r.status, 1);
  assert.equal(read(path.join(o.dir, 'app/apps/server/dist/orchestrator-server.mjs')), '// old', 'the old version is back');
  assert.ok(!fs.existsSync(path.join(o.dir, 'app.bad')));
  assert.equal(read(o.restarts).trim().split('\n').length, 2, 'restarted with the new, then with the old');
  const s = JSON.parse(read(o.status));
  assert.equal(s.phase, 'rolled-back');
  assert.match(s.step, /did not answer/);
});

test('a package with no office in it is refused before anything is swapped', async () => {
  const o = office();
  const r = await swap(o, pkg(o.dir, '2026.1216.2302', false), 'http://127.0.0.1:9/');
  assert.equal(r.status, 1);
  assert.equal(read(path.join(o.dir, 'app/apps/server/dist/orchestrator-server.mjs')), '// old');
  assert.ok(!fs.existsSync(o.restarts), 'nothing restarted');
  assert.equal(JSON.parse(read(o.status)).phase, 'failed');
});

test('after the swap (which works in the install folder) the Windows offer still runs from the repository', () => {
  // 2026-12-21, 2026.1221.826: `swap` does `cd "$DIR"`, and the offer that followed it looked for
  // scripts/offer-windows.mjs in the install folder ("Cannot find module"), so nothing was offered. The release goes
  // back to the repository before it — its scripts are not in the installed program.
  const text = read(script);
  const release = text.slice(text.indexOf('swap "$OUT/orchestrator-$VERSION.tar.gz" "$BUILD"'));
  const offer = release.indexOf('node scripts/offer-windows.mjs --from');
  assert.ok(offer > 0);
  assert.match(release.slice(0, offer), /\n\s*cd "\$REPO"/, 'back in the repository before the offer');
});
