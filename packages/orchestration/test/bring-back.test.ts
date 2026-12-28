import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FOR_OWNERS } from '@orchestrator/contracts';
import type { AgentSession, Employee, Host, Task } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * A machine comes back (docs/BACK-TO-WORK.md): everybody on it who was in the middle of a task goes on, a few sessions at
 * a time; idle, asking and signed-out ones are not started; who cannot be brought back is told to the project manager.
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(10)) if (ok()) return;
  assert.fail(`never: ${what}`);
};

function office(timings: Record<string, unknown> = {}) {
  const st = { online: true, starting: 0, most: 0, started: [] as string[], fail: null as string | null, screen: '', loggedIn: true, pasted: [] as string[] };
  let eng!: Engine;
  const link: AgentLink = {
    rpc: (async (_h: string, call: any) => {
      if (call.method === 'session.create') {
        st.most = Math.max(st.most, ++st.starting);
        await wait(40);
        st.starting--;
        if (st.fail) throw new Error(st.fail);
        const s = eng.core.sessions.require(call.params.sessionId);
        st.started.push(eng.core.employees.require(s.employeeId!).name);
        const startedAt = new Date().toISOString();
        // A sign of life from Claude Code a little later.
        setTimeout(() => eng.core.put('session', { ...eng.core.sessions.require(s.id), lastEventAt: new Date().toISOString(), inTurn: false, activity: 'idle' } as AgentSession), 60);
        return { sessionId: s.id, launchId: call.params.spec.launchId, origin: 'managed', mode: 'interactive_cli', tmuxSession: s.tmuxSession, tmuxPane: '%1', cwd: s.cwd, repoRoot: null, branch: null, claudeSessionId: s.claudeSessionId, alive: true, pid: 1, cols: 120, rows: 34, permissionMode: null, model: null, startedAt, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false } };
      }
      if (call.method === 'session.paste') st.pasted.push(call.params.text);
      if (call.method === 'term.history') return { text: st.screen };
      if (/account/.test(call.method)) return { accounts: (call.params.dirs ?? [null]).map((dir: string | null) => ({ dir, path: '/x', exists: true, loggedIn: st.loggedIn, email: null, organization: null, login: 'claude' })) };
      return {};
    }) as any,
    isOnline: () => st.online,
    respondHook: () => true,
    disconnect: () => undefined,
  };
  eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { resumeAfterReconnectMs: 20, bringBackTickMs: 40, bringBackTellMs: 100, wakeRetryMs: 50, startSettlesMs: 2000, loginWaitMs: 400, quietTurnMs: 50, afterErrorMs: [50], deliverySettleMs: 5, ...timings } as any }, { send: () => undefined });
  const now = new Date().toISOString();
  eng.core.put('host', { id: 'h', name: "Mila's computer", status: 'online', info: null, resources: null, enrolledAt: now, lastSeenAt: now, revokedAt: null, local: false } as Host);
  eng.core.put('host', { id: 'srv', name: 'server', status: 'online', info: null, resources: null, enrolledAt: now, lastSeenAt: now, revokedAt: null, local: true } as Host);
  eng.bringBack.start();
  return { eng, st };
}
async function team(o: ReturnType<typeof office>) {
  const { eng } = o;
  const shop = (await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } })).id;
  const pm = eng.employees.create({ name: 'Pia', roleKey: 'pm', projectId: shop, hostId: 'srv', workingDir: '/tmp/pia' });
  const at = (name: string, extra: Partial<AgentSession> = {}, tasked = true): Employee => {
    const e = eng.employees.create({ name, roleKey: 'backend', projectId: shop, hostId: 'h', workingDir: `/tmp/${name}` });
    const t = new Date(Date.now() - 60_000).toISOString();
    eng.core.put('session', { id: `s-${name}`, employeeId: e.id, hostId: 'h', origin: 'managed', mode: 'interactive_cli', tmuxSession: `orch-${name}`, tmuxPane: '%1', cwd: `/tmp/${name}`, repoRoot: null, branch: null, claudeSessionId: `c-${name}`, status: 'running', activity: 'idle', activityDetail: null, activitySince: t, inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, cols: 120, rows: 34, pid: 1, usage: null, startedAt: t, endedAt: null, lastEventAt: t, exitReason: null, ...extra } as AgentSession);
    if (tasked) {
      const k = eng.tasks.createTask({ projectId: shop, title: `${name}'s work`, description: 'x', released: false }, 'owner');
      eng.core.put('task', { ...eng.core.tasks.require(k.id), assigneeId: e.id, status: 'IN_PROGRESS', delivery: { ...eng.core.tasks.require(k.id).delivery, status: 'confirmed' } } as Task);
    }
    return e;
  };
  return { pm, at };
}
const said = (eng: Engine, id: string, what: RegExp) => eng.core.messages.filter((m) => m.toEmployeeId === id && what.test(m.body));
/** The computer goes down with everything on it, and comes back with nothing running. */
function restart(o: ReturnType<typeof office>) {
  o.st.online = false;
  o.eng.hosts.disconnected('h');
  o.st.online = true;
  o.eng.hosts.connected('h', { hostname: 'x' } as any);
  o.eng.sessions.onSync('h', []);
}

test('after a restart of the computer: those in the middle of a task go on, two sessions at a time; the idle and the asking are not woken', async (t) => {
  const o = office();
  t.after(() => o.eng.stop());
  const { at } = await team(o);
  const busy = ['Ana', 'Bo', 'Cy', 'Di', 'Ed'].map((n, i) => at(n, i % 2 ? { inTurn: true, activity: 'coding' } : {}));
  at('Idle', {}, false);
  const asks = at('Asks', { inTurn: true }); // (its turn is held by the question)
  o.eng.core.put('question', { id: 'q', employeeId: asks.id, sessionId: 's-Asks', taskId: null, projectId: null, kind: 'question', channel: 'mcp_tool', status: 'open', text: 'A or B?', options: [], createdAt: new Date().toISOString() } as any);
  restart(o);
  await until('all five started', () => o.st.started.length >= 5);
  await wait(200);
  assert.deepEqual([...o.st.started].sort(), ['Ana', 'Bo', 'Cy', 'Di', 'Ed']);
  assert.ok(o.st.most <= 2, `${o.st.most} sessions were starting at once`);
  for (const e of busy) assert.equal(said(o.eng, e.id, /Continue T-\d+ where you left off/).length, 1);
});

// A held command, Claude Code's own question and a prompt in the terminal go with the session: nobody can answer them any more.
for (const channel of ['permission_hook', 'ask_user_question_hook', 'terminal'])
  test(`whose question went with the session (${channel}) goes on with the task`, async (t) => {
    const o = office();
    t.after(() => o.eng.stop());
    const { at } = await team(o);
    const asks = at('Asks', { inTurn: true });
    const task = o.eng.tasks.currentTask(asks.id)!;
    o.eng.core.put('question', { id: 'q', employeeId: asks.id, sessionId: 's-Asks', taskId: task.id, projectId: null, kind: channel === 'permission_hook' ? 'permission' : 'question', channel, status: 'open', text: 'May I?', context: '', why: '', options: [], parts: [], risks: [], delivery: null, createdAt: new Date().toISOString() } as any);
    restart(o);
    await until('started', () => o.st.started.length === 1);
    await wait(300);
    assert.equal(o.st.started.length, 1);
    assert.equal(o.eng.core.questions.get('q')!.status, 'superseded');
    assert.equal(said(o.eng, asks.id, /Continue T-\d+ where you left off/).length, 1);
  });

test('without a project manager: one notice for each computer, with only its own people in it', async (t) => {
  const o = office({ awayTellMs: 50 });
  t.after(() => o.eng.stop());
  const { pm, at } = await team(o);
  o.eng.core.put('employee', { ...o.eng.core.employees.require(pm.id), archived: true });
  at('Ana');
  const bo = at('Bo');
  o.eng.core.put('host', { ...o.eng.core.hosts.require('h'), id: 'h2', name: "Nik's computer" } as Host);
  o.eng.core.put('employee', { ...o.eng.core.employees.require(bo.id), hostId: 'h2' });
  o.eng.core.put('session', { ...o.eng.core.sessions.require('s-Bo'), hostId: 'h2' });
  o.st.online = false;
  o.eng.hosts.disconnected('h');
  o.eng.hosts.disconnected('h2');
  const notices = () => o.eng.core.notifications.filter((n) => /not back at work/.test(n.title));
  await until('two notices', () => notices().length === 2);
  assert.deepEqual(notices().map((n) => [/Ana/.test(n.body), /Bo/.test(n.body)].join()).sort(), ['false,true', 'true,false']);
  for (const n of notices()) assert.deepEqual(n.for, [FOR_OWNERS]);
});

for (const held of [false, true])
  test(`who waited for an answer is brought back by it${held ? ', also when the call that waited was never seen to end' : ''}`, async (t) => {
    const o = office();
    t.after(() => o.eng.stop());
    const { at } = await team(o);
    const asks = at('Asks', { inTurn: true });
    const task = o.eng.tasks.currentTask(asks.id)!;
    o.eng.core.put('question', { id: 'q', employeeId: asks.id, sessionId: 's-Asks', taskId: task.id, projectId: null, kind: 'question', channel: 'mcp_tool', status: 'open', text: 'A or B?', context: '', why: '', options: [], parts: [], risks: [], delivery: null, createdAt: new Date().toISOString() } as any);
    // (A machine that loses its power closes no connection.)
    const call = new AbortController();
    if (held) o.eng.comms.holdCall('s-Asks', call), void o.eng.comms.waitForAnswer('q', 60_000, call.signal);
    restart(o);
    await wait(300);
    assert.deepEqual(o.st.started, []);
    await o.eng.comms.answer('q', { answer: 'A' });
    await until('started', () => o.st.started.length === 1);
  });

test('a start that fails is tried again by itself; who stays away is told to the project manager, all in one message', async (t) => {
  const o = office();
  t.after(() => o.eng.stop());
  const { pm, at } = await team(o);
  at('Ana');
  at('Bo');
  o.st.fail = 'the disk is full';
  restart(o);
  await until('the manager is told', () => said(o.eng, pm.id, /could not be brought back/).length > 0);
  await wait(300);
  const told = said(o.eng, pm.id, /could not be brought back/);
  assert.equal(told.length, 1, 'one message, once');
  assert.match(told[0]!.body, /Ana, T-\d+ .*the disk is full/);
  assert.match(told[0]!.body, /Bo, T-\d+ .*the disk is full/);
  o.st.fail = null;
  await until('both up', () => o.st.started.length === 2);
});

test('signed out: not started, told to the project manager; signed in again, they go on', async (t) => {
  const o = office();
  t.after(() => o.eng.stop());
  const { pm, at } = await team(o);
  const ana = at('Ana');
  let out = true;
  (o.eng.sessions as any).signedOut = () => out;
  restart(o);
  await until('the manager is told', () => said(o.eng, pm.id, /signed out of Claude on Mila's computer/).length === 1);
  assert.deepEqual(o.st.started, []);
  out = false;
  await until('started', () => o.st.started.length === 1);
  assert.equal(o.eng.core.runningSessionOf(ana.id)?.status, 'running');
});

test('back in reach after a turn that ended in an error: told to go on, and looked at again when it happens twice in half an hour', async (t) => {
  const o = office({ afterErrorMs: [60_000] });
  t.after(() => o.eng.stop());
  const { at } = await team(o);
  const ana = at('Ana', { activity: 'blocked', activityDetail: 'Turn ended with an API/runtime error' });
  o.eng.hosts.connected('h', { hostname: 'x' } as any);
  await until('told', () => said(o.eng, ana.id, /office is back/).length === 1);
  o.eng.hosts.connected('h', { hostname: 'x' } as any);
  await wait(60);
  assert.equal(said(o.eng, ana.id, /office is back/).length, 1);
  assert.ok((o.eng.bringBack as any).later.has('h'), 'looked at again when the half hour is over');
});

test('a turn that ended while the app was closed: the screen that stands still says so; one that moves is left alone', async (t) => {
  const o = office();
  t.after(() => o.eng.stop());
  const { at } = await team(o);
  const ana = at('Ana', { inTurn: true, activity: 'unknown' });
  const box = (n: number) => ['● Done for now.', `· Working… (${n}s)`, '─'.repeat(40), '❯ ', '─'.repeat(40), '  ? for shortcuts'].join('\n');
  let n = 0;
  Object.defineProperty(o.st, 'screen', { configurable: true, get: () => box(n++) });
  o.eng.hosts.connected('h', { hostname: 'x' } as any);
  await wait(300);
  assert.equal(said(o.eng, ana.id, /office is back/).length, 0, 'it is at work: the screen moves');
  Object.defineProperty(o.st, 'screen', { get: () => box(7) });
  await until('told', () => said(o.eng, ana.id, /last turn ended meanwhile/).length === 1);
  assert.equal(o.eng.core.sessions.require('s-Ana').inTurn, false);
});

test('a turn that ended with an error of the connection is gone on with; when it keeps failing the manager is told', async (t) => {
  const o = office();
  t.after(() => o.eng.stop());
  const { pm, at } = await team(o);
  const ana = at('Ana');
  const fail = () => {
    const s = o.eng.core.sessions.require('s-Ana');
    o.eng.core.put('session', { ...s, inTurn: true, activity: 'coding' });
    o.eng.hooks.onHook('h', { id: `e${Math.random()}`, sessionId: 's-Ana', ts: new Date().toISOString(), kind: 'event', payload: { hook_event_name: 'StopFailure', session_id: 'c-Ana', cwd: '/tmp/Ana', error: 'server_error', error_details: 'Connection error.' } } as any);
  };
  fail();
  await until('told to go on', () => said(o.eng, ana.id, /ended with an error \(Connection error\.\)/).length === 1);
  for (const m of o.eng.core.messages.filter((x) => x.toEmployeeId === ana.id)) o.eng.core.put('message', { ...m, delivery: { ...m.delivery, status: 'confirmed' } } as any);
  fail();
  await until('the manager is told', () => said(o.eng, pm.id, /turns in a row ended with an error/).length === 1);
});

test('a computer that stays away with somebody in the middle of a task: the manager reads it in the next turn, once', async (t) => {
  const o = office({ awayTellMs: 50 });
  t.after(() => o.eng.stop());
  const { pm, at } = await team(o);
  at('Ana');
  at('Idle', {}, false);
  o.st.online = false;
  o.eng.hosts.disconnected('h');
  await until('told', () => said(o.eng, pm.id, /Mila's computer has been away/).length === 1);
  await wait(200);
  const told = said(o.eng, pm.id, /has been away/);
  assert.equal(told.length, 1);
  assert.match(told[0]!.body, /Ana, T-\d+/);
  assert.doesNotMatch(told[0]!.body, /Idle/);
});
