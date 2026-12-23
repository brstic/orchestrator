/**
 * Notifications on a phone (docs/PUSH.md), against a stand-in for the browsers' push services that reads what it is
 * sent as a phone would: a question, an answer and a finished task arrive once and say what a tap opens; never a word
 * of what was asked, said or run; not while the person is in the office; nothing to who may not see it; off per device
 * and per kind, and off when the sign-in ends.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fakeTelegram, type FakeTelegram } from './fake-telegram.ts';
import { createHarness, waitFor, sleep, OfficeClient, type Harness } from './harness.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const PW = 'a long enough password';
const hkdf = (salt: Buffer, ikm: Buffer, info: string | Buffer, n: number) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, typeof info === 'string' ? Buffer.from(info) : info, n));

/** A phone: the keys its browser made, and what arrived on it. */
class Phone {
  readonly ecdh = crypto.createECDH('prime256v1');
  readonly pub = this.ecdh.generateKeys();
  readonly auth = crypto.randomBytes(16);
  readonly path = `/${crypto.randomBytes(8).toString('hex')}`;
  readonly got: Array<{ title: string; body: string; open: string; tag: string; topic: string }> = [];
  /** What the push service answers for it. */
  answer = 201;
  asked = 0;
  subscription() {
    return { endpoint: `https://web.push.apple.com${this.path}`, keys: { p256dh: this.pub.toString('base64url'), auth: this.auth.toString('base64url') } };
  }
  read(body: Buffer) {
    const salt = body.subarray(0, 16);
    const theirs = body.subarray(21, 21 + body[20]!);
    const box = body.subarray(21 + body[20]!);
    const ikm = hkdf(this.auth, this.ecdh.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), this.pub, theirs]), 32);
    const d = crypto.createDecipheriv('aes-128-gcm', hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12));
    d.setAuthTag(box.subarray(-16));
    const text = Buffer.concat([d.update(box.subarray(0, -16)), d.final()]);
    assert.equal(text.at(-1), 2);
    return JSON.parse(text.subarray(0, -1).toString());
  }
}

const phones: Phone[] = [];
const service = http.createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on('data', (c) => parts.push(c));
  req.on('end', () => {
    const p = phones.find((x) => x.path === req.url);
    if (p) p.asked++;
    if (p && p.answer < 300) p.got.push({ ...p.read(Buffer.concat(parts)), topic: String(req.headers.topic) });
    res.writeHead(p?.answer ?? 404).end();
  });
});

let h: Harness;
let tg: FakeTelegram;
const BOT = '123456789:AAFakeTokenForTheTestsOnly_abcdefghij';
const CHAT = { id: 4242, first_name: 'Vera', username: 'vera_test' };
let ava: { id: string };
let projectId = '';
const people: Record<string, { id: string; token: string }> = {};
const as = async (who: string, method: string, path: string, body?: unknown, token = people[who]!.token) => {
  const r = await fetch(`${h.url}/api${path}`, { method, headers: { authorization: `Bearer ${token}`, 'user-agent': IPHONE, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const signIn = async (name: string): Promise<string> => {
  const r = await fetch(`${h.url}/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': IPHONE }, body: JSON.stringify({ username: name, password: PW }) });
  assert.equal(r.status, 200);
  return ((await r.json()) as any).token;
};
const turnOn = async (who: string, token?: string): Promise<{ phone: Phone; id: string }> => {
  const phone = new Phone();
  phones.push(phone);
  const r = await as(who, 'POST', '/me/push', { subscription: phone.subscription() }, token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { phone, id: r.body.id };
};
const say = (who: string, body: string) => as(who, 'POST', `/employees/${ava.id}/message`, { body });
const arrives = (p: Phone, re: RegExp, n = 1) => waitFor(async () => p.got.filter((x) => re.test(`${x.title} · ${x.body}`)).length >= n || null, { label: `on the phone: ${re}`, timeout: 40_000 });
const idle = () => waitFor(async () => (await h.session(ava.id))?.inTurn === false, { label: 'Ava between turns', timeout: 30_000 });

before(async () => {
  await new Promise<void>((r) => service.listen(0, '127.0.0.1', r));
  tg = await fakeTelegram();
  tg.bot(BOT, 9001, 'ava_office_bot', true);
  h = await createHarness({ telegramApi: tg.url, pushVia: `http://127.0.0.1:${(service.address() as AddressInfo).port}`, timings: { ownerWaitMs: 1000, ownerYesMs: 4000 } });
  const port = await new Promise<number>((r) => {
    const s = http.createServer().listen(0, () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => r(p));
    });
  });
  await h.api('POST', '/sharing', { open: true, port });
  for (const [name, role] of [['Vera', 'owner'], ['Jovan', 'colleague'], ['Mila', 'visitor']] as const) {
    const made = await h.api<any>('POST', '/guests', { name, role });
    await h.api('POST', `/guests/${made.guest.id}/password`, { password: PW });
    people[name] = { id: made.guest.id, token: await signIn(name) };
  }
  projectId = (await h.project('shop', h.makeRepo('shop'))).id;
  ava = await h.employee('Ava', 'fullstack', { projectId });
  await h.api('POST', `/employees/${ava.id}/start`, {}).catch(() => undefined);
  await waitFor(async () => (await h.session(ava.id))?.status === 'running', { label: 'Ava at work', timeout: 30_000 });
});
after(async () => {
  await h.cleanup();
  await tg.close();
  service.closeAllConnections();
  service.close();
});

let vera: { phone: Phone; id: string };

test('turned on for this device; a visitor cannot, and an address that is no push service is refused', async () => {
  const none = await as('Vera', 'GET', '/me/push');
  assert.deepEqual([none.body.devices, none.body.where, none.body.telegram], [[], 'both', false]);
  assert.equal(Buffer.from(none.body.key, 'base64url').length, 65);
  vera = await turnOn('Vera');
  const [d] = (await as('Vera', 'GET', '/me/push')).body.devices;
  assert.deepEqual([d.id, d.device, d.kinds], [vera.id, 'iPhone · Safari', { question: true, answer: true, task: true }]);
  assert.doesNotMatch(JSON.stringify(d), /push\.apple|p256dh|sealed/, 'the address of the phone is not given out');
  assert.equal((await as('Vera', 'POST', `/me/push/${vera.id}/test`)).body.sent, true);
  await arrives(vera.phone, /Notifications are on/);
  assert.equal((await as('Mila', 'POST', '/me/push', { subscription: new Phone().subscription() })).status, 403);
  assert.equal((await as('Jovan', 'DELETE', `/me/push/${vera.id}`)).status, 404, "somebody else's device");
  const inside = { ...new Phone().subscription(), endpoint: 'https://127.0.0.1/x' };
  assert.equal((await as('Vera', 'POST', '/me/push', { subscription: inside })).status, 400);
});

test('an answer to what a person wrote: once, to them only, and not a word of it', async () => {
  const jovan = await turnOn('Jovan');
  await say('Vera', 'What is the total? @@fake: say the-total-is-4411@@');
  await arrives(vera.phone, /^Ava · Answered you$/);
  await sleep(1200);
  const got = vera.phone.got.filter((x) => x.body === 'Answered you');
  assert.equal(got.length, 1);
  assert.equal(got[0]!.open, `talk:${ava.id}`);
  assert.doesNotMatch(JSON.stringify(vera.phone.got), /4411|total/);
  assert.equal(jovan.phone.got.length, 0, 'it was not theirs');
  assert.equal((await as('Jovan', 'DELETE', `/me/push/${jovan.id}`)).status, 200);
});

test('a question and a permission request: to the person it waits for, without what is asked or run', async () => {
  await idle();
  await say('Vera', 'Plan it @@fake: ask Should the secret-plan-77 go out?; say asked@@');
  await arrives(vera.phone, /^Ava · Has a question for you/);
  const q = (await h.openQuestion(ava.id))!;
  const got = vera.phone.got.filter((x) => /question/.test(x.body));
  assert.deepEqual(got.map((x) => x.open), [`question:${q.id}`]);
  assert.doesNotMatch(JSON.stringify(vera.phone.got), /secret-plan/);
  await h.api('POST', `/questions/${q.id}/answer`, { answer: 'Yes' });
  await idle();
});

test('in the office nothing comes; once they leave, the question that still waits does', async () => {
  const window = new OfficeClient(h.url, people.Vera!.token);
  await window.opened();
  window.send({ t: 'here', active: true });
  await sleep(200);
  const before = vera.phone.got.length;
  await say('Vera', 'Now this @@fake: ask Ship it?; say asked-again@@');
  const q = await waitFor(() => h.openQuestion(ava.id), { label: 'her question', timeout: 30_000 });
  await sleep(1000);
  assert.equal(vera.phone.got.length, before, 'they are in the office');
  window.send({ t: 'here', active: false });
  await waitFor(async () => vera.phone.got.some((x) => x.open === `question:${q!.id}`) || null, { label: 'the question, after they left' });
  await h.api('POST', `/questions/${q!.id}/answer`, { answer: 'Yes' });
  await idle();
  window.close();
});

test('a permission request says so, and not which command', async () => {
  await idle();
  await h.api('PATCH', `/employees/${ava.id}`, { autonomy: 'standard' });
  await say('Vera', 'Clean up @@fake: bash rm -rf ./hidden-folder-88; say cleaned@@');
  await arrives(vera.phone, /^Ava · Asks for your permission/);
  assert.doesNotMatch(JSON.stringify(vera.phone.got), /hidden-folder/);
  const q = (await h.openQuestion(ava.id, 'permission'))!;
  await h.api('POST', `/questions/${q.id}/answer`, { decision: 'deny' });
  await idle();
});

test('what she allowed and was not run: told once, without the command, and the Inbox opens it', async () => {
  await idle();
  await h.api('PATCH', `/employees/${ava.id}`, { autonomy: 'standard' });
  await say('Vera', 'Write to them @@fake: bash swaks --to someone@example.invalid --server 127.0.0.1:9 2>/dev/null; say went-on@@');
  const q = await waitFor(async () => (await h.state()).questions.find((x: any) => x.employeeId === ava.id && x.ownerOnly && x.goneOn), { label: 'let go', timeout: 30_000 });
  await as('Vera', 'POST', `/questions/${q!.id}/answer`, { decision: 'allow' });
  // (Nobody runs it: the hour, four seconds here, goes by.)
  await arrives(vera.phone, /^Ava · What you allowed was not run/);
  await new Promise((r) => setTimeout(r, 1500));
  const got = vera.phone.got.filter((m) => /was not run/.test(JSON.stringify(m)));
  assert.equal(got.length, 1);
  assert.match(JSON.stringify(got[0]), new RegExp(`question:${q!.id}`));
  assert.doesNotMatch(JSON.stringify(vera.phone.got), /swaks|example\.invalid/);
  const notes = (await as('Vera', 'GET', '/state')).body.notifications.filter((n: any) => n.questionId === q!.id && !n.resolvedAt);
  assert.deepEqual(notes.map((n: any) => n.for), [[people.Vera!.id]]);
  await idle();
});

test('with Telegram as well: both, only the phone, or only Telegram, as the person chose', async () => {
  const { link } = (await as('Vera', 'PUT', `/employees/${ava.id}/telegram`, { token: BOT })).body;
  tg.message(BOT, CHAT, `/start ${new URL(link).searchParams.get('start')}`);
  await waitFor(async () => (await as('Vera', 'GET', '/me/push')).body.telegram === true || null, { label: 'paired' });
  for (const [where, phone, telegram] of [['both', 1, 1], ['phone', 1, 0], ['telegram', 0, 1]] as const) {
    assert.equal((await as('Vera', 'PATCH', '/me/push', { where })).body.where, where);
    await say('Vera', `Ask @@fake: ask Ready-${where}?; say asked-${where}@@`);
    const q = await waitFor(() => h.openQuestion(ava.id), { label: `the question (${where})`, timeout: 30_000 });
    await sleep(1500);
    const onPhone = vera.phone.got.filter((x) => x.open === `question:${q!.id}`).length;
    const onTelegram = tg.sent.filter((x) => x.method === 'sendMessage' && String(x.body.text).includes(`Ready-${where}?`)).length;
    assert.deepEqual([onPhone, onTelegram], [phone, telegram], where);
    await h.api('POST', `/questions/${q!.id}/answer`, { answer: 'Yes' });
    await idle();
  }
  assert.equal((await as('Vera', 'PATCH', '/me/push', { where: 'nowhere' })).status, 400);
  await as('Vera', 'PATCH', '/me/push', { where: 'both' });
});

test('a finished task: to who made it and who wrote on it, once — not to a colleague it is nothing to', async () => {
  const jovan = await turnOn('Jovan');
  const t = (await as('Vera', 'POST', '/tasks', { projectId, title: 'Private-title-55', kind: 'research', assigneeId: ava.id, description: '@@fake: complete@@' })).body;
  await arrives(vera.phone, new RegExp(`^${t.key} is finished · By Ava$`));
  await sleep(800);
  const got = vera.phone.got.filter((x) => x.open === `task:${t.id}`);
  assert.equal(got.length, 1);
  assert.doesNotMatch(JSON.stringify(got), /Private-title/);
  assert.equal(jovan.phone.got.filter((x) => x.open === `task:${t.id}`).length, 0);
});

test('a kind switched off does not come', async () => {
  await idle().catch(() => undefined);
  assert.deepEqual((await as('Vera', 'PATCH', `/me/push/${vera.id}`, { kinds: { answer: false } })).body.kinds, { question: true, answer: false, task: true });
  const before = vera.phone.got.length;
  await say('Vera', 'Quietly @@fake: say quiet-answer-3131@@');
  await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${ava.id}&limit=100`)).some((e) => e.type === 'agent.turn_finished' && /quiet-answer-3131/.test(e.data.lastMessage ?? '')), { label: 'her answer', timeout: 40_000 });
  await sleep(800);
  assert.deepEqual(vera.phone.got.slice(before).map((x) => `${x.title} · ${x.body} · ${x.open}`), []);
  await as('Vera', 'PATCH', `/me/push/${vera.id}`, { kinds: { answer: true } });
});

test('it survives a restart of the office, and an answer waited for meanwhile still comes', async () => {
  await idle().catch(() => undefined);
  await h.restartServer();
  await h.restartAgent();
  assert.deepEqual((await as('Vera', 'GET', '/me/push')).body.devices.map((d: any) => d.id), [vera.id]);
  const before = vera.phone.got.length;
  const said = await say('Vera', 'And now? @@fake: say after-restart-6262@@');
  assert.equal(said.status, 200, JSON.stringify(said.body));
  await waitFor(async () => vera.phone.got.length > before || null, { label: 'the answer after the restart', timeout: 40_000 }).catch(async (e) => {
    const m = (await h.state()).messages.find((x) => /after-restart-6262/.test(x.body));
    const ev = await h.api<any[]>('GET', `/events?employeeId=${ava.id}&limit=60`);
    throw new Error(`${e.message}\n${JSON.stringify(m)}\n${ev.slice(-25).map((x) => `${x.ts.slice(11, 23)} ${x.type} ${String(x.data?.lastMessage ?? '').slice(0, 40)} party=${JSON.stringify(x.data?.turnParty)}`).join('\n')}\n${JSON.stringify((h.server.engine as any).core.store.kvGet('push', {}).waiting)}`);
  });
  assert.equal(vera.phone.got.at(-1)!.body, 'Answered you');
});

test('signing out takes the device off the list, and so does ending the sign-in from elsewhere; the same person goes on after signing in again, nobody else does', async () => {
  const second = await signIn('Vera');
  const other = await turnOn('Vera', second);
  assert.equal((await as('Vera', 'GET', '/me/push')).body.devices.length, 2);
  assert.equal((await as('Vera', 'POST', '/logout', {}, second)).body.ok, true);
  assert.deepEqual((await as('Vera', 'GET', '/me/push')).body.devices.map((d: any) => d.id), [vera.id]);
  const again = await signIn('Vera');
  assert.equal((await as('Jovan', 'POST', '/me/push', { subscription: other.phone.subscription(), replaces: other.id })).status, 404);
  assert.equal((await as('Vera', 'POST', '/me/push', { subscription: other.phone.subscription(), replaces: other.id }, again)).status, 200);
  const lost = (await as('Vera', 'GET', '/me/sign-ins', undefined, again)).body.find((s: any) => s.here);
  assert.equal((await as('Vera', 'DELETE', `/me/sign-ins/${lost.key}`)).status, 200);
  assert.deepEqual((await as('Vera', 'GET', '/me/push')).body.devices.map((d: any) => d.id), [vera.id]);
  // Turned off by the person themself: the phone does not turn it on again by itself.
  const third = await signIn('Vera');
  const off = await turnOn('Vera', third);
  await as('Vera', 'DELETE', `/me/push/${off.id}`);
  assert.equal((await as('Vera', 'POST', '/me/push', { subscription: off.phone.subscription(), replaces: off.id }, third)).status, 404);
});

test('a phone whose permission was taken back is off the list; one the service refuses says so', async () => {
  vera.phone.answer = 403;
  const r = await as('Vera', 'POST', `/me/push/${vera.id}/test`);
  assert.deepEqual([r.body.sent, r.body.problem], [false, 'the push service answered 403']);
  vera.phone.answer = 410;
  await as('Vera', 'POST', `/me/push/${vera.id}/test`);
  assert.deepEqual((await as('Vera', 'GET', '/me/push')).body.devices, []);
});

test('a member who is taken out of the office gets nothing more', async () => {
  const devices = (await as('Jovan', 'GET', '/me/push')).body.devices;
  assert.equal(devices.length, 1);
  await h.api('DELETE', `/guests/${people.Jovan!.id}`);
  const kept = JSON.stringify((h.server.engine as any).core.store.kvGet('push', {}).devices);
  assert.equal(kept, '{}');
});
