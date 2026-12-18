/**
 * What a person says to an employee who is in the middle of a long turn reaches them in that turn: after the tool call
 * that is running, as context Claude Code's PostToolUse hook hands the model — not at the end of the turn, when the
 * work they were telling it about may already be done the wrong way (2026-11-30: an owner wrote a dozen times to an
 * employee busy with a long review; it saw none of it until it had finished).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHarness, waitFor, sleep, type Harness } from './harness.ts';

let h: Harness;
let kira: { id: string; workingDir: string | null };

const finished = (who: { id: string }, done: RegExp) =>
  waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${who.id}&limit=300`)).find((e) => e.type === 'agent.turn_finished' && done.test(String(e.data.lastMessage))), { label: String(done), timeout: 40_000 });

before(async () => {
  h = await createHarness();
  const repo = h.makeRepo('mid-shop');
  const project = await h.project('Shop', repo);
  kira = await h.employee('Kira', 'backend', { projectId: project.id, workingDir: repo, autonomy: 'auto' });
  await h.api('POST', `/employees/${kira.id}/start`, {});
  await waitFor(async () => (await h.session(kira.id))?.status === 'running', { label: 'Kira at work', timeout: 20_000 });
});
after(async () => {
  await h.cleanup();
});

test('said while she works: she sees it after her next tool call, in the same turn, and it is not typed in again afterwards', async () => {
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'Review the site. @@fake: bash sleep 3; bash true; ctx seen-mid.txt; say long-turn-done-8181@@' });
  await waitFor(async () => (await h.session(kira.id))?.inTurn === true, { label: 'Kira in her turn', timeout: 20_000 });
  await sleep(500);
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'Use the blue logo in the footer, mid-turn-note-6262.' });
  await finished(kira, /long-turn-done-8181/);
  const seen = fs.readFileSync(path.join(kira.workingDir!, 'seen-mid.txt'), 'utf8');
  assert.match(seen, /mid-turn-note-6262/, 'the note was not in front of her before her turn ended');
  const note = () => h.state().then((s) => s.messages.find((m) => /mid-turn-note-6262/.test(m.body))!);
  assert.equal((await note()).delivery.status, 'confirmed');
  assert.equal((await note()).delivery.via, 'tool_hook');
  // Not handed over a second time when the turn ends.
  await sleep(3000);
  assert.equal((await note()).delivery.via, 'tool_hook');
  const turns = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).filter((e) => e.type === 'agent.turn_finished');
  assert.ok(!turns.some((e) => /^Done\.?$/.test(String(e.data.lastMessage)) && Date.parse(e.ts) > Date.now() - 3500), 'the note was given again as a turn of its own');
});

test('a turn with no tool call left: what was said goes with the end of the turn instead, once', async () => {
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'Think about it. @@fake: sleep 2500; say thought-done-3131@@' });
  await waitFor(async () => (await h.session(kira.id))?.inTurn === true, { label: 'Kira in her turn', timeout: 20_000 });
  await sleep(500);
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'And after that, ends-with-turn-4242 @@fake: say got-4242@@' });
  await finished(kira, /got-4242/);
  const m = (await h.state()).messages.find((x) => /ends-with-turn-4242/.test(x.body))!;
  assert.equal(m.delivery.status, 'confirmed');
  assert.equal(m.delivery.via, 'stop_hook');
});

test('a colleague who waits for her answer, or a request the office brings back after hours: seen in the same turn too; a passing note is not', async () => {
  // (Seen live, 2026-12-17: a reminder of a request unanswered for three hours waited over an hour more behind one long turn.)
  const eng = h.server.engine;
  const omar = eng.employees.create({ name: 'Omar', roleKey: 'frontend', hostId: h.hostId, workingDir: '/tmp/omar-mid' });
  const kiraE = eng.core.employees.require(kira.id);
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'Build it. @@fake: bash sleep 3; bash true; ctx seen-colleague.txt; say colleague-turn-done-5151@@' });
  await waitFor(async () => (await h.session(kira.id))?.inTurn === true, { label: 'Kira in her turn', timeout: 20_000 });
  await sleep(500);
  eng.comms.requestCollaboration(omar, kiraE, 'Need the logo file waited-req-7171', 'I cannot go on without it.', { waited: true });
  eng.comms.sendMessage({ from: { kind: 'employee', id: omar.id, name: 'Omar' }, toEmployeeId: kira.id, body: 'By the way, passing-note-9393.' });
  await finished(kira, /colleague-turn-done-5151/);
  const seen = fs.readFileSync(path.join(kira.workingDir!, 'seen-colleague.txt'), 'utf8');
  assert.match(seen, /waited-req-7171/, 'the request somebody waits on was shown in the turn');
  assert.doesNotMatch(seen, /passing-note-9393/, 'a passing note waits for the end of the turn');
});

test('said while she thinks for long (no tool call to show it after): after a minute she is stopped for it, and answers first', async () => {
  // (The owner, 2026-12-18: "as soon as I say something it interrupts the agent and tells it, so it can answer me right
  // away — not that I wait two hours". A minute in the office; two seconds here.)
  const eng = h.server.engine;
  const usual = eng.core.timings.personInterruptMs;
  eng.core.timings.personInterruptMs = 2000;
  try {
    await h.api('POST', `/employees/${kira.id}/message`, { body: `Plan it. @@fake: ${Array(30).fill('sleep 1000').join('; ')}; say long-think-done-1717@@` });
    await waitFor(async () => (await h.session(kira.id))?.inTurn === true, { label: 'Kira in her turn', timeout: 20_000 });
    await sleep(500);
    await h.api('POST', `/employees/${kira.id}/message`, { body: 'Stop and tell me the status. @@fake: saw You were stopped; say status-now-2828@@' });
    const stopped = await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).find((e) => e.type === 'terminal.interrupt' && /stopped to hear/.test(e.summary)), { label: 'she was stopped for it', timeout: 20_000 });
    assert.match(stopped.summary, /^Kira was stopped to hear the boss$/);
    await finished(kira, /status-now-2828/);
    const turns = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).filter((e) => e.type === 'agent.turn_finished');
    assert.ok(!turns.some((e) => /long-think-done-1717/.test(String(e.data.lastMessage))), 'the long think was not let run to its end first');
  } finally {
    eng.core.timings.personInterruptMs = usual;
  }
});

test('said while she works, and then the turn is stopped by hand (Escape): what was said is not lost — it is her next prompt', async () => {
  // (Seen live, 2026-12-18: a person's words handed over for after the next tool call stayed "sent" for ever when the
  // turn was stopped with Escape — Claude Code ends such a turn without a Stop hook, and nothing took them back.)
  await h.api('POST', `/employees/${kira.id}/message`, { body: `Long job. @@fake: ${Array(30).fill('sleep 1000').join('; ')}; say long-job-done-3434@@` });
  await waitFor(async () => (await h.session(kira.id))?.inTurn === true, { label: 'Kira in her turn', timeout: 20_000 });
  await sleep(500);
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'Where are we? @@fake: say answered-after-stop-5656@@' });
  await sleep(800);
  await h.api('POST', `/employees/${kira.id}/interrupt`, {});
  await finished(kira, /answered-after-stop-5656/);
  const m = (await h.state()).messages.find((x) => /answered-after-stop-5656/.test(x.body))!;
  assert.equal(m.delivery.status, 'confirmed');
});
