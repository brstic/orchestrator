/**
 * The office chat with employees (docs/OFFICE-CHAT.md), in a real office with real sessions (the scripted stand-in for
 * Claude Code): what a person says near an employee away from their desk reaches the employee, and what its turn ends
 * with is said in the chat under its name; two on a break talk to each other by turns.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerToClient } from '@orchestrator/contracts';
import { handleMcpPost } from '@orchestrator/integrations';
import { createHarness, waitFor, type Harness } from './harness.ts';

let h: Harness;
let ava: { id: string };
let bo: { id: string };

before(async () => {
  h = await createHarness();
  ava = await h.employee('Ava', 'backend', { workingDir: h.makeRepo('ava-chat'), autonomy: 'auto' });
  bo = await h.employee('Bo', 'frontend', { workingDir: h.makeRepo('bo-chat'), autonomy: 'auto' });
  for (const e of [ava, bo]) {
    await h.api('POST', `/employees/${e.id}/start`, {});
    await waitFor(async () => (await h.session(e.id))?.inTurn === false, { label: 'ready' });
  }
});
after(async () => {
  await h.cleanup();
});

type Said = Extract<ServerToClient, { t: 'said' }>;
const saidBy = (msgs: ServerToClient[], employeeId: string) => msgs.filter((m): m is Said => m.t === 'said' && m.from.employeeId === employeeId);

test('said near an employee: it hears it, and its answer is said in the chat under its name', async () => {
  const me = await h.client();
  await me.opened();
  me.send({ t: 'say', text: 'Kako ide? @@fake: say Dobro, login je gotov-5151@@', near: [ava.id] });
  const mine = await waitFor(() => me.messages.find((m): m is Said => m.t === 'said' && !m.from.employeeId && m.text.startsWith('Kako ide?')), { label: 'my line' });
  assert.deepEqual(mine.heard, [ava.id], 'the line says who heard it');
  const answer = await waitFor(() => saidBy(me.messages, ava.id)[0], { label: "Ava's answer", timeout: 40_000 });
  assert.equal(answer.text, 'Dobro, login je gotov-5151');
  assert.equal(answer.from.name, 'Ava');
  // It came to Ava as a message of the office chat.
  const st = await h.state();
  assert.ok(st.messages.some((m) => m.toEmployeeId === ava.id && m.channel === 'office'));
  // Somebody who walks in later finds it in the chat's history.
  const later = await h.client();
  await later.opened();
  const history = await waitFor(() => later.messages.find((m) => m.t === 'chat.history'), { label: 'history' });
  assert.ok(history.t === 'chat.history' && history.lines.some((l) => l.from.employeeId === ava.id && l.text === 'Dobro, login je gotov-5151'));
  me.close();
  later.close();
});

test('two on a break: they talk to each other in the chat, by turns, and stop', async () => {
  const me = await h.client();
  await me.opened();
  me.send({ t: 'breakChat', a: ava.id, b: bo.id });
  // (The stand-in answers every prompt with "Done.": enough to see the turns go back and forth.)
  await waitFor(() => saidBy(me.messages, ava.id).length >= 1 && saidBy(me.messages, bo.id).length >= 1, { label: 'both said something', timeout: 60_000 });
  await waitFor(() => saidBy(me.messages, ava.id).length + saidBy(me.messages, bo.id).length >= 8, { label: 'eight lines', timeout: 90_000 });
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(saidBy(me.messages, ava.id).length + saidBy(me.messages, bo.id).length, 8, 'the talk ends after eight lines');
  // Asked again at once: the same two do not talk again so soon.
  me.send({ t: 'breakChat', a: bo.id, b: ava.id });
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal((await h.state()).messages.filter((m) => m.channel === 'office' && m.kind === 'system').length, 1);
  me.close();
});

test('coming to the boss: who_is_here, then over in person — said in the chat, and the whip when not answered', async () => {
  const eng = h.server.engine;
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const employee = eng.core.employees.require(ava.id);
    const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session: eng.core.sessionOf(employee.id) ?? ({ id: 'none', employeeId: employee.id, hostId: employee.hostId } as any) });
    return String(res.body.result?.content?.[0]?.text ?? '');
  };
  assert.match(await tool('who_is_here'), /In the office now: nobody\./);
  const me = await h.client();
  await me.opened();
  me.send({ t: 'presence', x: 1, z: 2, rot: 0, moving: false });
  me.send({ t: 'here', active: true });
  await waitFor(async () => /In the office now: .*\(the boss\)/.test(await tool('who_is_here')), { label: 'the boss is here' });
  assert.match(await tool('message_person', { to: 'boss', message: 'The build is green.', how: 'in_person' }), /^On your way to /);
  await waitFor(async () => (await h.state()).employees.find((e) => e.id === ava.id)?.callingOn?.personId === 'owner', { label: 'on its way, in the state' });
  const line = await waitFor(() => saidBy(me.messages, ava.id).find((m) => /The build is green\./.test(m.text)), { label: 'said out loud', timeout: 15_000 });
  assert.ok(line);
  // No answer: the time is up (moved on here rather than waited for) — the whip, at this window.
  const c = eng.core.employees.require(ava.id).callingOn!;
  eng.callOn.tick(Date.parse(c.since) + 5000 + 2 * 60_000 + 1);
  const crack = await waitFor(() => me.messages.find((m): m is Extract<ServerToClient, { t: 'whipped' }> => m.t === 'whipped' && m.from.employeeId === ava.id), { label: 'the whip' });
  assert.equal(crack.personId, me.clientId);
  // Answered out loud near it: over.
  me.send({ t: 'say', text: 'Thanks, Ava.', near: [ava.id] });
  await waitFor(async () => !(await h.state()).employees.find((e) => e.id === ava.id)?.callingOn, { label: 'answered' });
  me.close();
});
