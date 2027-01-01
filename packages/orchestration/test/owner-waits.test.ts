/**
 * Requests only an owner may decide (docs/HELD-REQUESTS.md, "Money and contacting people"): the manager is told that a
 * colleague waits, and a manager let approve in the boss's place is given what waits that it may decide.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host } from '@orchffice/contracts';
import { Store } from '@orchffice/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { hideSecrets } from '../src/vault-detect.ts';

const link: AgentLink = { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: () => true, disconnect: () => undefined };

async function office() {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 0 } }, { send: () => undefined });
  const at = new Date().toISOString();
  const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: at, lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', host);
  const shop = (await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } })).id;
  const mk = (name: string, roleKey: string) => {
    const e = eng.employees.create({ name, roleKey, projectId: shop, hostId: host.id, workingDir: '/tmp/x' }) as Employee;
    eng.core.put('session', { id: `s-${name}`, employeeId: e.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxPane: '%1', cwd: '/tmp/x', claudeSessionId: 'c', status: 'running', activity: 'working', activitySince: at, inTurn: true, control: 'AGENT_CONTROLLED', capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: 'default', startedAt: at, lastEventAt: at } as unknown as AgentSession);
    return e;
  };
  const [mia, alex, zed] = [mk('Mia', 'pm'), mk('Alex', 'backend'), mk('Zed', 'frontend')];
  let n = 0;
  /** A command Claude Code asks about, or (`held`) one the machine held for the list of what is an owner's. */
  const asks = (who: Employee, command: string, held = false) => {
    eng.hooks.onHookRequest(host.id, `h-${++n}`, { id: `r-${n}`, ts: at, hostSeq: n, sessionId: `s-${who.name}`, tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', hook_event_name: held ? 'PreToolUse' : 'PermissionRequest', tool_name: 'Bash', tool_input: { command }, ...(held ? { orch_policy: 'high_risk_held', orch_held_for: 'pattern' } : {}) } } as never);
    return eng.core.questions.filter((q) => q.employeeId === who.id).at(-1)!;
  };
  const working = (who: Employee, title: string) => {
    const t = eng.tasks.createTask({ projectId: shop, title, description: 'x', released: false }, 'employee:Mia');
    return eng.core.put('task', { ...eng.core.tasks.require(t.id), assigneeId: who.id, status: 'IN_PROGRESS' } as never) as { id: string; key: string };
  };
  const told = (e: Employee) => eng.core.messages.filter((m) => m.toEmployeeId === e.id && m.from.kind === 'system').map((m) => m.body);
  return { eng, mia, alex, zed, asks, working, told };
}
const PAYS = 'curl https://api.stripe.com/v1/charges -u sk_live_a1B2c3D4e5F6g7H8i9J0k1L2: -d amount=100';

test('the manager is told once that a colleague waits for an owner: who, which ticket, since when and why — and still cannot answer it', async () => {
  const o = await office();
  const task = o.working(o.alex, 'Charge in EUR');
  const q = o.asks(o.alex, PAYS, true);
  assert.ok(q.ownerOnly);
  assert.equal(o.told(o.mia).length, 1);
  const [said] = o.told(o.mia);
  assert.match(said!, /Alex/);
  assert.ok(said!.includes(`${task.key} "Charge in EUR"`));
  assert.ok(said!.includes(`${q.createdAt.slice(11, 16)} UTC`));
  assert.match(said!, /spends money/);
  assert.match(said!, /only an owner[\s\S]*you cannot answer it/i);
  assert.ok(!said!.includes('a1B2c3D4e5'), 'credentials are masked');
  // It stays the owner's: still in the Inbox, and not the manager's to answer.
  assert.equal(o.eng.core.questions.require(q.id).managerId ?? null, null);
  assert.ok(o.eng.core.notifications.find((x) => x.questionId === q.id && !x.resolvedAt));
  await assert.rejects(o.eng.comms.answerAsManager(o.mia, q.id, { decision: 'allow' }), /only the boss/);
  // The same command asked again: it was told.
  o.asks(o.alex, PAYS, true);
  assert.equal(o.told(o.mia).length, 1);
  // Another one is another request; the manager's own is not told to itself.
  o.asks(o.alex, 'curl https://api.sendgrid.com/v3/mail/send -d @m.json', true);
  assert.equal(o.told(o.mia).length, 2);
  o.asks(o.mia, PAYS, true);
  assert.equal(o.told(o.mia).length, 2);
});

test('what an owner decided does not wait any more: word of it that the manager has not read is taken back, and who has read it is told the decision', async () => {
  const o = await office();
  o.working(o.alex, 'Charge in EUR');
  const notes = () => o.eng.core.messages.filter((m) => m.toEmployeeId === o.mia.id && m.from.kind === 'system');
  const decide = (id: string, decision: 'allow' | 'deny') => o.eng.comms.answer(id, { decision }, 'member:Ola', undefined, { owner: true, person: 'p-1', via: 'telegram' } as never);
  // Still in the queue (the manager is at work): never said.
  const first = o.asks(o.alex, PAYS, true);
  assert.equal(notes()[0]!.delivery.status, 'queued');
  await decide(first.id, 'allow');
  assert.equal(notes().length, 1);
  assert.equal(notes()[0]!.delivery.status, 'none');
  assert.ok(!o.eng.comms.queued(o.mia.id).some((d) => /waits for an owner/.test(d.text)));
  // Read already: the decision follows, as something that asks nothing.
  const second = o.asks(o.alex, 'curl https://api.sendgrid.com/v3/mail/send -d @m.json', true);
  const said = notes().at(-1)!;
  o.eng.comms.cancelFor({ kind: 'message', id: said.id });
  o.eng.core.put('message', { ...said, delivery: { ...said.delivery, status: 'confirmed' } });
  await decide(second.id, 'deny');
  assert.equal(notes().length, 3);
  assert.match(notes().at(-1)!.body, /Alex.*no longer waits.*Ola refused it at \d\d:\d\d UTC/s);
  assert.equal(notes().at(-1)!.fyi, true);
});

test("let approve in the boss's place, the manager is given what waits: what it may decide whole and with ids, what is an owner's apart", async () => {
  const o = await office();
  o.eng.comms.managerWaits = () => undefined; // (told as they come: another test)
  o.working(o.alex, 'Tidy the server');
  // Waiting for the boss, whoever's work it is: a request the manager was not handed.
  const long = `rm -rf /tmp/x/${'part/'.repeat(120)}end TOKEN=abcdEFGH1234ijklMNOP5678`;
  const free = o.asks(o.alex, long);
  o.eng.core.put('question', { ...o.eng.core.questions.require(free.id), managerId: null });
  const pays = o.asks(o.zed, PAYS, true);
  const passed = o.asks(o.zed, 'touch /tmp/x/passed-on');
  o.eng.comms.escalateQuestion(o.mia, passed.id, 'The boss should say whether we want it.');

  o.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'The boss' }, toEmployeeId: o.mia.id, body: 'može, odobri umesto mene', fromOwner: true } as never);
  const r = o.eng.tasks.standInOnWord(o.mia);
  const [mine, owners] = r.split(/^Only an owner decides these/m);
  assert.ok(owners, r);
  assert.ok(mine!.includes(free.id) && mine!.includes('part/'.repeat(120) + 'end'), 'whole, with its id');
  assert.ok(!r.includes('abcdEFGH1234'), 'masked');
  assert.ok(!mine!.includes(pays.id) && !mine!.includes('stripe') && !mine!.includes('passed-on'));
  assert.ok(owners!.includes('Zed') && owners!.includes('spends money') && owners!.includes('passed-on'));
  assert.ok(!owners!.includes('answer_team_question'));
  await assert.rejects(o.eng.comms.answerAsManager(o.mia, pays.id, { decision: 'allow' }), /only the boss/);
  assert.equal((await o.eng.comms.answerAsManager(o.mia, free.id, { decision: 'allow' })).decision, 'allow');
});

test('an owner clicks it instead: the manager is told the same — nobody is where nothing waits, nor an employee who decides no requests', async () => {
  const o = await office();
  o.eng.tasks.standIn(o.mia.id, 4, 'The boss');
  assert.equal(o.told(o.mia).length, 0);
  const q = o.asks(o.alex, 'touch /tmp/x/a');
  const before = o.told(o.mia).length;
  o.eng.tasks.standIn(o.mia.id, 4, 'The boss');
  assert.equal(o.told(o.mia).length, before + 1);
  assert.ok(o.told(o.mia).at(-1)!.includes(q.id));
  o.eng.tasks.standIn(o.zed.id, 4, 'The boss');
  assert.equal(o.told(o.zed).length, 0);
});

test('a question put to the manager hides the credentials in it, however far in: its text, its choices, what was answered before', async () => {
  const o = await office();
  const task = o.working(o.alex, 'Set up the payments');
  const key = 'sk_live_a1B2c3D4e5F6g7H8i9J0k1L2';
  const ask = (text: string, options: Array<{ label: string }> = []) => o.eng.comms.createQuestion({ kind: 'question', channel: 'mcp_tool', employee: o.alex, session: null, taskId: task.id, text, options } as never);
  // (The second one is cut in the middle of the key: hidden first, cut after.)
  const texts = [`Is ${key} still the right key for the shop?`, `${'word '.repeat(296)}${key} is it right?`];
  for (const t of texts) ask(t);
  ask('Which key shall the shop use from now on?', [{ label: `The old one, ${key}` }, { label: 'A new one' }]);
  const heard = o.told(o.mia).join('\n');
  assert.equal(o.told(o.mia).length, 3);
  assert.match(heard, /still the right key for the shop/);
  assert.ok(!heard.includes('a1B2c3'), heard);
  o.eng.tasks.standIn(o.mia.id, 4, 'The boss');
  assert.ok(!o.told(o.mia).join('\n').includes('a1B2c3'));
});

test('a manager who cannot be told of it does not stop the request: it is asked, held and shown as ever', async () => {
  const o = await office();
  o.eng.comms.managerWaits = () => {
    throw new Error('no room');
  };
  const q = o.asks(o.alex, PAYS, true);
  assert.equal(q.status, 'open');
  assert.equal(o.eng.core.sessions.require('s-Alex').activity, 'needs_approval');
  assert.ok(o.eng.core.notifications.find((x) => x.questionId === q.id && !x.resolvedAt));
});

// Made-up keys, as a command may write them. None may reach a manager, whole or in part.
const BODY = 'a1B2c3D4e5F6g7H8i9J0k1L2';
for (const [how, command] of [
  ['as a user name with a colon', `curl https://api.stripe.com/v1/charges -u sk_live_${BODY}:`],
  ['quoted', `curl https://api.stripe.com/v1/charges -u "sk_live_${BODY}:"`],
  ['in a Bearer header', `curl https://api.stripe.com/v1/charges -H "Authorization: Bearer sk_live_${BODY}"`],
  ['in a Basic header', `curl https://api.stripe.com/v1/charges -H 'Authorization: Basic ${Buffer.from(`sk_live_${BODY}:`).toString('base64')}'`],
  ['restricted key', `STRIPE=rk_live_${BODY} python3 pay.py`],
  ['test key', `stripe charges create --api-key sk_test_${BODY}`],
  ['webhook secret', `stripe listen --secret whsec_${BODY}`],
  ['exported', `export STRIPE_SECRET_KEY=${BODY}; python3 pay.py`],
  ['in JSON', `curl https://api.example.com -d '{"api_key": "${BODY}", "amount": 100}'`],
  ['in an address', `curl "https://api.example.com/pay?api_key=${BODY}&amount=100"`],
  ['as user and password in an address', `curl https://shop:${BODY}@api.example.com/pay`],
  ['as an option with a space', `pay --token ${BODY} --amount 100`],
  ['as an option with =', `pay --password=${BODY} --amount 100`],
  ['as a client secret', `pay login --client-secret ${BODY}`],
  ['as a quoted api key option', `pay --api-key '${BODY}' --amount 100`],
  ['as curl\'s user and password', `curl -u shop:${BODY} https://api.example.com/pay`],
  ['as --user=', `curl --user="shop:${BODY}" https://api.example.com/pay`],
  ['in JSON within quotes', `curl https://api.example.com -d "{\\"secret\\": \\"${BODY}\\"}"`],
  ['mail key', `curl https://api.sendgrid.com/v3/mail/send -H "Authorization: Bearer SG.a1B2c3D4e5F6g7H8i9J0k1.a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V"`],
  ['over two lines', `curl https://api.stripe.com/v1/charges \\\n  -u sk_live_${BODY}: \\\n  -d amount=100`],
] as const) {
  test(`a key in a command is hidden: ${how}`, () => {
    const shown = hideSecrets(command);
    const secret = command.match(/Basic (\S{12})/)?.[1] ?? 'a1B2c3';
    assert.ok(!shown.includes(secret), shown);
  });
}

test('what is not a credential is left as it is', () => {
  for (const c of ['pay --token $TOKEN --amount 100', 'curl -u "$USER:$PASS" https://api.example.com', 'docker run -u 1000:1000 shop', 'tool --secret-file ./x.json run', 'pay --password "$(get shop)" now', 'git log --token-count 100000']) assert.equal(hideSecrets(c), c);
});

test('hiding takes time in step with the length of the text', () => {
  for (const piece of ['--a-', '-u ', '--secret ', '-u a', 'whsec_', '--token-token-', '\\"token', '\\"token\\": ']) {
    const from = performance.now();
    hideSecrets(piece.repeat(Math.ceil(200_000 / piece.length)));
    assert.ok(performance.now() - from < 3000, piece);
  }
});
