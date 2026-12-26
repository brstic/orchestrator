/**
 * Autonomy (the owner, 2026-11-23: "the project manager may approve from review itself, and when it is not sure it
 * asks me"; "I tell it what I need, and it breaks it down, uses the other agents and builds the whole thing"): work a
 * Project Manager put on the board waits for its verdict in the boss's place; it may hand it to the boss; and it hears
 * when its work is done.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, Host, Task } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { oldAgentSays } from '../src/registry.ts';

const link: AgentLink = { rpc: () => Promise.reject(new Error('this test host runs nothing')), isOnline: () => true, respondHook: () => false, disconnect: () => undefined };

async function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  const shop = (await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } })).id;
  const mk = (name: string, roleKey: string) => eng.employees.create({ name, roleKey, projectId: shop, hostId: host.id, workingDir: '/tmp/x' }) as Employee;
  const mia = mk('Mia', 'pm');
  const alex = mk('Alex', 'backend');
  const zed = mk('Zed', 'frontend');
  /** A task Mia put on the board, handed in by Alex, nobody but the boss to review it. */
  const handedIn = (title: string, extra: Partial<Task> = {}) => {
    const t = eng.tasks.createTask({ projectId: shop, title, description: 'x', released: false, reviewBy: 'boss' }, 'employee:Mia');
    const task = eng.core.put('task', { ...eng.core.tasks.require(t.id), assigneeId: alex.id, authorId: alex.id, status: 'REVIEW', requiresReview: true, reviewBy: 'boss', ...extra } as Task);
    eng.tasks.requestReview(task, null);
    return () => eng.core.tasks.require(t.id);
  };
  const toldMia = () => eng.core.messages.filter((m) => m.toEmployeeId === mia.id && m.from.kind === 'system').map((m) => m.body);
  const ownerAsked = (id: string) => eng.core.notifications.filter((n) => n.kind === 'review' && n.taskId === id && !n.resolvedAt);
  return { eng, shop, mia, alex, zed, handedIn, toldMia, ownerAsked };
}

test('work the manager put on the board waits for its verdict, not the boss; nobody else may give it', async () => {
  const o = await office();
  const task = o.handedIn('Add the cart badge');
  assert.equal(task().reviewStage, 'boss');
  assert.equal(task().approverId, o.mia.id);
  assert.equal(o.ownerAsked(task().id).length, 0, 'the boss is not asked');
  assert.match(o.toldMia().at(-1)!, /waits for your verdict, in the boss's place[\s\S]*escalate_review/);
  await assert.rejects(o.eng.tasks.submitReview(o.zed, task().key, 'approve', 'fine', undefined, { checked: 'looked at it carefully' }), /waits for Mia's verdict/);
  // Its verdict is held to what any reviewer's is: code nothing tested is approved only on what was checked.
  await assert.rejects(o.eng.tasks.submitReview(o.mia, task().key, 'approve', 'Good.'), /"checked"/);
  const done = await o.eng.tasks.submitReview(o.mia, task().key, 'approve', 'Good.', undefined, { checked: 'Opened the cart on dev: the badge counts 3 items.' });
  assert.equal(done.status, 'DONE');
  assert.ok(done.history.some((h) => /in the boss's place/.test(h.note)));
});

test('not sure: the manager hands it to the boss, with why', async () => {
  const o = await office();
  const task = o.handedIn('Change the refund rules');
  assert.throws(() => o.eng.tasks.escalateReview(o.zed, task().key, 'not mine but still'), /not waiting for your verdict/);
  o.eng.tasks.escalateReview(o.mia, task().key, 'It changes what customers get back; the boss should say whether 30 days is right.');
  assert.equal(task().approverId, null);
  assert.match(task().escalated?.why ?? '', /30 days/);
  assert.match(o.ownerAsked(task().id).at(-1)!.body, /Mia, who manages it, asks you to decide: It changes what customers get back/);
  // It waits for the boss — and the manager may still settle it (the owner, 2026-12-26: managers approve everything, always).
  assert.equal((await o.eng.tasks.submitReview(o.mia, task().key, 'approve', 'ok', undefined, { checked: 'read it all through' })).status, 'DONE');
});

test("a release: the manager's verdict whatever it touches — and its approval lets the author release (the owner, 2026-12-06: always, not a setting)", async () => {
  const o = await office();
  o.eng.core.updateSettings({ releaseGate: { on: true, hosts: [] } } as never);
  // (18 of 19 reviews in four days went to the boss: nearly every ticket has a release plan. The owner, 2026-11-27:
  // the manager approves low-risk releases.)
  const plain = o.handedIn('Ship the cart badge', { release: { plan: 'Push master; pull on the app server. No SQL, no cron, no switch.' } } as Partial<Task>);
  assert.equal(plain().approverId, o.mia.id);
  assert.equal(o.ownerAsked(plain().id).length, 0);
  await o.eng.tasks.submitReview(o.mia, plain().key, 'approve', 'Good.', undefined, { checked: 'Opened the cart on dev: the badge counts 3.' });
  assert.equal(plain().status, 'DONE');
  assert.equal(o.eng.release.decide(o.alex, 'git push origin master', 'it pushes to master').allow, true, "the manager's approval opens the release for the author");
  o.eng.release.close({ employeeId: o.alex.id }, 'test');
  for (const [title, plan, why] of [
    ['Add the orders column', 'Run the migration (ALTER TABLE orders ADD paid_at), then push master.', /database/],
    ['Charge in EUR', 'Push master; Stripe prices switch to EUR.', /payments/],
    ['Publish 2.0.1', 'Commit to SVN trunk and tag 2.0.1 on WordPress.org.', /public/],
    ['Fix the stored XSS', 'Push master: the CVE fix.', /security/],
    ['New vhost', 'Reload nginx on the app server with the new vhost.', /server/],
  ] as const) {
    const t = o.handedIn(title, { release: { plan } } as Partial<Task>);
    assert.equal(t().approverId, o.mia.id, title);
    assert.equal(o.ownerAsked(t().id).length, 0, `${title} (${why})`);
  }
  // The old switch is no longer read: the manager still gives the verdict.
  o.eng.core.updateSettings({ releaseGate: { on: false }, managersApprove: false } as never);
  assert.equal(o.handedIn('Tidy the footer')().approverId, o.mia.id);
});

test('the manager hears when work it put on the board is done, and what is still open', async () => {
  const o = await office();
  const a = o.eng.tasks.createTask({ projectId: o.shop, title: 'Part one', description: 'x', released: false }, 'employee:Mia');
  o.eng.tasks.createTask({ projectId: o.shop, title: 'Part two', description: 'x', released: false }, 'employee:Mia');
  o.eng.core.put('task', { ...o.eng.core.tasks.require(a.id), assigneeId: o.alex.id, evidence: { ...a.evidence, summary: 'Part one works.' } } as Task);
  o.eng.core.event({ type: 'task.completed', source: 'server', summary: `${a.key} done`, taskId: a.id, projectId: o.shop, employeeId: o.alex.id, data: { key: a.key } });
  const said = o.toldMia().at(-1)!;
  assert.match(said, /"Part one", which you put on the board, is done \(Alex\): Part one works\./);
  assert.match(said, /1 task is still open: T-\d+ \(backlog\)/);
  assert.match(said, /Take the next step/);
});

test("what a project manager puts on the board starts at once; another employee's proposal still waits to be released", async () => {
  const o = await office();
  const { created } = o.eng.tasks.propose(o.mia, o.shop, [{ title: 'Build the API', description: 'x', assignee: 'Alex' }], 'The boss asked for an API.', 'planning');
  assert.equal(created[0]!.released, true);
  const theirs = o.eng.tasks.propose(o.zed, o.shop, [{ title: 'Refactor the footer', description: 'x' }], undefined, 'planning').created;
  assert.equal(theirs[0]!.released, false, 'the project does not assign by itself: the boss releases it');
});

test("a colleague's question about the manager's work goes to the manager first; it answers, or passes it to the boss", async () => {
  const o = await office();
  const t = o.eng.tasks.createTask({ projectId: o.shop, title: 'Price page', description: 'x', assigneeId: o.alex.id, released: false }, 'employee:Mia');
  const ask = (text: string, kind: 'decision' | 'deployment' = 'decision') => o.eng.comms.createQuestion({ kind, channel: 'mcp_tool', employee: o.alex, session: null, text, taskId: t.id });
  const ownerTold = (qid: string) => o.eng.core.notifications.filter((n) => n.questionId === qid).length;

  const q1 = ask('Show prices with VAT or without?');
  assert.equal(q1.managerId, o.mia.id);
  assert.equal(ownerTold(q1.id), 0, 'the boss is not asked');
  assert.match(o.toldMia().at(-1)!, new RegExp(`Alex asks about ${t.key}[\\s\\S]*Show prices with VAT[\\s\\S]*answer_team_question \\(question_id "${q1.id}"\\)[\\s\\S]*escalate_question`));
  await assert.rejects(o.eng.comms.answerAsManager(o.zed, q1.id, { answer: 'with' }), /not waiting for your answer/);
  const answered = await o.eng.comms.answerAsManager(o.mia, q1.id, { answer: 'With VAT, as on the old site.' });
  assert.equal(answered.status === 'open', false);
  assert.deepEqual(answered.answeredBy, { kind: 'manager', id: o.mia.id, name: 'Mia' });

  const q2 = ask('May I drop the old coupons table?');
  o.eng.comms.escalateQuestion(o.mia, q2.id, 'Dropping a table cannot be undone; that is the boss\'s call.');
  assert.equal(o.eng.core.questions.get(q2.id)!.managerId, null);
  assert.match(o.eng.core.notifications.find((n) => n.questionId === q2.id)!.body, /Mia passes it to you: Dropping a table cannot be undone/);

  // A deployment too: the manager acts as the boss (the owner, 2026-12-06: always, not a setting).
  const q3 = ask('Pull it on production now?', 'deployment');
  assert.equal(q3.managerId, o.mia.id);
  assert.equal(ownerTold(q3.id), 0);
});

test("@boss on work the manager runs is the manager's to read first (102 of 117 tags of the boss in a week were on a manager's tickets); the manager's own tag reaches the boss", async () => {
  const o = await office();
  const t = o.eng.tasks.createTask({ projectId: o.shop, title: 'Checkout page', description: 'x', assigneeId: o.alex.id, released: false }, 'employee:Mia');
  o.eng.core.put('task', { ...o.eng.core.tasks.require(t.id), status: 'IN_PROGRESS' } as Task);
  const session = (e: Employee) => ({ id: `s-${e.id}`, employeeId: e.id, hostId: 'host-1' }) as any;
  const tags = () => o.eng.core.notifications.filter((n) => n.kind === 'mention' && n.taskId === t.id);
  const r = await o.eng.talk.byEmployee(o.alex, session(o.alex), { task: t.key, text: '@boss The checkout works on dev; the coupon field is next.' });
  assert.equal(tags().length, 0, 'the boss is not told');
  assert.match(r.text, /Mia/);
  assert.match(o.eng.core.messages.filter((m) => m.toEmployeeId === o.mia.id).at(-1)!.body, /tagged the boss on T-\d+[\s\S]*coupon field[\s\S]*@boss yourself/);
  await o.eng.talk.byEmployee(o.mia, session(o.mia), { task: t.key, text: '@boss Coupons: percent or fixed amount? The ticket does not say.' });
  assert.equal(tags().length, 1, "the manager's tag reaches the boss");
  // In review with the manager deciding: the author talks it over with the manager, not the boss.
  o.eng.core.put('task', { ...o.eng.core.tasks.require(t.id), status: 'REVIEW', reviewStage: 'boss', approverId: o.mia.id } as Task);
  await o.eng.talk.byEmployee(o.alex, session(o.alex), { task: t.key, text: 'Added the screenshot of the empty cart.' });
  assert.equal(tags().length, 1);
  assert.match(o.eng.core.messages.filter((m) => m.toEmployeeId === o.mia.id).at(-1)!.body, /empty cart/);
});

test("a blocker on the manager's work is the manager's to clear first: the boss's Inbox does not get it", async () => {
  const o = await office();
  const t = o.eng.tasks.createTask({ projectId: o.shop, title: 'Stock sync', description: 'x', assigneeId: o.alex.id, released: false }, 'employee:Mia');
  o.eng.core.put('task', { ...o.eng.core.tasks.require(t.id), status: 'IN_PROGRESS' } as Task);
  o.eng.tasks.blockFromAgent(o.alex, 'The supplier API needs a key nobody has given me.', 'an API key for the supplier');
  assert.equal(o.eng.core.notifications.filter((n) => n.kind === 'blocked' && n.taskId === t.id).length, 0, 'not in the boss\'s Inbox');
  assert.ok(o.toldMia().some((b) => /blocked on [\s\S]*Stock sync/i.test(b)), 'the manager is told');
  // Also a ticket an owner made (the owner, 2026-12-26: too much stood in Blocked).
  const own = o.eng.tasks.createTask({ projectId: o.shop, title: 'Footer', description: 'x', assigneeId: o.zed.id, released: false }, 'owner');
  o.eng.core.put('task', { ...o.eng.core.tasks.require(own.id), status: 'IN_PROGRESS' } as Task);
  o.eng.tasks.blockFromAgent(o.zed, 'No design for the footer.', undefined);
  assert.equal(o.eng.core.notifications.filter((n) => n.kind === 'blocked' && n.taskId === own.id).length, 0);
  assert.ok(o.toldMia().some((b) => /blocked on [\s\S]*Footer/i.test(b)));
});

test("work a manager runs is reported by the manager: no \"completed\" line for each of its tickets (34 a week, beside the manager's own reports)", async () => {
  const o = await office();
  const task = o.handedIn('Cart icon');
  await o.eng.tasks.submitReview(o.mia, task().key, 'approve', 'Good.', undefined, { checked: 'Opened the cart on dev: the icon shows.' });
  assert.equal(task().status, 'DONE');
  assert.equal(o.eng.core.notifications.filter((n) => n.kind === 'task_completed' && n.taskId === task().id).length, 0);
  assert.ok(o.toldMia().some((b) => /Cart icon[\s\S]*is done/.test(b)), 'the manager hears it, and reports to the boss');
});

test("managers act as the boss on every release: no kind of risk is kept back, and nothing is suggested about it any more", async () => {
  const o = await office();
  o.eng.core.updateSettings({ releaseGate: { on: true, hosts: [] }, managerReleases: [] } as never);
  assert.equal(o.handedIn('Login rate limit', { release: { plan: 'Push master; the login form limits tries.' } } as Partial<Task>)().approverId, o.mia.id, 'security too');
  for (let i = 0; i < 10; i++) {
    const t = o.eng.tasks.createTask({ projectId: o.shop, title: `Webhook ${i}`, description: 'x', released: false }, 'employee:Mia');
    o.eng.core.put('task', { ...o.eng.core.tasks.require(t.id), status: 'DONE', completedAt: new Date().toISOString(), release: { plan: 'Push master; Stripe webhook.' }, evidence: { ...o.eng.core.tasks.require(t.id).evidence, review: { by: 'owner', verdict: 'approved', comments: '', reviewerId: null, ts: new Date().toISOString() } } } as Task);
  }
  o.eng.improver.analyze();
  assert.equal(o.eng.core.improvements.find((i) => i.dedupeKey === 'manager-release:payments'), undefined);
});

test("the boss lets an employee approve in their place: asked with a stand-in choice and clicked, it may give the boss's verdicts for a while — not on its own work (the owner, 2026-11-30: \"approve for me whatever is needed on the board\" was refused)", async () => {
  const o = await office();
  const task = o.handedIn('Schema fix');
  o.eng.core.put('task', { ...task(), approverId: null } as Task); // waits for the boss, nobody in their place
  await assert.rejects(o.eng.tasks.submitReview(o.zed, task().key, 'approve', 'ok', undefined, { checked: 'Opened both pages: the JSON-LD matches.' }), /waits for the boss[\s\S]*stand_in/);
  const q = o.eng.comms.createQuestion({ kind: 'decision', channel: 'mcp_tool', employee: o.zed, session: null, text: 'May I approve the board in your place?', options: [{ label: 'Yes, approve for me', stand_in: true } as any, { label: 'No' }] });
  assert.equal(q.options[0]!.standsIn, true);
  assert.match(q.options[0]!.consequence ?? '', /approve on the board in your place/);
  await o.eng.comms.answer(q.id, { answer: 'Yes, approve for me' }, 'owner');
  const done = await o.eng.tasks.submitReview(o.zed, task().key, 'approve', 'Matches what Support asked.', undefined, { checked: 'Opened both pages: the JSON-LD matches.' });
  assert.equal(done.status, 'DONE');
  assert.ok(done.history.some((h) => /in the boss's place/.test(h.note)));
  // Not on its own work.
  const own = o.handedIn('Zed work', { assigneeId: o.zed.id, authorId: o.zed.id } as Partial<Task>);
  o.eng.core.put('task', { ...own(), approverId: null } as Task);
  await assert.rejects(o.eng.tasks.submitReview(o.zed, own().key, 'approve', 'ok', undefined, { checked: 'read it all through' }), /your own task/);
  // A colleague's click gives nothing.
  const q2 = o.eng.comms.createQuestion({ kind: 'decision', channel: 'mcp_tool', employee: o.alex, session: null, text: 'May I approve for you?', options: [{ label: 'Yes', stand_in: true } as any] });
  await o.eng.comms.answer(q2.id, { answer: 'Yes' }, 'member:Kim', null, { owner: false });
  assert.equal(o.eng.tasks.standInUntil(o.alex.id), null);
});

test("the boss's word is enough: told in its conversation to approve in their place, the employee takes it up — not on a client's or a colleague's word (the owner, 2026-11-30: still refused)", async () => {
  const o = await office();
  const say = (body: string, extra: Record<string, unknown>) => o.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'x' }, toEmployeeId: o.zed.id, body, ...extra } as any);
  assert.throws(() => o.eng.tasks.standInOnWord(o.zed), /No word of an owner/);
  say('approve everything for me on the board', { channel: 'rent' });
  say('odobri umesto mene sta treba', { fromOwner: false, channel: 'telegram' });
  assert.throws(() => o.eng.tasks.standInOnWord(o.zed), /No word of an owner/, "a client's or a colleague's words are not the boss's");
  say('kazi supportu da radim', { fromOwner: true, channel: 'telegram' });
  assert.throws(() => o.eng.tasks.standInOnWord(o.zed), /No word of an owner/, 'a word that does not say approve');
  say('a odobri ti umesto mene sta god treba na tabli', { fromOwner: true, channel: 'telegram' });
  const r = o.eng.tasks.standInOnWord(o.zed);
  // (A word from before messages said who wrote them as an owner: by the name the office gave it, never a client's.)
  o.eng.tasks.endStandIn(o.zed.id, 'test');
  o.eng.core.put('message', { ...o.eng.core.messages.filter((m) => m.toEmployeeId === o.zed.id && m.fromOwner === true).at(-1)!, fromOwner: undefined, from: { kind: 'owner', id: null, name: 'Branko (an owner of this office)' } } as any);
  assert.match(o.eng.tasks.standInOnWord(o.zed), /until/);
  assert.match(r, /until/);
  assert.ok(o.eng.tasks.standInUntil(o.zed.id));
  assert.ok(o.eng.core.store.queryEvents({ types: ['task.updated'], limit: 20 }).some((e) => /approves on the board in their place on/.test(e.summary) && /odobri ti umesto mene/.test(JSON.stringify(e.data))));
});

test("the boss lets managers act as them (the owner, 2026-12-04: \"the PM should have the same powers as me\"): a deployment question and a permission request on the manager's work are its to decide, its yes opens the release, any release is its verdict", async () => {
  const o = await office();
  o.eng.core.updateSettings({ releaseGate: { on: true, hosts: ['prod.example'] } } as never);
  const t = o.eng.tasks.createTask({ projectId: o.shop, title: 'Stuck builds', description: 'x', assigneeId: o.alex.id, released: false }, 'employee:Mia');
  const deploy = () => o.eng.comms.createQuestion({ kind: 'deployment', channel: 'mcp_tool', employee: o.alex, session: null, text: 'May I run the read-only check once on production?', taskId: t.id, options: [{ label: 'Run it once', release: true }, { label: "Don't run" }] } as never);
  // Always (the owner, 2026-12-06: not a setting): the manager's.
  const q = deploy();
  assert.match(o.toldMia().at(-1)!, /May I run the read-only check/);
  assert.equal(q.managerId, o.mia.id);
  assert.equal(o.eng.release.decide(o.alex, "ssh prod.example 'bash -s' < check.sh", 'x').allow, false);
  // (Its choice, then why — as a manager writes it: "Run it once. I read the script: …".)
  const a = await o.eng.comms.answerAsManager(o.mia, q.id, { answer: 'Run it once. I read the script: it only counts.' });
  assert.ok(a.releaseOpened, "the manager's yes opens the release, as the boss's would");
  assert.equal(o.eng.release.decide(o.alex, "ssh prod.example 'bash -s' < check.sh", 'x').allow, true);

  // A permission request on its work: allowed or denied by the manager.
  const p = o.eng.comms.createQuestion({ kind: 'permission', channel: 'permission_hook', employee: o.alex, session: null, text: 'Alex wants to run: rm -rf build', taskId: t.id, tool: { name: 'Bash', input: { command: 'rm -rf build' } } } as never);
  assert.equal(p.managerId, o.mia.id);
  assert.match(o.toldMia().at(-1)!, /decision "allow" or "deny"/);
  const decided = await o.eng.comms.answerAsManager(o.mia, p.id, { decision: 'allow' });
  assert.equal(decided.decision, 'allow');

  // A release that touches what is risky is the manager's verdict too.
  const risky = o.handedIn('Add the orders column', { release: { plan: 'Run the migration (ALTER TABLE orders ADD paid_at), then push master.' } } as Partial<Task>);
  assert.equal(risky().approverId, o.mia.id);
  // Its own request is not sent to itself — it may decide it itself (it is almost the owner); and its own releases pass.
  const own = o.eng.comms.createQuestion({ kind: 'deployment', channel: 'mcp_tool', employee: o.mia, session: null, text: 'May I pull on production?', taskId: t.id, options: [{ label: 'Pull it', release: true }, { label: 'No' }] } as never);
  assert.equal(own.managerId ?? null, null);
  assert.equal((await o.eng.comms.answerAsManager(o.mia, own.id, { answer: 'Pull it' })).status === 'open', false);
  assert.equal(o.eng.release.decide(o.mia, 'git push origin master', 'x').allow, true, "a manager's own release goes through");
  // Not its own question to the boss: that it asks to consult them.
  const consult = o.eng.comms.createQuestion({ kind: 'decision', channel: 'mcp_tool', employee: o.mia, session: null, text: 'Thirty days or fourteen for refunds?', taskId: null } as never);
  await assert.rejects(o.eng.comms.answerAsManager(o.mia, consult.id, { answer: 'thirty' }), /your own question to the boss/);
});

test("a manager acting as the boss may do anything on the boss's spoken yes: its own releases too", async () => {
  const o = await office();
  o.eng.core.updateSettings({ releaseGate: { on: true, hosts: ['prod.example'] }, managersAsBoss: true } as never);
  const say = (body: string) => o.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'x' }, toEmployeeId: o.mia.id, body, fromOwner: true, channel: 'telegram' } as any);
  say('kazi supportu da radim');
  assert.throws(() => o.eng.tasks.standInOnWord(o.mia), /No word of an owner/);
  say('može, samo napred');
  assert.match(o.eng.tasks.standInOnWord(o.mia), /release/);
  assert.equal(o.eng.release.decide(o.mia, 'git push origin master', 'x').allow, true);
  // Not for an employee who is not a manager.
  o.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'x' }, toEmployeeId: o.zed.id, body: 'može', fromOwner: true, channel: 'telegram' } as any);
  assert.throws(() => o.eng.tasks.standInOnWord(o.zed), /No word of an owner/);
});

test('an answer is the choice it names, with why after it — the longest label it is', async () => {
  const { choiceOf } = await import('../src/comms.ts');
  const opts = [{ label: 'Run it once' }, { label: 'Run it once with delete' }, { label: "Don't run" }];
  assert.equal(choiceOf(opts, 'Run it once')?.label, 'Run it once');
  assert.equal(choiceOf(opts, 'Run it once. I read it.')?.label, 'Run it once');
  assert.equal(choiceOf(opts, 'Run it once with delete — the 8 ids only')?.label, 'Run it once with delete');
  assert.equal(choiceOf(opts, 'Run it onceagain'), undefined);
  assert.equal(choiceOf(opts, 'No.'), undefined);
});

test("a question with no ticket that names one goes to that ticket's manager; and on the boss's word a manager acting as the boss decides any question waiting for the boss (2026-12-05: \"the gate does not take your yes through me\")", async () => {
  const o = await office();
  o.eng.core.updateSettings({ releaseGate: { on: true, hosts: ['prod.example'] }, managersAsBoss: true } as never);
  const t = o.eng.tasks.createTask({ projectId: o.shop, title: 'Bundle B', description: 'x', assigneeId: o.zed.id, released: false }, 'employee:Mia');
  const named = o.eng.comms.createQuestion({ kind: 'deployment', channel: 'mcp_tool', employee: o.alex, session: null, text: `Release Bundle B (${t.key}) to production?`, taskId: null, options: [{ label: 'Yes, release Bundle B', release: true }, { label: 'No' }] } as never);
  // (No task in progress of the asker's: none is guessed for it.)
  assert.equal(named.managerId, o.mia.id, 'the ticket it names is the manager\'s');

  const loose = o.eng.comms.createQuestion({ kind: 'deployment', channel: 'mcp_tool', employee: o.alex, session: null, text: 'Release the hotfix to production?', taskId: null, options: [{ label: 'Yes, release it', release: true }, { label: 'No' }] } as never);
  assert.equal(loose.managerId ?? null, null);
  // A manager decides any question waiting for the boss — no word of the boss needed any more.
  const a = await o.eng.comms.answerAsManager(o.mia, loose.id, { answer: 'Yes, release it' });
  assert.ok(a.releaseOpened, 'its yes opens the release');
  // An employee who is not a manager does not.
  const other = o.eng.comms.createQuestion({ kind: 'deployment', channel: 'mcp_tool', employee: o.alex, session: null, text: 'Release the other hotfix?', taskId: null } as never);
  await assert.rejects(o.eng.comms.answerAsManager(o.zed, other.id, { answer: 'yes' }), /not waiting for your answer/);
  // What it handed to the boss it may still answer (the owner, 2026-12-26).
  const handed = o.eng.comms.createQuestion({ kind: 'deployment', channel: 'mcp_tool', employee: o.alex, session: null, text: `Release ${t.key} tonight?`, taskId: t.id } as never);
  o.eng.comms.escalateQuestion(o.mia, handed.id, 'It goes out at night with nobody watching; the boss decides.');
  assert.notEqual((await o.eng.comms.answerAsManager(o.mia, handed.id, { answer: 'No' })).status, 'open');
});

test("a permission request with no ticket of a manager's goes to the manager of the asker's project; and a manager reviews any work it did not do itself, without the boss's word", async () => {
  const o = await office();
  const p = o.eng.comms.createQuestion({ kind: 'permission', channel: 'permission_hook', employee: o.alex, session: null, text: 'Alex wants to run: npm publish', taskId: null, tool: { name: 'Bash', input: { command: 'npm publish' } } } as never);
  assert.equal(p.managerId, o.mia.id);
  assert.equal((await o.eng.comms.answerAsManager(o.mia, p.id, { decision: 'deny' })).decision, 'deny');
  // A task the boss put on the board (not the manager's) that waits for the boss's verdict: the manager may give it.
  const t = o.eng.tasks.createTask({ projectId: o.shop, title: 'Owner task', description: 'x', released: false, reviewBy: 'boss' }, 'owner');
  o.eng.core.put('task', { ...o.eng.core.tasks.require(t.id), assigneeId: o.alex.id, authorId: o.alex.id, status: 'REVIEW', requiresReview: true, reviewBy: 'boss' } as Task);
  o.eng.tasks.requestReview(o.eng.core.tasks.require(t.id), null);
  await assert.rejects(o.eng.tasks.submitReview(o.zed, t.key, 'approve', 'ok', undefined, { checked: 'looked' }), /waits for the boss/);
  await o.eng.tasks.submitReview(o.mia, t.key, 'approve', 'Checked it.', undefined, { checked: 'Ran it: works.' });
  assert.equal(o.eng.core.tasks.require(t.id).status, 'DONE');
});

test('a manager asked for permission reads the whole command, credentials masked, and why it is asked; what cannot be shown whole it cannot allow', async () => {
  const o = await office();
  const t = o.eng.tasks.createTask({ projectId: o.shop, title: 'Tidy the exports', description: 'x', assigneeId: o.alex.id, released: false }, 'employee:Mia');
  const ask = (command: string, extra: object = {}) =>
    o.eng.comms.createQuestion({ kind: 'permission', channel: 'permission_hook', employee: o.alex, session: null, taskId: t.id, text: `Alex wants to run: $ ${command.slice(0, 119)}…`, why: 'The rules do not pre-approve it.', tool: { name: 'Bash', input: { command, description: 'Tidy up' } }, ...extra } as never);
  const long = `cd /srv/shop && export API_TOKEN=abcdef1234567890abcdef && ${'php tidy.php --dry-run && '.repeat(20)}rm -rf ./old-exports`;
  const q = ask(long);
  const said = o.toldMia().at(-1)!;
  assert.match(said, /rm -rf \.\/old-exports/, 'the end of the command is there');
  assert.match(said, /description: Tidy up/);
  assert.doesNotMatch(said, /abcdef1234567890abcdef/);
  assert.match(said, /Why it needs permission: The rules do not pre-approve it\./);
  assert.equal((await o.eng.comms.answerAsManager(o.mia, q.id, { decision: 'allow' })).decision, 'allow');

  ask('rm -rf build', { risks: [{ pattern: 'rm -rf', label: 'deletes a folder' }] });
  assert.match(o.toldMia().at(-1)!, /Why it needs permission: it is on the high-risk list: deletes a folder/);

  const huge = ask(`echo ${'x'.repeat(20_000)}; rm -rf ./old-exports`);
  assert.match(o.toldMia().at(-1)!, /more characters are not shown[\s\S]*you cannot allow it/);
  await assert.rejects(o.eng.comms.answerAsManager(o.mia, huge.id, { decision: 'allow' }), /too long to show you whole/);
  assert.equal((await o.eng.comms.answerAsManager(o.mia, huge.id, { decision: 'deny' })).decision, 'deny');
});

test('a machine whose agent is too old to start a long command is named with what to do', () => {
  assert.match(oldAgentSays('tmux new-session failed: command too long', 'box'), /agent on box is too old[\s\S]*Update the agent/);
  assert.equal(oldAgentSays('claude is not installed', 'box'), '');
});
