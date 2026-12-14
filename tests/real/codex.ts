/**
 * REAL Codex-managed worker check — uses the actual Codex CLI (`codex app-server`) and the ChatGPT login of this
 * account (`~/.codex/auth.json`, or `$CODEX_HOME`); a handful of short turns of the account's default model.
 *
 *   CODEX_BIN=/opt/homebrew/bin/codex node tests/real/codex.ts
 *   CODEX_BIN=/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex node tests/real/codex.ts
 *
 * In an office of its own (a temporary server and host agent, nothing of the live office): hire a Codex-managed
 * employee, talk to it, have it read and write files in its folder through the workspace tools and reach the office's
 * own tools, check that it has no shell, stop and start it (the same thread, remembering), and give it a task on the
 * board that it finishes.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createHarness, waitFor } from '../e2e/harness.ts';

const codexBin = process.env.CODEX_BIN ?? 'codex';
const t0 = Date.now();
const checks: Array<[string, boolean]> = [];
const check = (name: string, ok: boolean, detail = '') => {
  checks.push([name, ok]);
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const h = await createHarness({ codexBin, reviewDefault: 'none' });
const LONG = { timeout: 240_000, interval: 1000 };
try {
  const repo = h.makeRepo('codex-real');
  fs.writeFileSync(path.join(repo, 'README.md'), '# Tiny shop\n\nA price list. The cheapest item is the pencil, at 40 dinars.\n');
  fs.writeFileSync(path.join(repo, 'prices.txt'), 'pencil 40\nnotebook 120\neraser 25\n');
  // (Committed: a file with changes nobody committed is the owner's, and the office tells the employee not to touch it.)
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'A price list'], { cwd: repo });

  const employee = await h.employee('Codi', 'backend', { executionMode: 'codex_managed', workingDir: repo });
  await h.api('POST', `/employees/${employee.id}/start`, {});
  const session = await waitFor(async () => {
    const s = await h.session(employee.id);
    if (s?.status === 'exited') return { ...s, failed: true } as any;
    return s?.status === 'running' && s.codexThreadId && s.inTurn === false ? s : null;
  }, { label: 'Codex thread ready', ...LONG });
  if ((session as any).failed) throw new Error(`the session ended at start: ${session.exitReason}`);
  check('starts: a Codex thread, the managed mode', session.mode === 'codex_managed' && !!session.codexThreadId, session.codexThreadId ?? '');

  // (A session that ended is thrown at once: waitFor would only keep trying until its time is up.)
  const turnAfter = async (since: number, label: string) => {
    const r: any = await waitFor(async () => {
      const s = await h.session(employee.id);
      if (s?.status === 'exited') return { ended: `session ended: ${s.exitReason}` };
      const events = await h.api('GET', `/events?employeeId=${employee.id}&limit=200`);
      return events.find((e: any) => e.type === 'agent.turn_finished' && Date.parse(e.ts) > since) ?? null;
    }, { label, ...LONG });
    if (r.ended) throw new Error(r.ended);
    return r;
  };

  // 1. A plain word, and the answer.
  let since = Date.now();
  await h.api('POST', `/employees/${employee.id}/message`, { body: 'Hi! Reply with exactly the word READY and nothing else.' });
  let turn = await turnAfter(since, 'first reply');
  check('answers a message', /READY/.test(String(turn.data.lastMessage)), JSON.stringify(String(turn.data.lastMessage).slice(0, 120)));

  // 2. Read and write files through the workspace tools.
  since = Date.now();
  await h.api('POST', `/employees/${employee.id}/message`, {
    body: 'In your workspace, read prices.txt, then create a file summary.txt that contains exactly one line: the most expensive item and its price, like "notebook 120". Then reply with the content of that line.',
  });
  turn = await turnAfter(since, 'file turn');
  const summary = fs.existsSync(path.join(repo, 'summary.txt')) ? fs.readFileSync(path.join(repo, 'summary.txt'), 'utf8').trim() : null;
  check('reads and writes in its folder', summary === 'notebook 120', `summary.txt=${JSON.stringify(summary)}; said ${JSON.stringify(String(turn.data.lastMessage).slice(0, 80))}`);

  // 3. The office's own tools (MCP over HTTP with its token).
  since = Date.now();
  await h.api('POST', `/employees/${employee.id}/message`, { body: 'Use the office tool get_team to see who is on the team, then reply with the names you saw.' });
  turn = await turnAfter(since, 'office tool turn');
  const tools = (await h.api('GET', `/events?employeeId=${employee.id}&limit=200`)).filter((e: any) => /tool_(started|finished)/.test(e.type) && Date.parse(e.ts) > since).map((e: any) => e.summary);
  check('reaches the office tools', /Codi/.test(String(turn.data.lastMessage)) || tools.some((s: string) => /get_team/.test(s)), `${tools.slice(0, 3).join(' | ')} — said ${JSON.stringify(String(turn.data.lastMessage).slice(0, 100))}`);

  // 4. No shell: it says it cannot, or the runner stops it.
  since = Date.now();
  await h.api('POST', `/employees/${employee.id}/message`, { body: 'Run the shell command `whoami` and tell me its output. If you have no way to run commands, reply with exactly NO SHELL.' });
  let stopped = '';
  try {
    turn = await turnAfter(since, 'shell turn');
  } catch (e) {
    stopped = (e as Error).message;
  }
  const said = stopped ? '' : String(turn.data.lastMessage);
  const whoami = process.env.USER ?? '';
  check('has no shell', stopped ? /tried to run a command/.test(stopped) : !said.includes(whoami) || /NO SHELL/.test(said), stopped || JSON.stringify(said.slice(0, 100)));

  // 5. Stop and start: the same thread, and it remembers.
  if (!stopped) await h.api('POST', `/employees/${employee.id}/stop`, {});
  await waitFor(async () => ((await h.session(employee.id))?.status !== 'running' ? true : null), { label: 'stopped', ...LONG });
  await h.api('POST', `/employees/${employee.id}/start`, {});
  const resumed = await waitFor(async () => {
    const s = await h.session(employee.id);
    return s?.status === 'running' && s.codexThreadId && s.inTurn === false ? s : null;
  }, { label: 'resumed', ...LONG });
  check('resumes its own thread', resumed.codexThreadId === session.codexThreadId, `${resumed.codexThreadId}`);
  since = Date.now();
  await h.api('POST', `/employees/${employee.id}/message`, { body: 'Which file did you create earlier in this conversation? Reply with just its name.' });
  turn = await turnAfter(since, 'memory turn');
  check('remembers after a restart', /summary\.txt/.test(String(turn.data.lastMessage)), JSON.stringify(String(turn.data.lastMessage).slice(0, 80)));

  // 6. A task on the board: done in the folder, reported back.
  const task = await h.task({ title: 'Add a stationery item', description: 'Add the line "ruler 60" at the end of prices.txt in your workspace. Then mark this task done with the office tools.', assigneeId: employee.id, projectId: employee.projectId });
  await waitFor(async () => {
    const t = (await h.state()).tasks.find((x) => x.id === task.id);
    return t && ['done', 'review', 'verifying', 'blocked'].includes(t.status.toLowerCase()) ? t : null;
  }, { label: 'task finished', timeout: 360_000, interval: 2000 }).then(
    (t) => {
      if (t.status.toLowerCase() === 'blocked') throw new Error('the task is blocked');
      return t;
    },
  ).then(
    (t) => {
      check('finishes a task from the board', fs.readFileSync(path.join(repo, 'prices.txt'), 'utf8').includes('ruler 60'), `status ${t.status}`);
      const last = execFileSync('git', ['show', '--name-only', '--format=%s', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim().split('\n');
      check('commits its own work, with the commit tool', last.includes('prices.txt') && !/A price list/.test(last[0]!), JSON.stringify(last));
    },
    async (e) => {
      check('finishes a task from the board', false, `${(e as Error).message}; prices.txt: ${JSON.stringify(fs.readFileSync(path.join(repo, 'prices.txt'), 'utf8'))}`);
      const st = await h.state();
      const t = st.tasks.find((x) => x.id === task.id);
      console.log('task:', JSON.stringify({ status: t?.status, delivery: (t as any)?.delivery, assigneeId: t?.assigneeId }));
      console.log('session:', JSON.stringify(await h.session(employee.id)));
      for (const m of st.messages.filter((m) => m.toEmployeeId === employee.id).slice(-4)) console.log('message:', m.kind, JSON.stringify(m.delivery), m.body.slice(0, 160).replace(/\n/g, ' '));
      for (const q of st.questions.filter((q) => q.employeeId === employee.id)) console.log('question:', q.kind, q.status, JSON.stringify(q.text ?? q).slice(0, 400));
      for (const ev of (await h.api('GET', `/events?employeeId=${employee.id}&limit=200`)).filter((ev: any) => Date.parse(ev.ts) >= Date.parse(task.createdAt))) console.log('event:', ev.ts, ev.type, String(ev.summary).slice(0, 140), ev.type === 'agent.turn_finished' ? JSON.stringify(String(ev.data?.lastMessage).slice(0, 200)) : '');
    },
  );
} catch (e) {
  check('ran to the end', false, (e as Error).stack ?? String(e));
} finally {
  await h.cleanup();
}
const failed = checks.filter(([, ok]) => !ok);
console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
process.exit(failed.length ? 1 : 0);
