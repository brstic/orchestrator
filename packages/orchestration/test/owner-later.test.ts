/**
 * A request only an owner may decide, not decided in time (docs/HELD-REQUESTS.md, "Not decided in 15 minutes"): the
 * session goes on, the request stays; a late yes lets exactly that call through, once, within an hour of the click.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host, Question } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

import { callMark } from '../src/owner-later.ts';

const MIN = 60_000;
const PAYS = 'curl https://api.stripe.com/v1/charges -u sk_live_a1B2c3D4e5F6g7H8i9J0k1L2: -d amount=100';
type Files = Array<{ path: string; sha: string | null }>;
type Said = { requestId: string; decision: string; reason: string };

async function office(store = new Store(':memory:'), first = true) {
  const answers: Said[] = [];
  const net = { up: true };
  const lookedWith: unknown[] = [];
  // What the machine finds now, when the office looks (`files.now`).
  const disk: { files: Files; logs?: string[]; unsure?: string[] } = { files: [] };
  const link: AgentLink = {
    rpc: async (_h, rpc) => {
      if (rpc.method === 'files.now') lookedWith.push(rpc.params);
      return (rpc.method === 'files.now' ? { ...disk } : { ok: true }) as never;
    },
    isOnline: () => net.up,
    disconnect: () => undefined,
    respondHook: (_h, requestId, output) => {
      if (!net.up) return false;
      const o = (output as any)?.hookSpecificOutput ?? {};
      answers.push({ requestId, decision: o.permissionDecision ?? o.decision?.behavior ?? 'none', reason: o.permissionDecisionReason ?? o.decision?.message ?? '' });
      return true;
    },
  };
  const eng = new Engine({ store, agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 0 } }, { send: () => undefined });
  const at = new Date().toISOString();
  if (first) {
    eng.core.put('host', { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: at, lastSeenAt: null, revokedAt: null, local: true } as Host);
    const shop = (await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } })).id;
    for (const [name, roleKey] of [['Mia', 'pm'], ['Alex', 'backend'], ['Zed', 'frontend']] as const) {
      const e = eng.employees.create({ name, roleKey, projectId: shop, hostId: 'host-1', workingDir: '/tmp/x' }) as Employee;
      eng.core.put('session', { id: `s-${name}`, employeeId: e.id, hostId: 'host-1', origin: 'managed', mode: 'interactive_cli', tmuxPane: '%1', cwd: '/tmp/x', claudeSessionId: 'c', status: 'running', activity: 'working', activitySince: at, startedAt: at, control: 'AGENT_CONTROLLED', capabilities: { hooks: true }, inTurn: true } as unknown as AgentSession);
    }
  }
  const who = (name: string) => eng.core.employees.find((e) => e.name === name)!;
  let n = 0;
  const run = (name: string, command: string, o: { cwd?: string; input?: object; held?: boolean; event?: string; files?: Files | null; unsure?: string[] } = {}) => {
    const requestId = `h-${++n}`;
    const held = o.held !== false;
    eng.hooks.onHookRequest('host-1', requestId, { id: o.event ?? `r-${Date.now()}-${Math.random()}`, ts: at, hostSeq: n, sessionId: `s-${name}`, tmuxPane: '%1', payload: { session_id: 'c', cwd: o.cwd ?? '/tmp/x', hook_event_name: held ? 'PreToolUse' : 'PermissionRequest', tool_name: 'Bash', tool_input: { command, ...o.input }, ...(o.files === null ? {} : { orch_files: { files: o.files ?? [], unsure: o.unsure ?? [] } }), ...(held ? { orch_policy: 'high_risk_held', orch_held_for: 'pattern' } : { orch_policy: 'high_risk' }) } } as never);
    return { requestId, answer: () => answers.find((a) => a.requestId === requestId) };
  };
  const asked = (name: string) => eng.core.questions.filter((q) => q.employeeId === who(name).id);
  const task = (name: string, title: string) => {
    const t = eng.tasks.createTask({ projectId: who(name).projectId!, title, description: 'x', released: false }, 'employee:Mia');
    return eng.core.put('task', { ...eng.core.tasks.require(t.id), assigneeId: who(name).id, status: 'IN_PROGRESS' } as never) as { id: string; key: string };
  };
  const told = (name: string) => eng.core.messages.filter((m) => m.toEmployeeId === who(name).id).map((m) => m.body);
  const later = (min: number) => eng.ownerLater.tick(Date.now() + min * MIN);
  const q = (id: string) => eng.core.questions.require(id) as Question;
  const activity = (name: string) => eng.core.sessions.require(`s-${name}`).activity;
  return { eng, answers, net, disk, lookedWith, run, asked, task, told, later, q, who, activity, store };
}
const yes = (o: Awaited<ReturnType<typeof office>>, id: string) => o.eng.comms.answer(id, { decision: 'allow' });

test('after 15 minutes the session goes on and the request stays open; it no longer shows as standing still', async () => {
  const o = await office();
  const t = o.task('Alex', 'Charge in EUR');
  const call = o.run('Alex', PAYS, { unsure: ['what pay.sh itself runs or loads'] });
  const [q] = o.asked('Alex');
  o.later(14);
  assert.equal(call.answer(), undefined);
  assert.equal(o.activity('Alex'), 'needs_approval');
  o.later(16);
  const said = call.answer()!;
  assert.equal(said.decision, 'deny');
  assert.match(said.reason, /not decided yet/i);
  assert.match(said.reason, /does not need/i);
  assert.match(said.reason, /do not look for another way/i);
  assert.match(said.reason, /sha256/);
  assert.ok(!said.reason.includes('a1B2c3D4e5'));
  assert.equal(o.q(q!.id).status, 'open');
  assert.ok(o.q(q!.id).goneOn);
  assert.ok(o.eng.core.notifications.find((x) => x.questionId === q!.id && !x.resolvedAt), 'still in the Inbox');
  assert.notEqual(o.activity('Alex'), 'needs_approval');
  // The machine's own word that the answer arrived changes nothing, nor does the end of the turn or of the session.
  o.eng.comms.hookSettled(call.requestId, 'delivered');
  o.eng.hooks.onHookRequest('host-1', 'stop-1', { id: 'stop-1', ts: '', hostSeq: 99, sessionId: 's-Alex', tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', hook_event_name: 'Stop' } } as never);
  assert.notEqual(o.activity('Alex'), 'needs_approval');
  o.eng.comms.sessionEnded('s-Alex');
  assert.equal(o.q(q!.id).status, 'open');
  // One answer only, however often it is looked at. Its ticket is the one it had.
  o.later(20);
  assert.equal(o.answers.filter((a) => a.requestId === call.requestId).length, 1);
  assert.equal(o.q(q!.id).taskId, t.id);
});

test('a request that others may decide is not let go: only what waits for an owner alone', async () => {
  const o = await office();
  const call = o.run('Alex', 'rm -rf /srv/shop/old', { held: true });
  o.later(60);
  assert.equal(call.answer(), undefined);
  assert.equal(o.asked('Alex')[0]!.goneOn, undefined);
});

test('a late yes lets the identical call through once and nothing else', async () => {
  const o = await office();
  o.run('Alex', PAYS, { unsure: ['what pay.sh itself runs or loads'] });
  const id = o.asked('Alex')[0]!.id;
  o.later(16);
  await yes(o, id);
  const message = o.told('Alex').at(-1)!;
  assert.match(message, /once/);
  assert.match(message, /still right/);
  assert.match(message, /sha256/);
  assert.ok(!message.includes('a1B2c3D4e5'));
  const until = Date.parse(o.q(id).allowedUntil!);
  assert.equal(until - Date.parse(o.q(id).answeredAt!), 60 * MIN);
  // Not another command, folder, way to run it, or colleague.
  for (const other of [o.run('Alex', PAYS + '0'), o.run('Alex', PAYS, { cwd: '/tmp/y' }), o.run('Alex', PAYS, { input: { run_in_background: true } }), o.run('Zed', PAYS)]) assert.equal(other.answer(), undefined);
  // Some other command of theirs that ran is not taken for this one.
  o.eng.comms.confirmBySignal('s-Alex', { tool: 'Bash', ran: true });
  assert.equal(o.q(id).status, 'delivered');
  const again = o.run('Alex', PAYS, { input: { description: 'Charge it now', timeout: 5000 } });
  assert.equal(again.answer()!.decision, 'allow');
  assert.ok(o.q(id).usedAt);
  const second = o.run('Alex', PAYS);
  assert.equal(second.answer(), undefined, 'asked again');
});

test('the yes ends an hour after the click', async () => {
  const o = await office();
  o.run('Alex', PAYS);
  const id = o.asked('Alex')[0]!.id;
  o.later(16);
  await yes(o, id);
  o.eng.core.put('question', { ...o.q(id), allowedUntil: new Date(Date.now() - 1000).toISOString() });
  const call = o.run('Alex', PAYS);
  assert.equal(call.answer(), undefined);
  o.later(1);
  assert.equal(o.q(id).status, 'superseded');
});

test('a no is told, and nothing is let through', async () => {
  const o = await office();
  o.run('Alex', PAYS);
  const id = o.asked('Alex')[0]!.id;
  o.later(16);
  await o.eng.comms.answer(id, { decision: 'deny', answer: 'Not this month.' });
  assert.match(o.told('Alex').at(-1)!, /refused[\s\S]*Not this month\./);
  assert.equal(o.run('Alex', PAYS).answer(), undefined);
});

test('who may decide does not change: neither a manager in the boss\'s place nor a colleague', async () => {
  const o = await office();
  o.eng.tasks.standIn(o.who('Mia').id, 4, 'The boss');
  o.run('Alex', PAYS);
  const id = o.asked('Alex')[0]!.id;
  o.later(16);
  await assert.rejects(o.eng.comms.answerAsManager(o.who('Mia'), id, { decision: 'allow' }), /only the boss/);
  await assert.rejects(o.eng.comms.answer(id, { decision: 'allow' }, 'person:Kim', null, { owner: false }), /only an owner/);
});

test('an identical call joins the request that waits; a variant is a request of its own', async () => {
  const o = await office();
  const first = o.run('Alex', PAYS);
  const twin = o.run('Alex', PAYS);
  assert.equal(twin.answer()!.decision, 'deny', 'the first one is still held');
  assert.equal(o.asked('Alex').length, 1);
  o.later(16);
  assert.ok(first.answer());
  const again = o.run('Alex', PAYS);
  assert.equal(again.answer()!.decision, 'deny');
  assert.match(again.answer()!.reason, /already waits/);
  assert.equal(o.asked('Alex').length, 1);
  assert.equal(o.run('Alex', PAYS + '0').answer(), undefined);
  assert.equal(o.asked('Alex').length, 2);
});

test('closed or cancelled, a ticket takes its waiting requests and unused permissions with it', async () => {
  const o = await office();
  const t = o.task('Alex', 'Charge in EUR');
  const gone = o.run('Alex', PAYS);
  const allowed = 'curl https://api.stripe.com/v1/refunds -d charge=ch_1';
  o.run('Alex', allowed);
  const [a, b] = o.asked('Alex');
  o.later(16);
  assert.ok(gone.answer());
  await yes(o, b!.id);
  const held = o.run('Alex', 'curl https://api.stripe.com/v1/payouts -d amount=5');
  o.eng.tasks.cancel(t.id, 'Not wanted any more', 'owner', 'The boss');
  for (const q of o.asked('Alex')) assert.equal(o.q(q.id).status, 'superseded');
  assert.equal(held.answer()!.decision, 'deny');
  await assert.rejects(yes(o, a!.id), /no longer open/);
  assert.equal(o.run('Alex', allowed).answer(), undefined);
});

test('a restart of the office keeps the request and the permission; the machine sending the call again gets the same answer', async () => {
  const o = await office();
  o.run('Alex', PAYS, { event: 'ev-1' });
  const other = 'curl https://api.stripe.com/v1/refunds -d charge=ch_1';
  o.run('Alex', other);
  const [a, b] = o.asked('Alex');
  o.later(16);
  await yes(o, b!.id);
  const n = await office(o.store, false);
  await n.eng.start();
  try {
    assert.equal(n.q(a!.id).status, 'open');
    const resent = n.run('Alex', PAYS, { event: 'ev-1' });
    assert.match(resent.answer()!.reason, /not decided yet/i);
    assert.equal(n.run('Alex', other).answer()!.decision, 'allow');
  } finally {
    n.eng.stop();
  }
});

test('the machine is out of reach: the call is let go when it is back, and a permission not delivered is not spent', async () => {
  const o = await office();
  const call = o.run('Alex', PAYS);
  const id = o.asked('Alex')[0]!.id;
  o.net.up = false;
  o.later(16);
  assert.equal(o.q(id).goneOn, undefined);
  o.net.up = true;
  o.later(17);
  assert.equal(call.answer()!.decision, 'deny');
  await yes(o, id);
  o.net.up = false;
  o.run('Alex', PAYS, { event: 'ev-9' });
  assert.equal(o.q(id).usedAt ?? null, null);
  o.net.up = true;
  assert.equal(o.run('Alex', PAYS, { event: 'ev-9' }).answer()!.decision, 'allow');
  // The same held call sent again by its machine (the answer was lost on the way): the same answer, not a second run.
  assert.equal(o.run('Alex', PAYS, { event: 'ev-9' }).answer()!.decision, 'allow');
  assert.equal(o.run('Alex', PAYS).answer(), undefined);
});

test('a permission prompt (not a held call) is let go in its own shape', async () => {
  const o = await office();
  const call = o.run('Alex', PAYS, { held: false });
  o.later(16);
  assert.equal(call.answer()!.decision, 'deny');
  assert.match(call.answer()!.reason, /not decided yet/i);
});

const PAY = '/tmp/x/pay.sh';
const RUNS = 'bash pay.sh && curl https://api.stripe.com/v1/charges';
const was: Files = [{ path: PAY, sha: 'aaa' }, { path: '/tmp/x/out.json', sha: null }];

for (const [what, now] of [
  ['changed', [{ path: PAY, sha: 'bbb' }, was[1]!]],
  ['gone', [{ path: PAY, sha: null }, was[1]!]],
  ['there now, and was not', [was[0]!, { path: '/tmp/x/out.json', sha: 'ccc' }]],
  ['one more than there were', [...was, { path: '/tmp/x/new', sha: 'ddd' }]],
] as Array<[string, Files]>) {
  test(`a late yes does not hold when a file the call names is ${what}: it is asked about again, and says why`, async () => {
    const o = await office();
    o.run('Alex', RUNS, { files: was });
    const id = o.asked('Alex')[0]!.id;
    o.later(16);
    await yes(o, id);
    const call = o.run('Alex', RUNS, { files: now });
    assert.equal(call.answer(), undefined);
    assert.equal(o.q(id).status, 'superseded');
    const next = o.asked('Alex').find((q) => q.status === 'open')!;
    assert.match(next.why, /allowed this before[\s\S]*changed after it was asked/);
    // The old yes does not come back with the old file.
    assert.equal(o.run('Alex', RUNS, { files: was }).answer(), undefined);
  });
}

test('a late yes holds while the files are what they were', async () => {
  const o = await office();
  o.run('Alex', RUNS, { files: was });
  const id = o.asked('Alex')[0]!.id;
  o.later(16);
  assert.match(o.answers.at(-1)!.reason, /noted what is in the files it names \(pay\.sh\)/);
  await yes(o, id);
  assert.equal(o.run('Alex', RUNS, { files: [was[1]!, was[0]!] }).answer()!.decision, 'allow');
});

test('the same call with a changed file does not join the old request: that one is over, and it is asked anew', async () => {
  const o = await office();
  o.run('Alex', RUNS, { files: was });
  const id = o.asked('Alex')[0]!.id;
  o.later(16);
  const call = o.run('Alex', RUNS, { files: [{ path: PAY, sha: 'bbb' }, was[1]!] });
  assert.equal(call.answer(), undefined);
  assert.equal(o.q(id).status, 'superseded');
  assert.equal(o.asked('Alex').filter((q) => q.status === 'open').length, 1);
});

test('the owner sees that a file changed while the request waited, and when it is as it was again', async () => {
  const o = await office();
  o.run('Alex', RUNS, { files: was });
  const id = o.asked('Alex')[0]!.id;
  const look = async (files: Files) => {
    o.disk.files = files;
    o.later(16);
    await new Promise((r) => setTimeout(r, 5));
    return o.q(id).filesChanged ?? [];
  };
  assert.deepEqual(await look(was), []);
  assert.deepEqual(await look([{ path: PAY, sha: 'bbb' }, was[1]!]), ['pay.sh']);
  // (What the machine does not say about is not called changed.)
  assert.deepEqual(await look([was[1]!]), []);
  assert.deepEqual(await look(was), []);
  assert.equal(o.q(id).status, 'open');
});

test('a log its machine no longer compares: the waiting request says so before it is decided, and a late yes then holds', async () => {
  const LOG = '/var/log/mail.log';
  const o = await office();
  o.run('Alex', RUNS, { files: [...was, { path: LOG, sha: 'l1' }] });
  const id = o.asked('Alex')[0]!.id;
  Object.assign(o.disk, { files: was, logs: [LOG], unsure: ['what mail.log says'] });
  o.later(16);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(o.q(id).files, { files: was, unsure: ['what mail.log says'] });
  // The machine is given the command: whether the log is only shown is for it to say.
  assert.equal((o.lookedWith.at(-1) as { command?: string }).command, RUNS);
  await yes(o, id);
  assert.equal(o.run('Alex', RUNS, { files: was }).answer()!.decision, 'allow');
});

test('a machine or worker that does not mark the files: its call waits for the owner as it always did', async () => {
  const o = await office();
  const call = o.run('Alex', PAYS, { files: null });
  const id = o.asked('Alex')[0]!.id;
  o.later(60);
  assert.equal(call.answer(), undefined);
  assert.equal(o.q(id).goneOn, undefined);
  assert.equal(o.activity('Alex'), 'needs_approval');
  // Nor is a permission given for one that did mark them used by one that does not.
  o.run('Zed', PAYS);
  o.later(76);
  await yes(o, o.asked('Zed')[0]!.id);
  assert.equal(o.run('Zed', PAYS, { files: null }).answer(), undefined);
});

test('a description counts for another tool than a command: people may receive it', () => {
  const call = (tool: string, description: string) => callMark({ tool, input: { command: 'x', to: 'a@example.com', description }, cwd: '/tmp/x', hostId: 'h', files: undefined });
  assert.equal(call('Bash', 'one'), call('Bash', 'two'));
  assert.notEqual(call('mcp__cal__invite_people', 'one'), call('mcp__cal__invite_people', 'two'));
});

// ── A yes that came to nothing (2026-12-23): whoever gave it, and the employee, are told once that it was not run. ──

const allowedLate = async (o: Awaited<ReturnType<typeof office>>, via?: 'telegram') => {
  o.task('Alex', 'Pay it');
  o.run('Alex', RUNS, { files: was });
  const id = o.asked('Alex')[0]!.id;
  o.later(16);
  await o.eng.comms.answer(id, { decision: 'allow' }, 'member:Ann', null, { owner: true, person: 'm-ann', via });
  return id;
};
const news = (o: Awaited<ReturnType<typeof office>>, id: string) => o.eng.core.notifications.filter((n) => n.questionId === id && !n.resolvedAt);
const notRunTold = (o: Awaited<ReturnType<typeof office>>) => o.told('Alex').filter((b) => /was NOT run/.test(b));

test('the hour goes by: the owner who allowed it and the employee are told once that it was not run', async () => {
  const o = await office();
  const id = await allowedLate(o);
  o.later(59);
  assert.equal(news(o, id).length, 0);
  for (const min of [61, 62, 90]) o.later(min);
  const [n, ...more] = news(o, id);
  assert.equal(more.length, 0, 'once');
  assert.deepEqual(n!.for, ['m-ann'], 'whoever allowed it');
  assert.equal(n!.notRun, true, 'it stays in front of them');
  assert.match(`${n!.title}\n${n!.body}`, /NOT run: what Alex was allowed\nThe hour a yes holds went by\. It is asked about again only if Alex tries it again/);
  assert.match(o.q(id).deliveryDetail!, /^Not run: the hour/);
  assert.equal(notRunTold(o).length, 1);
  assert.match(notRunTold(o)[0]!, /do not count the step as done[\s\S]*run the same call again: it is asked about again\. If it is not, say so on the ticket/);
});

test('the ticket is finished before the owner looked: that it was not run stays until they put it away', async () => {
  const o = await office();
  const id = await allowedLate(o);
  o.later(61);
  const task = o.eng.core.tasks.get(o.q(id).taskId!)!;
  // Something else about the same ticket goes with it, as before.
  o.eng.comms.notify({ kind: 'blocked', severity: 'warning', title: 'Alex is blocked', body: 'on something', taskId: task.id });
  await o.eng.tasks.finalize(task, { asItStands: true });
  assert.equal(task.status, 'DONE');
  assert.equal(o.eng.core.notifications.filter((n) => n.kind === 'blocked' && !n.resolvedAt).length, 0);
  const [n] = news(o, id);
  assert.ok(n && !n.readAt, 'still in front of the owner');
  o.eng.comms.resolveNotifications((x) => x.id === n!.id); // what Dismiss does
  assert.equal(news(o, id).length, 0);
});

test('a file changed: both are told once, and that it is asked about again', async () => {
  const o = await office();
  const id = await allowedLate(o);
  const now = [{ path: PAY, sha: 'bbb' }, was[1]!];
  o.run('Alex', RUNS, { files: now });
  o.run('Alex', RUNS, { files: now });
  o.later(61);
  assert.equal(news(o, id).length, 1);
  assert.match(news(o, id)[0]!.body, /^pay\.sh changed after it was asked\. It is asked about again, in a new request\./);
  assert.equal(notRunTold(o).length, 1);
  assert.match(notRunTold(o)[0]!, /do not send it once more/);
});

test('tried just after the hour, before the clock looked: told that it is asked about again', async () => {
  const o = await office();
  const id = await allowedLate(o);
  o.eng.core.put('question', { ...o.q(id), allowedUntil: new Date(Date.now() - 1000).toISOString() });
  o.run('Alex', RUNS, { files: was });
  o.later(1);
  assert.equal(o.asked('Alex').filter((q) => q.status === 'open').length, 1);
  assert.equal(news(o, id).length, 1);
  assert.match(news(o, id)[0]!.body, /asked about again, in a new request/);
  assert.equal(notRunTold(o).length, 1);
});

test('allowed, and the machine finds a file changed at the last moment: not shown as run', async () => {
  const detail = 'allowed, but not run: pay.sh changed after it was asked';
  // While the call was still held.
  let o = await office();
  let call = o.run('Alex', RUNS, { files: was });
  let id = o.asked('Alex')[0]!.id;
  await o.eng.comms.answer(id, { decision: 'allow' }, 'member:Ann', null, { owner: true, person: 'm-ann' });
  o.eng.comms.hookSettled(call.requestId, 'abandoned', detail);
  assert.deepEqual(news(o, id).map((n) => n.for), [['m-ann']]);
  assert.deepEqual(o.q(id).notRun, { why: 'pay.sh changed after it was asked', again: false });
  // On a late yes, which was already down as used.
  o = await office();
  id = await allowedLate(o);
  call = o.run('Alex', RUNS, { files: was });
  assert.equal(call.answer()!.decision, 'allow');
  o.eng.comms.hookSettled(call.requestId, 'abandoned', detail);
  assert.equal(o.q(id).status, 'superseded');
  assert.equal(news(o, id).length, 1);
  // (The machine's refusal told the employee.)
  assert.equal(notRunTold(o).length, 0);
});

test('allowed on Telegram: told there, and in the Inbox only when that does not arrive', async () => {
  for (const arrives of [true, false]) {
    const o = await office();
    const sent: string[][] = [];
    o.eng.comms.tellOnTelegram = async (...a) => (sent.push(a), arrives);
    const id = await allowedLate(o, 'telegram');
    o.later(61);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.slice(0, 2), ['m-ann', o.who('Alex').id]);
    assert.match(sent[0]![2]!, /You allowed this, but it was NOT run: the hour/);
    assert.equal(news(o, id).length, arrives ? 0 : 1);
  }
});

test('a yes that was used is not reported as not run', async () => {
  const o = await office();
  const id = await allowedLate(o);
  const call = o.run('Alex', RUNS, { files: was });
  o.eng.comms.hookSettled(call.requestId, 'delivered');
  o.later(61);
  assert.equal(o.q(id).status, 'confirmed');
  assert.equal(news(o, id).length + notRunTold(o).length, 0);
});
