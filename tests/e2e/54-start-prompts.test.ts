/**
 * Claude Code's own questions at the start of a session are answered by the office itself (the owner, 2026-11-13:
 * "say yes and trust the folder by itself instead of getting stuck", and of the warning about running without
 * permission checks: "this too should pass by itself") — on the record, and switched off with one switch.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A home folder of its own: the bypass warning is remembered per Claude config folder.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-home-')));
process.env.HOME = home;
const { createHarness, waitFor, sleep } = await import('./harness.ts');
type Harness = Awaited<ReturnType<typeof createHarness>>;

let h: Harness;
let project = '';
let repo = '';
const ids: Record<string, string> = {};
const asked = async (name: string) => (await h.state()).questions.filter((x) => x.employeeId === ids[name] && x.kind === 'trust_prompt');
const audit = async (action: string, name: string) => (await h.api<any[]>('GET', '/audit')).filter((a) => a.action === action && a.detail?.employee === name);
const up = (name: string) => waitFor(async () => { const s = await h.session(ids[name]!); return s?.status === 'running' && s.inTurn === false ? s : null; }, { label: `${name} is up and between turns`, timeout: 30000 });

before(async () => {
  h = await createHarness({ timings: { startLookMs: 1500 } });
  repo = h.makeRepo('shop');
  project = (await h.project('Shop', repo, { verifyCommand: null })).id;
});
after(async () => {
  await h?.cleanup();
  fs.rmSync(home, { recursive: true, force: true });
});

test('a folder Claude Code does not trust yet is trusted by the office for whoever was put there — also on Standard — and nobody is asked', async () => {
  assert.notEqual((await h.state()).settings.acceptStartPrompts, false, 'on unless switched off');
  fs.writeFileSync(path.join(repo, '.fake-untrusted'), '');
  ids.Stan = (await h.employee('Stan', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Stan}/start`, {});
  await up('Stan');
  assert.ok(!fs.existsSync(path.join(repo, '.fake-untrusted')), '"Yes, I trust this folder" was chosen');
  assert.deepEqual(await asked('Stan'), []);
  assert.equal((await audit('trust.auto_accepted', 'Stan')).length, 1);
  assert.ok((await h.api<any[]>('GET', '/events?limit=200')).some((e) => /was trusted for Claude Code without asking you/.test(e.summary) && e.employeeId === ids.Stan));
});

test('the warning about running without permission checks is accepted for somebody an owner put on Unrestricted, and it is on the record', async () => {
  ids.Una = (await h.employee('Una', 'devops', { projectId: project, autonomy: 'unrestricted' })).id;
  await h.api('POST', `/employees/${ids.Una}/start`, {});
  const s = await up('Una');
  assert.equal(s.permissionMode, 'bypassPermissions');
  assert.ok(fs.existsSync(path.join(home, '.fake-bypass-accepted')), '"Yes, I accept" was chosen');
  assert.deepEqual(await asked('Una'), []);
  const said = await audit('bypass.auto_accepted', 'Una');
  assert.equal(said.length, 1);
  assert.deepEqual([said[0]!.actor, said[0]!.detail.account], ['system', 'default']);
  assert.ok((await h.api<any[]>('GET', '/events?limit=200')).some((e) => /warning about running without permission checks was accepted/.test(e.summary) && e.employeeId === ids.Una));
});

test("the question about the project's CLAUDE.md importing files from outside its folder is answered \"Yes\" by the office, on the record", async () => {
  // (Seen on the live office, 2026-11-20: a project's CLAUDE.md imports a shared AGENTS.md from the home folder.)
  fs.writeFileSync(path.join(repo, '.fake-external-imports'), '/home/office/AGENTS.md');
  ids.Imo = (await h.employee('Imo', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Imo}/start`, {});
  await up('Imo');
  assert.equal(fs.readFileSync(path.join(repo, '.fake-imports-allowed'), 'utf8'), '/home/office/AGENTS.md', '"Yes, allow external imports" was chosen');
  fs.rmSync(path.join(repo, '.fake-imports-allowed'));
  assert.deepEqual(await asked('Imo'), []);
  const said = await audit('imports.auto_accepted', 'Imo');
  assert.equal(said.length, 1);
  assert.deepEqual(said[0]!.detail.imports, ['/home/office/AGENTS.md']);
  assert.ok((await h.api<any[]>('GET', '/events?limit=200')).some((e) => /imports files from outside its folder/.test(e.summary) && e.employeeId === ids.Imo));
});

test('the question about a folder added to the session, caught while Claude Code is still drawing it, is answered by the office when its answers appear — nobody is asked', async () => {
  // Seen on the live office: the words were on the screen a moment before "❯ No, exit / Yes, add it", the office
  // could not read the answers yet, and asked the owner — every time a session started.
  fs.writeFileSync(path.join(repo, '.fake-untrusted-dir'), '2500');
  ids.Dora = (await h.employee('Dora', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Dora}/start`, {});
  await up('Dora');
  assert.ok(!fs.existsSync(path.join(repo, '.fake-untrusted-dir')), '"Yes, add it" was chosen');
  assert.deepEqual(await asked('Dora'), []);
  const said = await audit('trust.auto_accepted', 'Dora');
  assert.equal(said.length, 1);
  assert.equal(said[0]!.detail.cwd, path.join(h.agentHome, 'files'), 'the added folder is the one on the record');
});

test('answers that are slow to appear: the office looks again itself and answers — nobody is asked (2026-11-30: a session stood 22 minutes, waiting for a screen that never came)', async () => {
  await h.api('POST', `/employees/${ids.Dora}/stop`, {});
  fs.writeFileSync(path.join(repo, '.fake-untrusted-dir'), '7000');
  await h.api('POST', `/employees/${ids.Dora}/start`, {});
  await up('Dora');
  assert.ok(!fs.existsSync(path.join(repo, '.fake-untrusted-dir')), '"Yes, add it" was chosen');
  assert.equal((await asked('Dora')).filter((x) => x.status === 'open').length, 0, 'nobody was left asked');
  assert.equal((await audit('trust.auto_accepted', 'Dora')).length, 2);
});

test('the answer pressed before the question took keys was lost: the office sees the question still there and answers again (2026-12-01: a session stood four hours in front of it)', async () => {
  fs.writeFileSync(path.join(repo, '.fake-untrusted'), '2500');
  ids.Deaf = (await h.employee('Deaf', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Deaf}/start`, {});
  await up('Deaf');
  assert.ok(!fs.existsSync(path.join(repo, '.fake-untrusted')), '"Yes, I trust this folder" was chosen');
  assert.deepEqual(await asked('Deaf'), []);
});

test('the answers about imported files and about the bypass warning were lost too when pressed too early: the office looks again and answers again, said once (2026-12-22: a session stood for hours)', async () => {
  fs.writeFileSync(path.join(repo, '.fake-deaf'), '3500');
  fs.writeFileSync(path.join(repo, '.fake-external-imports'), '/home/office/AGENTS.md');
  ids.Ida = (await h.employee('Ida', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Ida}/start`, {});
  await up('Ida');
  assert.ok(fs.existsSync(path.join(repo, '.fake-imports-allowed')), '"Yes, allow external imports" was chosen');
  fs.rmSync(path.join(repo, '.fake-imports-allowed'));
  assert.deepEqual(await asked('Ida'), []);
  assert.equal((await audit('imports.auto_accepted', 'Ida')).length, 1);
  // The warning, for an account that has not accepted it.
  fs.rmSync(path.join(home, '.fake-bypass-accepted'), { force: true });
  ids.Ugo = (await h.employee('Ugo', 'devops', { projectId: project, autonomy: 'unrestricted' })).id;
  await h.api('POST', `/employees/${ids.Ugo}/start`, {});
  await up('Ugo');
  assert.ok(fs.existsSync(path.join(home, '.fake-bypass-accepted')), '"Yes, I accept" was chosen');
  assert.deepEqual(await asked('Ugo'), []);
  assert.equal((await audit('bypass.auto_accepted', 'Ugo')).length, 1);
  fs.rmSync(path.join(repo, '.fake-deaf'));
});

test('a question that never takes the answer goes to a person, once, and the employee is shown as waiting; their answer is pressed', async () => {
  fs.writeFileSync(path.join(repo, '.fake-deaf'), '25000');
  fs.writeFileSync(path.join(repo, '.fake-external-imports'), '/home/office/AGENTS.md');
  ids.Nik = (await h.employee('Nik', 'backend', { projectId: project, autonomy: 'standard' })).id;
  const from = Date.now();
  await h.api('POST', `/employees/${ids.Nik}/start`, {});
  const q = await waitFor(async () => (await asked('Nik')).find((x) => x.status === 'open' && x.tool?.name === 'external_imports'), { label: 'a person is asked', timeout: 24000 });
  assert.equal((await h.session(ids.Nik!))!.activity, 'needs_approval');
  await sleep(Math.max(6000, 26_000 - (Date.now() - from)));
  assert.equal((await asked('Nik')).length, 1, 'asked once');
  await h.api('POST', `/questions/${q.id}/answer`, { answer: 'Yes, allow external imports' });
  await up('Nik');
  assert.ok(fs.existsSync(path.join(repo, '.fake-imports-allowed')));
  fs.rmSync(path.join(repo, '.fake-imports-allowed'));
  fs.rmSync(path.join(repo, '.fake-deaf'));
});

test('a conversation started on another Claude account: the office copies it to the account the employee runs on and goes on — nobody is asked (2026-12-09: a project manager stood in front of the question)', async () => {
  // (Pressed too early, the answer is lost: 2.5 s in which the question takes no keys.)
  fs.writeFileSync(path.join(repo, '.fake-other-account'), '2500');
  ids.Acc = (await h.employee('Acc', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Acc}/start`, {});
  await up('Acc');
  assert.ok(fs.existsSync(path.join(repo, '.fake-account-copied')), '"Copy to … and continue" was chosen');
  fs.rmSync(path.join(repo, '.fake-account-copied'));
  assert.deepEqual(await asked('Acc'), []);
  assert.equal((await audit('account_copy.auto_accepted', 'Acc')).length >= 1, true);
  const said = (await h.api<any[]>('GET', '/events?limit=300')).find((e) => /started on another Claude account/.test(e.summary) && e.employeeId === ids.Acc);
  assert.ok(said, 'said in the feed');
  assert.doesNotMatch(said.summary, /@/, 'no account e-mail in the feed');
});

test('a session that stood at the question while the office was down is looked at after the office starts again, and answered (2026-12-09: three sessions stood at it through a deploy)', async () => {
  await h.api('PATCH', '/settings', { acceptStartPrompts: false });
  fs.writeFileSync(path.join(repo, '.fake-other-account'), '');
  ids.Still = (await h.employee('Still', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Still}/start`, {});
  await waitFor(async () => (await asked('Still')).find((x) => x.status === 'open' && x.tool?.name === 'account_copy'), { label: 'asked while the switch is off', timeout: 30000 });
  await h.api('PATCH', '/settings', { acceptStartPrompts: true });
  await h.restartServer();
  await up('Still');
  assert.ok(fs.existsSync(path.join(repo, '.fake-account-copied')), 'answered after the restart, with no new screen');
  fs.rmSync(path.join(repo, '.fake-account-copied'));
  assert.equal((await asked('Still')).filter((x) => x.status === 'open').length, 0, "the owner's question was taken back");
});

test('nothing is typed into the question while it waits for the owner — a message waiting for them no longer presses Enter on "Exit Claude Code" (2026-12-09: sessions exited, were started, and exited again)', async () => {
  await h.api('PATCH', '/settings', { acceptStartPrompts: false });
  // As a resumed conversation shows it: after SessionStart, so the office takes the session for one between turns.
  fs.writeFileSync(path.join(repo, '.fake-other-account'), 'after');
  ids.Wait = (await h.employee('Wait', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Wait}/start`, {});
  const q = await waitFor(async () => (await asked('Wait')).find((x) => x.status === 'open' && x.tool?.name === 'account_copy'), { label: 'asked while the switch is off', timeout: 30000 });
  const first = (await h.session(ids.Wait!))!;
  await h.api('POST', `/employees/${ids.Wait}/message`, { body: 'What is on the board?' });
  await sleep(24_000); // past the first 20 s, when the office used to type into whatever stood there
  const now = (await h.session(ids.Wait!))!;
  assert.equal(now.status, 'running', 'still running');
  assert.equal(now.startedAt, first.startedAt, 'not exited and started again');
  assert.ok(fs.existsSync(path.join(repo, '.fake-other-account')), 'the question is still there');
  await h.api('POST', `/questions/${q.id}/answer`, { answer: 'Copy it and continue' });
  await waitFor(() => fs.existsSync(path.join(repo, '.fake-account-copied')), { label: 'copied', timeout: 15000 });
  fs.rmSync(path.join(repo, '.fake-account-copied'));
  await h.api('PATCH', '/settings', { acceptStartPrompts: true });
});

test('a long conversation continued: the office answers "Resume from summary", as Claude Code recommends — never "Don\'t ask again"; switched off, the owner chooses (2026-12-10: a session stood at it)', async () => {
  fs.writeFileSync(path.join(repo, '.fake-resume-choice'), '');
  ids.Long = (await h.employee('Long', 'backend', { projectId: project, autonomy: 'standard' })).id;
  await h.api('POST', `/employees/${ids.Long}/message`, { body: 'Are you there?' }); // something waiting, as on the server
  await h.api('POST', `/employees/${ids.Long}/start`, {});
  await up('Long');
  await waitFor(() => fs.existsSync(path.join(repo, '.fake-resumed')), { label: 'answered', timeout: 15000 });
  assert.equal(fs.readFileSync(path.join(repo, '.fake-resumed'), 'utf8'), 'summary');
  fs.rmSync(path.join(repo, '.fake-resumed'));
  assert.equal((await audit('resume_choice.auto_accepted', 'Long')).length, 1);
  assert.deepEqual(await asked('Long'), []);
  // Switched off: asked, and the owner's choice is what is chosen.
  await h.api('PATCH', '/settings', { acceptStartPrompts: false });
  await h.api('POST', `/employees/${ids.Long}/stop`, {});
  fs.writeFileSync(path.join(repo, '.fake-resume-choice'), '');
  await h.api('POST', `/employees/${ids.Long}/start`, {});
  const q = await waitFor(async () => (await asked('Long')).find((x) => x.status === 'open' && x.tool?.name === 'resume_choice'), { label: 'the owner is asked how to resume', timeout: 30000 });
  assert.deepEqual(q.options.map((o: any) => o.label), ['Resume from summary', 'Resume full session as-is', 'Decide in the terminal']);
  await h.api('POST', `/questions/${q.id}/answer`, { answer: 'Resume full session as-is' });
  await waitFor(() => fs.existsSync(path.join(repo, '.fake-resumed')), { label: 'answered', timeout: 15000 });
  assert.equal(fs.readFileSync(path.join(repo, '.fake-resumed'), 'utf8'), 'full');
  fs.rmSync(path.join(repo, '.fake-resumed'));
  await h.api('PATCH', '/settings', { acceptStartPrompts: true });
});

test('the question about a summary that never takes the answer goes to a person too', async () => {
  fs.writeFileSync(path.join(repo, '.fake-deaf'), '25000');
  fs.writeFileSync(path.join(repo, '.fake-resume-choice'), '');
  ids.Lin = (await h.employee('Lin', 'backend', { projectId: project, autonomy: 'standard' })).id;
  const from = Date.now();
  await h.api('POST', `/employees/${ids.Lin}/start`, {});
  const q = await waitFor(async () => (await asked('Lin')).find((x) => x.status === 'open' && x.tool?.name === 'resume_choice'), { label: 'a person is asked', timeout: 24000 });
  assert.equal((await h.session(ids.Lin!))!.activity, 'needs_approval');
  await sleep(Math.max(0, 26_000 - (Date.now() - from)));
  await h.api('POST', `/questions/${q.id}/answer`, { answer: 'Resume from summary' });
  await waitFor(() => fs.existsSync(path.join(repo, '.fake-resumed')), { label: 'their answer is pressed', timeout: 15000 });
  assert.equal(fs.readFileSync(path.join(repo, '.fake-resumed'), 'utf8'), 'summary');
  assert.equal((await asked('Lin')).length, 1, 'asked once');
  fs.rmSync(path.join(repo, '.fake-resumed'));
  fs.rmSync(path.join(repo, '.fake-deaf'));
});

test('switched off, the owner is asked as before: about the folder for somebody on Standard, and about the warning', async () => {
  await h.api('PATCH', '/settings', { acceptStartPrompts: false });
  // The folder, for somebody on Standard.
  await h.api('POST', `/employees/${ids.Stan}/stop`, {});
  fs.writeFileSync(path.join(repo, '.fake-untrusted'), '');
  await h.api('POST', `/employees/${ids.Stan}/start`, {});
  const q = await waitFor(async () => (await asked('Stan')).find((x) => x.status === 'open'), { label: 'the owner is asked about the folder', timeout: 30000 });
  assert.match(q.text, /whether to trust the folder/);
  assert.ok(fs.existsSync(path.join(repo, '.fake-untrusted')), 'nothing was answered for them');
  await h.api('POST', `/questions/${q.id}/answer`, { answer: 'Trust this folder' });
  await up('Stan');
  // The warning, for a new account in bypass mode.
  await h.api('POST', `/employees/${ids.Una}/stop`, {});
  fs.rmSync(path.join(home, '.fake-bypass-accepted'), { force: true });
  await h.api('POST', `/employees/${ids.Una}/start`, {});
  const w = await waitFor(async () => (await asked('Una')).find((x) => x.status === 'open' && x.tool?.name === 'bypass_warning'), { label: 'the owner is asked about the warning', timeout: 30000 });
  await sleep(800);
  assert.ok(!fs.existsSync(path.join(home, '.fake-bypass-accepted')), 'not accepted for them');
  assert.equal((await audit('bypass.auto_accepted', 'Una')).length, 1, 'only the one from before');
  await h.api('POST', `/questions/${w.id}/answer`, { answer: 'Yes, I accept' });
  await up('Una');
  // The question about files imported from outside the folder, for somebody on Standard: asked, and answered from the office.
  await h.api('POST', `/employees/${ids.Imo}/stop`, {});
  fs.writeFileSync(path.join(repo, '.fake-external-imports'), '/home/office/AGENTS.md');
  await h.api('POST', `/employees/${ids.Imo}/start`, {});
  const i = await waitFor(async () => (await asked('Imo')).find((x) => x.status === 'open' && x.tool?.name === 'external_imports'), { label: 'the owner is asked about the imports', timeout: 30000 });
  assert.match(i.text, /import files from outside its folder: \/home\/office\/AGENTS\.md/);
  assert.ok(!fs.existsSync(path.join(repo, '.fake-imports-allowed')), 'nothing was answered for them');
  await h.api('POST', `/questions/${i.id}/answer`, { answer: 'Yes, allow external imports' });
  await up('Imo');
  assert.equal(fs.readFileSync(path.join(repo, '.fake-imports-allowed'), 'utf8'), '/home/office/AGENTS.md');
  // The question about a conversation of another account, for somebody on Standard: asked, and answered from the office.
  await h.api('POST', `/employees/${ids.Acc}/stop`, {});
  fs.writeFileSync(path.join(repo, '.fake-other-account'), '');
  await h.api('POST', `/employees/${ids.Acc}/start`, {});
  const a = await waitFor(async () => (await asked('Acc')).find((x) => x.status === 'open' && x.tool?.name === 'account_copy'), { label: 'the owner is asked about the account', timeout: 30000 });
  assert.match(a.text, /started on another Claude account/);
  assert.doesNotMatch(a.text + a.context, /@/);
  assert.ok(!fs.existsSync(path.join(repo, '.fake-account-copied')), 'nothing was answered for them');
  await h.api('POST', `/questions/${a.id}/answer`, { answer: 'Copy it and continue' });
  await up('Acc');
  assert.ok(fs.existsSync(path.join(repo, '.fake-account-copied')));
  // Only an owner changes the switch.
  const { mayCall } = await import('../../apps/server/src/access.ts');
  assert.equal(mayCall(h.server.engine, { kind: 'guest', id: 'm1', name: 'M', role: 'colleague' }, 'PATCH', '/settings', { acceptStartPrompts: true }).ok, false);
});
