/** The Builder sees colleagues' terminals and gets them going on an owner's word (docs/TERMINALS.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Employee, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

const RULE = '─'.repeat(80);
const BOX = ['  Done.', RULE, '❯ ', RULE, '  ⏵⏵ bypass permissions on'].join('\n');
// As it stands in a real terminal: under the last answer, over the prompt line with Claude Code's own proposal.
const DIALOG = ['● The drafts are done.', '', RULE, '  Teach auto mode about your environment?', '', '  Auto mode works better when it knows your environment. Takes about a minute.', '', '  ❯ 1. Yes', '    2. Not now', "    3. Don't show again", '', '  enter to confirm · esc to cancel', `${'─'.repeat(74)} Mo ─`, '❯ make the pictures too', RULE, '  Orchestrator · Mo', '  ⏵⏵ auto mode on (shift+tab to cycle)'].join('\n');
const OTHER = ['  Use the new renderer?', '', '  ❯ 1. Yes', '    2. Not now', ''].join('\n');
const PERMISSION = ['  rm -r build', '', '  Do you want to proceed?', '  ❯ 1. Yes', '    2. No', ''].join('\n');
const now = () => new Date().toISOString();

function office() {
  const calls: Array<{ method: string; params: any }> = [];
  const screens = new Map<string, string>();
  const link: AgentLink = {
    rpc: async (_h: string, r: any) => {
      calls.push(r);
      return (r.method === 'term.history' ? { text: screens.get(r.params.sessionId) ?? BOX } : { ok: true }) as never;
    },
    isOnline: () => true,
    respondHook: () => true,
    disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0 } }, { send: () => undefined });
  const box: Host = { id: 'host-1', name: 'box', status: 'online', info: { hostname: 'box', platform: 'linux', arch: 'x64', agentVersion: '0.1.0', tmuxVersion: null, claudeVersion: '2.1.302' } as never, resources: null, enrolledAt: now(), lastSeenAt: null, revokedAt: null, local: true };
  eng.core.put('host', box);
  eng.core.put('host', { ...box, id: 'host-2', name: 'their-mac', local: false, memberId: 'm-1', memberName: 'A colleague' } as Host);
  const make = (name: string, roleKey = 'backend', hostId = 'host-1') => eng.employees.create({ name, roleKey, hostId, workingDir: `/work/${name.toLowerCase()}`, autonomy: 'unrestricted' } as never);
  const run = (e: Employee, screen = BOX, more: Partial<AgentSession> = {}) => {
    const s = { id: `s-${e.id}`, employeeId: e.id, hostId: e.hostId, origin: 'managed', mode: 'interactive_cli', status: 'running', activity: 'idle', inTurn: false, capabilities: { hooks: true }, cwd: e.workingDir, startedAt: now(), lastEventAt: now(), ...more } as unknown as AgentSession;
    eng.core.put('session', s);
    screens.set(s.id, screen);
    return s;
  };
  const say = (to: Employee, text: string, more: Record<string, unknown> = {}) => eng.core.put('message', { id: `m-${Math.random()}`, threadId: 't', from: { kind: 'owner', id: null, name: 'Ana' }, fromOwner: true, toEmployeeId: to.id, kind: 'message', body: text, createdAt: now(), ...more } as never);
  const pressed = () => calls.filter((c) => c.method === 'session.keys').map((c) => c.params.keys);
  const builder = make('Rafe', 'builder');
  return { eng, calls, screens, make, run, say, pressed, builder };
}

test('only the office\'s own Builder has the two tools', async () => {
  const { eng, make, builder } = office();
  const has = (e: Employee) => eng.mcp.tools.filter((t) => /_terminal$/.test(t.name) && (eng.mcp.listed?.(t, { employee: e, session: null as never }) ?? true)).length;
  assert.equal(has(builder), 2);
  for (const e of [make('Kira'), make('Pam', 'pm'), make('Own', 'builder', 'host-2')]) {
    assert.equal(has(e), 0, e.name);
    for (const t of ['see_terminal', 'fix_terminal']) assert.match(JSON.stringify(await eng.mcp.handlers[t]!({ employee: 'Rafe' }, { employee: e, session: null as never })), /own Builder/);
  }
});

test('everybody at work, those who look stuck first; what stands on a member\'s screen is not told', async () => {
  const { eng, make, run, builder } = office();
  run(make('Kira'));
  run(make('Lee'), DIALOG);
  run(make('Mo', 'backend', 'host-2'), OTHER);
  run(make('Vic'), BOX, { inTurn: true, lastEventAt: new Date(Date.now() - 40 * 60_000).toISOString() } as never);
  const all = await eng.terminals.overview(builder);
  const [stuck, fine] = all.split('Fine:') as [string, string];
  assert.match(stuck, /Lee .*Teach auto mode/);
  assert.match(stuck, /Mo .*question of Claude Code's own(?!:)/);
  assert.match(stuck, /Vic .*nothing heard for 40 min/);
  assert.match(fine, /Kira .*between turns/);
});

test('a terminal is shown with credentials hidden; on a member\'s own computer only on an owner\'s word', async () => {
  const { eng, make, run, say, builder } = office();
  const key = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`;
  run(make('Kira'), `  token ${key}\n${BOX}`);
  run(make('Mo', 'backend', 'host-2'), DIALOG);
  const seen = await eng.terminals.look(builder, 'Kira');
  assert.ok(!seen.includes(key));
  assert.match(seen, /Done\./);
  await assert.rejects(eng.terminals.look(builder, 'Mo'), /owner's word/);
  say(builder, 'look at Mo, he is stuck');
  assert.match(await eng.terminals.look(builder, 'Mo', 60, 'look at Mo'), /Teach auto mode/);
});

test('an answer is picked on an owner\'s word, and nothing without it', async () => {
  const { eng, make, run, say, pressed, builder } = office();
  const lee = make('Lee');
  run(lee, OTHER);
  const how = { action: 'choose', choose: 'Not now', onScreen: 'Use the new renderer', ownerSaid: 'fix Lee' };
  await assert.rejects(eng.terminals.fix(builder, 'Lee', how), /owner's word/);
  // A colleague's words, an old word and a client's are no owner's word.
  say(builder, 'fix Lee', { fromOwner: false, from: { kind: 'employee', id: 'x', name: 'Kira' } });
  say(builder, 'fix Lee', { createdAt: new Date(Date.now() - 3 * 3600_000).toISOString() });
  say(builder, 'fix Lee', { channel: 'rent' });
  say(lee, 'fix Lee');
  await assert.rejects(eng.terminals.fix(builder, 'Lee', how), /owner's word/);
  assert.deepEqual(pressed(), []);
  say(builder, 'Please  fix Lee, he stands there');
  const noted: unknown[] = [];
  const audit = eng.core.audit.bind(eng.core);
  eng.core.audit = ((actor: string, action: string, target: string, detail: Record<string, unknown>) => {
    if (action === 'terminal.fixed') noted.push(detail.action);
    return audit(actor, action, target, detail);
  }) as never;
  await eng.terminals.fix(builder, 'Lee', how);
  assert.deepEqual(pressed(), [['Down', 'Enter']]);
  assert.deepEqual(noted, ['chose "Not now"']);
});

test('the offer to teach auto mode is put off without asking an owner; every other question still needs their word', async () => {
  const { eng, make, run, screens, pressed, builder } = office();
  const mo = make('Mo', 'backend', 'host-2');
  const s = run(mo, DIALOG);
  const how = { action: 'choose', choose: 'Not now', onScreen: 'Teach auto mode', ownerSaid: '' };
  assert.match(await eng.terminals.overview(builder), /Mo .*Teach auto mode/, 'which question it is may be told');
  for (const other of [{ choose: 'Yes' }, { choose: "Don't show again" }, { action: 'keys', keys: ['Enter'] }, { action: 'restart' }]) await assert.rejects(eng.terminals.fix(builder, 'Mo', { ...how, ...other }), /owner's word/);
  screens.set(s.id, ['  Trust this server?', '', '  ❯ 1. Yes', '    2. Not now', ''].join('\n'));
  await assert.rejects(eng.terminals.fix(builder, 'Mo', { ...how, onScreen: 'Trust this server' }), /owner's word/);
  // The words in what somebody wrote, above another question.
  screens.set(s.id, ['  Teach auto mode about your environment?', '  (from the log)', '', '  Trust this server?', '', '  ❯ 1. Yes', '    2. Not now', ''].join('\n'));
  await assert.rejects(eng.terminals.fix(builder, 'Mo', how), /owner's word/);
  assert.deepEqual(pressed(), []);
  screens.set(s.id, DIALOG);
  await eng.terminals.fix(builder, 'Mo', how);
  assert.deepEqual(pressed(), [['Down', 'Enter']]);
});

test('the Builder is told once of a colleague who stands at it with something waiting', async () => {
  const { eng, make, run, builder } = office();
  run(builder);
  const mo = make('Mo', 'backend', 'host-2');
  const s = run(mo, DIALOG);
  const told = () => eng.core.messages.filter((m) => m.toEmployeeId === builder.id);
  const lines = DIALOG.split('\n');
  eng.terminals.standing(s, lines, 1_000);
  eng.terminals.standing(s, lines, 30_000);
  assert.equal(told().length, 0, 'a person may be about to answer it');
  eng.terminals.standing(s, lines, 62_000);
  eng.terminals.standing(s, lines, 90_000);
  assert.equal(told().length, 1);
  assert.match(told()[0]!.body, /Mo .*Teach auto mode.*fix_terminal/s);
  eng.terminals.standing(s, PERMISSION.split('\n'), 200_000);
  eng.terminals.standing(s, PERMISSION.split('\n'), 300_000);
  assert.equal(told().length, 1, 'another question is not the Builder\'s');
});

test('a message that waits behind that question is what makes the office look at it', async () => {
  const { eng, make, run, builder } = office();
  run(builder);
  const mo = make('Mo');
  const s = run(mo, DIALOG, { startedAt: new Date(Date.now() - 60_000).toISOString() } as never);
  eng.core.gateway.screens.set(s.id, { sessionId: s.id, lines: DIALOG.split('\n'), ts: now(), hash: 'x' } as never);
  let asked = 0;
  eng.terminals.standing = (x) => void (x.id === s.id && asked++);
  eng.comms.sendMessage({ from: { kind: 'owner', id: 'o', name: 'Ana' } as never, toEmployeeId: mo.id, body: 'And the menu?' });
  await eng.comms.pump(mo.id);
  assert.ok(asked > 0);
});

test('nothing is pressed at another screen, at a permission, with a person at the keyboard, or outside the keys', async () => {
  const { eng, make, run, say, pressed, screens, builder } = office();
  const s = run(make('Lee'), DIALOG);
  say(builder, 'fix Lee');
  const fix = (more: object) => eng.terminals.fix(builder, 'Lee', { action: 'keys', keys: ['Enter'], onScreen: 'Teach auto mode', ownerSaid: 'fix Lee', ...more });
  await assert.rejects(fix({ onScreen: 'something else' }), /nothing was pressed/);
  await assert.rejects(fix({ keys: ['rm -rf /', 'Enter'] }), /keys: 1 to 12/);
  await assert.rejects(fix({ keys: ['C-c'] }), /keys: 1 to 12/);
  await assert.rejects(fix({ action: 'choose', choose: 'Maybe' }), /nothing was pressed/);
  screens.set(s.id, PERMISSION);
  await assert.rejects(fix({ onScreen: 'Do you want to proceed' }), /person's decision/);
  screens.set(s.id, DIALOG);
  eng.core.put('question', { id: 'q1', sessionId: s.id, employeeId: s.employeeId, kind: 'permission', status: 'open', text: 'x', createdAt: now() } as never);
  await assert.rejects(fix({}), /person's decision/);
  eng.core.put('question', { id: 'q1', sessionId: s.id, employeeId: s.employeeId, kind: 'permission', status: 'answered', text: 'x', createdAt: now() } as never);
  eng.core.gateway.isHumanControlled = () => true;
  await assert.rejects(fix({}), /a person is working/);
  assert.deepEqual(pressed(), []);
});

test('not a closed room, not a rented employee, not the bypass warning on a member\'s computer, not by half a name', async () => {
  const { eng, make, run, say, pressed, builder } = office();
  run(make('Mo', 'backend', 'host-2'), ['  WARNING', '  ❯ 1. No, exit', '    2. Yes, I accept', ''].join('\n'));
  run(make('Lea'), DIALOG);
  run(make('Lena'), DIALOG);
  say(builder, 'fix them all');
  const fix = (name: string, choose: string, onScreen: string) => eng.terminals.fix(builder, name, { action: 'choose', choose, onScreen, ownerSaid: 'fix them all' });
  await assert.rejects(fix('Mo', 'Yes, I accept', 'WARNING'), /person whose computer/);
  await assert.rejects(fix('Le', 'Not now', 'Teach auto'), /fits several/);
  await assert.rejects(fix('Rafe', 'Not now', 'Teach auto'), /your own terminal/);
  eng.rent.create({ name: 'Ana', employeeIds: [eng.core.employeeByName('Lea')!.id] }, 'owner', () => false);
  await assert.rejects(fix('Lea', 'Not now', 'Teach auto'), /rented out/);
  eng.hosts.isClosed = (m) => m === 'm-1';
  await assert.rejects(eng.terminals.look(builder, 'Mo', 60, 'fix them all'), /closed/);
  assert.ok(!(await eng.terminals.overview(builder)).includes('Mo ('));
  assert.deepEqual(pressed(), []);
});

test('a restart stops the session and starts it again; a ChatGPT session takes no keys but can be interrupted', async () => {
  const { eng, make, run, say, calls, builder } = office();
  const lee = make('Lee');
  run(lee, DIALOG);
  run(make('Cody'), '', { mode: 'codex_managed' } as never);
  say(builder, 'restart Lee and Cody');
  const word = { ownerSaid: 'restart Lee and Cody' };
  const did: string[] = [];
  eng.sessions.stop = async () => void did.push('stop');
  eng.sessions.wake = async () => (did.push('wake'), { id: 's-new', resumed: true } as never);
  assert.match(await eng.terminals.fix(builder, 'Lee', { action: 'restart', ...word }), /same conversation/);
  assert.deepEqual(did, ['stop', 'wake']);
  await assert.rejects(eng.terminals.fix(builder, 'Cody', { action: 'keys', keys: ['Enter'], ...word }), /takes no keys/);
  await eng.terminals.fix(builder, 'Cody', { action: 'interrupt', ...word });
  assert.ok(calls.some((c) => c.method === 'session.interrupt'));
});
