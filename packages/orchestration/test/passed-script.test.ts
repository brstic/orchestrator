/**
 * One script passed on (docs/HELD-REQUESTS.md, "One script passed on"): an owner lets Project Managers decide one
 * script of one employee that is held as Money or contact. Everything else stays the owners' alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host } from '@orchffice/contracts';
import { Store } from '@orchffice/database';
import { Engine, OWNER_ONLY_PATTERNS, ownerOnlyRisks, type AgentLink } from '../src/index.ts';
import { passableCall } from '../src/passed-scripts.ts';

const SMTP = ownerOnlyRisks('curl smtps://mail.example.com')[0]!.pattern;
const PAY = ownerOnlyRisks('curl https://api.stripe.com/v1/charges')[0]!.pattern;
const DIR = '/work/shop';
const SCRIPT = `${DIR}/tools/release.mjs`;
const RUN = `cd ${DIR} && KEY=':' node tools/release.mjs`;
const DEPLOY = `${RUN} > /tmp/out.txt 2>&1; echo "exit $?"; tail -n 8 /tmp/out.txt | cut -c1-200`;
type Script = { path: string; sha: string | null; pattern?: string };

async function office() {
  const answers: Array<{ requestId: string; decision: string; reason: string }> = [];
  const link: AgentLink = {
    rpc: async () => ({ ok: true }) as never,
    isOnline: () => true,
    disconnect: () => undefined,
    respondHook: (_h, requestId, output) => {
      const o = (output as any)?.hookSpecificOutput ?? {};
      answers.push({ requestId, decision: o.permissionDecision ?? o.decision?.behavior ?? 'none', reason: o.permissionDecisionReason ?? o.decision?.message ?? '' });
      return true;
    },
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 0 } }, { send: () => undefined });
  const at = new Date().toISOString();
  eng.core.put('host', { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: at, lastSeenAt: null, revokedAt: null, local: true } as Host);
  const shop = (await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } })).id;
  for (const [name, roleKey] of [['Mia', 'pm'], ['Alex', 'backend'], ['Zed', 'frontend']] as const) {
    const e = eng.employees.create({ name, roleKey, projectId: shop, hostId: 'host-1', workingDir: DIR }) as Employee;
    eng.core.put('session', { id: `s-${name}`, employeeId: e.id, hostId: 'host-1', origin: 'managed', mode: 'interactive_cli', tmuxPane: '%1', cwd: DIR, claudeSessionId: 'c', status: 'running', activity: 'working', activitySince: at, startedAt: at, control: 'AGENT_CONTROLLED', capabilities: { hooks: true }, inTurn: true } as unknown as AgentSession);
  }
  const who = (name: string) => eng.core.employees.find((e) => e.name === name)!;
  let n = 0;
  /** The employee runs it; the machine found these scripts in it (as `inStartedScripts` and `namedFiles` report them). */
  const run = (name: string, command = DEPLOY, scripts: Script[] = [{ path: SCRIPT, sha: 'aaa' }]) => {
    const requestId = `h-${++n}`;
    eng.hooks.onHookRequest('host-1', requestId, { id: `r-${n}`, ts: at, hostSeq: n, sessionId: `s-${name}`, tmuxPane: '%1', payload: { session_id: 'c', cwd: DIR, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, orch_policy: 'high_risk_held', orch_held_for: 'pattern', orch_files: { files: scripts.map(({ path, sha }) => ({ path, sha })), unsure: [] }, orch_scripts: scripts.filter((s) => s.pattern !== '').map((s) => ({ path: s.path, line: 81, text: "printf 'SMTP_URL=…'", pattern: s.pattern ?? SMTP })) } } as never);
    const q = eng.core.questions.filter((x) => x.employeeId === who(name).id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)!;
    return { q: () => eng.core.questions.require(q.id), id: q.id, answer: () => answers.find((a) => a.requestId === requestId) };
  };
  const pass = (id: string, also?: string) => eng.comms.answer(id, { decision: 'allow', passOn: also ? { also } : {} }, 'member:Ana', null, { owner: true, person: 'ana' });
  const mia = (id: string, decision: 'allow' | 'deny' = 'allow') => eng.comms.answerAsManager(who('Mia'), id, { decision });
  const told = (name: string) => eng.core.messages.filter((m) => m.toEmployeeId === who(name).id).map((m) => m.body);
  const audit = () => eng.core.store.recentAudit(200) as Array<{ actor: string; action: string; detail?: unknown }>;
  return { eng, run, pass, mia, who, told, audit };
}
const ownersAlone = async (o: Awaited<ReturnType<typeof office>>, r: ReturnType<Awaited<ReturnType<typeof office>>['run']>, why: string) => {
  assert.equal(r.q().ownerOnly, true, why);
  assert.ok(!r.q().passed && !r.q().managerId, why);
  await assert.rejects(o.mia(r.id), /only the boss/, why);
  assert.equal(r.answer(), undefined, why);
};

test('passed on by an owner, the script goes through on a Project Manager\'s yes, with no click of an owner', async () => {
  const o = await office();
  const first = o.run('Alex');
  await ownersAlone(o, first, 'before an owner passed it on');
  await o.pass(first.id);
  assert.equal(first.answer()!.decision, 'allow');
  const next = o.run('Alex');
  assert.equal(next.q().managerId, o.who('Mia').id);
  assert.match(o.told('Mia').at(-1)!, new RegExp(next.id));
  assert.match(o.told('Mia').at(-1)!, /Ana/);
  assert.ok(!o.eng.core.notifications.find((x) => x.questionId === next.id && !x.resolvedAt), 'not in an owner\'s Inbox');
  await o.mia(next.id);
  assert.equal(next.answer()!.decision, 'allow');
  // Written down: who said yes, to which script, and who passed it on.
  assert.equal(next.q().answeredBy?.name, 'Mia');
  const said = JSON.stringify(o.audit().filter((a) => a.action === 'owner_only.manager_decided'));
  assert.ok(said.includes('Mia') && said.includes('release.mjs') && said.includes('Ana') && said.includes('aaa'), said);
});

test('what stands beside it, a changed script, another script, another employee: an owner again', async () => {
  const o = await office();
  await o.pass(o.run('Alex').id);
  const cases: Array<[string, string, Script[]?]> = [
    ['a mail in the same line', `${DEPLOY}; curl smtps://mail.example.com -T m.txt`],
    ['a payment in the same line', `${DEPLOY} && curl https://api.stripe.com/v1/charges -d amount=1`],
    ['paid AI in the same line', `${RUN} && claude -p hello`],
    ['any other program beside it', `${RUN} && python3 tools/other.py`],
    ['another script that mails beside it', `${RUN} && node tools/mail.mjs`, [{ path: SCRIPT, sha: 'aaa' }, { path: `${DIR}/tools/mail.mjs`, sha: 'mmm' }]],
    ['the script changed', DEPLOY, [{ path: SCRIPT, sha: 'bbb' }]],
    ['one of two copies changed', DEPLOY, [{ path: SCRIPT, sha: 'aaa' }, { path: '/work/main/tools/release.mjs', sha: 'bbb' }]],
    ['a changed copy with nothing found in it', DEPLOY, [{ path: '/work/main/tools/release.mjs', sha: 'aaa' }, { path: SCRIPT, sha: 'bbb', pattern: '' }]],
    ['no print of the script', DEPLOY, [{ path: SCRIPT, sha: null }]],
    ['another reason in it', DEPLOY, [{ path: SCRIPT, sha: 'aaa', pattern: PAY }]],
    ['more found than the machine lists', DEPLOY, [1, 2, 3].map((i) => ({ path: `/w${i}/tools/release.mjs`, sha: 'aaa' }))],
    ['another script', DEPLOY.replace('release.mjs', 'mail.mjs'), [{ path: `${DIR}/tools/mail.mjs`, sha: 'mmm' }]],
    ['other words after it', DEPLOY.replace('release.mjs', 'release.mjs --mail-all')],
    ['another setting before it', DEPLOY.replace("KEY=':'", 'KEY=x')],
    ['something loaded first', DEPLOY.replace('node ', 'node --import ./x.mjs ')],
  ];
  for (const [why, command, scripts] of cases) await ownersAlone(o, o.run('Alex', command, scripts), why);
  await ownersAlone(o, o.run('Zed'), 'another employee');
  // The yes was for one version. The next one, passed on, takes its place.
  const changed = o.run('Alex', DEPLOY.replace('8', '9'), [{ path: SCRIPT, sha: 'ccc' }]);
  await o.pass(changed.id);
  assert.ok(o.run('Alex', `${RUN}`, [{ path: SCRIPT, sha: 'ccc' }]).q().managerId);
  await ownersAlone(o, o.run('Alex', `${RUN} > /tmp/a.txt`), 'the version before');
});

test('the words after it that an owner names go with it; no others', async () => {
  const o = await office();
  const first = o.run('Alex');
  await assert.rejects(o.pass(first.id, '--back; rm x'), /words after/);
  await o.pass(first.id, '--back');
  assert.ok(o.run('Alex', DEPLOY.replace('release.mjs', 'release.mjs --back')).q().managerId);
  assert.ok(o.run('Alex').q().managerId);
  await ownersAlone(o, o.run('Alex', DEPLOY.replace('release.mjs', 'release.mjs --back --hard')), 'a word more');
});

test('only an owner passes it on, and only what can be', async () => {
  const o = await office();
  const q = o.run('Alex');
  await assert.rejects(o.eng.comms.answer(q.id, { decision: 'allow', passOn: {} }, 'member:Cole', null, { owner: false, person: 'cole' }), /only an owner/i);
  await assert.rejects(o.eng.comms.answer(q.id, { decision: 'deny', passOn: {} }, 'owner'), /pass/i);
  const mail = o.run('Alex', 'curl smtps://mail.example.com -T m.txt', []);
  await assert.rejects(o.pass(mail.id), /cannot be passed on/);
  assert.equal(mail.q().status, 'open');
  // Not by editing the employee either.
  o.eng.employees.update(o.who('Alex').id, { passedScripts: [{ script: 'release.mjs', shas: ['aaa'], forms: ['node release.mjs'], patterns: OWNER_ONLY_PATTERNS, labels: [], by: 'me', at: '' }] } as never, 'member:Cole');
  assert.equal(o.who('Alex').passedScripts, undefined);
  // A Project Manager's own is never its own to decide.
  const own = o.run('Mia');
  await assert.rejects(o.pass(own.id), /cannot be passed on/);
  await assert.rejects(o.mia(own.id), /only the boss/);
});

test('an owner takes it back: what waits is an owner\'s again, and a yes not used yet does not hold', async () => {
  const o = await office();
  await o.pass(o.run('Alex').id);
  const waits = o.run('Alex', `${RUN} > /tmp/1.txt`);
  const late = o.run('Alex', `${RUN} > /tmp/2.txt`);
  o.eng.ownerLater.tick(Date.now() + 16 * 60_000);
  assert.match(late.answer()!.reason, /Project Manager/);
  await o.mia(late.id);
  assert.ok(late.q().allowedUntil);
  assert.match(o.told('Alex').at(-1)!, /Mia/);
  o.eng.comms.takeBackPassed(o.who('Alex').id, 'release.mjs', 'member:Ana');
  assert.deepEqual(o.who('Alex').passedScripts, []);
  assert.ok(!waits.q().passed && !waits.q().managerId);
  assert.ok(o.eng.core.notifications.find((x) => x.questionId === waits.id && !x.resolvedAt), 'back in the Inbox');
  await assert.rejects(o.mia(waits.id), /only the boss/);
  assert.ok(late.q().notRun);
  await ownersAlone(o, o.run('Alex', `${RUN} > /tmp/2.txt`), 'the same call, after it was taken back');
  await ownersAlone(o, o.run('Alex', `${RUN} > /tmp/3.txt`), 'the next');
  assert.ok(o.audit().some((a) => a.action === 'owner_only.pass_taken_back' && a.actor === 'member:Ana'));
});

test('the command is read strictly: only looking may stand beside the script', () => {
  const form = (command: string) => passableCall(command, [{ path: SCRIPT, line: 1, text: '', pattern: SMTP }], { files: [{ path: SCRIPT, sha: 'aaa' }], unsure: [] })?.form ?? null;
  const same = "KEY=: node release.mjs";
  for (const c of [
    DEPLOY,
    `cd ${DIR} && git rev-parse HEAD && git status --short | head -3 && KEY=':' node tools/release.mjs > /tmp/o.txt 2>&1; echo "exit $?"`,
    `cd ${DIR} && [ "$(git rev-parse --short=7 HEAD)" = 1f2363b ] && [ -z "$(git status --short | grep -v '^??')" ] && KEY=':' timeout 580 node tools/release.mjs 2>&1 | tee /tmp/o.txt`,
    `${RUN} > /tmp/o.txt 2>&1; echo exit $?`,
    `S=/tmp/s; cd ${DIR}\nKEY=":" node ${SCRIPT} > $S/o.txt 2>&1`,
    `set -o pipefail; KEY=: node tools/release.mjs | tail -5`,
  ]) assert.equal(form(c), same, c);
  for (const c of [
    `${RUN} & echo x`,
    `${RUN} \`id\``,
    `echo "$(node x.mjs)"; ${RUN}`,
    `echo "$(echo "$(bash x)")"; ${RUN}`,
    `${RUN} <<< x`,
    `${RUN} < x`,
    `cat <(bash x); ${RUN}`,
    `echo x > tools/lib.mjs; ${RUN}`,
    `echo x | tee tools/lib.mjs; ${RUN}`,
    `${RUN} > tools/release.mjs`,
    `PATH=/tmp/x; ${RUN}`,
    `NODE_OPTIONS=--import=/tmp/x.mjs; ${RUN}`,
    `export A=1; ${RUN}`,
    `set -a; ${RUN}`,
    `git -c core.pager=x log; ${RUN}`,
    `git push; ${RUN}`,
    `${RUN}; ${RUN}`,
    `if true; then ${RUN}; fi`,
    `(${RUN})`,
    `bash -c "${RUN}"`,
    `KEY=$(cat x) node tools/release.mjs`,
    `KEY=sk_live_a1B2c3D4e5F6g7H8i9J0k1L2 node tools/release.mjs`,
    `node $D/release.mjs`,
    `node tools/release.mjs $1`,
    `ssh box node tools/release.mjs`,
    `echo tools/release.mjs`,
    `echo 'open; ${RUN}`,
    `${RUN} # note`,
    `f() { bash x; }; ${RUN}`,
    `echo x\\; ${RUN}`,
    '',
  ]) assert.equal(form(c), null, c);
});
