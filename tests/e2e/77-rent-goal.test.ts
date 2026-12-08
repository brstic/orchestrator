/**
 * A client's goal on the Rent portal (`docs/RENT.md`, "A goal") — the owner, 2026-12-08: a client sets a goal and the
 * employee works until it is completely done. In a real office with real sessions (the scripted stand-in for Claude
 * Code): the goal is given from the portal, the office's Stop hook sends the employee on round after round, what each
 * round ends with is in the client's conversation, and so is how it ended.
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
type Line = { from: string; text: string; goal?: string };
const chat = async () => (await portal('GET', `/chats/${kira.id}`)).body as { agent: { busy: boolean; goal: any }; lines: Line[] };
const goal = async () => (await h.state()).employees.find((e) => e.id === kira.id)!.goal as any;
const idle = () => waitFor(async () => { const s = await h.session(kira.id); return s?.status === 'running' && s.inTurn === false ? s : null; }, { label: 'Kira between turns', timeout: 30_000 });

before(async () => {
  h = await createHarness();
  await h.api('POST', '/sharing', { address: 'https://office.example.test' });
  kira = await h.employee('Kira', 'backend', { workingDir: h.makeRepo('kira-goal'), autonomy: 'auto' });
  const made = await h.api<any>('POST', '/rent/clients', { name: 'Ana Client', employeeIds: [kira.id] });
  const joined = await raw('POST', '/rent/join', { code: made.link.split('/r/')[1], password: 'a good password 42' });
  token = joined.body.token;
  assert.ok(token);
});
after(async () => {
  await h.cleanup();
});

test('a client gives a goal: the employee works round after round until it holds, each round and the end said in the client\'s conversation', async () => {
  const condition = 'steps.txt has three lines. @@fake: bash echo step >> steps.txt; bash test $(wc -l < steps.txt) -lt 3 || touch goal-done.txt; iffile goal-done.txt mcp goal_met {"evidence":"steps.txt has three lines: I counted them."}; say Round done.@@';
  const given = await portal('PUT', `/chats/${kira.id}/goal`, { condition });
  assert.equal(given.status, 200, JSON.stringify(given.body));
  assert.equal(given.body.line.goal, 'set');
  assert.equal(given.body.agent.goal.status, 'active');
  const met = await waitFor(async () => { const g = await goal(); return g?.status === 'met' ? g : null; }, { label: 'the goal is met', timeout: 60_000 });
  assert.equal(met.setBy.kind, 'client');
  assert.equal(fs.readFileSync(path.join(kira.workingDir!, 'steps.txt'), 'utf8').trim().split('\n').length, 3, 'three rounds, and not one more');
  // Every round's end is the client's: in their conversation, and the turns are tagged theirs.
  const c = await waitFor(async () => { const x = await chat(); return x.lines.some((l) => l.goal === 'met') ? x : null; }, { label: 'the end in the conversation', timeout: 20_000 });
  assert.equal(c.lines.filter((l) => l.from === 'agent' && /Round done/.test(l.text)).length, 3, JSON.stringify(c.lines.map((l) => [l.from, l.text.slice(0, 40)])));
  assert.match(c.lines.find((l) => l.goal === 'met')!.text, /Goal reached\. Kira: steps\.txt has three lines/);
  assert.equal(c.lines.at(-1)!.goal, 'met', 'how it ended comes after what the last round said');
  assert.equal(c.agent.goal.status, 'met');
  const ends = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).filter((e) => e.type === 'agent.turn_finished' && /Round done/.test(e.data.lastMessage ?? ''));
  assert.ok(ends.length >= 3 && ends.every((e) => typeof e.data.rentClientId === 'string'), 'each round is the client\'s turn');
});

test('a round that ends with a question to the client waits for the answer; the client\'s answer goes on, and the client can stop it', async () => {
  await idle();
  await portal('PUT', `/chats/${kira.id}/goal`, { condition: 'The banner is in the colour Ana wants. @@fake: say Which colour do you want for the banner?@@' });
  await waitFor(async () => (await chat()).lines.find((l) => l.from === 'agent' && /Which colour/.test(l.text)), { label: 'the question', timeout: 40_000 });
  await idle();
  await new Promise((r) => setTimeout(r, 1500));
  const waiting = await goal();
  assert.equal(waiting.status, 'active', 'the goal stands');
  assert.equal(waiting.turns, 0, 'not sent on while the question is open');
  // The answer is a turn of the client's; it ends without a question, so the goal sends them on again.
  await portal('POST', `/chats/${kira.id}`, { text: 'Blue. @@fake: bash true; say Painting it blue.@@' });
  await waitFor(async () => ((await goal())?.turns ?? 0) >= 1, { label: 'sent on after the answer', timeout: 40_000 });
  const stopped = await portal('DELETE', `/chats/${kira.id}/goal`);
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  assert.equal((await goal()).status, 'stopped');
  const note = await waitFor(async () => (await chat()).lines.find((l) => l.goal === 'stopped'), { label: 'the note', timeout: 10_000 });
  assert.match(note.text, /You stopped it/);
});

test('a goal of the office\'s stands: the client is told so and cannot take it over, nor stop it', async () => {
  await idle();
  await h.api('PUT', `/employees/${kira.id}/goal`, { condition: 'The office\'s own work. @@fake: bash true; say on it@@' });
  const view = await chat();
  assert.deepEqual(view.agent.goal, { other: true }, 'the client sees that another goal stands, not what it is');
  const tried = await portal('PUT', `/chats/${kira.id}/goal`, { condition: 'Mine instead.' });
  assert.equal(tried.status, 409);
  assert.match(tried.body.error, /already working toward another goal/);
  assert.equal((await portal('DELETE', `/chats/${kira.id}/goal`)).status, 409);
  await h.api('DELETE', `/employees/${kira.id}/goal`);
});
