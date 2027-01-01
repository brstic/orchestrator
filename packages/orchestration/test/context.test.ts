import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ContextGiven, ContextPack, Host } from '@orchffice/contracts';
import { CONTEXT_HARD_CAP_CHARS, CONTEXT_PART_CHARS, nextContextPart, renderContext, renderContextChange } from '@orchffice/contracts';
import { Store } from '@orchffice/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * The central context (`docs/CONTEXT.md`), the office's side: which facts an employee holds, in what order, within the
 * cap; what a change says; proposals; what the office notices. No machine, no model.
 */
const sent: Array<{ method: string; params: any }> = [];
const link: AgentLink = { rpc: async (_h, rpc) => (sent.push(rpc as never), { ok: true } as never), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
const now = () => new Date().toISOString();
const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: now(), lastSeenAt: null, revokedAt: null, local: true };

function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 1 } }, { send: () => undefined });
  eng.core.put('host', host);
  const shop = eng.core.put('project', { id: 'p-shop', name: 'Shop', description: '', goals: '', requirements: '', docs: '', hostId: host.id, repoPath: '/work/shop', baseBranch: 'main', integrationBranch: 'main', workspace: 'single', ownerEmployeeId: null, verifyCommand: null, verifyTimeoutSec: 0, extraRepos: [], dependsOn: [], color: '#fff', status: 'active', policy: { allow: [], deny: [], highRiskPatterns: [], autoAssign: false, requireReview: false, autoMerge: true }, milestones: [], deliveredAt: null, createdAt: now() } as never) as { id: string };
  const kira = eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: host.id, workingDir: '/work/kira', projectId: shop.id });
  const lea = eng.employees.create({ name: 'Lea', roleKey: 'frontend', hostId: host.id, workingDir: '/work/lea' });
  return { eng, shop, kira, lea };
}

test('a pack: one\'s own notes first, then the role, the project and the office — what applies to this employee only, and nothing on demand', () => {
  const { eng, shop, kira, lea } = office();
  const c = eng.context;
  c.add({ layer: 'self', scope: kira.id, title: 'Doing', text: 'The cart.' }, 'owner');
  c.add({ layer: 'role', scope: 'backend', title: 'Backend', text: 'Migrations go through review.' }, 'owner');
  c.add({ layer: 'project', scope: shop.id, title: 'Stack', text: 'Next.js.' }, 'owner');
  c.add({ layer: 'office', title: 'Deploy', text: 'From main.' }, 'owner');
  c.add({ layer: 'office', title: 'Archive', text: 'Old stuff.', always: false }, 'owner');
  const pack = c.packFor(kira);
  assert.deepEqual(pack.items.map((i) => i.title), ['Doing', 'Backend', 'Stack', 'Deploy', 'The team you can reach', 'Projects']);
  assert.equal(pack.onDemand, 1);
  assert.match(renderContext(pack), /## Project Shop[^\n]*\n- \*\*Stack\*\* — Next\.js\.\n\n## The office\n- \*\*Deploy\*\* — From main\.\n- \*\*The team you can reach\*\* — Lea \(Frontend[^\n]*\n- \*\*Projects\*\* — Shop/);
  assert.deepEqual(c.packFor(lea).items.map((i) => i.title), ['Deploy', 'The team you can reach', 'Projects'], "another's project, role and notes are not theirs");
  // The version follows the content.
  const rev = pack.rev;
  assert.equal(c.packFor(kira).rev, rev);
  c.update(c.list().find((f) => f.title === 'Deploy')!.id, { text: 'From main, by script.' }, 'owner');
  assert.notEqual(c.packFor(kira).rev, rev);
});

test('after a compaction: the task in hand and the goal come with the pack — sent to the machine when they change, never as a change of the facts', async () => {
  const { eng, shop, kira } = office();
  assert.equal(eng.context.packFor(kira).inHand ?? null, null, 'nothing in hand, nothing said');
  const rev = eng.context.packFor(kira).rev;
  const task = eng.tasks.createTask({ projectId: shop.id, title: 'Cart total', description: 'The total ignores the coupon.', acceptance: 'A coupon of 10% takes 10% off.', released: false }, 'owner');
  eng.core.put('task', { ...eng.core.tasks.require(task.id), status: 'IN_PROGRESS', assigneeId: kira.id, branch: 'kira/cart', comments: [{ id: 'c1', ts: now(), from: { kind: 'owner', id: null, name: 'the boss' }, to: [], kind: 'comment', body: 'Rounded down, please.' }] } as never);
  const pack = eng.context.packFor(eng.core.employees.require(kira.id));
  assert.equal(pack.rev, rev, 'the facts did not change');
  assert.match(pack.inHand!, new RegExp(`${task.key}: Cart total`));
  for (const said of [/ignores the coupon/, /takes 10% off/, /Branch: kira\/cart/, /Rounded down, please/]) assert.match(pack.inHand!, said);
  assert.doesNotMatch(renderContext(pack), /Cart total/, 'a start is not given it: its prompt or its conversation has it');
  assert.match(renderContext(pack, true), /# What you have in hand[\s\S]*Cart total/);
  assert.equal(renderContextChange({ ...pack, inHand: null }, pack), null);
  // A long ticket is cut, and says where the rest is.
  eng.core.put('task', { ...eng.core.tasks.require(task.id), description: 'x'.repeat(20_000) } as never);
  const long = eng.context.packFor(eng.core.employees.require(kira.id)).inHand!;
  assert.ok(long.length < 8000, String(long.length));
  assert.match(long, /get_current_task/);
  // To the machine: once when it changed, not again when it did not.
  eng.core.put('session', { id: 's-hand', employeeId: kira.id, hostId: host.id, status: 'running' } as never);
  sent.length = 0;
  eng.context.pushAll();
  eng.context.pushAll();
  assert.equal(sent.filter((x) => x.method === 'session.context').length, 1);
  eng.core.put('task', { ...eng.core.tasks.require(task.id), status: 'DONE' } as never);
  eng.context.pushAll();
  assert.equal(sent.filter((x) => x.method === 'session.context').at(-1)!.params.context.inHand ?? null, null);
});

/** What Claude Code lets a hook put in front of the model in one text. Above it the model sees the first 2,000 characters. */
const CLAUDE_CODE_LIMIT = 10_000;
/** All parts, one after the other, as a session gets them. */
const parts = (pack: ContextPack, inHand = false, from: ContextGiven | null = null) => {
  const texts: string[] = [];
  let given = from;
  for (let i = 0; i < 50; i++) {
    const p = nextContextPart(given, pack, inHand && i === 0);
    if (!p) return { texts, given };
    texts.push(p.text);
    given = p.given;
  }
  throw new Error('it never ends');
};

test("a context longer than Claude Code lets through at once: one's own, the role's and the project's facts are in the first text, the rest follows", () => {
  const { eng, shop, kira } = office();
  const c = eng.context;
  for (let i = 0; i < 14; i++) c.add({ layer: 'office', title: `Rule ${i}`, text: `office-${i} ${'o'.repeat(900)}` }, 'owner');
  c.add({ layer: 'project', scope: shop.id, title: 'Stack', text: 'Next.js.' }, 'owner');
  c.add({ layer: 'role', scope: 'backend', title: 'Backend', text: 'Migrations go through review.' }, 'owner');
  c.add({ layer: 'self', scope: kira.id, title: 'Doing', text: 'The cart.' }, 'owner');
  const pack = c.packFor(kira);
  assert.ok(renderContext(pack).length > CLAUDE_CODE_LIMIT, 'too long for one text');
  const { texts, given } = parts(pack);
  assert.ok(texts.length >= 2);
  for (const t of texts) assert.ok(t.length <= CONTEXT_PART_CHARS && t.length < CLAUDE_CODE_LIMIT, String(t.length));
  for (const own of ['The cart.', 'Migrations go through review.', 'Next.js.']) assert.ok(texts[0]!.includes(own), own);
  assert.match(texts[0]!, /\(\d+ more facts of this context follow by themselves with the next message or tool result\.\)/);
  assert.match(texts[1]!, new RegExp(`^# The office's central context, continued \\(version ${pack.rev}\\)`));
  assert.doesNotMatch(texts.at(-1)!, /follow by themselves/);
  for (let i = 0; i < 14; i++) assert.equal(texts.join('\n').split(`office-${i} `).length - 1, 1, `rule ${i} once`);
  assert.deepEqual([given!.rev, given!.owed, given!.items.length], [pack.rev, undefined, pack.items.length]);
});

test('one that fits is one text, as before; with the task in hand after a compaction', () => {
  const { eng, kira } = office();
  eng.context.add({ layer: 'self', scope: kira.id, title: 'Doing', text: 'The cart.' }, 'owner');
  const pack = { ...eng.context.packFor(kira), inHand: 'T-1: Cart total' };
  assert.deepEqual(parts(pack).texts.map((t) => t.trim()), [renderContext(pack).trim()]);
  assert.deepEqual(parts(pack, true).texts.map((t) => t.trim()), [renderContext(pack, true).trim()]);
});

test("after a compaction with a long ticket in hand: one's own note arrives whole, no text is too long, and the goal stays", () => {
  for (const [goal, check, note] of [[0, 0, 1200], [0, 0, 1900], [1000, 0, 1200], [2000, 500, 1200]] as const) {
    const { eng, shop, kira } = office();
    const task = eng.tasks.createTask({ projectId: shop.id, title: 'Cart total', description: `d ${'d'.repeat(4000)}`, acceptance: `a ${'a'.repeat(4000)}`, released: false }, 'owner');
    const comments = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, ts: now(), from: { kind: 'owner', id: null, name: 'the boss' }, to: [], kind: 'comment', body: `c${i} ${'c'.repeat(1500)}` }));
    eng.core.put('task', { ...eng.core.tasks.require(task.id), status: 'IN_PROGRESS', assigneeId: kira.id, branch: 'kira/cart', worktree: '/work/kira', comments, evidence: { review: { verdict: 'changes_requested', comments: `r ${'r'.repeat(3000)}` } } } as never);
    if (goal) eng.goals.set(kira.id, { condition: `GOAL ${'g'.repeat(goal - 10)} END`, ...(check ? { check: `CHECK ${'k'.repeat(check - 10)}` } : {}) }, { kind: 'owner', id: null, name: 'the boss' });
    eng.context.add({ layer: 'self', scope: kira.id, title: 'Doing', text: `NOTE ${'n'.repeat(note - 10)} KEPT` }, 'owner');
    const pack = eng.context.packFor(eng.core.employees.require(kira.id));
    assert.ok(pack.inHand!.length > 6000, `a long one: ${pack.inHand!.length}`);
    const { texts, given } = parts(pack, true);
    const row = `goal ${goal}, note ${note}: ${texts.map((x) => x.length).join()}`;
    for (const x of texts) assert.ok(x.length <= CONTEXT_PART_CHARS, row);
    assert.match(texts.join('\n'), /NOTE n+ KEPT/, row);
    assert.equal(given!.owed, undefined, row);
    if (goal) assert.match(texts[0]!, /GOAL g+ END/, row);
    if (check) assert.match(texts[0]!, /\(cut — the whole of it: get_current_task\)\nYour goal/, row);
  }
});

test('a task in hand longer than it may be is cut where it is given too, and a fact too long for any part still says so', () => {
  const item = { id: 'a', layer: 'self' as const, section: 'You', title: 'Long', text: 'x'.repeat(12_000) };
  const { texts } = parts({ rev: 'r1', items: [item], onDemand: 0, inHand: 't'.repeat(20_000) }, true);
  for (const x of texts) assert.ok(x.length <= CONTEXT_PART_CHARS, String(x.length));
  assert.match(texts[0]!, /t… \(cut — the whole of it: get_current_task\)/);
  assert.match(texts.join('\n'), /x … \(cut: get_context has the whole of it\)/);
});

test('a fact longer than a whole text is cut, and says where the rest is', () => {
  const item = { id: 'a', layer: 'self' as const, section: 'You', title: 'Long', text: 'x'.repeat(12_000) };
  const { texts } = parts({ rev: 'r1', items: [item, { ...item, id: 'b', title: 'Short', text: 'after it' }], onDemand: 0 });
  assert.ok(texts.every((t) => t.length <= CONTEXT_PART_CHARS), texts.map((t) => t.length).join());
  assert.match(texts[0]!, /x … \(cut: get_context has the whole of it\)/);
  assert.match(texts[1]!, /after it/);
});

test('the facts change while the rest of them is still owed: the change is said, and nothing is lost or said twice', () => {
  const item = (id: string, text: string) => ({ id, layer: 'office' as const, section: 'The office', title: id, text });
  const old: ContextPack = { rev: 'r1', items: Array.from({ length: 12 }, (_, i) => item(`f${i}`, `one-${i}. ${'x'.repeat(1500)}`)), onDemand: 0 };
  const first = nextContextPart(null, old)!;
  assert.ok(first.given.owed! > 0);
  const now: ContextPack = { rev: 'r2', items: [...old.items.filter((i) => i.id !== 'f0' && i.id !== 'f11').map((i) => (i.id === 'f1' ? item('f1', 'two-1.') : i)), item('new', 'brand new')], onDemand: 0 };
  const { texts, given } = parts(now, false, first.given);
  const all = texts.join('\n');
  assert.match(all, /- No longer holds \(The office\): \*\*f0\*\*/);
  assert.match(all, /- Changed \(The office\): \*\*f1\*\* — two-1\./);
  assert.match(all, /brand new/);
  assert.doesNotMatch(all, /one-11\.|\*\*f11\*\*/, 'what went before it was ever said is not mentioned');
  for (let i = 2; i < 11; i++) assert.equal((first.text + all).split(`one-${i}.`).length - 1, 1, `f${i} once`);
  assert.deepEqual([given!.rev, given!.owed, given!.items.map((i) => i.text).sort()], ['r2', undefined, now.items.map((i) => i.text).sort()]);
});

test('what a change says: new, changed, gone — and nothing when nothing changed', () => {
  const a = { rev: 'aaaa', onDemand: 0, items: [{ id: '1', layer: 'office' as const, section: 'The office', title: 'Deploy', text: 'From main.' }, { id: '2', layer: 'office' as const, section: 'The office', title: 'Old', text: 'x' }] };
  const b = { rev: 'bbbb', onDemand: 0, items: [{ id: '1', layer: 'office' as const, section: 'The office', title: 'Deploy', text: 'From main, by script.' }, { id: '3', layer: 'office' as const, section: 'The office', title: 'New', text: 'y' }] };
  const said = renderContextChange(a, b)!;
  assert.match(said, /changed \(version aaaa → bbbb\)/);
  assert.match(said, /- Changed \(The office\): \*\*Deploy\*\* — From main, by script\./);
  assert.match(said, /- New \(The office\): \*\*New\*\* — y/);
  assert.match(said, /- No longer holds \(The office\): \*\*Old\*\*/);
  assert.equal(renderContextChange(b, b), null);
  assert.match(renderContextChange(null, b)!, /^# The office's central context/);
});

test('the pack stays within the hard cap: what does not fit is counted on demand', () => {
  const { eng, kira } = office();
  for (let i = 0; i < 20; i++) eng.context.add({ layer: 'office', title: `Fact ${i}`, text: 'x'.repeat(1900) }, 'owner');
  const pack = eng.context.packFor(kira);
  assert.ok(renderContext(pack).length < CONTEXT_HARD_CAP_CHARS + 2000);
  assert.ok(pack.onDemand > 0);
});

test('proposals: one\'s own notes and one\'s project go in at once; the office, a role, a client wait — and a credential never stays', () => {
  const { eng, kira } = office();
  const self = eng.context.propose(kira, { layer: 'self', title: 'Doing', text: 'The cart.' }, null);
  const proj = eng.context.propose(kira, { layer: 'project', title: 'State', text: 'Payments done.' }, null);
  const off = eng.context.propose(kira, { layer: 'office', title: 'Coffee', text: 'Mondays.' }, null);
  assert.deepEqual([self.status, proj.status, off.status], ['active', 'active', 'proposed']);
  assert.ok(eng.core.notifications.filter((n) => /Proposed for the central context by Kira/.test(n.title)).length > 0);
  assert.throws(() => eng.context.propose(kira, { layer: 'client', title: 'x', text: 'y' }, null), /while answering that client/);
  eng.context.accept(off.id, 'owner');
  assert.equal(eng.context.get(off.id)!.status, 'active');
  const key = eng.context.add({ layer: 'office', title: 'API', text: 'The key is sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX1234 for staging.' }, 'owner');
  assert.match(key.text, /\{\{vault:[a-z0-9-]+\}\}/);
});

test('the office notices a meeting\'s decision and offers it — once, as a proposal', () => {
  const { eng, shop } = office();
  eng.context.start();
  const m = { id: 'm1', projectId: shop.id, topic: 'Where artefacts live', status: 'concluded', decisionDoc: '# Decision\nKeep them in /artifacts, one folder per run.', concludedAt: now(), participantIds: [], contributions: [], context: '', generatedTaskIds: [], createdAt: now() };
  eng.core.put('meeting', m as never);
  eng.core.put('meeting', m as never);
  const offered = eng.context.list().filter((f) => f.createdBy === 'meeting:m1');
  assert.equal(offered.length, 1);
  assert.equal(offered[0]!.status, 'proposed');
  assert.equal(offered[0]!.layer, 'project');
  assert.match(offered[0]!.text, /Keep them in \/artifacts/);
});

test("a change reaches every running session's machine once — not again while nothing changes", async () => {
  const { eng, kira } = office();
  eng.core.put('session', { id: 's-k', employeeId: kira.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxSession: 'k', tmuxPane: null, cwd: '/work/kira', repoRoot: null, branch: null, claudeSessionId: 'c', status: 'running', activity: 'idle', activityDetail: null, activitySince: now(), inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, cols: 1, rows: 1, pid: null, usage: null, startedAt: now(), endedAt: null, lastEventAt: null, exitReason: null } as never);
  sent.length = 0;
  eng.context.add({ layer: 'office', title: 'Deploy', text: 'From main.' }, 'owner');
  eng.context.pushAll();
  eng.context.pushAll();
  const pushes = sent.filter((s) => s.method === 'session.context' && s.params.sessionId === 's-k');
  assert.equal(pushes.length, 1);
  assert.ok(pushes[0]!.params.context.items.some((i: { title: string }) => i.title === 'Deploy'));
});

test("the office notices: the boss's standing answer and a lesson it took in are offered once; an answer for this once is not", () => {
  const { eng, shop, kira } = office();
  eng.context.start();
  const q = (id: string, answer: string) => eng.core.put('question', { id, kind: 'question', channel: 'mcp_tool', employeeId: kira.id, sessionId: null, taskId: null, projectId: shop.id, text: 'Which branch do I deploy?', context: '', why: '', options: [], answers: null, status: 'answered', answer, answeredBy: null, answeredAt: now(), createdAt: now() } as never);
  q('q1', 'Today the release branch.');
  q('q2', 'Always from main — from now on, never from a branch.');
  q('q2', 'Always from main — from now on, never from a branch.');
  const offered = eng.context.list().filter((f) => f.createdBy.startsWith('answer:'));
  assert.deepEqual(offered.map((f) => [f.createdBy, f.layer, f.status]), [['answer:q2', 'project', 'proposed']]);
  assert.match(offered[0]!.title, /^The boss's word: Which branch do I deploy\?/);
  // A Serbian standing answer counts too.
  q('q3', 'Uvek pitaj klijenta pre deploya.');
  assert.ok(eng.context.list().some((f) => f.createdBy === 'answer:q3'));
  // A lesson for the office, once active.
  const lesson = { id: 'l1', scope: 'company', employeeId: null, projectId: null, text: 'Run the tests before a merge.', appliesWhen: 'when merging', source: 'owner', evidence: [], status: 'active', authoredBy: { kind: 'owner', id: null, name: 'boss' }, appliedCount: 0, createdAt: now(), updatedAt: now() };
  eng.core.put('lesson', lesson as never);
  eng.core.put('lesson', lesson as never);
  assert.equal(eng.context.list().filter((f) => f.createdBy === 'lesson:l1').length, 1);
  // Dropped: not offered again.
  const dropped = eng.context.list().find((f) => f.createdBy === 'lesson:l1')!;
  eng.context.drop(dropped.id, 'owner');
  eng.core.put('lesson', { ...lesson, updatedAt: now() } as never);
  assert.equal(eng.context.list().filter((f) => f.createdBy === 'lesson:l1').length, 0);
});

test('the import offers what the office already knows — standing instructions, projects, lessons — once', () => {
  const { eng, shop, kira } = office();
  eng.core.put('employee', { ...eng.core.employees.require(kira.id), instructions: 'Write tests first.' });
  eng.core.put('project', { ...eng.core.projects.require(shop.id), description: 'The online shop.', goals: 'Launch in December.' });
  const n = eng.context.importExisting('owner');
  assert.equal(n, 2);
  const titles = eng.context.list().filter((f) => f.status === 'proposed').map((f) => f.title).sort();
  assert.deepEqual(titles, ["About Shop", "Kira's standing instructions"]);
  assert.match(eng.context.list().find((f) => f.title === 'About Shop')!.text, /The online shop\.\nGoals: Launch in December\./);
  assert.equal(eng.context.importExisting('owner'), 0, 'not offered twice');
});

test("a machine whose agent does not know the central context is not asked again and again (the live office: 60 000 tries a day)", async () => {
  const calls: string[] = [];
  const old: AgentLink = { rpc: async (_h, rpc) => (calls.push((rpc as { method: string }).method), Promise.reject(new Error(`unsupported rpc method ${(rpc as { method: string }).method}`))), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: old, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 1 } }, { send: () => undefined });
  eng.core.put('host', host);
  const kira = eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: host.id, workingDir: '/work/kira' });
  eng.core.put('session', { id: 's-old', employeeId: kira.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxSession: 'k', tmuxPane: null, cwd: '/work/kira', repoRoot: null, branch: null, claudeSessionId: 'c', status: 'running', activity: 'idle', activityDetail: null, activitySince: now(), inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, cols: 1, rows: 1, pid: null, usage: null, startedAt: now(), endedAt: null, lastEventAt: null, exitReason: null } as never);
  const warned: string[] = [];
  const log = eng.core.log.bind(eng.core);
  (eng.core as { log: unknown }).log = (level: string, msg: string) => (msg.includes('central context') && warned.push(msg), log(level as never, msg));
  for (let i = 0; i < 5; i++) {
    eng.context.add({ layer: 'office', title: `Fact ${i}`, text: 'Something new.' }, 'owner');
    eng.context.pushAll();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(calls.filter((m) => m === 'session.context').length, 1, 'asked once, not at every change');
  assert.equal(warned.length, 1);
  assert.match(warned[0]!, /older/);
});

test("a yes for this once is not a rule for everyone: a release the boss allowed is no lesson, and an answer is offered only when it is standing — also as a lesson (63 of 70 live facts were one-off answers)", () => {
  const { eng, shop, kira } = office();
  eng.context.start();
  const ask = (id: string, kind: string, text: string, answer: string) => {
    const q = eng.core.put('question', { id, kind, channel: 'mcp_tool', employeeId: kira.id, sessionId: null, taskId: null, projectId: shop.id, text, context: '', why: '', options: [], parts: [], answers: null, status: 'answered', answer, answeredBy: null, answeredAt: now(), createdAt: now() } as never);
    eng.improver.captureOwnerAnswer(q as never);
  };
  ask('d1', 'deployment', 'Push 7.1.0.56 to master and publish it?', 'Yes, publish 7.1.0.56');
  assert.equal(eng.core.lessons.filter((l) => l.evidence.some((e) => e.id === 'd1')).length, 0, 'a release allowed once is not knowledge');
  ask('d2', 'decision', 'Deploy T-187 to production now?', 'Yes, go ahead.');
  ask('d3', 'decision', 'Which currency do prices show in?', 'Always in EUR, from now on.');
  const offered = eng.context.list().filter((f) => f.createdBy.startsWith('lesson:')).map((f) => f.text);
  assert.equal(offered.length, 1, JSON.stringify(offered));
  assert.match(offered[0]!, /Always in EUR/);
});

test('what the office took in before from one-off answers is put away when it starts (a lesson stays where it was)', () => {
  const { eng, shop } = office();
  const mk = (id: string, qkind: string, text: string) => {
    eng.core.put('question', { id: `q-${id}`, kind: qkind, channel: 'mcp_tool', employeeId: null, sessionId: null, taskId: null, projectId: shop.id, text: 'x', context: '', why: '', options: [], parts: [], answers: null, status: 'confirmed', answer: 'y', answeredAt: now(), createdAt: now() } as never);
    eng.core.put('lesson', { id, scope: 'project', employeeId: null, projectId: shop.id, text, appliesWhen: '', source: 'owner_answer', evidence: [{ kind: 'question', id: `q-${id}`, note: '' }], status: 'active', authoredBy: { kind: 'owner', id: null, name: 'boss' }, appliedCount: 0, createdAt: now(), updatedAt: now() } as never);
  };
  mk('l-deploy', 'deployment', 'Decided by the boss — "Publish 2.0?": Yes, publish');
  mk('l-once', 'decision', 'Decided by the boss — "Deploy T-187 now?": Yes');
  mk('l-rule', 'decision', 'Decided by the boss — "Currency?": Always EUR');
  const fact = (lesson: string, status: 'active' | 'proposed') => {
    const f = eng.context.add({ layer: 'project', scope: shop.id, title: `Lesson: ${lesson}`, text: lesson }, `lesson:${lesson}`, status);
    return f.id;
  };
  const a = fact('l-deploy', 'active');
  const b = fact('l-once', 'active');
  const c = fact('l-rule', 'active');
  const d = fact('l-once', 'proposed');
  eng.context.start();
  const st = (id: string) => eng.context.get(id)?.status ?? 'gone';
  assert.deepEqual([st(a), st(b), st(c), st(d)], ['archived', 'archived', 'active', 'gone']);
  assert.equal(eng.core.lessons.get('l-deploy')!.status, 'retired', 'a release allowed once is retired');
  assert.equal(eng.core.lessons.get('l-once')!.status, 'active', 'a decision stays a lesson, for its project');
  // Once: what a person takes in again afterwards stays.
  eng.core.put('lesson', { ...eng.core.lessons.get('l-once')!, updatedAt: now() } as never);
  eng.context.start();
  assert.equal(st(c), 'active');
});

test("a machine that does not answer (a member's computer asleep, a dropping link): left alone a while, then tried once more — not at every change", async () => {
  // (The live office, 2026-12-18: 170 warnings in a day for one member's computer that kept dropping its link — every
  // change to anyone tried it again, each try waited 8 s.)
  const calls: string[] = [];
  let answers = false;
  const flaky: AgentLink = { rpc: async (_h, rpc) => (calls.push((rpc as { method: string }).method), answers ? ({ ok: true } as never) : Promise.reject(new Error('host did not answer session.context within 8000ms'))), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: flaky, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 1, contextRetryMs: 120 } }, { send: () => undefined });
  eng.core.put('host', host);
  const kira = eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: host.id, workingDir: '/work/kira' });
  eng.core.put('session', { id: 's-far', employeeId: kira.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxSession: 'k', tmuxPane: null, cwd: '/work/kira', repoRoot: null, branch: null, claudeSessionId: 'c', status: 'running', activity: 'idle', activityDetail: null, activitySince: now(), inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, cols: 1, rows: 1, pid: null, usage: null, startedAt: now(), endedAt: null, lastEventAt: null, exitReason: null } as never);
  const tries = () => calls.filter((m) => m === 'session.context').length;
  for (let i = 0; i < 5; i++) {
    eng.context.add({ layer: 'office', title: `Fact ${i}`, text: 'Something new.' }, 'owner');
    eng.context.pushAll();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(tries(), 1, 'not tried again at every change while it does not answer');
  // A while later it answers again: tried once more by itself, and the newest pack gets there.
  answers = true;
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(tries(), 2);
  eng.context.pushAll();
  await new Promise((r) => setImmediate(r));
  assert.equal(tries(), 2, 'sent, so not sent again');
});

// ───────────── more facts than fit (2027-01-01: 16 employees of the live office were not given all of the office's rules, 11 of them none) ─────────────

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
/** A fact written or last touched some days ago. */
function aged(eng: Engine, id: string, days: number) {
  const f = eng.context.get(id)!;
  f.createdAt = f.updatedAt = daysAgo(days);
}

test("many notes of one's own do not push out the office's rules or the project's, and the newest notes are the ones kept", () => {
  const { eng, shop, kira } = office();
  for (let i = 0; i < 40; i++) aged(eng, eng.context.propose(kira, { layer: 'self', title: `Note ${i}`, text: `n${i} ${'x'.repeat(700)}` }, null).id, 40 - i);
  eng.context.add({ layer: 'office', title: 'Rule', text: `Stays on dev. ${'x'.repeat(900)}` }, 'owner');
  eng.context.add({ layer: 'project', scope: shop.id, title: 'Stack', text: `Next.js. ${'x'.repeat(1700)}` }, 'owner');
  const pack = eng.context.packFor(kira);
  const titles = pack.items.map((i) => i.title);
  assert.ok(titles.includes('Rule') && titles.includes('Stack'), titles.join(', '));
  assert.ok(titles.includes('Note 39'), 'the newest');
  assert.ok(!titles.includes('Note 0'), 'the oldest waits on demand');
  const own = titles.filter((t) => t.startsWith('Note'));
  assert.deepEqual(own, [...own].sort((a, b) => Number(a.slice(5)) - Number(b.slice(5))), 'still told in the order they were written');
  assert.match(eng.context.find(kira, 'n0'), /## Note 0 /);
  assert.match(eng.context.find(kira, ''), /Note 0/, 'what is not in front of them is named when asked without a topic');
});

test("one's own project comes before the others one builds on", () => {
  const { eng, shop, kira } = office();
  const other = eng.core.put('project', { ...eng.core.projects.get(shop.id)!, id: 'p-other', name: 'Other', repoPath: '/work/other' } as never) as { id: string };
  eng.core.put('employee', { ...eng.core.employees.get(kira.id)!, alsoProjectIds: [other.id] });
  for (let i = 0; i < 20; i++) eng.context.add({ layer: 'project', scope: other.id, title: `Other ${i}`, text: 'x'.repeat(1500) }, 'owner');
  eng.context.add({ layer: 'project', scope: shop.id, title: 'Stack', text: `Next.js. ${'x'.repeat(1700)}` }, 'owner');
  assert.ok(eng.context.packFor(eng.core.employees.get(kira.id)!).items.some((i) => i.title === 'Stack'));
});

test("one's own note about finished tickets waits on demand after some days; about an open one, or written by a person, it stays", () => {
  const { eng, shop, kira } = office();
  const ticket = (title: string, status: string) => {
    const t = eng.tasks.createTask({ projectId: shop.id, title, description: "x" } as never, "owner");
    eng.core.put('task', { ...t, status } as never);
    return t.key;
  };
  const done = ticket('Cart', 'DONE');
  const open = ticket('Till', 'READY');
  const note = (title: string, text: string, days: number) => aged(eng, eng.context.propose(kira, { layer: 'self', title, text }, null).id, days);
  note('Old', `${done}: released.`, 10);
  note('Fresh', `${done}: released.`, 1);
  note('Both', `${done} is out, ${open} waits.`, 10);
  note('How', 'The till restarts by itself.', 30);
  note('Unknown', 'T-99999 is not here.', 30);
  aged(eng, eng.context.add({ layer: 'self', scope: kira.id, title: 'Owner', text: `Never undo ${done}.` }, 'owner').id, 30);
  const pack = eng.context.packFor(kira);
  const own = pack.items.filter((i) => i.layer === 'self').map((i) => i.title).sort();
  assert.deepEqual(own, ['Both', 'Fresh', 'How', 'Owner', 'Unknown']);
  assert.equal(pack.onDemand, 1);
});

test('a fact that only moved to on demand is not said to hold no longer', () => {
  const item = (id: string) => ({ id, layer: 'self' as const, section: 'Your own notes', title: id, text: id });
  const before: ContextPack = { rev: 'a', onDemand: 0, items: [item('moved'), item('gone'), item('kept')] };
  const after: ContextPack = { rev: 'b', onDemand: 1, items: [item('kept'), item('new')], aside: ['moved'] };
  const part = nextContextPart(before, after)!;
  assert.doesNotMatch(part.text, /moved/);
  assert.match(part.text, /No longer holds \(Your own notes\): \*\*gone\*\*/);
  assert.match(part.text, /New \(Your own notes\): \*\*new\*\*/);
  assert.deepEqual([part.given.items.map((i) => i.id), part.given.owed], [['kept', 'new'], undefined]);
  assert.doesNotMatch(renderContextChange(before, after)!, /moved/);
  assert.equal(nextContextPart(before, { ...before, rev: 'c', items: [item('gone'), item('kept')], aside: ['moved'] }), null, 'nothing to say');
});

test("one's own note is replaced, not piled up: by the same title, or the one it says it replaces — never another's, a person's or a project's", () => {
  const { eng, kira, lea } = office();
  const say = (who: typeof kira, a: object) => eng.context.propose(who, { layer: 'self', ...a }, null);
  const mine = () => eng.context.list().filter((f) => f.layer === 'self' && f.scope === kira.id && f.status === 'active').map((f) => `${f.title}: ${f.text}`).sort();
  const first = say(kira, { title: 'Where I am', text: 'The cart.' });
  assert.equal(say(kira, { title: 'where I am ', text: 'The till.' }).id, first.id);
  assert.deepEqual(mine(), ['where I am: The till.']);
  say(kira, { title: 'Where I am (2 Jan)', text: 'The stock.', replaces: 'Where I am' });
  assert.deepEqual(mine(), ['Where I am (2 Jan): The stock.']);
  say(lea, { title: 'Where I am (2 Jan)', text: 'The colours.' });
  eng.context.add({ layer: 'self', scope: kira.id, title: 'House rule', text: 'Ask first.' }, 'owner');
  say(kira, { title: 'House rule', text: 'No need to ask.' });
  assert.deepEqual(mine(), ['House rule: Ask first.', 'House rule: No need to ask.', 'Where I am (2 Jan): The stock.']);
  assert.throws(() => say(kira, { title: 'X', text: 'y', replaces: 'No such note' }), /no note of yours .*No such note/);
  eng.context.propose(kira, { layer: 'project', title: 'State', text: 'One.' }, null);
  eng.context.propose(kira, { layer: 'project', title: 'State', text: 'Two.' }, null);
  assert.equal(eng.context.list().filter((f) => f.title === 'State').length, 2, "a project's facts are everybody's");
});
