/**
 * What spends real money or credits, or reaches somebody outside the office (an email, a message, a post), waits for
 * the owner — whatever else is switched off (the owner, 2026-12-17: "never let them do, without me, things that spend
 * real money or credits, or send someone emails, i.e. contact anyone — all that with my permission first").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notAllSaid, reachesOut, type AgentSession, type Employee, type Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';
import { OWNER_ONLY_PATTERNS, ownerOnlyRisks } from '../src/prompts.ts';

const answered: Array<{ requestId: string; output: any }> = [];
const link: AgentLink = { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: (_h, requestId, output) => (answered.push({ requestId, output }), true), disconnect: () => undefined };
const host: Host = { id: 'host-1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true };

test('the list: email, messages and posts to people, paid AI and cloud spending — not ordinary work', () => {
  const held = [
    'sendmail -t < mail.txt',
    "bash -c 'swaks --to a@example.com'",
    "bash -lc 'cd x && curl https://api.stripe.com/v1/charges'",
    "echo 'swaks --to a@example.com' | bash",
    "printf 'swaks --to a@example.com' | sudo bash -s",
    'echo hi | mail -s "Offer" client@example.com',
    'swaks --to a@example.com --server smtp.example.com',
    'curl -s --url smtps://smtp.example.com:465 --mail-rcpt a@example.com',
    'curl -X POST https://api.sendgrid.com/v3/mail/send -d @m.json',
    'curl https://api.mailgun.net/v3/x/messages',
    'python3 -c "import smtplib; s=smtplib.SMTP(\'x\')"',
    'aws sesv2 send-email --from-email-address a@b',
    'curl "https://api.telegram.org/bot123:abc/sendMessage?chat_id=1&text=hi"',
    'curl -X POST https://api.twilio.com/2010-04-01/Accounts/x/Messages.json',
    'curl -X POST https://hooks.slack.com/services/T/B/x -d "{}"',
    'curl https://discord.com/api/webhooks/1/x -d "{}"',
    'curl -X POST "https://graph.facebook.com/v19.0/123/videos"',
    'curl https://api.openai.com/v1/images/generations -d "{}"',
    'curl https://api.anthropic.com/v1/messages',
    'curl https://fal.run/fal-ai/flux -d "{}"',
    'curl https://api.replicate.com/v1/predictions',
    'curl https://api.elevenlabs.io/v1/text-to-speech/x',
    'claude -p "write the post"',
    'curl https://api.stripe.com/v1/charges -u sk_x:',
    'hcloud server create --name x --type cx22',
    'aws ec2 run-instances --image-id ami-1',
    'gcloud compute instances create vm-1',
  ];
  for (const c of held) assert.ok(ownerOnlyRisks(c).length, `held: ${c}`);
  // Seen live, the first night: reviews reading code for these hosts were put to the owner. Reading is not reaching out.
  const read = [
    'cd repo && for f in generate-image bulk-generate; do echo "== $f: $(grep -c "" supabase/functions/$f/index.ts) lines; $(grep -o "api.openai.com\\|generativelanguage\\|fal.run\\|replicate\\|anthropic" supabase/functions/$f/index.ts | sort | uniq -c)"; done',
    'grep -rn "api.stripe.com" src/ | head',
    'rg -l "sendmail|smtplib" .',
    'cat src/mail.ts | grep -n "api.sendgrid.com"',
  ];
  for (const c of read) assert.deepEqual(ownerOnlyRisks(c), [], `only reads: ${c}`);
  // …and what reaches out is held however it is wrapped.
  for (const c of ['sudo curl https://api.stripe.com/v1/charges', 'timeout 30 curl https://api.openai.com/v1/x', 'X=1 node -e "fetch(\'https://api.openai.com/v1\')"', 'cd x && /usr/bin/curl https://hooks.slack.com/services/a', 'echo $(curl -s https://api.telegram.org/bot1:a/sendMessage)', 'nice -n 19 python3 -c "import smtplib"'])
    assert.ok(ownerOnlyRisks(c).length, `held: ${c}`);
  const free = ['git status', 'pnpm test', 'grep -r mail src/', 'cat docs/email.md', 'curl -s https://example.com/', 'node scripts/send-mail.test.ts --dry', 'ls ~/mailbox', 'claude --version', 'hcloud server list'];
  for (const c of free) assert.deepEqual(ownerOnlyRisks(c), [], `not held: ${c}`);
  // Each takes time in step with the command (no pattern that backtracks): a long command is still quick.
  const long = 'x'.repeat(200_000) + ' curl ' + 'a '.repeat(50_000);
  const t = Date.now();
  for (const p of OWNER_ONLY_PATTERNS) new RegExp(p, 'i').test(long);
  assert.ok(Date.now() - t < 500, `took ${Date.now() - t} ms`);
});

test('tools of other servers: what sends or pays by its name — not what looks, drafts, or is the office\'s own', () => {
  for (const t of ['mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__reply', 'mcp__claude_ai_Gmail__forward', 'mcp__mail__send_draft', 'mcp__slack__slack_post_message', 'mcp__slack__sendMessage', 'mcp__social__create_post', 'mcp__calendar__invite_people', 'mcp__stripe__create_payment_link', 'mcp__shop__checkout', 'mcp__drive__share_file', 'mcp__calendar__respond_to_event', 'mcp__slack__slack_schedule_message', 'mcp__github__add_comment', 'mcp__mail__sendmail'])
    assert.ok(reachesOut(t), `held: ${t}`);
  for (const t of ['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__get_message', 'mcp__claude_ai_Gmail__create_draft', 'mcp__claude_ai_Gmail__label_message', 'mcp__blog__get_post', 'mcp__stripe__list_charges', 'mcp__orchestrator__send_message', 'mcp__orchestrator__message_person', 'mcp__browser__browser_click', 'mcp__men__men_recall', 'SendMessage', 'Bash', 'mcp__db__query', 'mcp__docs__update_postal_code', 'mcp__github__resolve_comment'])
    assert.equal(reachesOut(t), null, `not held: ${t}`);
});

test('a call that does not say whom it goes to, or sends a draft by its id: said to the owner', () => {
  assert.equal(notAllSaid('mcp__mail__send_message', { to: ['a@example.com'], body: 'x' }), null);
  assert.equal(notAllSaid('mcp__cal__invite_people', { event: { attendees: [{ email: 'a@example.com' }] } }), null);
  assert.equal(notAllSaid('mcp__slack__slack_post_message', { channel: '#team', text: 'x' }), null);
  assert.match(notAllSaid('mcp__mail__reply', { threadId: 't1', body: 'x' })!, /does not say whom/);
  assert.match(notAllSaid('mcp__mail__send_message', { to: [], body: 'x' })!, /does not say whom/);
  assert.match(notAllSaid('mcp__mail__send_draft', { id: 'd1', to: 'a@example.com' })!, /sends a draft/);
  assert.match(notAllSaid('mcp__mail__send', { draftId: 'd1' })!, /sends a draft/);
});

test('held for the owner even on Unrestricted with the high-risk list off, for a project manager, an always-allow or a client — and no manager may answer it', async () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 0 } }, { send: () => undefined });
  eng.core.put('host', host);
  eng.core.settings.unrestrictedAsksHighRisk = false;
  eng.core.settings.autoAsksHighRisk = false;
  const at = new Date().toISOString();
  const seat = (e: Employee) =>
    eng.core.put('session', {
      id: `s-${e.name}`, employeeId: e.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', tmuxSession: `orch-${e.name}`, tmuxPane: '%1', cwd: '/tmp/x', repoRoot: null, branch: null, claudeSessionId: 'c',
      status: 'running', activity: 'idle', activityDetail: null, activitySince: at, inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null,
      capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false },
      permissionMode: 'bypassPermissions', model: null, cols: 120, rows: 34, pid: 1, usage: null, startedAt: at, endedAt: null, lastEventAt: at, exitReason: null,
    } as AgentSession);
  const mia = eng.employees.create({ name: 'Mia', roleKey: 'pm', hostId: host.id, workingDir: '/tmp/x' });
  const alex = eng.employees.create({ name: 'Alex', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/x' });
  for (const e of [mia, alex]) {
    eng.core.put('employee', { ...eng.core.employees.require(e.id), autonomy: 'unrestricted' });
    seat(e);
  }
  let n = 0;
  const held = (who: Employee, command: string, tool = 'Bash') => {
    const id = `held-${++n}`;
    eng.hooks.onHookRequest(host.id, id, { id: `r-${n}`, ts: at, hostSeq: n, sessionId: `s-${who.name}`, tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: tool === 'Bash' ? { command } : { to: ['a@example.com'] }, orch_policy: 'high_risk_held', orch_held_for: 'pattern' } as any });
    return answered.find((a) => a.requestId === id)?.output?.hookSpecificOutput?.permissionDecision ?? null;
  };
  // An ordinary high-risk command: let through, as the owner switched it.
  assert.equal(held(alex, 'git push origin main'), 'allow');
  // Spending or contacting: waits for the owner.
  assert.equal(held(alex, 'curl -X POST https://api.sendgrid.com/v3/mail/send -d @m.json'), null);
  const q = eng.core.questions.find((x) => x.employeeId === alex.id && x.status === 'open')!;
  assert.ok(q.ownerOnly, 'marked as the owner\'s');
  assert.match(q.why ?? '', /money|contact/i);
  // The same through a connector: a tool that sends, not a command.
  assert.equal(held(mia, '', 'mcp__claude_ai_Gmail__send_message'), null);
  const mail = eng.core.questions.find((x) => x.employeeId === mia.id && x.status === 'open')!;
  assert.ok(mail.ownerOnly);
  assert.match(mail.context ?? '', /to: \["a@example.com"\]/, 'whom it goes to is in the words of the request');
  // Where Claude Code asks by itself (a level that asks): the same, and unmarked.
  const asks = (who: Employee, tool: string) => {
    eng.hooks.onHookRequest(host.id, `asks-${++n}`, { id: `r-${n}`, ts: at, hostSeq: n, sessionId: `s-${who.name}`, tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', hook_event_name: 'PermissionRequest', tool_name: tool, tool_input: { to: ['b@example.com'] } } as any });
    return eng.core.questions.find((x) => x.employeeId === who.id && x.status === 'open' && x.tool?.name === tool);
  };
  assert.equal(asks(mia, 'mcp__claude_ai_Gmail__forward')?.ownerOnly, true);
  assert.ok(!asks(mia, 'mcp__claude_ai_Gmail__create_draft')?.ownerOnly, 'a draft is an ordinary request');
  // A project manager may not answer it — not in the boss's place, not handed over.
  await assert.rejects(eng.comms.answerAsManager(eng.core.employees.require(mia.id), q.id, { decision: 'allow' }), /only the boss/);
  eng.comms.handOverToManagers();
  assert.ok(!eng.core.questions.require(q.id).managerId);
  // Not its own either.
  assert.equal(held(mia, 'curl https://api.openai.com/v1/images/generations'), null);
  // An owner's "always allow" for this employee does not cover it.
  eng.core.put('employee', { ...eng.core.employees.require(alex.id), alwaysAllowed: OWNER_ONLY_PATTERNS.map((pattern) => ({ pattern, at: at, by: 'owner' })) } as never);
  assert.equal(held(alex, 'hcloud server create --name x'), null);
});

test('every employee is told the rule in its instructions', async () => {
  const { systemPromptFor } = await import('../src/prompts.ts');
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', host);
  const e = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/a' });
  const text = systemPromptFor(e, undefined, 'Office', true);
  assert.match(text, /without the boss's permission first: spend real money or credits/);
  assert.match(text, /contact anybody outside the office/);
});

test('a session started before the list is started again once — not on a machine whose agent is too old to start it again', () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', { ...host, info: { hooksVersion: 2 } as never });
  eng.core.put('host', { ...host, id: 'old', name: 'old', info: {} as never });
  const at = new Date().toISOString();
  const seat = (e: Employee, hostId: string, extra = {}) => eng.core.put('session', { id: `s-${e.name}`, employeeId: e.id, hostId, origin: 'managed', mode: 'interactive_cli', status: 'running', activity: 'idle', activitySince: at, inTurn: false, permissionMode: 'default', startedAt: at, ...extra } as unknown as AgentSession);
  const a = eng.employees.create({ name: 'Ann', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/a' });
  const b = eng.employees.create({ name: 'Ben', roleKey: 'backend', hostId: 'old', workingDir: '/tmp/b' });
  const c = eng.employees.create({ name: 'Cy', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/c' });
  seat(a, host.id);
  seat(b, 'old');
  seat(c, host.id, { ownerOnlyHeld: true });
  assert.equal(eng.sessions.restartDue('s-Ann'), true);
  assert.equal(eng.sessions.restartDue('s-Ben'), false, 'its machine could not start it again');
  assert.equal(eng.sessions.restartDue('s-Cy'), false, 'already has it');
});

test('with Claude Code\'s own checks (Auto): what the machine asked about only for this list, and only reads, goes on; what reaches out waits for the owner', () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 0 } }, { send: () => undefined });
  eng.core.put('host', host);
  eng.core.settings.autoAsksHighRisk = false;
  const at = new Date().toISOString();
  const e = eng.employees.create({ name: 'Al', roleKey: 'backend', hostId: host.id, workingDir: '/tmp/x' });
  eng.core.put('employee', { ...eng.core.employees.require(e.id), autonomy: 'auto' });
  eng.core.put('session', { id: 's-Al', employeeId: e.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', status: 'running', activity: 'idle', activitySince: at, inTurn: false, permissionMode: 'auto', highRiskHeld: false, ownerOnlyHeld: true, startedAt: at, capabilities: { hooks: true } } as unknown as AgentSession);
  let n = 0;
  const raw = (payload: Record<string, unknown>) => ({ id: `r-${++n}`, ts: at, hostSeq: n, sessionId: 's-Al', tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', ...payload } as any });
  const ask = (command: string) => {
    eng.hooks.onHook(host.id, raw({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: `t-${n}`, tool_input: { command }, orch_policy: 'high_risk', orch_ask_for: 'pattern' }));
    const id = `req-${n}`;
    eng.hooks.onHookRequest(host.id, id, raw({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command } }));
    return answered.find((a) => a.requestId === id)?.output?.hookSpecificOutput?.decision?.behavior ?? null;
  };
  assert.equal(ask('grep -rn "api.openai.com" src'), 'allow');
  assert.equal(ask('curl https://api.openai.com/v1/images/generations'), null);
  assert.ok(eng.core.questions.find((q) => !!q.ownerOnly && q.status === 'open'));
});

test('said in a script the command starts: the owner\'s as well, on every way it comes in, with the line — a manager who may release included', () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0, sleepIdleMs: 0 } }, { send: () => undefined });
  eng.core.put('host', host);
  eng.core.settings.unrestrictedAsksHighRisk = false;
  eng.core.settings.autoAsksHighRisk = false;
  const at = new Date().toISOString();
  const found = [{ path: '/tmp/x/send.sh', line: 5, text: 'swaks --to a@example.com --auth-password=hunter2222', pattern: OWNER_ONLY_PATTERNS[0]! }];
  let n = 0;
  const come = (roleKey: 'pm' | 'backend', payload: Record<string, unknown>) => {
    n++;
    const e = eng.employees.create({ name: `Ann${n}`, roleKey, hostId: host.id, workingDir: '/tmp/x' });
    eng.core.put('employee', { ...eng.core.employees.require(e.id), autonomy: 'unrestricted' });
    eng.core.put('session', { id: `q-${n}`, employeeId: e.id, hostId: host.id, origin: 'managed', mode: 'interactive_cli', status: 'running', activity: 'idle', activitySince: at, inTurn: false, permissionMode: 'bypassPermissions', highRiskHeld: false, ownerOnlyHeld: true, startedAt: at, capabilities: { hooks: true } } as unknown as AgentSession);
    eng.hooks.onHookRequest(host.id, `script-${n}`, { id: `sr-${n}`, ts: at, hostSeq: 1000 + n, sessionId: `q-${n}`, tmuxPane: '%1', payload: { session_id: 'c', cwd: '/tmp/x', tool_name: 'Bash', tool_input: { command: 'git push origin main; bash send.sh' }, ...payload } as any });
    return { said: answered.find((a) => a.requestId === `script-${n}`)?.output?.hookSpecificOutput, q: eng.core.questions.find((x) => x.employeeId === e.id && x.status === 'open') };
  };
  const held = { hook_event_name: 'PreToolUse', orch_policy: 'high_risk_held' };
  assert.equal(come('backend', { ...held, orch_held_for: 'pattern' }).said?.permissionDecision, 'allow', 'nothing in the script: as the owner switched it');
  assert.equal(come('pm', { ...held, orch_held_for: 'release', orch_release: 'it pushes main' }).said?.permissionDecision, 'allow', 'a manager releases');
  for (const [role, p] of [
    ['backend', { ...held, orch_held_for: 'pattern' }],
    ['pm', { ...held, orch_held_for: 'pattern' }],
    ['pm', { ...held, orch_held_for: 'release', orch_release: 'it pushes main' }],
    ['backend', { hook_event_name: 'PermissionRequest' }],
  ] as const) {
    const { said, q } = come(role, { ...p, orch_scripts: found });
    assert.equal(said, undefined, 'waits');
    assert.ok(q?.ownerOnly);
    assert.match(q.why ?? '', /sends email/);
    assert.match(q.context ?? '', /\/tmp\/x\/send\.sh, line 5:\nswaks --to a@example\.com/);
    assert.doesNotMatch(q.context ?? '', /hunter2222/);
  }
  // The command itself, by somebody who may release.
  assert.ok(come('pm', { ...held, orch_held_for: 'release', orch_release: 'it pushes main', tool_input: { command: 'git push origin main; swaks --to a@example.com' } }).q?.ownerOnly);
});
