/**
 * A Project Manager decides whatever waits on the board (the owner, 2026-12-26: "make it so that project managers can
 * approve everything, always, without my having to tell them anything more; and they should resolve what is blocked —
 * too much of mine always stands in Blocked and Review; and let them delete tickets").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, Host, Task } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const away = new Set<string>();
const link: AgentLink = { rpc: () => Promise.reject(new Error('this test host runs nothing')), isOnline: (id) => !away.has(id), respondHook: () => false, disconnect: () => undefined };
const CHECKED = { checked: 'Opened the page on dev and clicked it through.' };

async function office() {
  away.clear();
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host = (id: string, extra: Partial<Host> = {}) => eng.core.put('host', { id, name: id, status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: id === 'box', ...extra } as Host) as Host;
  host('box');
  const project = async (name: string) => (await eng.tasks.createProject({ name, policy: { autoAssign: false } })).id;
  const shop = await project('Shop');
  const blog = await project('Blog');
  const mk = (name: string, roleKey: string, projectId: string, hostId = 'box') => eng.employees.create({ name, roleKey, projectId, hostId, workingDir: '/tmp/x' }) as Employee;
  const mia = mk('Mia', 'pm', shop);
  const alex = mk('Alex', 'backend', shop);
  const zed = mk('Zed', 'frontend', blog);
  const task = (projectId: string, who: Employee, by: string, extra: Partial<Task> = {}) => {
    const t = eng.tasks.createTask({ projectId, title: `Work of ${who.name}`, description: 'x', released: false }, by);
    eng.core.put('task', { ...eng.core.tasks.require(t.id), assigneeId: who.id, authorId: who.id, status: 'IN_PROGRESS', requiresReview: true, ...extra } as Task);
    return () => eng.core.tasks.require(t.id);
  };
  const handedIn = (projectId: string, who: Employee, by: string, extra: Partial<Task> = {}) => {
    const t = task(projectId, who, by, { status: 'REVIEW', reviewBy: 'both', ...extra });
    (eng.tasks as any).waitForBoss(t(), 'It is finished.');
    return t;
  };
  const inbox = (id: string) => eng.core.notifications.filter((n) => n.taskId === id && !n.resolvedAt && n.kind !== 'info' && n.kind !== 'task_completed');
  const told = (e: Employee) => eng.core.messages.filter((m) => m.toEmployeeId === e.id && m.from.kind === 'system').map((m) => m.body);
  const tool = (e: Employee, name: string, args: Record<string, unknown>) => (eng.mcp.handlers as any)[name](args, { employee: e, session: { id: 's', employeeId: e.id, hostId: 'box' } });
  const text = (r: any): string => (typeof r === 'string' ? r : r.text);
  return { eng, shop, blog, mia, alex, zed, mk, host, project, task, handedIn, inbox, told, tool, text };
}

test("the boss's verdict is a manager's whoever made the ticket: its project's manager, else another manager of the office", async () => {
  const o = await office();
  for (const by of ['owner', 'employee:Alex', 'orchestrator']) {
    const t = o.handedIn(o.shop, o.alex, by);
    assert.equal(t().approverId, o.mia.id, by);
    assert.equal(o.inbox(t().id).length, 0, by);
  }
  // A project with no manager of its own.
  const other = o.handedIn(o.blog, o.zed, 'owner');
  assert.equal(other().approverId, o.mia.id);
  assert.equal((await o.eng.tasks.submitReview(o.mia, other().key, 'approve', 'Good.', undefined, CHECKED)).status, 'DONE');
  // A manager's own work: another manager's, never its own; with none, the boss's.
  const own = o.handedIn(o.shop, o.mia, 'owner');
  assert.equal(own().approverId, null);
  assert.equal(o.inbox(own().id).length, 1);
  await assert.rejects(o.eng.tasks.submitReview(o.mia, own().key, 'approve', 'ok', undefined, CHECKED), /your own task/);
  const max = o.mk('Max', 'pm', o.blog);
  assert.equal(o.handedIn(o.shop, o.mia, 'owner')().approverId, max.id);
});

test('a ticket an owner made and kept for themselves ("Me") still comes to them; a manager may decide it all the same', async () => {
  const o = await office();
  const t = o.handedIn(o.shop, o.alex, 'owner', { reviewBy: 'boss' });
  assert.equal(t().approverId, null);
  assert.equal(o.inbox(t().id).length, 1);
  assert.equal((await o.eng.tasks.submitReview(o.mia, t().key, 'approve', 'Good.', undefined, CHECKED)).status, 'DONE');
});

test('what colleagues could not agree on, and what a manager had handed to the boss, a manager may still decide', async () => {
  const o = await office();
  const fought = o.handedIn(o.shop, o.alex, 'owner');
  o.eng.core.put('task', { ...fought(), evidence: { ...fought().evidence, contested: { reviewerId: o.zed.id, comments: 'again', ts: 'x' } } } as Task);
  assert.equal(o.eng.tasks.managerFor(fought())?.id, o.mia.id);
  assert.equal((await o.eng.tasks.submitReview(o.mia, fought().key, 'approve', 'It is right as it is.', undefined, CHECKED)).status, 'DONE');
  const passed = o.handedIn(o.shop, o.alex, 'owner');
  o.eng.tasks.escalateReview(o.mia, passed().key, 'I am not sure the boss wants this at all.');
  assert.equal(passed().approverId, null, 'the boss is asked');
  assert.equal((await o.eng.tasks.submitReview(o.mia, passed().key, 'approve', 'Settled meanwhile.', undefined, CHECKED)).status, 'DONE');
});

test("a member's own computer keeps its tickets to itself, and a rented manager gets none of the office's", async () => {
  const o = await office();
  o.host('ana-pc', { memberId: 'ana' } as never);
  const own = (await o.eng.tasks.createProject({ name: 'Ana', hostId: 'ana-pc', policy: { autoAssign: false } } as never)).id;
  o.eng.core.put('project', { ...o.eng.core.projects.require(own), hostId: 'ana-pc' });
  const ivo = o.mk('Ivo', 'backend', own, 'ana-pc');
  assert.equal(o.handedIn(own, ivo, 'member:Ana')().approverId, null);
  o.eng.rent.create({ name: 'Bea', employeeIds: [o.mia.id] }, 'owner', () => false);
  assert.equal(o.handedIn(o.blog, o.zed, 'owner')().approverId, null);
  assert.equal(o.eng.mcp.listed!({ name: 'delete_task' } as never, { employee: o.mia, session: {} } as never), false);
});

test('a manager who is rented out with Office work on is still the office\'s manager — but deletes nothing on a client\'s word', async () => {
  const o = await office();
  const client = o.eng.rent.create({ name: 'Bea', employeeIds: [o.mia.id], perms: { office: true } }, 'owner', () => false);
  o.eng.rent.create({ name: 'Cid', employeeIds: [o.alex.id], perms: { office: true } }, 'owner', () => false);
  assert.equal(o.eng.rent.isRented(o.mia.id), true);
  // Its own project, another one, and the work of a colleague rented out in the same way.
  for (const [project, who] of [[o.shop, o.alex], [o.blog, o.zed]] as const) assert.equal(o.handedIn(project, who, 'owner')().approverId, o.mia.id);
  const t = o.task(o.blog, o.zed, 'owner');
  o.eng.tasks.blockFromAgent(o.zed, 'The build machine has no key for the registry.', undefined);
  assert.equal(o.inbox(t().id).length, 0);
  for (const name of ['what_waits', 'delete_task']) assert.equal(o.eng.mcp.listed!({ name } as never, { employee: o.mia, session: {} } as never), true, name);
  assert.match(o.text(await o.tool(o.mia, 'what_waits', {})), new RegExp(t().key));
  // In a turn a client began, nothing is deleted and what an owner blocked stays blocked.
  const held = o.task(o.shop, o.alex, 'owner', { status: 'BLOCKED', blockedReason: 'Blocked by the owner' });
  o.eng.rent.clientOfTurn = (id) => (id === o.mia.id ? client.id : null);
  assert.match(o.text(await o.tool(o.mia, 'delete_task', { tasks: [t().key], reason: 'The client says nobody needs it.' })), /client/);
  assert.match(o.text(await o.tool(o.mia, 'unblock_task', { task: held().key, note: 'The client says it can go on.' })), /The boss blocked/);
  o.eng.rent.clientOfTurn = () => null;
  assert.match(o.text(await o.tool(o.mia, 'delete_task', { tasks: [t().key], reason: 'A double of another ticket.' })), /1 of 1 deleted/);
});

test('every blocked ticket is the manager\'s to clear, not a line in the boss\'s Inbox', async () => {
  const o = await office();
  const t = o.task(o.blog, o.zed, 'owner');
  o.eng.tasks.blockFromAgent(o.zed, 'The build machine has no key for the registry.', undefined);
  assert.equal(o.inbox(t().id).length, 0);
  assert.match(o.told(o.mia).at(-1)!, /registry[\s\S]*unblock_task/);
  // One the office itself blocked, on the manager's own ticket: told once, not the boss as well.
  const m = o.task(o.shop, o.alex, 'employee:Mia');
  const before = o.told(o.mia).length;
  (o.eng.tasks as any).fail(m(), 'Its folder is gone.');
  assert.equal(o.inbox(m().id).length, 0);
  assert.equal(o.told(o.mia).length, before + 1);
  assert.doesNotMatch(o.text(await o.tool(o.mia, 'unblock_task', { task: m().key, note: 'The folder was made again from the repository.' })), /cannot|boss's/);
  assert.notEqual(m().status, 'BLOCKED');
  // Blocked by an owner's hand: a manager may lift it, a colleague may not.
  const held = o.task(o.shop, o.alex, 'owner', { status: 'BLOCKED', blockedReason: 'Blocked by the owner' });
  assert.match(o.text(await o.tool(o.alex, 'unblock_task', { task: held().key, note: 'I think it can go on now.' })), /The boss blocked/);
  await o.tool(o.mia, 'unblock_task', { task: held().key, note: 'What it waited for is delivered.' });
  assert.notEqual(held().status, 'BLOCKED');
});

test("a question that parks a ticket goes to the manager on any ticket; money and contact stay an owner's", async () => {
  const o = await office();
  const t = o.task(o.blog, o.zed, 'owner');
  const ask = (extra: object = {}) => o.eng.comms.createQuestion({ kind: 'decision', channel: 'mcp_tool', employee: o.zed, session: null, text: 'Two columns or three?', taskId: t().id, ...extra } as never);
  const q = ask();
  assert.equal(q.managerId, o.mia.id);
  o.eng.comms.escalateQuestion(o.mia, q.id, 'The boss has a taste in this.');
  await o.eng.comms.answerAsManager(o.mia, q.id, { answer: 'Three.' });
  assert.notEqual(o.eng.core.questions.get(q.id)!.status, 'open');
  const paid = ask({ ownerOnly: true });
  assert.equal(paid.managerId ?? null, null);
  await assert.rejects(o.eng.comms.answerAsManager(o.mia, paid.id, { answer: 'yes' }), /only the boss/);
});

test("a finished ticket of the owner's own is still reported to them", async () => {
  const o = await office();
  const t = o.handedIn(o.shop, o.alex, 'owner');
  await o.eng.tasks.submitReview(o.mia, t().key, 'approve', 'Good.', undefined, CHECKED);
  assert.equal(o.eng.core.notifications.filter((n) => n.kind === 'task_completed' && n.taskId === t().id).length, 1);
});

test('a manager deletes tickets, several at once, also one somebody is in the middle of; nobody else has the tool', async () => {
  const o = await office();
  const a = o.task(o.shop, o.alex, 'owner', { status: 'READY' });
  const b = o.task(o.blog, o.zed, 'owner');
  const [ida, idb, ka, kb] = [a().id, b().id, a().key, b().key];
  assert.match(o.text(await o.tool(o.zed, 'delete_task', { tasks: [ka], reason: 'I do not want to do it.' })), /Project Manager/);
  assert.match(o.text(await o.tool(o.mia, 'delete_task', { tasks: [ka], reason: '' })), /reason/);
  const said = o.text(await o.tool(o.mia, 'delete_task', { tasks: [ka, kb, 'T-999'], reason: 'Both doubles of the new checkout ticket.' }));
  assert.equal(o.eng.core.tasks.get(ida), undefined);
  assert.equal(o.eng.core.tasks.get(idb), undefined);
  assert.match(said, new RegExp(`${ka}[\\s\\S]*${kb}[\\s\\S]*T-999`));
  assert.ok(o.eng.core.store.queryEvents({ limit: 20 }).some((e) => /Mia deleted T-\d+ "Work of Alex": Both doubles/.test(e.summary)), 'in the feed');
  const listed = (e: Employee) => (o.eng.mcp as any).listed({ name: 'delete_task' }, { employee: e, session: null });
  assert.equal(listed(o.mia), true);
  assert.equal(listed(o.zed), false);
});

test('what waits longer than two hours is brought to its manager again, together and at most twice; a manager whose machine is away is passed over', async () => {
  const o = await office();
  const r = o.handedIn(o.shop, o.alex, 'owner');
  const b = o.task(o.blog, o.zed, 'owner', { status: 'BLOCKED', blockedReason: 'No design.' });
  const now = Date.now();
  const before = o.told(o.mia).length;
  o.eng.tasks.bringWaiting(now);
  assert.equal(o.told(o.mia).length, before, 'just now: nothing');
  o.eng.tasks.bringWaiting(now + 2.1 * 3600_000);
  assert.equal(o.told(o.mia).length, before + 1, 'one message for both');
  assert.match(o.told(o.mia).at(-1)!, new RegExp(`${r().key}[\\s\\S]*${b().key}|${b().key}[\\s\\S]*${r().key}`));
  o.eng.tasks.bringWaiting(now + 3 * 3600_000);
  assert.equal(o.told(o.mia).length, before + 1);
  o.eng.tasks.bringWaiting(now + 9 * 3600_000);
  o.eng.tasks.bringWaiting(now + 30 * 3600_000);
  assert.equal(o.told(o.mia).length, before + 2);
  assert.match(o.text(await o.tool(o.mia, 'what_waits', {})), new RegExp(r().key));
  o.host('laptop');
  const max = o.mk('Max', 'pm', o.shop, 'laptop');
  o.eng.core.put('employee', { ...o.eng.core.employees.require(o.mia.id), hostId: 'laptop' } as Employee);
  o.eng.core.put('employee', { ...o.eng.core.employees.require(max.id), hostId: 'box' } as Employee);
  away.add('laptop');
  o.eng.tasks.bringWaiting(now + 31 * 3600_000);
  assert.equal(r().approverId, max.id, 'given to the manager who is there');
});

test('a review that waited for the boss before is given to a manager when the office starts, and leaves the Inbox', async () => {
  const o = await office();
  const t = o.handedIn(o.shop, o.alex, 'owner');
  o.eng.core.put('task', { ...t(), approverId: null } as Task);
  o.eng.comms.notify({ kind: 'review', severity: 'warning', title: 'needs your review', body: 'x', taskId: t().id, projectId: o.shop });
  o.eng.tasks.bringWaiting(Date.now());
  assert.equal(t().approverId, o.mia.id);
  assert.equal(o.inbox(t().id).length, 0);
});
