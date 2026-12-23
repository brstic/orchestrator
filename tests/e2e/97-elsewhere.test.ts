/**
 * Two conversations of one employee (`docs/MEMORY.md`): work moves them to another folder's conversation and back, and
 * the older one is told, before its first prompt, what they did in the other. The real office, agent, tmux, hooks and
 * office tools; the stand-ins for Claude Code, the Agent SDK and Codex write down what the hooks put in front of them.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAKE_AGENT_SDK, createHarness, waitFor, type Harness } from './harness.ts';

let h: Harness;
let box: Awaited<ReturnType<Harness['addHost']>>;

before(async () => {
  h = await createHarness();
  box = await h.addHost('sdk-box', { sdkPath: FAKE_AGENT_SDK, codexBin: fileURLToPath(new URL('../fixtures/fake-codex.mjs', import.meta.url)) });
});
after(async () => h?.cleanup());

const repoOn = (name: string) => {
  const dir = path.join(box.root, name);
  fs.mkdirSync(dir, { recursive: true });
  h.git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`);
  h.git(dir, 'add', '-A');
  h.git(dir, 'commit', '-q', '-m', 'init');
  return dir;
};

for (const [mode, name] of [['interactive_cli', 'Rea'], ['managed_sdk', 'Sol']] as const) {
  test(`${mode}: a comment, a verdict and a commit from the other folder are in front of the older conversation at its first prompt`, async () => {
    const a = repoOn(`${name}-a`);
    const b = repoOn(`${name}-b`);
    const project = await h.project(`Shop ${name}`, repoOn(`${name}-shop`), { hostId: box.hostId });
    const author = await h.employee(`Ana ${name}`, 'backend', { hostId: box.hostId, projectId: project.id, autonomy: 'auto' });
    // (Appointed, and busy with something long: the review stays free for whoever does it, and moves nobody.)
    const noor = await h.employee(`Noor ${name}`, 'reviewer', { hostId: box.hostId, projectId: project.id, autonomy: 'auto' });
    const who = await h.employee(name, 'reviewer', { hostId: box.hostId, workingDir: b, executionMode: mode, autonomy: 'auto' });
    const at = async (cwd: string) => {
      await h.api('POST', `/employees/${who.id}/start`, { cwd });
      await waitFor(async () => {
        const s = await h.session(who.id);
        return s?.status === 'running' && s.cwd === fs.realpathSync(cwd) && s.inTurn === false ? s : null;
      }, { label: `at work in ${cwd}`, timeout: 30_000 });
      return (await h.session(who.id))!;
    };
    const tell = async (body: string, done: string) => {
      await h.api('POST', `/employees/${who.id}/message`, { body: `${body}; say ${done}@@` });
      await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${who.id}&limit=300`)).find((e) => e.type === 'agent.turn_finished' && String(e.data.lastMessage).includes(done)), { label: done, timeout: 40_000 });
    };

    const long = await h.task({ projectId: project.id, title: 'A long test run', assigneeId: noor.id, description: `@@fake: progress running; ${Array(200).fill('sleep 1500').join('; ')}@@` });
    await waitFor(async () => ((await h.getTask(long.id)).status === 'IN_PROGRESS' ? true : null), { label: 'Noor busy', timeout: 40_000 });
    const first = await at(b);
    await tell('Hello @@fake: ctx first.txt', 'in-b-1');
    assert.doesNotMatch(fs.readFileSync(path.join(b, 'first.txt'), 'utf8'), /in another conversation/);

    const talked = await h.task({ projectId: project.id, title: 'Coupons in the cart', released: false });
    const reviewed = await h.task({ projectId: project.id, title: 'Change the footer', assigneeId: author.id, requiresReview: true, reviewBy: 'peer', reviewerId: noor.id, description: '@@fake: write footer.txt new; commit footer; complete footer changed@@' });
    await waitFor(async () => ((await h.getTask(reviewed.id)).status === 'REVIEW' ? true : null), { label: 'waiting for review', timeout: 60_000 });
    await at(a);
    await tell(`Look @@fake: mcp comment_on_task ${JSON.stringify({ task: talked.key, body: 'The coupon is taken twice on reload.' })}; mcp submit_review ${JSON.stringify({ task: reviewed.key, verdict: 'approve', comments: 'Reads well.', checked: 'read the diff and opened the page on dev' })}; result verdict.txt; write note.txt hi; commit Note for the shop`, 'in-a-2');
    assert.doesNotMatch(fs.readFileSync(path.join(a, 'verdict.txt'), 'utf8'), /^ERROR/);

    const back = await at(b);
    assert.equal(back.id, first.id, 'the older conversation');
    await tell('Did you approve it? @@fake: ctx back.txt', 'in-b-3');
    const seen = fs.readFileSync(path.join(b, 'back.txt'), 'utf8');
    assert.match(seen, /## What you did in another conversation/);
    assert.ok(seen.includes(`In ${fs.realpathSync(a)}:`), seen);
    assert.match(seen, new RegExp(`UTC · commented on ${talked.key} "Coupons in the cart": The coupon is taken twice on reload\\.`));
    assert.match(seen, new RegExp(`UTC · approved ${reviewed.key} "Change the footer": Reads well\\.`));
    assert.match(seen, /UTC · committed [0-9a-f]{8} "Note for the shop"/);
  });
}

test('codex_managed: the same, in front of the first prompt of the older thread', async () => {
  const a = repoOn('cod-a');
  const b = repoOn('cod-b');
  const project = await h.project('Shop Cod', repoOn('cod-shop'), { hostId: box.hostId });
  const who = await h.employee('Cod', 'reviewer', { hostId: box.hostId, workingDir: b, executionMode: 'codex_managed' });
  const at = async (cwd: string) => {
    await h.api('POST', `/employees/${who.id}/start`, { cwd });
    return waitFor(async () => {
      const s = await h.session(who.id);
      return s?.status === 'running' && s.cwd === fs.realpathSync(cwd) && s.inTurn === false && s.codexThreadId ? s : null;
    }, { label: `at work in ${cwd}`, timeout: 30_000 });
  };
  /** What they end the turn of this message with. */
  const tell = async (body: string): Promise<string> => {
    const seen = new Set((await h.api<any[]>('GET', `/events?employeeId=${who.id}&limit=300`)).map((e) => e.id));
    await h.api('POST', `/employees/${who.id}/message`, { body });
    const end = await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${who.id}&limit=300`)).find((e) => !seen.has(e.id) && e.type === 'agent.turn_finished'), { label: body, timeout: 40_000 });
    return String(end.data.lastMessage);
  };
  const first = await at(b);
  assert.doesNotMatch(await tell('Please say what you were given.'), /in another conversation/);
  const talked = await h.task({ projectId: project.id, title: 'Coupons in the cart', released: false });
  await at(a);
  await tell(`office tool: comment_on_task ${JSON.stringify({ task: talked.key, body: 'The coupon is taken twice on reload.' })}`);
  assert.match(await tell('Now use the workspace'), /workspace ok/);
  const back = await at(b);
  assert.equal(back.id, first.id);
  const seen = await tell('Please say what you were given.');
  assert.match(seen, /## What you did in another conversation/);
  assert.match(seen, new RegExp(`UTC · commented on ${talked.key} "Coupons in the cart": The coupon is taken twice on reload\\.`));
});
