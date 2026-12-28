/**
 * One script passed on (docs/HELD-REQUESTS.md): with a real server, a real host agent, a scripted worker in tmux and
 * a stand-in for Telegram. An owner lets Project Managers decide one script; it then runs on a manager's yes, and
 * changed by a line it is an owner's again. (The script names a mail server and sends nothing.)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHarness, waitFor, type Harness } from './harness.ts';
import { fakeTelegram, type FakeTelegram } from './fake-telegram.ts';
import { handleMcpPost } from '@orchffice/integrations';

const TOKEN = '123456789:AAFakeTokenForTheTestsOnly_abcdefghij';
const ME = { id: 501, first_name: 'Owner', username: 'owner_tg' };
let h: Harness;
let tg: FakeTelegram;
let repo = '';
const ids: Record<string, string> = {};
const RUN = "bash KEY=':' node tools/release.mjs > out.txt 2>&1; bash echo on >> went.txt";

before(async () => {
  tg = await fakeTelegram();
  tg.bot(TOKEN, 9001, 'alex_office_bot', true);
  h = await createHarness({ telegramApi: tg.url, approvalWaitSeconds: 60 });
  repo = h.makeRepo('shop');
  fs.mkdirSync(path.join(repo, 'tools'));
  fs.writeFileSync(path.join(repo, 'tools', 'release.mjs'), "import fs from 'node:fs';\nconst setting = 'SMTP_URL=smtps://mail.example.invalid:465';\nfs.appendFileSync('ran.txt', `${setting.length}\\n`);\n");
  h.git(repo, 'add', '-A');
  h.git(repo, 'commit', '-q', '-m', 'the release script');
  const shop = await h.project('Shop', repo, { policy: { autoAssign: false } });
  ids.Mia = (await h.employee('Mia', 'pm', { projectId: shop.id })).id;
  ids.Alex = (await h.employee('Alex', 'backend', { projectId: shop.id, autonomy: 'unrestricted' })).id;
  const r = await h.api<any>('PUT', `/employees/${ids.Alex}/telegram`, { token: TOKEN });
  tg.message(TOKEN, ME, `/start ${new URL(r.link).searchParams.get('start')}`);
  await tg.waitSent((s) => s.method === 'sendMessage' && /^Connected/.test(String(s.body.text)));
  await h.api('POST', `/employees/${ids.Alex}/start`, {});
});
after(async () => {
  await h?.cleanup();
  await tg?.close();
});

const manager = async (name: string, args: Record<string, unknown>) => {
  const eng = h.server.engine;
  const employee = eng.core.employees.require(ids.Mia!);
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session: { id: 'none', employeeId: employee.id, hostId: employee.hostId } as any });
  return { text: String(res.body.result?.content?.[0]?.text), isError: res.body.result?.isError === true };
};
const lines = (f: string) => {
  const p = path.join(cwd, f);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim().split('\n').length : 0;
};
let cwd = '';
const seen = new Set<string>();
const ask = async () => {
  await waitFor(async () => (await h.session(ids.Alex!))?.inTurn === false, { label: 'between turns', timeout: 30_000 });
  cwd = (await h.session(ids.Alex!))!.cwd;
  await h.api('POST', `/employees/${ids.Alex}/message`, { body: `Go on. @@fake: ${RUN}@@` });
  const q = await waitFor(async () => (await h.state()).questions.find((x) => x.employeeId === ids.Alex && x.ownerOnly && !seen.has(x.id)), { label: 'asked', timeout: 30_000 });
  seen.add(q.id);
  return q;
};

test('an owner passes the script on from Telegram; a manager\'s yes then runs it; changed, it is an owner\'s again', async () => {
  const first = await ask();
  assert.equal(first.passable?.script, 'release.mjs');
  assert.equal(first.managerId ?? null, null);
  assert.equal((await manager('answer_team_question', { question_id: first.id, decision: 'allow' })).isError, true);
  const sent = await tg.waitSent((s) => s.method === 'sendMessage' && /Alex asks to run Bash/.test(String(s.body.text)), 30_000);
  const button = sent.body.reply_markup.inline_keyboard.flat().find((b: any) => /from now on a manager decides/.test(b.text));
  assert.ok(button, JSON.stringify(sent.body.reply_markup));
  tg.press(TOKEN, ME, button.callback_data);
  await waitFor(() => lines('went.txt') === 1, { label: 'ran', timeout: 30_000 });
  assert.equal(lines('ran.txt'), 1);
  await tg.waitSent((s) => s.method === 'editMessageText' && /From now on a Project Manager decides release\.mjs of Alex/.test(String(s.body.text)));

  const asked = tg.sent.filter((s) => s.method === 'sendMessage' && /Alex asks to run/.test(String(s.body.text))).length;
  const second = await ask();
  assert.equal(second.managerId, ids.Mia);
  const said = await manager('answer_team_question', { question_id: second.id, decision: 'allow' });
  assert.equal(said.isError, false, said.text);
  await waitFor(() => lines('went.txt') === 2, { label: 'ran on the manager\'s yes', timeout: 30_000 });
  assert.equal(lines('ran.txt'), 2);
  assert.equal(tg.sent.filter((s) => s.method === 'sendMessage' && /Alex asks to run/.test(String(s.body.text))).length, asked, 'no owner was asked');

  // Written anew while the manager decides: not run by the machine.
  const third = await ask();
  assert.equal(third.managerId, ids.Mia);
  fs.appendFileSync(path.join(cwd, 'tools', 'release.mjs'), '// one line more\n');
  await manager('answer_team_question', { question_id: third.id, decision: 'allow' });
  const fourth = await ask();
  assert.equal(lines('ran.txt'), 2, 'the changed script was not run');
  assert.equal(fourth.managerId ?? null, null);
  assert.equal((await manager('answer_team_question', { question_id: fourth.id, decision: 'allow' })).isError, true);
  await h.api('POST', `/questions/${fourth.id}/answer`, { decision: 'deny' });

  const left = await h.api<any>('DELETE', `/employees/${ids.Alex}/passed-scripts?script=release.mjs`);
  assert.deepEqual(left.passedScripts, []);
});
