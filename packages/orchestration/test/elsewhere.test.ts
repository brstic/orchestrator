/**
 * The office keeps one conversation per folder and moves an employee between them with the work. Neither knows what was
 * done in the other: a reviewer could not recognise an approval they had written two minutes before the switch, and
 * releases waited while it was looked up. So a conversation that is resumed after another one is told, from the
 * office's own records, what its employee did meanwhile (`docs/MEMORY.md`, `elsewhere.ts`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host, LaunchSpec, Project, Task } from '@orchestrator/contracts';
import { renderContext, renderContextChange } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const now = () => new Date().toISOString();

async function office(executionMode: Employee['executionMode'] = 'interactive_cli') {
  const launches: Array<{ sessionId: string; spec: LaunchSpec }> = [];
  let commits: Array<{ sha: string; subject: string; author: string; ts: string }> = [];
  const link: AgentLink = {
    rpc: async (_host, rpc: any) => {
      if (rpc.method === 'git.log') return { commits } as never;
      if (rpc.method !== 'session.create') return { ok: true } as never;
      const { sessionId, spec } = rpc.params as { sessionId: string; spec: LaunchSpec };
      launches.push({ sessionId, spec });
      return {
        sessionId, origin: 'managed', mode: spec.mode, tmuxSession: `orch-${sessionId}`, tmuxPane: '%1', cwd: spec.cwd, repoRoot: null, branch: null, claudeSessionId: spec.claudeSessionId,
        ...(spec.mode === 'codex_managed' ? { codexThreadId: `thread-${sessionId}` } : {}), launchId: spec.launchId, alive: true, capabilities: { terminal: true, hooks: true }, permissionMode: null, model: null, cols: 80, rows: 24, pid: 1, startedAt: now(),
      } as never;
    },
    isOnline: () => true, respondHook: () => true, disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host = { id: 'host-1', name: 'box', status: 'online', info: { runtimes: ['interactive_cli', 'managed_sdk', 'codex_managed'], codexVersion: '9.9.9' }, resources: null, enrolledAt: now(), lastSeenAt: null, revokedAt: null, local: true } as unknown as Host;
  eng.core.put('host', host);
  const shop: Project = await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } });
  const ana = eng.employees.create({ name: 'Ana', roleKey: 'backend', projectId: shop.id, hostId: host.id, workingDir: '/work/ana' });
  const rev = eng.employees.create({ name: 'Rev', roleKey: 'reviewer', projectId: shop.id, hostId: host.id, workingDir: '/work/b', executionMode });
  const hook = (s: AgentSession, payload: Record<string, unknown>) => (eng.hooks as any).process(host.id, { id: `h-${Math.random()}`, sessionId: s.id, launchId: s.launchId, ts: now(), payload: { session_id: s.mode === 'codex_managed' ? s.codexThreadId : s.claudeSessionId, cwd: s.cwd, ...payload } });
  /** At work in this folder: moved there, up, and through its first hook. */
  const workIn = async (cwd: string) => {
    const known = eng.core.sessions.find((s) => s.employeeId === rev.id && s.cwd === cwd);
    const s = await eng.sessions.start(rev.id, { cwd });
    hook(eng.core.sessions.require(s.id), { hook_event_name: 'SessionStart', source: known ? 'resume' : 'startup' });
    return eng.core.sessions.require(s.id);
  };
  const ticket = (title: string, extra: Partial<Task> = {}) => {
    const t = eng.tasks.createTask({ projectId: shop.id, title, kind: 'feature', released: false, reviewBy: 'peer' }, 'owner');
    return eng.core.put('task', { ...eng.core.tasks.require(t.id), assigneeId: ana.id, ...extra } as Task);
  };
  const inReview = (title: string) => ticket(title, { status: 'REVIEW', requiresReview: true, reviewStage: 'peer', reviewerId: rev.id });
  const says = (t: Task, body: string) => eng.talk.add(eng.core.tasks.require(t.id), { from: { kind: 'employee', id: rev.id, name: rev.name }, body, kind: 'note', mentions: [] });
  /** What the conversation of the last launch is given at its start, before its first prompt. */
  const given = () => renderContext(launches.at(-1)!.spec.context!);
  return { eng, host, shop, ana, rev, launches, hook, workIn, ticket, inReview, says, given, setCommits: (c: typeof commits) => (commits = c) };
}

const TOLD = /What you did in another conversation/;

for (const mode of ['interactive_cli', 'managed_sdk', 'codex_managed'] as const) {
  test(`${mode}: moved back to an older conversation, they are told what they said and approved in the other folder, with ticket, time and folder`, async () => {
    const o = await office(mode);
    const b = await o.workIn('/work/b');
    assert.equal(b.mode, mode);
    assert.doesNotMatch(o.given(), TOLD, 'a new conversation has nothing to be told');
    const a = await o.workIn('/work/a');
    assert.notEqual(a.id, b.id);
    const talked = o.ticket('Coupons in the cart');
    const reviewed = o.inReview('Round prices to cents');
    o.says(talked, 'The coupon is taken twice when the cart is reloaded.');
    await o.eng.tasks.submitReview(o.rev, reviewed.key, 'approve', 'Reads well, 19.99 stays 19.99.', undefined, { checked: 'ran the price test on dev, 4 of 4 pass' });
    const back = await o.workIn('/work/b');
    assert.equal(back.id, b.id, 'the older conversation of that folder');
    assert.equal(o.launches.at(-1)!.spec.resume, true);
    const text = o.given();
    assert.match(text, TOLD);
    assert.match(text, /\/work\/a/);
    assert.match(text, new RegExp(`\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC · commented on ${talked.key} "Coupons in the cart": The coupon is taken twice`));
    assert.match(text, new RegExp(`\\d\\d:\\d\\d UTC · approved ${reviewed.key} "Round prices to cents": Reads well, 19\\.99 stays 19\\.99`));
    assert.equal(text.split(`approved ${reviewed.key}`).length, 2, 'a verdict is said once, not again as the comment it leaves on the ticket');
    // Claude Code shows a model only the first 2 KB of what a start gives it when the whole is over its limit.
    assert.ok(text.slice(0, 2000).includes(reviewed.key), 'in front of everything else');
  });
}

test('nothing is added when nothing was done elsewhere, or when it is the same conversation that did it', async () => {
  const o = await office();
  await o.workIn('/work/b');
  await o.workIn('/work/a');
  await o.workIn('/work/b');
  assert.doesNotMatch(o.given(), TOLD, 'they were elsewhere and did nothing');
  o.says(o.ticket('Coupons'), 'Said in this very conversation.');
  await o.eng.sessions.stop(o.rev.id, { reason: 'restart' });
  await o.workIn('/work/b');
  assert.equal(o.launches.at(-1)!.spec.resume, true);
  assert.doesNotMatch(o.given(), TOLD, 'their own conversation, restarted');
  // Said here, then away: only what was done away is told.
  await o.workIn('/work/a');
  const t = o.ticket('Footer');
  o.says(t, 'Said in the other one.');
  await o.workIn('/work/b');
  assert.match(o.given(), /Said in the other one/);
  assert.doesNotMatch(o.given(), /this very conversation/);
});

test('the newest are listed, within a length, and it is said how many were left out', async () => {
  const o = await office();
  await o.workIn('/work/b');
  await o.workIn('/work/a');
  const t = o.ticket('A long one '.repeat(20));
  for (let i = 1; i <= 40; i++) o.says(t, `remark number ${i}. ${'word '.repeat(100)}`);
  await o.workIn('/work/b');
  const item = o.launches.at(-1)!.spec.context!.items[0]!;
  assert.ok(item.text.length <= 1500, String(item.text.length));
  const listed = item.text.split('remark number').length - 1;
  assert.ok(listed >= 3, String(listed));
  assert.match(item.text, /remark number 40\./);
  assert.match(item.text, new RegExp(`${40 - listed} earlier ones? left out`));
});

test('what they may no longer see is not listed: a ticket in a room its member has closed; and a rented employee is told nothing', async () => {
  const o = await office();
  await o.workIn('/work/b');
  await o.workIn('/work/a');
  o.eng.core.put('host', { ...o.host, id: 'host-m', name: 'laptop', memberId: 'm-1', local: false } as unknown as Host);
  const theirs = o.eng.core.put('project', { ...o.shop, id: 'p-theirs', name: 'Theirs', hostId: 'host-m' } as Project);
  const secret = o.eng.core.put('task', { ...o.ticket('The quiet launch'), projectId: theirs.id } as Task);
  const open = o.ticket('Coupons');
  o.says(secret, 'Seen while the room was open.');
  o.says(open, 'Anybody may read this.');
  o.eng.hosts.isClosed = () => true;
  await o.workIn('/work/b');
  assert.match(o.given(), /Anybody may read this/);
  assert.doesNotMatch(o.given(), /quiet launch|Seen while|left out/, 'not listed, and not counted either');
  await o.workIn('/work/a');
  o.says(open, 'Once more.');
  o.eng.rent.isRented = () => true;
  await o.workIn('/work/b');
  assert.doesNotMatch(o.given(), TOLD);
});

test('a commit is told with its sha and subject, and one only looked at is not', async () => {
  const o = await office();
  await o.workIn('/work/b');
  const a = await o.workIn('/work/a');
  const bash = (command: string) => o.hook(a, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command } });
  o.setCommits([{ sha: 'abcdef1234567890', subject: 'Round to cents', author: 'Rev', ts: now() }]);
  bash('git commit -m "Round to cents"');
  await new Promise((r) => setTimeout(r, 20));
  bash('git commit -m "Round to cents"');
  await new Promise((r) => setTimeout(r, 20));
  // Nothing was committed by this one: the newest in the folder is somebody's of yesterday.
  o.setCommits([{ sha: '9999999999', subject: 'An old one', author: 'Bo', ts: new Date(Date.now() - 86_400_000).toISOString() }]);
  bash('git commit -a || true');
  await new Promise((r) => setTimeout(r, 20));
  await o.workIn('/work/b');
  assert.match(o.given(), /UTC · committed abcdef12 "Round to cents"/);
  assert.equal(o.given().split('abcdef12').length, 2, 'once');
  assert.doesNotMatch(o.given(), /An old one/);
});

test('it stays the same for as long as that session runs: no change is said at a later prompt, also after the office was restarted', async () => {
  const o = await office();
  const b = await o.workIn('/work/b');
  await o.workIn('/work/a');
  o.says(o.ticket('Coupons'), 'Said elsewhere.');
  await o.workIn('/work/b');
  const first = o.launches.at(-1)!.spec.context!;
  assert.equal(first.rev, o.eng.context.packFor(o.rev).rev, 'not a fact: the version is that of the facts');
  o.eng.context.add({ layer: 'office', title: 'Deploy', text: 'From main.' }, 'owner');
  const again = new Engine({ store: o.eng.core.store, agents: { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: () => true, disconnect: () => undefined }, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const later = again.context.packFor(o.rev, b.id);
  const change = renderContextChange(first, later)!;
  assert.match(change, /Deploy/);
  assert.doesNotMatch(change, TOLD);
});
