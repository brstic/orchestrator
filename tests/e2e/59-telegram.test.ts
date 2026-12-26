/**
 * An employee's own Telegram bot (`docs/TELEGRAM.md`), against a stand-in for Telegram's Bot API: a token checked and
 * kept out of sight, a private bot that lets in only who paired with a one-time link, talking into the employee's real
 * session and the answer coming back, their questions and permission requests answered with a reply or a button, and
 * a group the bot was added to — where it answers when it is talked to, and keeps quiet when it is not.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, waitFor, sleep, type Harness } from './harness.ts';
import { fakeTelegram, type FakeTelegram } from './fake-telegram.ts';
import { TELEGRAM_LIMITS } from '../../apps/server/src/telegram.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Speech-to-text stand-ins (a voice message is written down on the office's machine, `speech.ts`): "ffmpeg" gives a
// short loud tone, and "whisper.cpp" says what Whisper says of Serbian — in Cyrillic. Nothing here is a real transcription.
const voiceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-tg-voice-'));
const loud = Buffer.alloc(44 + 3200);
loud.write('RIFF', 0, 'ascii');
for (let i = 44; i < loud.length; i += 2) loud.writeInt16LE(Math.round(8000 * Math.sin(i / 7)), i);
fs.writeFileSync(path.join(voiceDir, 'loud.wav'), loud);
fs.writeFileSync(path.join(voiceDir, 'ffmpeg'), `#!/bin/sh\nwhile [ $# -gt 1 ]; do shift; done; cp '${path.join(voiceDir, 'loud.wav')}' "$1"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(voiceDir, 'whisper-cli'), '#!/bin/sh\nprintf " Упали климу у кухињи на тридесет. @@fake: say voice-heard-8282@@\\n [BLANK_AUDIO]\\n"\n', { mode: 0o755 });
fs.writeFileSync(path.join(voiceDir, 'model.bin'), 'not a model');
process.env.ORCH_FFMPEG_BIN = path.join(voiceDir, 'ffmpeg');
process.env.ORCH_WHISPER_BIN = path.join(voiceDir, 'whisper-cli');
process.env.ORCH_WHISPER_MODEL = path.join(voiceDir, 'model.bin');

const TOKEN = '123456789:AAFakeTokenForTheTestsOnly_abcdefghij';
const OTHER = '987654321:AAAnotherFakeTokenForTheTests_klmnopq';
const THIRD = '555555555:AAAThirdFakeTokenForTheTests_rstuvwxy';
const ME = { id: 501, first_name: 'Owner', username: 'owner_tg' };
const STRANGER = { id: 777, first_name: 'Stranger' };
const FRIEND = { id: 502, first_name: 'Dana' };
const GROUP = { id: -100500, type: 'group' as const, title: 'Launch team' };

let h: Harness;
let tg: FakeTelegram;
let kira: { id: string };
let pairLink = '';

const codeOf = (link: string) => new URL(link).searchParams.get('start') ?? new URL(link).searchParams.get('startgroup')!;
const textTo = (chat: number, re: RegExp) => (s: { method: string; body: Record<string, any> }) => s.method === 'sendMessage' && s.body.chat_id === chat && re.test(String(s.body.text));

before(async () => {
  tg = await fakeTelegram();
  tg.bot(TOKEN, 9001, 'kira_office_bot', true);
  tg.bot(OTHER, 9002, 'other_office_bot', false);
  tg.bot(THIRD, 9003, 'third_office_bot', true);
  h = await createHarness({ telegramApi: tg.url, timings: { ownerWaitMs: 1500, ownerYesMs: 4000 } });
  const repo = h.makeRepo('tg-shop');
  const project = await h.project('Shop', repo);
  kira = await h.employee('Kira', 'backend', { projectId: project.id, autonomy: 'auto' });
});
after(async () => {
  fs.rmSync(voiceDir, { recursive: true, force: true });
  await h.cleanup();
  await tg.close();
});

test('a token is checked with Telegram and kept out of sight; a wrong one is refused in words', async () => {
  assert.match((await h.apiRaw('PUT', `/employees/${kira.id}/telegram`, { token: 'not a token' })).body.error, /does not look like a bot token/);
  assert.match((await h.apiRaw('PUT', `/employees/${kira.id}/telegram`, { token: '111111111:AAUnknownTokenUnknownTokenUnknownTok' })).body.error, /Telegram does not know this token/);
  const r = await h.api<any>('PUT', `/employees/${kira.id}/telegram`, { token: TOKEN });
  assert.equal(r.connected, true);
  assert.equal(r.bot.username, 'kira_office_bot');
  assert.equal(r.hearsAll, true);
  assert.match(r.link, /^https:\/\/t\.me\/kira_office_bot\?start=[A-Za-z0-9_-]{20,}$/);
  assert.match(r.groupLink, /^https:\/\/t\.me\/kira_office_bot\?startgroup=/);
  pairLink = r.link;
  // The token is nowhere a window, an event or the state could show it.
  const everywhere = JSON.stringify([await h.api('GET', `/employees/${kira.id}/telegram`), await h.state(), await h.api('GET', '/events?limit=200')]);
  assert.ok(!everywhere.includes(TOKEN.split(':')[1]!), 'the token leaked');
  // One bot, one employee.
  const ana = await h.employee('Ana', 'frontend');
  assert.match((await h.apiRaw('PUT', `/employees/${ana.id}/telegram`, { token: TOKEN })).body.error, /already belongs to Kira/);
});

test('the bot is private: a stranger is told so and nothing reaches the employee; a used or wrong link does not pair', async () => {
  tg.message(TOKEN, STRANGER, 'hello there @@fake: say should-never-run@@');
  await tg.waitSent(textTo(STRANGER.id, /belongs to an office and is private/));
  tg.message(TOKEN, STRANGER, '/start not-the-code');
  await tg.waitSent(textTo(STRANGER.id, /used or is too old/));
  assert.ok(!(await h.state()).messages.some((m) => m.toEmployeeId === kira.id), 'a stranger reached the employee');
});

test('pairing with the link: the person is in, and what they write goes into the real session — the answer comes back', async () => {
  tg.message(TOKEN, ME, `/start ${codeOf(pairLink)}`);
  await tg.waitSent(textTo(ME.id, /^Connected\. You are talking to Kira/));
  const view = await h.api<any>('GET', `/employees/${kira.id}/telegram`);
  assert.deepEqual(view.people.map((p: any) => [p.tgId, p.username, p.as]), [[ME.id, 'owner_tg', (await h.state()).settings.ownerName || 'the boss']].map(([a, b]) => [a, b, view.people[0].as]));
  // The same link does not work twice.
  tg.message(TOKEN, STRANGER, `/start ${codeOf(pairLink)}`);
  await tg.waitSent((s) => textTo(STRANGER.id, /used or is too old/)(s) && tg.sent.filter(textTo(STRANGER.id, /used or is too old/)).length >= 2);
  // Talking: Kira had no session — she is brought in, shows "typing…", and her answer comes back.
  tg.message(TOKEN, ME, 'How is the shop going? @@fake: sleep 1500; say telegram-answer-4411@@');
  await tg.waitSent(textTo(ME.id, /telegram-answer-4411/), 40_000);
  assert.ok(tg.sent.some((s) => s.method === 'sendChatAction' && s.body.chat_id === ME.id && s.body.action === 'typing'), 'no "typing…" while she worked');
  const msg = (await h.state()).messages.find((m) => m.toEmployeeId === kira.id && /How is the shop going/.test(m.body))!;
  assert.equal(msg.channel, 'telegram');
  // /status says what she is doing.
  tg.message(TOKEN, ME, '/status');
  await tg.waitSent(textTo(ME.id, /^Kira/));
});

test('said on Telegram while she is busy with something else: what comes back is the answer to it, not the turn that was running (2026-11-30: a manager answered "and Pink?" with another ticket, and the real answer never came)', async () => {
  // Busy: a long turn about something else, given in the office.
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'Look at the release. @@fake: sleep 4000; say other-ticket-5521@@' });
  await sleep(1500);
  tg.message(TOKEN, ME, 'And Pink? @@fake: say pink-answer-7730@@');
  await tg.waitSent(textTo(ME.id, /pink-answer-7730/), 40_000);
  assert.equal(tg.sent.filter(textTo(ME.id, /other-ticket-5521/)).length, 0, 'the turn that was running is not sent as the answer');
});

test('said on Telegram while she works with her tools: she reads it in that turn, and its end is the answer (2026-11-30: a long review went on past a dozen messages)', async () => {
  await h.api('POST', `/employees/${kira.id}/message`, { body: 'Review the site. @@fake: bash sleep 3; bash true; say review-only-6060@@' });
  await waitFor(async () => (await h.session(kira.id))?.inTurn === true, { label: 'Kira in her turn', timeout: 20_000 });
  await sleep(800);
  tg.message(TOKEN, ME, 'Stop, the footer first @@fake: say footer-first-6161@@');
  await tg.waitSent(textTo(ME.id, /footer-first-6161/), 40_000);
  const m = (await h.state()).messages.find((x) => /the footer first/.test(x.body))!;
  assert.equal(m.delivery.via, 'tool_hook', 'it waited for the end of the turn');
  assert.equal(tg.sent.filter(textTo(ME.id, /review-only-6060/)).length, 0);
});

test('work of the office handed on at the end of a Telegram turn is not its answer: the task\'s report does not go to Telegram (2026-12-07)', async () => {
  await waitFor(async () => (await h.session(kira.id))?.inTurn === false, { label: 'Kira between turns', timeout: 30_000 });
  tg.message(TOKEN, ME, 'One thing @@fake: bash sleep 3; say tg-answer-9191@@');
  await waitFor(async () => (await h.session(kira.id))?.inTurn === true, { label: 'Kira answering', timeout: 20_000 });
  // A task for her while she answers: handed on at that turn's end (the Stop hook), in the same chain.
  const projectId = (await h.state()).employees.find((e) => e.id === kira.id)!.projectId!;
  await h.task({ projectId, title: 'Office work for Kira', assigneeId: kira.id, description: '@@fake: say tg-task-9292@@' });
  await tg.waitSent(textTo(ME.id, /tg-answer-9191/), 40_000).catch(async (e) => {
    const ev = await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`);
    const m = (await h.state()).messages.find((x) => /One thing @@/.test(x.body));
    throw new Error(`${String(e.message).slice(0, 200)}\nmsg: ${JSON.stringify(m?.delivery)} ${m?.channel} ${m?.chat}\n${ev.slice(-30).map((x) => `${x.ts.slice(11, 19)} ${x.type} ${String(x.data?.lastMessage ?? '').slice(0, 40)} party=${JSON.stringify(x.data?.turnParty)}`).join('\n')}`);
  });
  await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).find((e) => e.type === 'agent.turn_finished' && /tg-task-9292/.test(e.data.lastMessage ?? '')), { label: "the task's turn", timeout: 40_000 });
  await sleep(800);
  assert.equal(tg.sent.filter(textTo(ME.id, /tg-task-9292/)).length, 0, "the task's report went to Telegram");
  const ended = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).filter((e) => e.type === 'agent.turn_finished');
  assert.match(String(ended.find((e) => /tg-answer-9191/.test(e.data.lastMessage ?? ''))?.data.turnParty), /^telegram:dm:/);
  assert.equal(ended.find((e) => /tg-task-9292/.test(e.data.lastMessage ?? ''))?.data.turnParty, null);
  // (Stopped, so that the nudges about the unfinished task do not run into the next case.)
  const t = (await h.state()).tasks.find((x) => x.title === 'Office work for Kira')!;
  await h.api('POST', `/tasks/${t.id}/cancel`, {}).catch(() => h.api('PATCH', `/tasks/${t.id}`, { status: 'CANCELLED' }).catch(() => undefined));
});

test('an answer written in Markdown arrives formatted, not with its stars (2026-11-30)', async () => {
  tg.message(TOKEN, ME, 'Status? @@fake: say **Done:** the footer-bold-7171@@');
  await tg.waitSent(textTo(ME.id, /footer-bold-7171/), 40_000);
  const sent = tg.sent.find(textTo(ME.id, /footer-bold-7171/))!;
  assert.equal(sent.body.parse_mode, 'HTML');
  assert.equal(sent.body.text, '<b>Done:</b> the footer-bold-7171');
});

test('a picture sent to the bot goes to the employee with the message', async () => {
  tg.message(TOKEN, ME, 'Look at the banner @@fake: say got-the-picture-9031@@', { photo: true });
  await tg.waitSent(textTo(ME.id, /got-the-picture-9031/), 30_000);
  const msg = (await h.state()).messages.find((m) => m.toEmployeeId === kira.id && /Look at the banner/.test(m.body))!;
  assert.equal(msg.files?.length, 1);
  assert.match(msg.files![0]!.name, /^photo-\d+\.jpg$/);
});

test('a picture and a file she gives while answering on Telegram arrive there, as a photo and a document from her bot (T-1535: only words ever went)', async () => {
  tg.message(TOKEN, ME, 'Show me the design @@fake: write shot.png not-really-a-png; mcp attach_file {"path":"shot.png","caption":"The new header"}; write report.pdf %PDF-1.4 a report; mcp attach_file {"path":"report.pdf"}; say here-they-are-6262@@');
  const photo = await tg.waitSent((s) => s.method === 'sendPhoto' && s.body.chat_id === ME.id, 30_000);
  assert.equal(photo.token, TOKEN, 'from her own bot');
  assert.deepEqual([photo.body.photo.name, photo.body.photo.type, photo.body.caption], ['shot.png', 'image/png', 'The new header']);
  const doc = await tg.waitSent((s) => s.method === 'sendDocument' && s.body.chat_id === ME.id, 30_000);
  assert.deepEqual([doc.body.document.name, doc.body.document.type], ['report.pdf', 'application/pdf']);
  assert.equal(Buffer.from(doc.body.document.head, 'hex').toString('latin1').slice(0, 8), '%PDF-1.4');
  await tg.waitSent(textTo(ME.id, /here-they-are-6262/), 30_000);
  const sent = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).filter((e) => e.type === 'telegram.sent' && e.data?.what === 'file');
  assert.equal(sent.length, 2);
});

test('a file Telegram refuses is said in the feed and in the chat — not lost in silence', async () => {
  await waitFor(async () => (await h.session(kira.id))?.inTurn === false, { label: 'Kira between turns', timeout: 30_000 });
  tg.refuse('sendDocument', 'Bad Request: file is too big');
  try {
    tg.message(TOKEN, ME, 'And the log? @@fake: write build.log a log; mcp attach_file {"path":"build.log"}; say sent-the-log-6363@@');
    await tg.waitSent(textTo(ME.id, /^build\.log could not be sent here \(sendDocument: 400 Bad Request: file is too big\): it is in the office\.$/), 30_000);
    const failed = await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=300`)).find((e) => e.type === 'telegram.file_failed'), { label: 'the failure in the feed' });
    assert.match(failed.summary, /build\.log from Kira could not be sent to a phone — sendDocument: 400 Bad Request: file is too big/);
    assert.notEqual(failed.data?.quiet, true, 'shown in the feed');
  } finally {
    tg.refuse('sendDocument', null);
  }
});

test('a voice message is written down on the office\'s machine — Serbian in Latin script — and given to her as words; the person sees what was understood', async () => {
  tg.message(TOKEN, ME, '', { voice: true });
  await tg.waitSent(textTo(ME.id, /voice-heard-8282/), 40_000);
  assert.ok(tg.sent.some(textTo(ME.id, /^🎤 Upali klimu u kuhinji na trideset\./)), 'what was understood was not shown');
  const msg = (await h.state()).messages.find((m) => m.toEmployeeId === kira.id && /Upali klimu/.test(m.body))!;
  assert.match(msg.body, /A voice message, written down by the office/);
  assert.ok(!msg.files?.length, 'the audio itself is not handed over: she cannot listen to it');
});

test('her question comes to Telegram, and a reply to it answers it', async () => {
  tg.message(TOKEN, ME, 'Plan the release @@fake: ask Should the release go out on Friday?; say asked-about-friday@@');
  const asked = await tg.waitSent(textTo(ME.id, /Kira asks:\nShould the release go out on Friday\?/), 30_000);
  tg.message(TOKEN, ME, 'Yes, Friday morning.', { replyTo: { message_id: asked.messageId!, from: { id: 9001 } } });
  await tg.waitSent(textTo(ME.id, /✓ Answered/));
  const q = (await h.state()).questions.find((x) => x.employeeId === kira.id && /Friday/.test(x.text))!;
  assert.equal(q.status === 'open', false);
  assert.match(q.answer ?? '', /Friday morning/);
  // The message in Telegram now says how it was answered.
  await tg.waitSent((s) => s.method === 'editMessageText' && s.body.message_id === asked.messageId && /Answered: Yes, Friday morning/.test(s.body.text));
});

test('what she writes to the boss (message_person) comes to Telegram as well, from her own bot — and then the end of that turn is not sent after it (the owner, 2026-12-17: "two of the same, one looks like a bug in English")', async () => {
  tg.message(TOKEN, ME, 'Tell me when the notes are ready @@fake: mcp message_person {"to":"boss","message":"The release notes are ready for you to read.","urgent":true}; say wrote-to-the-boss@@');
  await tg.waitSent(textTo(ME.id, /^❗ The release notes are ready for you to read\.$/), 30_000);
  const n = (await h.state()).notifications.find((x) => x.kind === 'message' && x.employeeId === kira.id)!;
  // (To the person she works with — the one who wrote to her — not to every owner: 2026-12-18, `peopleOf`.)
  assert.deepEqual([n.for, n.severity, n.title], [['owner'], 'warning', 'Kira · urgent: The release notes are ready for you to read.']);
  // Her turn ends ("I told the boss…" — about the message, not to them): it is not sent as a second answer.
  await waitFor(async () => ((await h.session(kira.id))?.inTurn === false ? true : null), { label: 'her turn ended', timeout: 20000 });
  await sleep(1500);
  assert.equal(tg.sent.filter(textTo(ME.id, /wrote-to-the-boss/)).length, 0, 'the end of the turn is not sent after what she wrote');
  // What went to the phone is on the record — the kind, never the text — and out of the feed.
  const sent = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=200`)).filter((e) => e.type === 'telegram.sent');
  assert.ok(sent.some((e) => e.data?.what === 'message' && e.data?.quiet === true), JSON.stringify(sent));
  assert.ok(sent.every((e) => !/release notes/.test(JSON.stringify(e))));
  // Read in the office, it is not sent again.
  const before = tg.sent.filter(textTo(ME.id, /release notes are ready/)).length;
  await h.api('POST', '/notifications/read', { ids: [n.id] });
  await sleep(500);
  assert.equal(tg.sent.filter(textTo(ME.id, /release notes are ready/)).length, before);
});

test('while the boss is in the office nothing of hers goes to their Telegram; once they leave, what is still open or unread does', async () => {
  const office = await h.client();
  assert.equal((await h.api<{ here: boolean }>('GET', `/employees/${kira.id}/telegram`)).here, false, 'no window of theirs says so yet');
  office.send({ t: 'here', active: true });
  await sleep(300);
  assert.equal((await h.api<{ here: boolean }>('GET', `/employees/${kira.id}/telegram`)).here, true, 'the tab says they count as here');
  tg.message(TOKEN, ME, 'Ask me in the office @@fake: mcp message_person {"to":"boss","message":"The beta build is ready."}; ask Ship the beta to everyone?; say asked-in-office@@');
  const q = await waitFor(async () => (await h.state()).questions.find((x) => x.employeeId === kira.id && /Ship the beta/.test(x.text) && x.status === 'open'), { label: 'her question', timeout: 30_000 });
  await sleep(1500);
  assert.equal(tg.sent.filter(textTo(ME.id, /Ship the beta|beta build is ready/)).length, 0, 'kept off Telegram while the boss is in the office');
  // The boss goes away from the window: what is still open, and unread, comes now.
  office.send({ t: 'here', active: false });
  await waitFor(async () => (await h.api<{ here: boolean }>('GET', `/employees/${kira.id}/telegram`)).here === false, { label: 'no longer here' });
  const asked = await tg.waitSent(textTo(ME.id, /Kira asks:\nShip the beta to everyone\?/), 10_000);
  await tg.waitSent(textTo(ME.id, /The beta build is ready\./), 10_000);
  tg.message(TOKEN, ME, 'Not yet.', { replyTo: { message_id: asked.messageId!, from: { id: 9001 } } });
  await waitFor(async () => (await h.state()).questions.find((x) => x.id === q.id)?.status !== 'open', { label: 'answered' });
  office.close();
});

test('work that waits for the boss is not put on their phone (the owner, 2026-12-05: "it annoys me, stop") — it waits in the office', async () => {
  const state = await h.state();
  const shop = state.employees.find((e) => e.id === kira.id)!.projectId!;
  const bo = await h.employee('Bo', 'frontend', { projectId: shop });
  const rita = await h.employee('Rita', 'reviewer', { projectId: shop });
  const t = await h.task({ projectId: shop, title: 'Add the receipt footer', assigneeId: bo.id, reviewBy: 'both', reviewerId: rita.id, description: '@@fake: write footer.txt ok; commit footer; complete footer added@@' });
  await waitFor(async () => (await h.state()).notifications.some((n) => n.taskId === t.id && /needs your review$/.test(n.title)), { label: 'it waits for the boss', timeout: 60_000 });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(tg.sent.filter(textTo(ME.id, new RegExp(`${t.key} needs your review`))).length, 0, 'not on Telegram');
});

test('a permission request comes with Allow and Deny; a button decides it, as the person who paired', async () => {
  const project = (await h.state()).projects.find((p) => p.name === 'Shop')!;
  const standard = await h.employee('Lio', 'devops', { autonomy: 'standard', projectId: project.id });
  const r = await h.api<any>('PUT', `/employees/${standard.id}/telegram`, { token: OTHER });
  tg.message(OTHER, ME, `/start ${codeOf(r.link)}`);
  await tg.waitSent((s) => s.token === OTHER && textTo(ME.id, /^Connected/)(s));
  tg.message(OTHER, ME, 'Set it up @@fake: bash touch pipeline-from-telegram.txt; say pipeline-done@@');
  const ask = await tg.waitSent((s) => s.token === OTHER && textTo(ME.id, /Lio asks to run Bash/)(s), 40_000);
  const allow = ask.body.reply_markup.inline_keyboard[0].find((b: any) => /Allow/.test(b.text));
  assert.ok(allow, JSON.stringify(ask.body.reply_markup));
  // Once: the request is written twice as it is made (asked, then held), and it was sent for each (2026-12-05).
  await sleep(800);
  assert.equal(tg.sent.filter((s) => s.token === OTHER && textTo(ME.id, /Lio asks to run Bash/)(s)).length, 1, 'the request was sent more than once');
  // A stranger's button press decides nothing.
  tg.press(OTHER, STRANGER, allow.callback_data);
  await tg.waitSent((s) => s.method === 'answerCallbackQuery' && /private/.test(s.body.text));
  tg.press(OTHER, ME, allow.callback_data);
  await tg.waitSent((s) => s.token === OTHER && textTo(ME.id, /pipeline-done/)(s), 40_000);
  const q = (await h.state()).questions.find((x) => x.employeeId === standard.id && x.kind === 'permission')!;
  assert.equal(q.decision, 'allow');
});

test('somebody who cannot start says so in Telegram, instead of typing for ever', async () => {
  const nowhere = await h.employee('Noa', 'qa');
  const r = await h.api<any>('PUT', `/employees/${nowhere.id}/telegram`, { token: THIRD });
  tg.message(THIRD, ME, `/start ${codeOf(r.link)}`);
  await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /^Connected/)(s));
  tg.message(THIRD, ME, 'hello?');
  await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /Noa cannot start: /)(s));
  await h.api('DELETE', `/employees/${nowhere.id}/telegram`);
});

test('a long turn: one quiet message says how it goes — how long, the newest thought, the steps, the tokens — and goes away when the answer comes (docs/LIVE.md)', async () => {
  // (The office's own timing: 2026-12-07 the owner tried it with 20 s, and turns of 23 s showed nothing until the answer.)
  assert.ok(TELEGRAM_LIMITS.progressAfterMs <= 5000, 'the message must come within seconds');
  const was = { ...TELEGRAM_LIMITS };
  try {
    const before = tg.sent.length;
    const asked = Date.now();
    tg.message(TOKEN, ME, 'Nađi grešku u loginu @@fake: think The form trims twice.\\n\\nNext I check validate.; bash true; spin 75 3400 deep in thought; sleep 8000; say login-bug-found-9090@@');
    const first = await tg.waitSent((s) => s.method === 'sendMessage' && s.body.chat_id === ME.id && /^[⏳⌛] <b>Kira radi<\/b>/.test(String(s.body.text)), 30_000);
    assert.deepEqual([first.body.disable_notification, first.body.parse_mode], [true, 'HTML'], 'it does not ring the phone, and is drawn');
    assert.ok(Date.now() - asked < 9000, `the first word of how it goes came after ${Date.now() - asked} ms`);
    // Written in Serbian: the employee is told to answer in Serbian.
    assert.equal((await h.state()).messages.find((m) => m.channel === 'telegram' && /Nađi grešku u loginu/.test(m.body))?.lang, 'sr');
    // As the turn goes: the thought before her step, the step (a command by the words given for it), the tokens and
    // the phase from her working line.
    // In the language she was written to in: the office's words and the known steps in Serbian, her thought as she wrote it.
    const going = (s: { method: string; body: Record<string, any> }) => (s.method === 'editMessageText' || s.method === 'sendMessage') && s.body.chat_id === ME.id && /<blockquote>💭 <i>Next I check validate\.<\/i><\/blockquote>/.test(String(s.body.text)) && /✓ Pokreće <code>true<\/code>\n<i>1 korak · 3,4k tokena · duboko zamišljen<\/i>/.test(String(s.body.text)) && /\n▸ <b>Razmišlja<\/b>…/.test(String(s.body.text));
    await tg.waitSent(going, 30_000);
    await tg.waitSent(textTo(ME.id, /login-bug-found-9090/), 40_000);
    const mine = tg.sent.slice(before);
    assert.ok(mine.some((s) => s.method === 'deleteMessage' && s.body.chat_id === ME.id), 'the message that said how it goes stayed after the answer');
    assert.equal(mine.filter((s) => s.method === 'sendMessage' && /^[⏳⌛] <b>Kira/.test(String(s.body.text))).length, 1, 'one message, edited — not a new one each time');
    // A quick answer gets none.
    const quick = tg.sent.length;
    tg.message(TOKEN, ME, 'Thanks @@fake: say quick-thanks-9191@@');
    await tg.waitSent(textTo(ME.id, /quick-thanks-9191/), 30_000);
    assert.ok(!tg.sent.slice(quick).some((s) => s.method === 'sendMessage' && /^⏳/.test(String(s.body.text))));
  } finally {
    Object.assign(TELEGRAM_LIMITS, was);
  }
});

test('a held high-risk command has "Always allow" for an owner: pressed, that reason is not asked about again', async () => {
  const project = (await h.state()).projects.find((p) => p.name === 'Shop')!;
  const ula = await h.employee('Ula', 'devops', { autonomy: 'unrestricted', projectId: project.id });
  const r = await h.api<any>('PUT', `/employees/${ula.id}/telegram`, { token: THIRD });
  tg.message(THIRD, ME, `/start ${codeOf(r.link)}`);
  await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /^Connected/)(s));
  tg.message(THIRD, ME, 'Check it @@fake: bash sudo -n true 2>/dev/null || true; say sudo-checked@@');
  const ask = await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /Ula asks to run Bash/)(s), 40_000);
  assert.match(ask.body.text, /High-risk: sudo\./);
  const always = ask.body.reply_markup.inline_keyboard.flat().find((b: any) => /Always allow sudo for Ula/.test(b.text));
  assert.ok(always, JSON.stringify(ask.body.reply_markup));
  tg.press(THIRD, ME, always.callback_data);
  await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /sudo-checked/)(s), 40_000);
  await tg.waitSent((s) => s.method === 'editMessageText' && /Always allowed for Ula: sudo/.test(String(s.body.text)));
  const asked = tg.sent.filter((s) => s.token === THIRD && textTo(ME.id, /Ula asks to run/)(s)).length;
  tg.message(THIRD, ME, 'Again @@fake: bash sudo -n true 2>/dev/null || true; say sudo-again@@');
  await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /sudo-again/)(s), 40_000);
  assert.equal(tg.sent.filter((s) => s.token === THIRD && textTo(ME.id, /Ula asks to run/)(s)).length, asked, 'asked again');
  await h.api('DELETE', `/employees/${ula.id}/telegram`);
});

test('allowed here, late, and not run after all: said here, once', async () => {
  const project = (await h.state()).projects.find((p) => p.name === 'Shop')!;
  const ula = await h.employee('Uma', 'devops', { autonomy: 'unrestricted', projectId: project.id });
  const r = await h.api<any>('PUT', `/employees/${ula.id}/telegram`, { token: THIRD });
  tg.message(THIRD, ME, `/start ${codeOf(r.link)}`);
  await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /with Uma|Uma/)(s));
  tg.message(THIRD, ME, 'Send it @@fake: bash swaks --to someone@example.invalid --server 127.0.0.1:9 2>/dev/null; say went-on@@');
  const ask = await tg.waitSent((s) => s.token === THIRD && textTo(ME.id, /Uma asks to run Bash/)(s), 40_000);
  const q = await waitFor(async () => (await h.state()).questions.find((x: any) => x.employeeId === ula.id && x.goneOn), { label: 'let go', timeout: 30_000 });
  tg.press(THIRD, ME, ask.body.reply_markup.inline_keyboard.flat().find((b: any) => /Allow$/.test(b.text)).callback_data);
  const notRun = (s: any) => s.token === THIRD && textTo(ME.id, /You allowed this, but it was NOT run/)(s);
  await tg.waitSent(notRun, 45_000);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(tg.sent.filter(notRun).length, 1);
  assert.equal((await h.state()).notifications.filter((n: any) => n.questionId === q!.id && !n.resolvedAt).length, 0, 'not in the Inbox as well');
  await h.api('DELETE', `/employees/${ula.id}/telegram`);
});

test('in a group: connected with the link, it answers when it is talked to — by name, by mention, a reply, a follow-up — and not otherwise', async () => {
  const fresh = await h.api<any>('POST', `/employees/${kira.id}/telegram/pair`, {});
  tg.message(TOKEN, ME, `/start@kira_office_bot ${codeOf(fresh.groupLink)}`, { chat: GROUP });
  await tg.waitSent(textTo(GROUP.id, /connected to this group by/));
  assert.deepEqual((await h.api<any>('GET', `/employees/${kira.id}/telegram`)).groups.map((g: any) => [g.title, g.mode]), [['Launch team', 'addressed']]);
  const before = (await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).length;
  // Not for her: nothing is handed over.
  tg.message(TOKEN, FRIEND, 'Who is bringing the cake on Friday?', { chat: GROUP });
  await sleep(2500);
  assert.equal((await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).length, before, 'a message not for her was handed over');
  // Her name: handed over with the conversation so far, and her answer is an ordinary message in the group.
  const asked = tg.message(TOKEN, FRIEND, 'kira, can you check the checkout? @@fake: say group-answer-5520@@', { chat: GROUP });
  const answered = await tg.waitSent(textTo(GROUP.id, /group-answer-5520/), 40_000);
  assert.equal(answered.body.reply_parameters, undefined, 'answered as a reply although she did not choose to');
  const msg = (await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).pop()!;
  assert.match(msg.body, /^On Telegram, in the group "Launch team"/);
  assert.match(msg.body, /Earlier in the chat:\n#\d+ Dana: Who is bringing the cake on Friday\?/, 'the conversation so far was not given');
  // A window (Talk) shows what was said, not the prompt around it; and from which group.
  assert.equal(msg.said, 'Dana: kira, can you check the checkout? @@fake: say group-answer-5520@@');
  assert.equal(msg.chat, 'Launch team');
  assert.match(msg.from.name, /Dana in the Telegram group "Launch team"/);
  // A follow-up from the person she just answered: for her too.
  tg.message(TOKEN, FRIEND, 'and the totals too please @@fake: say follow-up-answer-6630@@', { chat: GROUP });
  await tg.waitSent(textTo(GROUP.id, /follow-up-answer-6630/), 40_000);
  // In the same conversation of hers, what she was given already is not given again — nor her own answer.
  const followUp = (await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).pop()!;
  assert.doesNotMatch(followUp.body, /cake|group-answer-5520|Earlier in the chat/, 'the chat she had seen was given again');
  // A mention, and a reply to her message.
  tg.message(TOKEN, ME, '@kira_office_bot status of the release? @@fake: say mention-answer-7740@@', { chat: GROUP });
  const mentioned = await tg.waitSent(textTo(GROUP.id, /mention-answer-7740/), 40_000);
  tg.message(TOKEN, STRANGER, 'thanks! one more thing @@fake: say reply-answer-8850@@', { chat: GROUP, replyTo: { message_id: mentioned.messageId!, from: { id: 9001 } } });
  await tg.waitSent(textTo(GROUP.id, /reply-answer-8850/), 40_000);
  // When she chooses to answer one message in particular: `[reply #id]` makes it a reply to it, and the mark is not shown.
  const cake = tg.message(TOKEN, { id: 603, first_name: 'Lea' }, 'and who brings the cake?', { chat: GROUP });
  await sleep(300);
  tg.message(TOKEN, ME, `kira, answer Lea please @@fake: say [reply #${cake}] chosen-reply-9960@@`, { chat: GROUP });
  const chosen = await tg.waitSent(textTo(GROUP.id, /chosen-reply-9960/), 40_000);
  assert.equal(chosen.body.reply_parameters?.message_id, cake);
  assert.doesNotMatch(chosen.body.text, /\[reply/);
});

test('in a group: what the owner says to a colleague right after she answered them is not for her; the colleague talking to her is (2026-12-20)', async () => {
  const n = (await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).length;
  // The owner was just answered (a follow-up from them would be hers) — but this one is said to Dana.
  tg.message(TOKEN, ME, 'Dana, can you check the totals tonight? @@fake: say aimed-elsewhere-1111@@', { chat: GROUP });
  await sleep(2500);
  assert.equal((await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).length, n, 'the owner talking to Dana was handed to her');
  assert.equal(tg.sent.filter(textTo(GROUP.id, /aimed-elsewhere-1111/)).length, 0);
  // Dana talking to her: answered.
  tg.message(TOKEN, FRIEND, '@kira_office_bot are the totals right? @@fake: say dana-to-bot-2222@@', { chat: GROUP });
  await tg.waitSent(textTo(GROUP.id, /dana-to-bot-2222/), 40_000);
});

test('a group that sends everything: what is said is handed over once it pauses, and NO_REPLY posts nothing', async () => {
  await h.api('PATCH', `/employees/${kira.id}/telegram/groups/${GROUP.id}`, { mode: 'all' });
  const count = () => tg.sent.filter((s) => s.token === TOKEN && s.method === 'sendMessage' && s.body.chat_id === GROUP.id).length;
  const posted = count();
  const n = (await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).length;
  // (Two who have not talked to her: nothing here is a follow-up.)
  tg.message(TOKEN, { id: 601, first_name: 'Ivo' }, 'lunch at noon?', { chat: GROUP });
  tg.message(TOKEN, { id: 602, first_name: 'Mia' }, 'sure, the usual place @@fake: say NO_REPLY@@', { chat: GROUP });
  tg.message(TOKEN, { id: 603, first_name: 'Lea' }, 'Ivo, I will be late', { chat: GROUP });
  await waitFor(async () => (await h.state()).messages.filter((m) => m.toEmployeeId === kira.id).length > n, { label: 'the gathered messages handed over', timeout: 20_000 });
  const gathered = (await h.state()).messages.find((m) => m.toEmployeeId === kira.id && /lunch at noon/.test(m.body))!;
  assert.match(gathered.body, /lunch at noon\?[\s\S]*the usual place/);
  assert.match(gathered.body, /reply exactly NO_REPLY/);
  // Whom a line was said to is marked; and quiet is the default.
  assert.match(gathered.body, /Lea → Ivo: Ivo, I will be late/);
  assert.match(gathered.body, /When in doubt, NO_REPLY/);
  await waitFor(async () => !(await h.session(kira.id))?.inTurn, { label: 'her turn over', timeout: 30_000 });
  await sleep(1500);
  assert.equal(count(), posted, 'NO_REPLY was posted in the group');
  await h.api('PATCH', `/employees/${kira.id}/telegram/groups/${GROUP.id}`, { mode: 'addressed' });
});

test('she posts to her group on her own (post_to_group, 2026-12-20: an owner wanted progress posted there without asking) — only to a group her bot is in', async () => {
  tg.message(TOKEN, ME, 'Tell the launch team it is live @@fake: mcp post_to_group {"group":"launch TEAM","message":"Checkout v2 is live."}; mcp post_to_group {"group":"Elsewhere","message":"x"}; say posted-ok@@');
  const post = await tg.waitSent(textTo(GROUP.id, /^Checkout v2 is live\.$/), 30_000);
  assert.equal(post.body.reply_parameters, undefined);
  await tg.waitSent(textTo(ME.id, /posted-ok/), 30_000);
  assert.equal(tg.sent.filter((s) => s.method === 'sendMessage' && s.body.text === 'x').length, 0, 'posted to a group she is not in');
  const ev = (await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=50`)).find((e) => e.type === 'telegram.group_post');
  assert.match(ev.summary, /posted in the Telegram group "Launch team"/);
});

test('a group nobody connected is told the bot is private, and the bot leaves', async () => {
  const other = { id: -100777, type: 'group' as const, title: 'Random chat' };
  tg.message(TOKEN, STRANGER, 'hi bot', { chat: other });
  await tg.waitSent(textTo(other.id, /belongs to an office and is private/));
  await tg.waitSent((s) => s.method === 'leaveChat' && s.body.chat_id === other.id);
});

test('a colleague who pairs loses the chat with their access; taking people, groups and the bot away', async () => {
  // A colleague, through the office's door, makes a link for their own phone: it speaks as them.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const port = 20000 + Math.floor(Math.random() * 20000);
  await h.api('POST', '/sharing', { open: true, port });
  const invite = await h.api<any>('POST', '/guests', { name: 'Vera', role: 'colleague' });
  const token = JSON.parse(Buffer.from(String(invite.invite).replace(/^orch-invite-v1\./, ''), 'base64url').toString('utf8')).t as string;
  const door = `https://127.0.0.1:${port}`;
  const made = await (await fetch(`${door}/api/employees/${kira.id}/telegram/pair`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })).json() as any;
  tg.message(TOKEN, FRIEND, `/start ${codeOf(made.link)}`);
  await tg.waitSent(textTo(FRIEND.id, /^Connected\. You are talking to Kira.* as Vera/));
  tg.message(TOKEN, FRIEND, 'Hi from Vera @@fake: say vera-answer-1212@@');
  await tg.waitSent(textTo(FRIEND.id, /vera-answer-1212/), 40_000);
  const veraMsg = (await h.state()).messages.find((m) => m.toEmployeeId === kira.id && /Hi from Vera/.test(m.body))!;
  assert.match(veraMsg.from.name, /^Vera \(a colleague/);
  // Vera is let go: her phone is let go with her.
  await h.api('DELETE', `/guests/${invite.guest.id}`);
  tg.message(TOKEN, FRIEND, 'still me @@fake: say should-not-run-after-revoke@@');
  await tg.waitSent(textTo(FRIEND.id, /can no longer work with Kira/));
  assert.ok(!tg.sent.some(textTo(FRIEND.id, /should-not-run-after-revoke/)));
  // Unpair the owner's phone: told, and no longer let in.
  const view = await h.api<any>('DELETE', `/employees/${kira.id}/telegram/people/${ME.id}`);
  assert.ok(!view.people.some((p: any) => p.tgId === ME.id));
  await tg.waitSent(textTo(ME.id, /You are disconnected from Kira/));
  tg.message(TOKEN, ME, 'still there? @@fake: say should-not-run-after-unpair@@');
  await sleep(2500);
  assert.ok(!tg.sent.some(textTo(ME.id, /should-not-run-after-unpair/)));
  // Leave the group, then disconnect the bot.
  await h.api('DELETE', `/employees/${kira.id}/telegram/groups/${GROUP.id}`);
  await tg.waitSent((s) => s.method === 'leaveChat' && s.body.chat_id === GROUP.id);
  const gone = await h.api<any>('DELETE', `/employees/${kira.id}/telegram`);
  assert.equal(gone.connected, false);
  // After a restart nothing comes back.
  await h.restartServer();
  assert.equal((await h.api<any>('GET', `/employees/${kira.id}/telegram`)).connected, false);
});
