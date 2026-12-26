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

test('a connector\'s tool that sends is held the same way, and a late yes lets it run once; one that looks is not held', async () => {
  const cwd = (await h.session(una))!.cwd;
  const [ran, went] = [path.join(cwd, 'tools.txt'), path.join(cwd, 'went3.txt')];
  const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n') : []);
  const script = 'tool mcp__mail__search_threads {"q":"x"}; tool mcp__mail__send_message {"to":["someone@example.invalid"],"body":"Hello"}; bash echo on >> went3.txt';
  const round = async (n: number) => {
    await say(script);
    await waitFor(() => lines(went).length === n, { label: `went on ${n}`, timeout: 30000 });
  };
  await round(1);
  assert.deepEqual(lines(ran), ['mcp__mail__search_threads'], 'looked, did not send');
  const q = (await requests()).find((x: any) => x.tool?.name === 'mcp__mail__send_message')!;
  assert.match(JSON.stringify(q), /someone@example\.invalid/, 'the owner sees whom it goes to');
  await h.api('POST', `/questions/${q.id}/answer`, { decision: 'allow' });
  await round(2);
  assert.equal(lines(ran).filter((x) => x === 'mcp__mail__send_message').length, 1);
  await round(3);
  assert.equal(lines(ran).filter((x) => x === 'mcp__mail__send_message').length, 1, 'once');
});

test('a draft sent by its id: a late yes does not hold, and the owner is told what is not shown', async () => {
  const cwd = (await h.session(una))!.cwd;
  const went = path.join(cwd, 'went4.txt');
  const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n') : []);
  await say('tool mcp__mail__send_draft {"draftId":"d1"}; bash echo on >> went4.txt');
  const q = await waitFor(async () => (await requests()).find((x: any) => x.tool?.name === 'mcp__mail__send_draft'), { label: 'asked', timeout: 30000 });
  assert.match(q!.context, /sends a draft: what is in the draft/);
  await new Promise((r) => setTimeout(r, 4000));
  // (Longer than a call that may be decided later waits here: this one is still held, not let go.)
  assert.equal((await requests()).find((x: any) => x.id === q!.id)!.goneOn ?? null, null);
  assert.equal(lines(went).length, 0);
  await h.api('POST', `/questions/${q!.id}/answer`, { decision: 'deny' });
  await waitFor(() => lines(went).length === 1, { label: 'went on', timeout: 30000 });
  assert.ok(!lines(path.join(cwd, 'tools.txt')).includes('mcp__mail__send_draft'));
});

test('a file the call names changed after it was asked: the machine sees it, the owner is shown it, and the yes does not hold', async () => {
  const cwd = (await h.session(una))!.cwd;
  const [mail, sent, went] = ['mail.txt', 'sent.txt', 'went2.txt'].map((f) => path.join(cwd, f)) as [string, string, string];
  fs.writeFileSync(mail, 'Welcome');
  const call = 'bash swaks --to someone@example.invalid --server 127.0.0.1:9 --body @mail.txt 2>/dev/null || echo ran >> sent.txt';
  const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').length : 0);
  const round = async (n: number) => {
    await say(`${call}; bash echo on >> went2.txt`);
    await waitFor(() => lines(went) === n, { label: `went on ${n}`, timeout: 30000 });
  };
  const about = async () => (await requests()).filter((q: any) => q.text.includes('mail.txt'));
  await round(1);
  const [q] = await about();
  assert.deepEqual(q.files!.files.filter((f: any) => f.sha).map((f: any) => f.path), [mail]);
  fs.writeFileSync(mail, 'Something else');
  await waitFor(async () => (await about())[0].filesChanged?.includes('mail.txt'), { label: 'shown to the owner', timeout: 15000 });
  await h.api('POST', `/questions/${q.id}/answer`, { decision: 'allow' });
  await round(2);
  assert.equal(lines(sent), 0, 'not run with the other text');
  const next = (await about()).find((x: any) => x.status === 'open');
  assert.match(next!.why, /mail\.txt changed after it was asked/);
  // Both sides are told, once, that what was allowed was not run.
  const told = async () => {
    const s = await h.state();
    return [s.notifications.filter((n: any) => n.questionId === q.id && /^NOT run: /.test(n.title)).length, s.messages.filter((m: any) => m.toEmployeeId === una && /was NOT run then: mail\.txt changed/.test(m.body)).length];
  };
  assert.deepEqual(await told(), [1, 1]);
  // Allowed as it is now, and left alone: it runs.
  await h.api('POST', `/questions/${next!.id}/answer`, { decision: 'allow' });
  await round(3);
  assert.equal(lines(sent), 1);
});

test('a script that sends is held as the command itself is: the owner is shown the line, and a changed script is not run', async () => {
  const cwd = (await h.session(una))!.cwd;
  const [send, ran, went] = ['offer.sh', 'offers.txt', 'went5.txt'].map((f) => path.join(cwd, f)) as [string, string, string];
  // (It only writes to a file here; `swaks` stands in a branch that is not taken.)
  const script = (n: number) => `#!/bin/bash\n# the offer\nif [ -n "$REALLY" ]; then\n  swaks --to someone@example.invalid --body ${n}\nfi\necho ${n} >> offers.txt\n`;
  fs.writeFileSync(send, script(1));
  fs.writeFileSync(path.join(cwd, 'outer.sh'), 'bash offer.sh\n');
  const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n') : []);
  const about = async () => (await requests()).filter((q: any) => q.text.includes('outer.sh'));
  const wentOn = (n: number) => waitFor(() => lines(went).length === n, { label: `went on ${n}`, timeout: 30000 });

  // Allowed at once, but written anew while the owner looked at it.
  await say('bash bash outer.sh; bash echo on >> went5.txt');
  const q = await waitFor(async () => (await about())[0], { label: 'asked', timeout: 30000 });
  assert.match(q.why, /sends email/);
  assert.match(q.context, /offer\.sh, line 4:\nswaks --to someone@example\.invalid --body 1/);
  fs.writeFileSync(send, script(2));
  await h.api('POST', `/questions/${q.id}/answer`, { decision: 'allow' });
  await wentOn(1);
  assert.deepEqual(lines(ran), [], 'not run: it is not what the owner was shown');

  // Asked anew as it is now, allowed late, left alone: it runs, once.
  await say('bash bash outer.sh; bash echo on >> went5.txt');
  await wentOn(2);
  const next = (await about()).find((x: any) => x.status === 'open')!;
  assert.match(next.context, /--body 2/);
  assert.ok(next.files!.files.some((f: any) => f.path === send), 'the script inside the script is marked');
  await h.api('POST', `/questions/${next.id}/answer`, { decision: 'allow' });
  await say('bash bash outer.sh; bash echo on >> went5.txt');
  await wentOn(3);
  assert.deepEqual(lines(ran), ['2']);
  // Looking at it is nobody's to decide.
  const before = (await requests()).length;
  await say('bash cat offer.sh > copy.txt; bash echo on >> went5.txt');
  await wentOn(4);
  assert.equal((await requests()).length, before);
});
