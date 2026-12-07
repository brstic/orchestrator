/**
 * Renting employees out (`docs/RENT.md`) when the employee rests or the office restarts — in a real office with real
 * sessions (the scripted stand-in for Claude Code). Found on the server office (2026-12-03 to -06): a client who wrote
 * to a resting employee saw them "away" with nothing happening; and an office restarted in the middle of a client's
 * turn forgot whose the turn was, so the employee's "done" went to the owner and never reached the client.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHarness, waitFor, type Harness } from './harness.ts';

let h: Harness;
let kira: { id: string; workingDir: string | null };
let token = '';

const raw = async (method: string, pathname: string, body?: unknown, bearer?: string) => {
  const res = await fetch(`${h.url}${pathname}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
const portal = (method: string, pathname: string, body?: unknown) => raw(method, `/rent/api${pathname}`, body, token);
const chat = async () => (await portal('GET', `/chats/${kira.id}`)).body as { agent: { state: string; rest: string | null; busy: boolean }; lines: Array<{ from: string; text: string }> };
const said = (re: RegExp, timeout = 40_000) => waitFor(async () => (await chat()).lines.find((l) => l.from === 'agent' && re.test(l.text)), { label: `an answer ${re}`, timeout });
const asleep = () =>
  waitFor(async () => {
    const s = await h.session(kira.id);
    return s && s.status === 'exited' && s.asleepSince ? s : null;
  }, { label: 'Kira asleep', timeout: 30_000 });

let anaId = '';
before(async () => {
  // Two seconds without work and a session is put to sleep.
  h = await createHarness({ timings: { sleepTickMs: 200, sleepIdleMs: 2000 } });
  await h.api('POST', '/sharing', { address: 'https://office.example.test' });
  kira = await h.employee('Kira', 'backend', { workingDir: h.makeRepo('kira-shop'), autonomy: 'auto' });
  const made = await h.api<any>('POST', '/rent/clients', { name: 'Ana Client', employeeIds: [kira.id] });
  anaId = made.client.id;
  const joined = await raw('POST', '/rent/join', { code: made.link.split('/r/')[1], password: 'a good password 42' });
  token = joined.body.token;
  assert.ok(token);
});
after(async () => {
  await h.cleanup();
});

test('a client writes to a resting employee: the portal says they rest and are woken, and the answer comes to the client', async () => {
  await portal('POST', `/chats/${kira.id}`, { text: 'Hi Kira @@fake: say Hello Ana, here I am.@@' });
  await said(/Hello Ana, here I am/);
  await asleep();
  const resting = await chat();
  assert.equal(resting.agent.state, 'away', 'what a page opened before `rest` existed reads, as before');
  assert.equal(resting.agent.rest, 'asleep');
  await portal('POST', `/chats/${kira.id}`, { text: 'Are you there? @@fake: sleep 800; say Yes, awake again.@@' });
  // Woken for her message: the portal hears of it before the answer, and the answer is hers.
  await waitFor(async () => { const c = await chat(); return c.agent.rest === 'waking' || c.agent.busy || c.agent.state !== 'away'; }, { label: 'Kira waking up or at work', timeout: 20_000 });
  await said(/Yes, awake again/);
  const woken = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=200`)).find((e) => e.type === 'session.woken');
  assert.match(woken?.summary ?? '', /a message from Ana Client on the Rent portal/, 'the record says who woke them — not "the boss"');
});

test('the office restarts in the middle of a client\'s turn: the end of that turn still goes to the client, and not to the owner', async () => {
  await portal('POST', `/chats/${kira.id}`, { text: 'Put the site up @@fake: sleep 4000; say The site is up.@@' });
  await waitFor(async () => (await chat()).agent.busy, { label: 'Kira at work for Ana', timeout: 20_000 });
  await h.restartServer();
  await said(/The site is up/, 40_000);
  const talk = await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`);
  const finished = talk.filter((e) => e.type === 'agent.turn_finished' && /The site is up/.test(e.data.lastMessage ?? ''));
  assert.ok(finished.length >= 1);
  assert.ok(finished.every((e) => typeof e.data.rentClientId === 'string'), 'the turn is tagged as the client\'s, so the owner\'s Talk leaves it out');
});

const prompts = async (): Promise<string[]> => {
  const s = await h.session(kira.id);
  const file = s ? path.join(h.agentHome, 'sessions', s.id, 'fake-transcript.jsonl') : '';
  if (!file || !fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.type === 'user').map((r) => String(r.message.content));
};

test('a client\'s message that lands in another conversation of Claude Code\'s carries what was said so far — and only then', async () => {
  // (2026-12-07 on the server office: the employee was moved to another folder for the office's work between two
  // messages of a client's, and answered "fix 1-3" about its own list with "I don't have that list".)
  await portal('POST', `/chats/${kira.id}`, { text: 'Make me a list @@fake: say My list: 1. alpha-8181 2. beta 3. gamma@@' });
  await said(/alpha-8181/);
  const before = (await h.session(kira.id))?.claudeSessionId;
  // Started again in a new conversation (as when the office moves them to another folder for its own work).
  await h.api('POST', `/employees/${kira.id}/stop`, {}).catch(() => undefined);
  await waitFor(async () => (await h.session(kira.id))?.status !== 'running', { label: 'Kira stopped', timeout: 20_000 });
  await h.api('POST', `/employees/${kira.id}/start`, { resume: false });
  await waitFor(async () => { const s = await h.session(kira.id); return s?.status === 'running' && s.claudeSessionId && s.claudeSessionId !== before ? s : null; }, { label: 'Kira in a new conversation', timeout: 20_000 });
  await portal('POST', `/chats/${kira.id}`, { text: 'Fix 1 @@fake: say fixing-8282@@' });
  await said(/fixing-8282/);
  assert.notEqual((await h.session(kira.id))?.claudeSessionId, before, 'another conversation');
  const fix = (await prompts()).find((p) => /Fix 1 @@fake/.test(p)) ?? '';
  assert.match(fix, /Your conversation with Ana Client on the Rent portal so far/);
  assert.match(fix, /Ana Client: Make me a list/);
  assert.match(fix, /You: My list: 1\. alpha-8181/);
  // The same conversation next time: nothing repeated.
  await portal('POST', `/chats/${kira.id}`, { text: 'And 2 @@fake: say fixing-8383@@' });
  await said(/fixing-8383/);
  assert.doesNotMatch((await prompts()).find((p) => /And 2 @@fake/.test(p)) ?? 'missing', /so far/);
});

test('work of the office handed on at the end of a client\'s turn is the office\'s: its report does not go to the client', async () => {
  await h.api('PATCH', `/rent/clients/${anaId}/agents/${kira.id}`, { perms: { office: true } });
  const projectId = (await h.state()).employees.find((e) => e.id === kira.id)!.projectId!;
  await portal('POST', `/chats/${kira.id}`, { text: 'A long one @@fake: sleep 3000; say client-answer-7171@@' });
  await waitFor(async () => (await chat()).agent.busy, { label: 'Kira at work for Ana', timeout: 20_000 });
  // Given a task while she answers Ana: it waits for that turn's end, and is handed on there (the Stop hook).
  const task = await h.task({ projectId, title: 'Office work', assigneeId: kira.id, description: '@@fake: say task-report-7272@@' });
  await said(/client-answer-7171/);
  await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).find((e) => e.type === 'agent.turn_finished' && /task-report-7272/.test(e.data.lastMessage ?? '')), { label: "the task's turn", timeout: 40_000 }).catch(async (e) => {
    const ev = await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`);
    throw new Error(`${e.message}\n${JSON.stringify((await h.getTask(task.id)).status)} ${JSON.stringify((await h.getTask(task.id)).delivery)}\n${ev.filter((x) => /turn_finished|task\.|delivered/.test(x.type)).slice(-14).map((x) => `${x.type} ${x.summary} ${String(x.data?.lastMessage ?? '').slice(0, 60)} ${x.data?.rentClientId ?? ''}`).join('\n')}`);
  });
  const ended = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).filter((e) => e.type === 'agent.turn_finished' && /task-report-7272/.test(e.data.lastMessage ?? ''));
  assert.ok(ended.every((e) => !e.data.rentClientId), "the task's turn is the office's");
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await chat()).lines.some((l) => /task-report-7272/.test(l.text)), false, "the task's report reached the client");
  void task;
});
