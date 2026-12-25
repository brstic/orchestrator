import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, AgentSessionReport, Host, Task } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * The server was restarted (2026-12-25): the sessions on it were gone when its agent reported again, and nothing
 * happened. Whoever had been in the middle of something stood six hours, a colleague's message to them woke nobody
 * (they counted as "gone", not as asleep), and a ticket in progress would have stood as well.
 */
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function office() {
  const link: AgentLink = { rpc: () => Promise.reject(new Error('no')), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'box', status: 'online', info: null, resources: null, enrolledAt: ago(HOUR), lastSeenAt: null, revokedAt: null, local: true } as Host);
  const woken: string[] = [];
  (eng.sessions as any).wake = async (id: string) => (woken.push(eng.core.employees.require(id).name), {});
  const at = (name: string, extra: Partial<AgentSession> = {}) => {
    const e = eng.employees.create({ name, roleKey: 'backend', hostId: 'h', workingDir: `/tmp/${name}` });
    eng.core.put('session', { id: `s-${name}`, employeeId: e.id, hostId: 'h', origin: 'managed', mode: 'interactive_cli', tmuxSession: `orch-${name}`, tmuxPane: '%1', cwd: `/tmp/${name}`, repoRoot: null, branch: null, claudeSessionId: 'c', status: 'running', activity: 'waiting_input', activityDetail: null, activitySince: ago(HOUR), inTurn: false, control: 'AGENT_CONTROLLED', controllerId: null, capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false }, permissionMode: null, model: null, cols: 120, rows: 34, pid: 1, usage: null, startedAt: ago(5 * HOUR), endedAt: null, lastEventAt: ago(HOUR), exitReason: null, ...extra } as AgentSession);
    return e;
  };
  /** The office starts, then the machine's agent says that none of its sessions is there any more. */
  const reboot = () => {
    eng.sessions.restore();
    eng.sessions.onSync('h', eng.core.sessions.all().map((s) => ({ ...s, sessionId: s.id, alive: false, exitReason: 'tmux session no longer exists' }) as unknown as AgentSessionReport));
  };
  const told = (id: string) => eng.core.messages.filter((m) => m.toEmployeeId === id && m.from.kind === 'system');
  return { eng, at, reboot, told, woken };
}
const soon = () => new Promise((r) => setTimeout(r, 900));

test('the machine was restarted: who was in the middle of something goes on, the others sleep until a word comes', async () => {
  const o = office();
  const turn = o.at('Ana', { inTurn: true, activity: 'needs_approval' });
  const command = o.at('Bo', { background: [{ id: 'b', command: 'x', since: ago(HOUR) }] as any });
  const idle = o.at('Cy');
  const old = o.at('Di', { inTurn: true, activity: 'thinking', lastEventAt: ago(20 * HOUR) });
  o.reboot();
  await soon();
  assert.equal(o.told(turn.id).length, 1);
  assert.match(o.told(turn.id)[0]!.body, /restarted/);
  assert.equal(o.told(command.id).length, 1);
  assert.equal(o.told(idle.id).length, 0);
  assert.equal(o.told(old.id).length, 0, 'long ago: not begun again by itself');
  assert.deepEqual(o.woken.sort(), ['Ana', 'Bo']);
  for (const e of [turn, command, idle, old]) assert.equal(o.eng.sessions.asleep(e.id), true);
  // Any word wakes one who sleeps.
  o.eng.comms.sendMessage({ from: { kind: 'employee', id: turn.id, name: 'Ana' }, toEmployeeId: idle.id, body: 'The alarm rang.' });
  await soon();
  assert.deepEqual(o.woken.sort(), ['Ana', 'Bo', 'Cy']);
});

test('the machine was restarted: a ticket in progress is gone on with, and told once', async () => {
  const o = office();
  const e = o.at('Ana', { inTurn: true, activity: 'thinking' });
  const p = (await o.eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } })).id;
  const t = o.eng.tasks.createTask({ projectId: p, title: 'Prices', description: 'x', released: false }, 'owner');
  o.eng.core.put('task', { ...o.eng.core.tasks.require(t.id), assigneeId: e.id, status: 'IN_PROGRESS' } as Task);
  o.reboot();
  o.reboot();
  await soon();
  assert.equal(o.told(e.id).length, 1);
  assert.match(o.told(e.id)[0]!.body, new RegExp(`Continue ${t.key}`));
});

test('lost with their machine before the office kept that: the next word wakes them too, if it was not long ago', async () => {
  const o = office();
  const lost = { status: 'exited', activity: 'offline', endedAt: ago(HOUR), exitReason: 'tmux session no longer exists' } as Partial<AgentSession>;
  const ana = o.at('Ana', lost);
  const old = o.at('Bo', { ...lost, lastEventAt: ago(8 * 24 * HOUR) });
  const closed = o.at('Cy', { ...lost, exitReason: 'tmux session ended' });
  for (const e of [ana, old, closed]) o.eng.comms.sendMessage({ from: { kind: 'employee', id: 'x', name: 'Di' }, toEmployeeId: e.id, body: 'The alarm rang.' });
  await soon();
  assert.deepEqual(o.woken, ['Ana']);
});
