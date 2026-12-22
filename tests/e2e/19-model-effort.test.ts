/**
 * The model and the effort an employee runs on, end to end: chosen when hiring or in the profile, they are what
 * the real launch of the worker on the real host agent carries (`claude --model … --effort …`).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, waitFor, type Harness } from './harness.ts';

let h: Harness;
let alex = '';

const pane = async () => {
  const s = await h.session(alex);
  return s?.tmuxPane && s.status === 'running' ? h.tmux('capture-pane', '-p', '-J', '-S', '-200', '-t', s.tmuxPane) : '';
};
const atPrompt = (label: string) =>
  waitFor(async () => {
    const s = await h.session(alex);
    return s?.status === 'running' && s.inTurn === false ? s : null;
  }, { label, timeout: 40000 });
const restart = async () => {
  await h.api('POST', `/employees/${alex}/stop`, {});
  await waitFor(async () => ((await h.session(alex))?.status !== 'running' ? true : null), { label: 'stopped' });
  await h.api('POST', `/employees/${alex}/start`, {});
  return atPrompt('started again');
};

before(async () => {
  h = await createHarness();
});
after(async () => {
  await h?.cleanup();
});

test('the machine says which effort levels its Claude Code has', async () => {
  const host = (await h.state()).hosts.find((x) => x.id === h.hostId)!;
  assert.deepEqual(host.info!.claudeEffortLevels, ['low', 'medium', 'high', 'xhigh', 'max'], 'read from the help of the Claude Code on that machine');
});

test('someone hired with a model and an effort is started with exactly those', async () => {
  const project = await h.project('Shop', h.makeRepo('shop'));
  const made = await h.employee('Alex', 'backend', { projectId: project.id, model: 'opus', effort: 'high' });
  alex = made.id;
  assert.deepEqual([made.model, made.effort], ['opus', 'high']);
  await h.api('POST', `/employees/${alex}/start`, {});
  const session = await atPrompt('Alex started');
  assert.deepEqual([session.model, session.effort], ['opus', 'high']);
  assert.match(await pane(), /model: opus · effort: high/, 'what the worker itself was started with');
});

test('changed in the profile, the session is started again with them at once; "default" leaves both to Claude Code', async () => {
  // A running session cannot change its model: the office starts it again (the same conversation) with the new one.
  const startedAgain = async (since: string) =>
    waitFor(async () => {
      const s = await h.session(alex);
      return s?.status === 'running' && s.startedAt !== since && s.inTurn === false ? s : null;
    }, { label: 'started again by the office', timeout: 40000 });
  let before = (await h.session(alex))!;
  const patched = await h.api<any>('PATCH', `/employees/${alex}`, { model: null, effort: 'max' });
  assert.deepEqual([patched.model, patched.effort], [null, 'max']);
  let session = await startedAgain(before.startedAt!);
  assert.equal(session.resumed, true);
  assert.deepEqual([session.model, session.effort], [null, 'max']);
  assert.match(await pane(), /model: default · effort: max/);

  before = session;
  await h.api('PATCH', `/employees/${alex}`, { effort: null });
  session = await startedAgain(before.startedAt!);
  assert.doesNotMatch(await pane(), /effort:/, 'neither option is passed');
  // The same values again change nothing, and nothing is started.
  before = session;
  await h.api('PATCH', `/employees/${alex}`, { effort: null, model: null });
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await h.session(alex))!.startedAt, before.startedAt);
});

test('a model or an effort that is not one is refused in words', async () => {
  const effort = await h.apiRaw('PATCH', `/employees/${alex}`, { effort: 'extreme' });
  assert.equal(effort.status, 400);
  assert.match(effort.body.error, /effort is one of: low, medium, high, xhigh, max/);
  // Nothing that could be read as another option of the CLI.
  for (const model of ['--dangerously-skip-permissions', 'opus --permission-mode bypassPermissions', 'a;b']) {
    const r = await h.apiRaw('PATCH', `/employees/${alex}`, { model });
    assert.equal(r.status, 400, model);
    assert.match(r.body.error, /a model is an alias such as "opus" or a model's full name/);
  }
  assert.equal((await h.apiRaw('PATCH', `/employees/${alex}`, { model: 'claude-sonnet-5-5' })).status, 200);
});

test('an exact version: refused in words while the machine\'s Claude Code is too old for it, then started with exactly that — and a short name stays a name', async () => {
  const old = await h.apiRaw('PATCH', `/employees/${alex}`, { model: 'claude-opus-5-6' });
  assert.equal(old.status, 400);
  assert.match(old.body.error, /Opus 5\.6 needs Claude Code 2\.1\.354 or newer, and test-host has 2\.1\.321: run "claude update" there, or choose another model/);
  assert.equal((await h.state()).employees.find((e) => e.id === alex)!.model, 'claude-sonnet-5-5', 'nothing was changed');
  const hire = await h.apiRaw('POST', '/employees', { name: 'Noor', roleKey: 'backend', hostId: h.hostId, model: 'claude-opus-5-6' });
  assert.equal(hire.status, 400);
  assert.match(hire.body.error, /Opus 5\.6 needs Claude Code/);
  // Claude Code updated itself while the agent runs: the machine is asked again, not held to what it said at the start.
  process.env.FAKE_CLAUDE_VERSION = '2.1.354';
  try {
    assert.equal((await h.api<any>('PATCH', `/employees/${alex}`, { model: 'Opus 5.6' })).model, 'claude-opus-5-6', 'its name is taken for it');
    assert.equal((await h.state()).hosts.find((x) => x.id === h.hostId)!.info!.claudeVersion, '2.1.354');
  } finally {
    delete process.env.FAKE_CLAUDE_VERSION;
  }
  assert.equal((await restart()).model, 'claude-opus-5-6');
  assert.match(await pane(), /model: claude-opus-5-6/, 'what the worker itself was started with');
  // Another setting of somebody on an exact version is not a choice of model: nothing is asked or refused.
  assert.equal((await h.apiRaw('PATCH', `/employees/${alex}`, { title: 'Backend' })).status, 200);
  assert.equal((await h.api<any>('PATCH', `/employees/${alex}`, { model: 'opus' })).model, 'opus');
});

test('a turn Claude refuses for the model itself: its people are told which model and what was said, once; the choice stays', async () => {
  await h.api('PATCH', `/employees/${alex}`, { model: 'claude-opus-9-9' });
  await restart();
  const told = async () => (await h.state()).notifications.filter((n: any) => n.employeeId === alex && /cannot work with claude-opus-9-9/.test(n.title));
  for (let i = 0; i < 2; i++) {
    await h.api('POST', `/employees/${alex}/message`, { body: '@@fake: no-model@@' });
    await waitFor(async () => ((await told()).some((n: any) => !n.resolvedAt) ? true : null), { label: 'the owner is told', timeout: 30000 });
    await atPrompt('the turn is over');
  }
  const all = await told();
  assert.equal(all.length, 1);
  assert.match(all[0]!.body, /issue with the selected model.*Choose another model in their Settings/s);
  assert.equal((await h.state()).employees.find((e) => e.id === alex)!.model, 'claude-opus-9-9', 'nobody is moved to another model');
});
