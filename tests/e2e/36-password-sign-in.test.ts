/**
 * Signing in with a name and a password at the office's address — a member's second way in, beside their invitation.
 * A real office with its door open: what the session is (that member, their role), what is refused and how it is
 * said, what ends a session, who may give whom a password, and that none of it lets the office's own token in from outside.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { createHarness, waitFor, sleep, type Harness } from './harness.ts';

// The door's certificate is made on this machine (a real office is behind a name with a trusted certificate).
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
process.removeAllListeners('warning');

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const GOOD = 'a long enough password';

let h: Harness;
let doorUrl = '';
const ids: Record<string, string> = {};
const invited: Record<string, string> = {};
let from = 0;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
const decode = (code: string) => JSON.parse(Buffer.from(code.replace(/^orch-invite-v1\./, ''), 'base64url').toString('utf8'));
const at = async (base: string, method: string, p: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body ? { 'content-type': 'application/json' } : {}), ...opts.headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any, cache: r.headers.get('cache-control') };
};
const door = (method: string, p: string, opts: Parameters<typeof at>[3] = {}) => at(doorUrl, method, p, opts);
/** A sign-in at the door, each from an address of its own unless one is given (the door is told it by what stands before it). */
const signIn = (username: unknown, password: unknown, ip = `10.1.${Math.floor(++from / 250)}.${from % 250}`) => door('POST', '/login', { body: { username, password }, headers: { 'x-forwarded-for': ip } });

before(async () => {
  h = await createHarness();
  const port = await freePort();
  await h.api('POST', '/sharing', { open: true, port });
  doorUrl = `https://127.0.0.1:${port}`;
  for (const [name, role] of [['Mila', 'visitor'], ['Jovan', 'colleague'], ['Vera', 'owner'], ['Branko', 'owner']] as const) {
    const made = await h.api<any>('POST', '/guests', { name, role });
    ids[name] = made.guest.id;
    invited[name] = decode(made.invite).t;
  }
});
after(async () => {
  await h.cleanup();
});

test('an owner gives a member a password; the member signs in at the door and is that member, with their role', async () => {
  assert.deepEqual(await h.api('POST', `/guests/${ids.Branko}/password`, { password: GOOD }), { ok: true, hasPassword: true });
  const listed = (await h.api<any>('GET', '/sharing')).guests as Array<{ name: string; hasPassword: boolean }>;
  assert.deepEqual(listed.map((g) => [g.name, g.hasPassword]), [['Mila', false], ['Jovan', false], ['Vera', false], ['Branko', true]]);
  assert.doesNotMatch(JSON.stringify(await h.api('GET', '/sharing')), new RegExp(GOOD), 'the password is never sent back');

  const got = await signIn('branko', GOOD);
  assert.equal(got.status, 200);
  assert.equal(got.cache, 'no-store');
  assert.deepEqual([got.body.name, got.body.role, got.body.days, typeof got.body.office], ['Branko', 'owner', 30, 'string']);
  assert.match(got.body.token, /^orch_guest_/);
  assert.notEqual(got.body.token, h.token, 'it is a session of the member, not the office\'s own token');
  const me = await door('GET', '/api/me', { token: got.body.token });
  assert.deepEqual([me.status, me.body.kind, me.body.role, me.body.name, me.body.id], [200, 'owner', 'owner', 'Branko', ids.Branko]);
  // The office tells a session what it is: made with a password, or the credential a member's app keeps.
  assert.deepEqual([me.body.hasPassword, me.body.passwordSession], [true, true]);
  const app = (await door('GET', '/api/me', { token: invited.Branko })).body;
  assert.deepEqual([app.hasPassword, app.passwordSession], [true, false]);
  const local = await h.api<any>('GET', '/me');
  assert.deepEqual([local.id, local.hasPassword, local.passwordSession], ['owner', false, false]);
  // What an owner may do, this session may do: the list of members is for owners only.
  assert.equal((await door('GET', '/api/sharing', { token: got.body.token })).status, 200);
  assert.equal((await door('GET', '/api/state', { token: got.body.token })).status, 200);

  // A colleague with a password is a colleague.
  await h.api('POST', `/guests/${ids.Jovan}/password`, { password: 'jovan has his own one' });
  const jovan = await signIn('Jovan', 'jovan has his own one');
  assert.deepEqual([jovan.status, jovan.body.role], [200, 'colleague']);
  assert.equal((await door('GET', '/api/me', { token: jovan.body.token })).body.kind, 'guest');
  assert.equal((await door('GET', '/api/sharing', { token: jovan.body.token })).status, 403);
});

test('nothing but the right name with its password gets in, and every refusal reads the same', async () => {
  const refusals = await Promise.all([signIn('Branko', 'not the password'), signIn('Nobody', GOOD), signIn('Vera', GOOD), signIn('Mila', ''), signIn('', ''), signIn({ a: 1 }, ['x']), signIn('Branko', 'jovan has his own one')]);
  assert.deepEqual(refusals.map((r) => r.status), [401, 401, 401, 401, 401, 401, 401]);
  assert.equal(new Set(refusals.map((r) => r.body.error)).size, 1);
  assert.match(refusals[0]!.body.error, /do not match a member/);
  assert.ok(refusals.every((r) => !r.body.token));
  // Too much to be a sign-in at all.
  assert.equal((await signIn('Branko', 'x'.repeat(5000))).status, 413);
  // Only a POST at the door's /login; nothing to read there.
  assert.equal((await door('GET', '/login')).status, 404);
});

test('the office\'s own token is still not taken from outside; a phone signs in like any browser and is called by its name', async () => {
  assert.equal((await door('GET', '/api/me', { token: h.token })).status, 401);
  assert.equal((await door('POST', `/api/guests/${ids.Vera}/password`, { token: h.token, body: { password: GOOD } })).status, 401);
  const phone = await door('POST', '/login', { body: { username: 'Branko', password: GOOD }, headers: { 'user-agent': PHONE } });
  assert.deepEqual([phone.status, phone.body.role], [200, 'owner']);
  const wrong = await door('POST', '/login', { body: { username: 'Nobody here', password: GOOD }, headers: { 'user-agent': PHONE } });
  assert.equal(wrong.status, 401, 'by the same rules');
  const [newest] = await h.api<any[]>('GET', `/guests/${ids.Branko}/sign-ins`);
  assert.deepEqual([newest.device, newest.phone, newest.here], ['iPhone · Safari', true, false]);
  await door('POST', '/api/logout', { token: phone.body.token });
});

test('who may give whom a password', async () => {
  const jovan = (await signIn('Jovan', 'jovan has his own one')).body.token as string;
  // A colleague and a visitor: nobody's but their own.
  for (const token of [jovan, invited.Mila!]) {
    assert.equal((await door('POST', `/api/guests/${ids.Vera}/password`, { token, body: { password: GOOD } })).status, 403);
    assert.equal((await door('DELETE', `/api/guests/${ids.Branko}/password`, { token })).status, 403);
  }
  assert.equal((await signIn('Vera', GOOD)).status, 401, 'nothing was set');
  // An owner who is a member may, as from the office's own computer.
  assert.equal((await door('POST', `/api/guests/${ids.Vera}/password`, { token: invited.Branko, body: { password: 'vera gets one from branko' } })).status, 200);
  assert.equal((await signIn('Vera', 'vera gets one from branko')).status, 200);
  // What is refused as a password.
  for (const [password, why] of [['short', /at least 8/], ['VERA', /at least 8/], ['x'.repeat(201), /too long/]] as const) {
    const r = await h.apiRaw('POST', `/guests/${ids.Vera}/password`, { password });
    assert.equal(r.status, 400);
    assert.match(r.body.error, why);
  }
  assert.match((await h.apiRaw('POST', `/guests/${ids.Mila}/password`, { password: 'mila' })).body.error, /at least 8/);
  assert.equal((await h.apiRaw('POST', '/guests/nobody/password', { password: GOOD })).status, 404);
});

test('one\'s own password: changed by knowing the current one; signing out ends that session and nothing else', async () => {
  const first = (await signIn('Jovan', 'jovan has his own one')).body.token as string;
  const second = (await signIn('Jovan', 'jovan has his own one')).body.token as string;
  assert.equal((await door('POST', '/api/logout', { token: first })).body.ok, true);
  assert.equal((await door('GET', '/api/me', { token: first })).status, 401);
  assert.equal((await door('GET', '/api/me', { token: second })).status, 200);
  // The credential a member's app keeps is not such a session: "sign out" does not end it.
  assert.equal((await door('POST', '/api/logout', { token: invited.Jovan })).body.ok, false);
  assert.equal((await door('GET', '/api/me', { token: invited.Jovan })).status, 200);

  const wrong = await door('POST', '/api/me/password', { token: second, body: { current: 'not it', password: 'jovan thought of a new one' } });
  assert.equal(wrong.status, 401);
  const changed = await door('POST', '/api/me/password', { token: second, body: { current: 'jovan has his own one', password: 'jovan thought of a new one' } });
  assert.deepEqual([changed.status, changed.body.ok], [200, true]);
  assert.equal((await door('GET', '/api/me', { token: second })).status, 401, 'what was signed in with the old password is out');
  assert.equal((await door('GET', '/api/me', { token: invited.Jovan })).status, 200, 'the app stays in');
  assert.equal((await signIn('Jovan', 'jovan has his own one')).status, 401);
  assert.equal((await signIn('Jovan', 'jovan thought of a new one')).status, 200);
  // A member with no password yet sets a first one for themselves (they are already in, with their invitation).
  assert.equal((await door('POST', '/api/me/password', { token: invited.Mila, body: { password: 'mila sets her own' } })).status, 200);
  assert.deepEqual([(await signIn('Mila', 'mila sets her own')).body.role], ['visitor']);
  // The office's own computer has no password to set.
  assert.equal((await h.apiRaw('POST', '/me/password', { password: GOOD })).status, 400);
});

test('a window that is open with a sign-in is closed when that sign-in ends; the app\'s own window is not', async () => {
  const live = (token: string) => {
    const ws = new WebSocket(`${doorUrl.replace('https', 'wss')}/ws/client`, ['orch.v1', `orch.token.${token}`]);
    const seen = { ready: false, closed: null as number | null };
    ws.onmessage = (ev) => void (JSON.parse(String(ev.data)).t === 'ready' && (seen.ready = true));
    ws.onclose = (ev) => (seen.closed = ev.code);
    ws.onerror = () => undefined;
    return { ws, seen, up: () => waitFor(() => seen.ready, { label: 'the window is in' }), gone: () => waitFor(() => seen.closed, { label: 'the window was closed' }) };
  };
  const a = (await signIn('Branko', GOOD)).body.token as string;
  const b = (await signIn('Branko', GOOD)).body.token as string;
  const windows = { a: live(a), b: live(b), app: live(invited.Branko!) };
  await Promise.all(Object.values(windows).map((w) => w.up()));
  // Signing out ends that one session — and its window.
  assert.equal((await door('POST', '/api/logout', { token: a })).body.ok, true);
  assert.equal(await windows.a.gone(), 4003);
  await sleep(300);
  assert.deepEqual([windows.b.seen.closed, windows.app.seen.closed], [null, null]);
  // A new password ends every session made with the old one; the app, which came in with its own credential, stays.
  await h.api('POST', `/guests/${ids.Branko}/password`, { password: GOOD });
  assert.equal(await windows.b.gone(), 4003);
  await sleep(300);
  assert.equal(windows.app.seen.closed, null);
  windows.app.ws.close();
  // A window opened with a session that has ended is not let in at all.
  const late = live(b);
  assert.equal(await late.gone(), 4003);
});

test('a lost phone: an owner sees the browsers a member is signed in on and signs one out — at once, and nothing else', async () => {
  const from = (ua: string, username: string, password: string) => door('POST', '/login', { body: { username, password }, headers: { 'user-agent': ua } }).then((r) => r.body.token as string);
  const open = async (token: string) => {
    const seen = { ready: false, closed: null as number | null };
    const ws = new WebSocket(`${doorUrl.replace('https', 'wss')}/ws/client`, ['orch.v1', `orch.token.${token}`]);
    ws.onmessage = (ev) => void (JSON.parse(String(ev.data)).t === 'ready' && (seen.ready = true));
    ws.onclose = (ev) => (seen.closed = ev.code);
    ws.onerror = () => undefined;
    await waitFor(() => seen.ready, { label: 'the window is in' });
    return { ws, seen };
  };
  const pw = 'jovan thought of a new one';
  const phone = await from(PHONE, 'Jovan', pw);
  const laptop = await from('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Jovan', pw);
  const [onPhone, onLaptop] = [await open(phone), await open(laptop)];

  // Their own list says which one is this browser. No secret is in it.
  const own = await door('GET', '/api/me/sign-ins', { token: laptop });
  assert.deepEqual(own.body.filter((s: any) => s.here).map((s: any) => s.device), ['Windows computer · Firefox']);
  assert.doesNotMatch(JSON.stringify(own.body), /orch_guest_/);
  assert.ok(own.body.find((s: any) => s.phone).lastUsedAt, 'and when it was last opened');
  assert.deepEqual((await door('GET', '/api/me/sign-ins', { token: invited.Jovan })).body.filter((s: any) => s.here).map((s: any) => s.how), ['invitation'], 'what came in by invitation is on it too');
  const key = own.body.find((s: any) => s.phone).key as string;

  // Only an owner sees or ends somebody else's; the name of a sign-in is no way to end one that is not one's own.
  for (const token of [laptop, invited.Mila!]) {
    assert.equal((await door('GET', `/api/guests/${ids.Branko}/sign-ins`, { token })).status, 403);
    assert.equal((await door('DELETE', `/api/guests/${ids.Jovan}/sign-ins/${key}`, { token })).status, 403);
  }
  assert.equal((await door('DELETE', `/api/me/sign-ins/${key}`, { token: invited.Mila })).status, 404);
  assert.equal((await door('DELETE', `/api/guests/${ids.Branko}/sign-ins/${key}`, { token: invited.Branko })).status, 404, 'it is not that member\'s');
  for (const odd of ['%25', '0', `${key.slice(0, 23)}_`]) assert.equal((await h.apiRaw('DELETE', `/guests/${ids.Jovan}/sign-ins/${odd}`)).status, 404);
  assert.equal(onPhone.seen.closed, null, 'none of that touched it');

  const before = (await h.api<any>('GET', '/sharing')).guests.find((g: any) => g.id === ids.Jovan).phones as number;
  assert.equal((await door('DELETE', `/api/guests/${ids.Jovan}/sign-ins/${key}`, { token: invited.Branko })).status, 200);
  await waitFor(() => onPhone.seen.closed === 4003, { label: 'the phone\'s page is closed', timeout: 2000 });
  assert.equal((await door('GET', '/api/me', { token: phone })).status, 401);
  assert.equal((await door('DELETE', `/api/guests/${ids.Jovan}/sign-ins/${key}`, { token: invited.Branko })).status, 404, 'once');
  assert.equal((await h.api<any>('GET', '/sharing')).guests.find((g: any) => g.id === ids.Jovan).phones, before - 1);
  await sleep(300);
  assert.equal(onLaptop.seen.closed, null);
  assert.equal((await door('GET', '/api/me', { token: laptop })).status, 200);
  assert.equal((await door('GET', '/api/me', { token: invited.Jovan })).status, 200, 'the app stays in');
  const written = (await h.api<any[]>('GET', '/audit?limit=100')).find((a) => a.action === 'login.ended');
  assert.deepEqual([written.actor, written.detail.device], ['member:Branko', 'iPhone · Safari']);

  // One's own, by oneself: this very browser.
  const mine = (await door('GET', '/api/me/sign-ins', { token: laptop })).body.find((s: any) => s.here).key as string;
  assert.equal((await door('DELETE', `/api/me/sign-ins/${mine}`, { token: laptop })).status, 200);
  await waitFor(() => onLaptop.seen.closed === 4003, { label: 'closed', timeout: 2000 });
});

test('a phone let in by an invitation and one let in at the door are on the list, and signing one out closes its page', async () => {
  const open = async (token: string) => {
    const seen = { ready: false, closed: null as number | null };
    const ws = new (WebSocket as any)(`${doorUrl.replace('https', 'wss')}/ws/client`, { protocols: ['orch.v1', `orch.token.${token}`], headers: { 'user-agent': PHONE } }) as WebSocket;
    ws.onmessage = (ev) => void (JSON.parse(String(ev.data)).t === 'ready' && (seen.ready = true));
    ws.onclose = (ev) => (seen.closed = ev.code);
    ws.onerror = () => undefined;
    await waitFor(() => seen.ready, { label: 'the window is in' });
    return seen;
  };
  // By an invitation: a member invited a moment ago, on two phones.
  const made = await h.api<any>('POST', '/guests', { name: 'Petra', role: 'colleague' });
  const [one, other] = [decode(made.invite).t as string, decode((await h.api<any>('POST', `/guests/${made.guest.id}/reissue`, {})).invite).t as string];
  const [onOne, onOther] = [await open(one), await open(other)];
  // At the door: somebody knocks from a browser and is let in to look around.
  const knock = await door('POST', '/knock', { body: { name: 'Zoran', via: 'browser' }, headers: { 'user-agent': PHONE } });
  await h.api('POST', `/knocks/${knock.body.id}/admit`, { role: 'visitor' });
  const answer = await door('GET', `/knock/${knock.body.id}`, { headers: { 'x-knock-secret': knock.body.secret } });
  const visit = (answer.body.token ?? decode(answer.body.invite).t) as string;
  const onVisit = await open(visit);

  const members = (await h.api<any>('GET', '/sharing')).guests as any[];
  const zoran = members.find((g) => g.name === 'Zoran');
  assert.deepEqual([members.find((g) => g.name === 'Petra').phones, zoran.phones], [2, 1]);
  const petras = (await door('GET', '/api/me/sign-ins', { token: one })).body as any[];
  assert.deepEqual(petras.map((s) => [s.how, s.device, !!s.lastUsedAt]), [['invitation', 'iPhone · Safari', true], ['invitation', 'iPhone · Safari', true]]);
  const visits = (await door('GET', `/api/guests/${zoran.id}/sign-ins`, { token: invited.Branko })).body as any[];
  assert.deepEqual(visits.map((s) => [s.how, s.device]), [['knock', 'iPhone · Safari']]);

  // Nobody ends another's, and an owner ends anybody's.
  assert.equal((await door('DELETE', `/api/me/sign-ins/${visits[0].key}`, { token: one })).status, 404);
  assert.equal((await door('DELETE', `/api/guests/${zoran.id}/sign-ins/${visits[0].key}`, { token: one })).status, 403);
  assert.equal((await door('DELETE', `/api/guests/${zoran.id}/sign-ins/${visits[0].key}`, { token: invited.Branko })).status, 200);
  await waitFor(() => onVisit.closed === 4003, { label: 'the visitor\'s page is closed', timeout: 2000 });
  assert.equal((await door('GET', '/api/me', { token: visit })).status, 401);
  // One's own other phone, by oneself: this one stays.
  const lost = petras.find((s) => !s.here).key as string;
  assert.equal((await door('DELETE', `/api/me/sign-ins/${lost}`, { token: one })).status, 200);
  await waitFor(() => onOther.closed === 4003, { label: 'the lost phone\'s page is closed', timeout: 2000 });
  assert.equal((await door('GET', '/api/me', { token: other })).status, 401);
  await sleep(300);
  assert.deepEqual([onOne.closed, (await door('GET', '/api/me', { token: one })).status], [null, 200]);
});

test('an owner\'s own password needs the current one on the way through Access too, and guessing it is counted; anybody else\'s does not', async () => {
  const made = await h.api<any>('POST', '/guests', { name: 'Olga', role: 'owner' });
  const [id, olga] = [made.guest.id as string, decode(made.invite).t as string];
  const from = { 'x-forwarded-for': '10.9.9.9' };
  const set = (body: unknown) => door('POST', `/api/guests/${id}/password`, { token: olga, body, headers: from });
  assert.equal((await set({ password: 'the first one of olga' })).status, 200, 'a first one needs nothing');
  assert.equal((await set({ password: 'somebody at her phone' })).status, 401);
  assert.equal((await set({ password: 'somebody at her phone', current: 'a guess' })).status, 401);
  assert.equal((await door('DELETE', `/api/guests/${id}/password`, { token: olga, headers: from })).status, 401, 'nor taken away, to set a first one after it');
  assert.equal((await set({ password: 'the second one of olga', current: 'the first one of olga' })).status, 200);
  assert.equal((await signIn('Olga', 'the second one of olga')).status, 200);
  assert.equal((await signIn('Olga', 'the first one of olga')).status, 401);
  // Both ways count together, as at the door.
  assert.equal((await signIn('Olga', 'the second one of olga')).status, 200);
  for (let n = 0; n < 5; n++) assert.equal((n % 2 ? await set({ password: 'a new password', current: `guess ${n}` }) : await door('POST', '/api/me/password', { token: olga, body: { password: 'a new password', current: `guess ${n}` }, headers: from })).status, 401);
  assert.equal((await set({ password: 'a new password', current: 'the second one of olga' })).status, 429);
  // Forgotten: another owner gives a new one, or the office's own computer.
  assert.equal((await door('POST', `/api/guests/${id}/password`, { token: invited.Branko, body: { password: 'branko gave her this' } })).status, 200);
  assert.equal((await signIn('Olga', 'branko gave her this')).status, 200);
  await h.api('POST', `/guests/${id}/password`, { password: 'and the office this one' });
  assert.equal((await signIn('Olga', 'and the office this one')).status, 200);
  assert.equal((await door('DELETE', `/api/guests/${id}/password`, { token: olga, body: { current: 'and the office this one' }, headers: from })).status, 200);
});

test('a window that is open with a sign-in is closed when that sign-in runs out', async () => {
  // A session that lasts two seconds instead of thirty days, made the way a sign-in makes one.
  const token = `orch_guest_${'short-lived-session'.padEnd(32, 'x')}`;
  h.server.engine.core.store.addCredential('guest', token, { refId: ids.Branko, label: 'login\tBranko', ttlMs: 2000 });
  const seen = { ready: false, closed: null as number | null };
  const ws = new WebSocket(`${doorUrl.replace('https', 'wss')}/ws/client`, ['orch.v1', `orch.token.${token}`]);
  ws.onmessage = (ev) => void (JSON.parse(String(ev.data)).t === 'ready' && (seen.ready = true));
  ws.onclose = (ev) => (seen.closed = ev.code);
  ws.onerror = () => undefined;
  await waitFor(() => seen.ready, { label: 'the window is in' });
  assert.equal((await door('GET', '/api/me', { token })).body.passwordSession, true);
  const code = await waitFor(() => seen.closed, { label: 'closed when the session ran out', timeout: 8000 });
  assert.equal(code, 4003);
  assert.equal((await door('GET', '/api/me', { token })).status, 401);
});

test('five wrong passwords close the name for a while — for the right one too — and the office says so', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await signIn('Vera', `guess number ${i}`)).status, 401);
  const closed = await signIn('Vera', 'vera gets one from branko');
  assert.equal(closed.status, 429);
  assert.match(closed.body.error, /Too many wrong passwords for this name\. Try again in 15 minutes/);
  const notes = (await h.state()).notifications.filter((n) => /Sign-in for Vera is closed/.test(n.title));
  assert.equal(notes.length, 1);
  assert.equal(notes[0]!.kind, 'security');
  // Her invitation's credential is not touched by it, and neither is anyone else's sign-in.
  assert.equal((await door('GET', '/api/me', { token: invited.Vera })).status, 200);
  assert.equal((await signIn('Branko', GOOD)).status, 200);
  // A new password from an owner opens the name again.
  await h.api('POST', `/guests/${ids.Vera}/password`, { password: 'vera starts over now' });
  assert.equal((await signIn('Vera', 'vera starts over now')).status, 200);
});

test('signing a member out everywhere takes the password away with everything else they came in with; a new link takes nothing', async () => {
  // Whoever held Vera's credential could have given her account a password of their own (a first one needs no proof)…
  assert.equal((await door('POST', '/api/me/password', { token: invited.Vera, body: { current: 'vera starts over now', password: 'set by whoever held it' } })).status, 200);
  const held = (await signIn('Vera', 'set by whoever held it')).body.token as string;
  assert.equal((await door('GET', '/api/me', { token: held })).status, 200);
  // A new link (for another computer of hers) leaves every way in as it was…
  const again = await h.api<any>('POST', `/guests/${ids.Vera}/reissue`, {});
  assert.equal((await door('GET', '/api/me', { token: held })).status, 200);
  assert.equal((await door('GET', '/api/me', { token: invited.Vera })).status, 200);
  // …so when the owner signs her out everywhere, that way in is closed as well.
  await h.api('POST', `/guests/${ids.Vera}/sign-out`, {});
  assert.equal((await door('GET', '/api/me', { token: held })).status, 401);
  assert.equal((await door('GET', '/api/me', { token: invited.Vera })).status, 401);
  assert.equal((await signIn('Vera', 'set by whoever held it')).status, 401);
  assert.equal(((await h.api<any>('GET', '/sharing')).guests as Array<{ name: string; hasPassword: boolean }>).find((g) => g.name === 'Vera')!.hasPassword, false);
  const after = await h.api<any>('POST', `/guests/${ids.Vera}/reissue`, {});
  invited.Vera = after.invite ? decode(after.invite).t : invited.Vera;
});

test('an address that keeps guessing names is turned away; another address is not', async () => {
  for (let i = 0; i < 20; i++) assert.equal((await signIn(`somebody ${i}`, 'whatever it is', '203.0.113.9')).status, 401);
  const away = await signIn('Branko', GOOD, '203.0.113.9');
  assert.equal(away.status, 429);
  assert.match(away.body.error, /Too many attempts from here/);
  assert.equal((await signIn('Branko', GOOD, '203.0.113.10')).status, 200);
});

test('passwords outlive a restart, are stored only as hashes, and go with the member', async () => {
  const before = (await signIn('Branko', GOOD)).body.token as string;
  await h.restartServer();
  const port = Number(new URL(doorUrl).port);
  await h.api('POST', '/sharing', { open: true, port }).catch(() => undefined);
  assert.equal((await door('GET', '/api/me', { token: before })).status, 200, 'a session is still a session');
  assert.equal((await signIn('Branko', GOOD)).status, 200);
  // Nothing on disk holds a password as it was typed.
  const dataDir = path.join(path.dirname(h.agentHome), 'server');
  const files = fs.readdirSync(dataDir).filter((n) => fs.statSync(path.join(dataDir, n)).isFile());
  assert.ok(files.length > 0);
  for (const f of files) {
    const text = fs.readFileSync(path.join(dataDir, f)).toString('latin1');
    for (const secret of [GOOD, 'vera starts over now', 'jovan thought of a new one', 'mila sets her own', 'guess number', 'not the password']) assert.ok(!text.includes(secret), `${f} holds a password`);
  }
  // Taking the password away ends the sessions made with it; removing the member ends everything.
  const session = (await signIn('Mila', 'mila sets her own')).body.token as string;
  assert.deepEqual(await h.api('DELETE', `/guests/${ids.Mila}/password`), { ok: true, hasPassword: false });
  assert.equal((await door('GET', '/api/me', { token: session })).status, 401);
  assert.equal((await signIn('Mila', 'mila sets her own')).status, 401);
  assert.equal((await door('GET', '/api/me', { token: invited.Mila })).status, 200);
  const jovan = (await signIn('Jovan', 'jovan thought of a new one')).body.token as string;
  await h.api('DELETE', `/guests/${ids.Jovan}`);
  assert.equal((await door('GET', '/api/me', { token: jovan })).status, 401);
  assert.equal((await signIn('Jovan', 'jovan thought of a new one')).status, 401);
  const audit = await h.api<Array<{ action: string }>>('GET', '/audit?limit=500');
  for (const action of ['login.password_set', 'login.signed_in', 'login.failed', 'login.locked', 'login.password_removed']) assert.ok(audit.some((a) => a.action === action), action);
  assert.doesNotMatch(JSON.stringify(audit), new RegExp(`${GOOD}|guess number|not the password`), 'what was typed is never written to the audit log');
});
