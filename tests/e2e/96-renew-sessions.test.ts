/**
 * `scripts/renew-sessions.mjs`: everybody's session is closed, the tmux server ends, and those who are needed are
 * started again one at a time — also when a start is lost, and when the script itself was cut off.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHarness, waitFor, type Harness } from './harness.ts';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'renew-sessions.mjs');
let h: Harness;
let tokenFile = '';
const people: Record<string, any> = {};

function renew(record: string, extra: string[] = [], url = h.url): { done: Promise<{ code: number | null; out: string }>; text: () => string; kill: (signal?: NodeJS.Signals) => void } {
  const args = [SCRIPT, '--url', url, '--token-file', tokenFile, '--host-id', h.hostId, '--tmux-socket', h.tmuxSocket, '--record', record, '--up-seconds', '12', '--after-seconds', '0', ...extra];
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return { done: new Promise((r) => child.on('exit', (code) => r({ code, out }))), text: () => out, kill: (signal = 'SIGKILL') => child.kill(signal) };
}
const serverPid = () => h.tmux('display-message', '-p', '#{pid}').trim();
const running = async () => (await h.state()).sessions.filter((s) => s.status === 'running').map((s) => Object.keys(people).find((n) => people[n].id === s.employeeId)).sort();
/** The machine loses what the next `n` starts of this employee say (nothing they report is ever heard). */
function loseStarts(name: string, n: number): () => number {
  const agent = h.agent as any;
  const real = agent.onHook.bind(agent);
  const lost = new Set<string>();
  agent.onHook = async (req: any, res: any) => {
    const launch = String(req.headers['x-orch-launch'] ?? '');
    const s = (await h.state()).sessions.find((x) => x.id === req.headers['x-orch-session']);
    if (s?.employeeId === people[name].id && (lost.has(launch) || lost.size < n)) {
      lost.add(launch);
      res.writeHead(403);
      res.end();
      return;
    }
    return real(req, res);
  };
  return () => lost.size;
}
/** The office, seen through something that answers 502 whenever `broken` says so, and never when `silent` does. */
async function through(broken: (method: string, url: string) => boolean, silent: (method: string, url: string) => boolean = () => false): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    if (broken(req.method!, req.url!)) return void res.writeHead(502).end('bad gateway');
    const mute = silent(req.method!, req.url!);
    const to = http.request(new URL(req.url!, h.url), { method: req.method, headers: req.headers }, (r) => {
      if (mute) return void r.resume();
      res.writeHead(r.statusCode!, r.headers);
      r.pipe(res);
    });
    to.on('error', () => res.destroy());
    req.pipe(to);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as any).port}`, close: () => server.closeAllConnections() ?? server.close() };
}

before(async () => {
  h = await createHarness();
  tokenFile = path.join(h.tmp, 'token');
  fs.writeFileSync(tokenFile, h.token, { mode: 0o600 });
  for (const name of ['Ana', 'Bo', 'Cy', 'Di']) {
    people[name] = await h.api('POST', '/employees', { name, roleKey: 'backend', hostId: h.hostId, workingDir: h.makeRepo(name.toLowerCase()), autonomy: name === 'Di' ? 'auto' : 'standard' });
    await h.api('POST', `/employees/${people[name].id}/start`, {});
  }
  await waitFor(async () => (await running()).length === 4, { label: 'all four at work' });
});
after(async () => {
  await h.cleanup();
});

test('without --go nothing is touched', async () => {
  const pid = serverPid();
  const { code, out } = await renew(path.join(h.tmp, 'dry.json')).done;
  assert.equal(code, 0, out);
  assert.match(out, /Sessions to close: 4/);
  assert.equal(serverPid(), pid);
  assert.equal(fs.existsSync(path.join(h.tmp, 'dry.json')), false);
});

test('while somebody waits for a backup nobody is closed', async () => {
  const pid = serverPid();
  await h.api('POST', `/employees/${people.Di.id}/message`, { body: "Go on. @@fake: bg sleep 600 => wait for tonight's backup@@" });
  await waitFor(async () => !!(await h.session(people.Di.id))?.background?.length, { label: 'Di waits for the backup' });
  const { code, out } = await renew(path.join(h.tmp, 'busy.json'), ['--go', '--first', 'Bo']).done;
  assert.equal(code, 1, out);
  assert.match(out, /in the way: Di \(backup\)/);
  assert.match(out, /nothing was closed/);
  assert.equal(serverPid(), pid);
  assert.deepEqual(await running(), ['Ana', 'Bo', 'Cy', 'Di']);
});

test('one who began a backup while the others were being closed is never cut off, and the others come back', async () => {
  const pid = serverPid();
  const before = (await h.session(people.Di.id))!.startedAt;
  const record = path.join(h.tmp, 'began.json');
  fs.writeFileSync(record, JSON.stringify({ phase: 'closing', startedAt: new Date().toISOString(), oldServer: h.tmux('display-message', '-p', '#{pid} #{start_time}').trim(), without: [], people: [] }));
  const { code, out } = await renew(record, ['--go', '--first', 'Bo', '--busy-rounds', '2']).done;
  assert.equal(code, 0, out);
  assert.match(out, /never closed: Di/);
  assert.match(out, /THE OLD ONE STILL RUNS/);
  assert.equal(serverPid(), pid);
  assert.equal((await h.session(people.Di.id))!.startedAt, before);
  assert.deepEqual(await running(), ['Bo', 'Di']);
  await h.api('POST', `/employees/${people.Di.id}/stop`);
  for (const name of ['Ana', 'Cy', 'Di']) await h.api('POST', `/employees/${people[name].id}/start`, {});
  await waitFor(async () => (await running()).length === 4, { label: 'all four at work again' });
});

test('all are closed, tmux is a new one, a lost start is tried again, and only the needed are started', async () => {
  const pid = serverPid();
  const lost = loseStarts('Bo', 1);
  const { code, out } = await renew(path.join(h.tmp, 'one.json'), ['--go', '--first', 'Cy,Bo']).done;
  assert.equal(code, 0, out);
  assert.notEqual(serverPid(), pid);
  assert.equal(lost(), 1, 'the first start of Bo was really lost');
  assert.match(out, /Bo did not come up in 12 s: closed and started once more/);
  assert.match(out, /up: Cy\n[\s\S]*up: Bo \(second start\)/);
  assert.match(out, /failed twice: nobody/);
  assert.match(out, /not started, had a session: (Ana, Di|Di, Ana)/);
  assert.deepEqual(await running(), ['Bo', 'Cy']);
});

test('one who never comes up does not stop the rest', async () => {
  const lost = loseStarts('Cy', 99);
  const { code, out } = await renew(path.join(h.tmp, 'two.json'), ['--go', '--first', 'Cy,Bo']).done;
  assert.equal(code, 0, out);
  assert.equal(lost(), 2);
  assert.match(out, /failed twice: Cy/);
  assert.match(out, /^\S+ up: Bo$/m);
  delete (h.agent as any).onHook;
});

test('cut off in the middle and run again: it goes on, and nobody is started twice', async () => {
  await h.api('POST', `/employees/${people.Cy.id}/stop`);
  await h.api('POST', `/employees/${people.Cy.id}/start`, {});
  await waitFor(async () => (await running()).length === 2, { label: 'both at work' });
  const record = path.join(h.tmp, 'three.json');
  const first = renew(record, ['--go', '--first', 'Cy,Bo']);
  await waitFor(() => /up: Cy/.test(first.text()), { label: 'the first one up', timeout: 40000 });
  first.kill();
  await first.done;
  const cy = (await h.session(people.Cy.id))!.startedAt;
  const { code, out } = await renew(record, ['--go', '--first', 'Cy,Bo']).done;
  assert.equal(code, 0, out);
  assert.match(out, /going on from "starting"/);
  assert.equal((await h.session(people.Cy.id))!.startedAt, cy, 'Cy was left alone');
  assert.deepEqual(await running(), ['Bo', 'Cy']);
  const again = await renew(record, ['--go', '--first', 'Cy,Bo']).done;
  assert.equal(again.code, 1);
  assert.match(again.out, /finished run/);
});

test('the office does not answer for a moment while people are being closed: it asks again, and all goes on', async () => {
  let stops = 0;
  let missed = 0;
  // The second stop fails, and so do the next three looks at the office.
  const p = await through((method, url) => {
    if (method === 'POST' && url.endsWith('/stop') && ++stops === 2) return !!(missed = 3);
    return method === 'GET' && missed > 0 && missed-- > 0;
  });
  const { code, out } = await renew(path.join(h.tmp, 'four.json'), ['--go', '--first', 'Cy,Bo'], p.url).done;
  p.close();
  assert.equal(code, 0, out);
  assert.match(out, /could not close (Bo|Cy)/);
  assert.match(out, /never closed: nobody/);
  assert.match(out, /failed twice: nobody/);
  assert.deepEqual(await running(), ['Bo', 'Cy']);
});

test('the office is gone for good after some were closed: who is closed is said by name, with the command to go on', async () => {
  let gone = false;
  const p = await through((method, url) => {
    const now = gone;
    if (method === 'POST' && url.endsWith('/stop')) gone = true; // the first one goes through, nothing after it
    return now;
  });
  const record = path.join(h.tmp, 'five.json');
  const { code, out } = await renew(record, ['--go', '--first', 'Cy,Bo', '--retry-seconds', '3'], p.url).done;
  p.close();
  assert.equal(code, 1, out);
  const closed = /CLOSED RIGHT NOW: (\w+)$/m.exec(out)?.[1] ?? '';
  const [left] = await running();
  assert.deepEqual([closed, left].sort(), ['Bo', 'Cy'], out);
  assert.match(out, new RegExp(`go on with: systemd-run .*renew-sessions\\.mjs.*${record}.*--go`));
  assert.match(out, new RegExp(`perhaps closed \\(the office did not confirm it\\): ${left}`));
  // And that command, with the office back, starts them again.
  const again = await renew(record, ['--go', '--first', 'Cy,Bo']).done;
  assert.equal(again.code, 0, again.out);
  assert.deepEqual(await running(), ['Bo', 'Cy']);
});

test('one who cannot be closed is not counted as closed', async () => {
  const cy = (await h.session(people.Cy.id))!.startedAt;
  const p = await through((method, url) => method === 'POST' && url.endsWith(`/${people.Cy.id}/stop`));
  const { code, out } = await renew(path.join(h.tmp, 'six.json'), ['--go', '--first', 'Bo', '--busy-rounds', '2'], p.url).done;
  p.close();
  assert.equal(code, 0, out);
  assert.match(out, /never closed: Cy/);
  assert.equal((await h.session(people.Cy.id))!.startedAt, cy);
  assert.deepEqual(await running(), ['Bo', 'Cy']);
});

test('stopped by a signal while a closing is not answered yet: that one is named as perhaps closed', async () => {
  // The office does the second stop, and its answer never comes.
  let stops = 0;
  const p = await through(() => false, (method, url) => method === 'POST' && url.endsWith('/stop') && ++stops === 2);
  const record = path.join(h.tmp, 'seven.json');
  const run = renew(record, ['--go', '--first', 'Cy,Bo'], p.url);
  await waitFor(async () => (await running()).length === 0, { label: 'both closed' });
  run.kill('SIGTERM');
  const { code, out } = await run.done;
  p.close();
  assert.equal(code, 1, out);
  const sure = /CLOSED RIGHT NOW: (\w+)$/m.exec(out)?.[1] ?? '';
  const unsure = /perhaps closed \(the office did not confirm it\): (\w+)$/m.exec(out)?.[1] ?? '';
  assert.deepEqual([sure, unsure].sort(), ['Bo', 'Cy'], out);
  const again = await renew(record, ['--go', '--first', 'Cy,Bo']).done;
  assert.equal(again.code, 0, again.out);
  assert.deepEqual(await running(), ['Bo', 'Cy']);
});
