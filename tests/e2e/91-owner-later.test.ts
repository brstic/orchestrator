/**
 * Not decided in 15 minutes (docs/HELD-REQUESTS.md): with a real server, a real host agent and a scripted worker in
 * tmux. The held call is refused by the machine with the office's words, the session goes on, the request stays; a
 * late yes lets the same call run once. (`swaks` is not installed here: nothing is sent.)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-home-')));
process.env.HOME = home;
const { createHarness, waitFor } = await import('./harness.ts');
let h: Awaited<ReturnType<typeof createHarness>>;
let una = '';

before(async () => {
  h = await createHarness({ approvalWaitSeconds: 60, timings: { ownerWaitMs: 1500 } });
  const p = await h.api<any>('POST', '/projects', { name: 'Goes on', repoPath: h.makeRepo('later'), policy: { autoAssign: false } });
  una = (await h.api<any>('POST', '/employees', { name: 'Una', roleKey: 'backend', projectId: p.id, hostId: h.hostId, autonomy: 'unrestricted' })).id;
  await h.api('POST', `/employees/${una}/start`, {});
});
after(async () => {
  await h?.cleanup();
  fs.rmSync(home, { recursive: true, force: true });
});

const say = async (script: string) => {
  await waitFor(async () => (await h.session(una))?.inTurn === false, { label: 'between turns', timeout: 30000 });
  await h.api('POST', `/employees/${una}/message`, { body: `Go on. @@fake: ${script}@@` });
};
const requests = async () => (await h.state()).questions.filter((q: any) => q.employeeId === una && q.ownerOnly);

test('the session goes on without the answer; a late yes runs the same call once; the next one is asked about again', async () => {
  const call = 'bash swaks --to someone@example.invalid --server 127.0.0.1:9 2>/dev/null || echo ran >> ran.txt';
  const cwd = (await h.session(una))!.cwd;
  const [file, went] = [path.join(cwd, 'ran.txt'), path.join(cwd, 'went.txt')];
  const wentOn = (n: number) => waitFor(async () => fs.existsSync(went) && fs.readFileSync(went, 'utf8').split('\n').length === n + 1, { label: `went on ${n}`, timeout: 30000 });
  await say(`${call}; bash echo on >> went.txt`);
  await wentOn(1);
  assert.ok(!fs.existsSync(file), 'it was not run');
  const [q] = await requests();
  assert.equal(q.status, 'open');
  assert.ok(q.goneOn);
  assert.notEqual((await h.session(una))!.activity, 'needs_approval');

  await h.api('POST', `/questions/${q.id}/answer`, { decision: 'allow' });
  await say(`${call}; bash echo on >> went.txt`);
  await wentOn(2);
  assert.equal(fs.readFileSync(file, 'utf8'), 'ran\n');

  await say(`${call}; bash echo on >> went.txt`);
  await wentOn(3);
  assert.equal(fs.readFileSync(file, 'utf8'), 'ran\n', 'once');
  assert.equal((await requests()).length, 2);
});
