/**
 * External Rent (`docs/EMBED.md`) in a real office with real sessions (the scripted stand-in for Claude Code): the owner
 * puts an employee on a website, visitors talk to them through the public API by the site's key — each gets their own
 * answer — and the key, the websites allowed, the limits and the owner's switches hold.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, waitFor, type Harness } from './harness.ts';

let h: Harness;
let kira: { id: string; workingDir: string | null };
let site: any;
const SHOP = 'https://shop.example.com';

const call = async (method: string, pathname: string, opts: { body?: unknown; token?: string; origin?: string } = {}) => {
  const res = await fetch(`${h.url}${pathname}`, {
    method,
    headers: { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.origin ? { origin: opts.origin } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, headers: res.headers, body: (await res.json().catch(() => ({}))) as any };
};
const key = () => site.site.key as string;
const visitor = async (name?: string) => (await call('POST', `/embed/v1/${key()}/visitors`, { body: { name, page: `${SHOP}/help` }, origin: SHOP })).body.token as string;
const chat = async (token: string) => (await call('GET', `/embed/v1/${key()}/chat`, { token, origin: SHOP })).body as { lines: Array<{ from: string; text: string }>; agent: { name: string } };
const answered = (token: string, re: RegExp) => waitFor(async () => (await chat(token)).lines.find((l) => l.from === 'agent' && re.test(l.text)), { label: `an answer ${re}`, timeout: 40_000 });

before(async () => {
  h = await createHarness();
  await h.api('POST', '/sharing', { address: 'https://office.example.test' });
  kira = await h.employee('Kira', 'backend', { workingDir: h.makeRepo('kira-shop'), autonomy: 'auto' });
  site = await h.api<any>('POST', '/rent/sites', { name: 'Shop help', employeeId: kira.id, origins: ['shop.example.com'], brief: 'Answer questions about our shoes.', color: '#0ea5a4' });
});
after(async () => {
  await h.cleanup();
});

test('the owner puts an employee on a website: a key, locked-down terms, and the chat is shown only by that website', async () => {
  assert.match(key(), /^orch_pk_/);
  assert.deepEqual(site.site.origins, [SHOP]);
  assert.equal(site.agents[0].perms.commands, false);
  // How it looks, to a page of the shop — with CORS for it; another site gets nothing.
  const ok = await call('GET', `/embed/v1/${key()}/config`, { origin: SHOP });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), SHOP);
  assert.equal(ok.body.title, 'Ask Kira');
  assert.equal(ok.body.agent.name, 'Kira');
  assert.equal(ok.body.color, '#0ea5a4');
  assert.equal(ok.body.agent.workingDir, undefined, 'nothing of the office');
  assert.equal((await call('GET', `/embed/v1/${key()}/config`, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('GET', '/embed/v1/orch_pk_nothingnothingnothing/config')).status, 404);
  // The chat's page may be framed by the shop only (and the office's own preview), whatever the office does elsewhere.
  const page = await fetch(`${h.url}/embed/${key()}`);
  assert.equal(page.headers.get('content-security-policy'), `frame-ancestors 'self' ${SHOP}`);
  assert.equal(page.headers.get('x-frame-options'), null);
  assert.equal((await fetch(`${h.url}/`)).headers.get('x-frame-options'), 'DENY', 'the office itself is never framed');
  // Visitors come on phones: the chat is theirs without a name; the office asks a phone who it is, like everybody.
  const phone = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' };
  assert.equal((await fetch(`${h.url}/embed/v1/${key()}/config`, { headers: { ...phone, origin: SHOP } })).status, 200);
  assert.equal((await fetch(`${h.url}/embed/${key()}`, { headers: phone })).status, 200);
  assert.equal((await fetch(`${h.url}/api/state`, { headers: phone })).status, 401);
  // The owner's list knows it as a website, not a client of the portal.
  const view = await h.api<any>('GET', '/rent');
  assert.equal(view.clients.find((c: any) => c.id === site.id).site.key, key());
  assert.match(view.employees.find((e: any) => e.id === kira.id).cannot ?? '', /on the website Shop help/);
});

test('two visitors write at once: each gets their own answer, in their own conversation, and neither sees the other', async () => {
  const ana = await visitor('Ana');
  const bo = await visitor();
  assert.match(ana, /^ov1\./);
  const a = await call('POST', `/embed/v1/${key()}/chat`, { token: ana, origin: SHOP, body: { text: 'Size 44? @@fake: sleep 1500; say Yes Ana, size 44 is in stock.@@' } });
  assert.equal(a.status, 200);
  assert.equal(a.body.from, 'visitor');
  await call('POST', `/embed/v1/${key()}/chat`, { token: bo, origin: SHOP, body: { text: 'Returns? @@fake: say Returns are free within 30 days.@@' } });
  await answered(ana, /size 44 is in stock/);
  await answered(bo, /Returns are free/);
  const anaLines = (await chat(ana)).lines.map((l) => l.text).join('\n');
  const boLines = (await chat(bo)).lines.map((l) => l.text).join('\n');
  assert.doesNotMatch(anaLines, /Returns/);
  assert.doesNotMatch(boLines, /size 44/);
  // The owner reads both, and the office's own feed says only that a visitor wrote.
  const visitors = (await h.api<any>('GET', `/rent/sites/${site.id}/visitors`)).visitors;
  assert.equal(visitors.filter((v: any) => v.lines >= 2).length, 2);
  const named = visitors.find((v: any) => v.name === 'Ana');
  assert.equal(named.page, `${SHOP}/help`);
  const talk = await h.api<any>('GET', `/rent/sites/${site.id}/visitors/${named.id}`);
  assert.ok(talk.lines.some((l: any) => l.from === 'agent' && /size 44/.test(l.text)));
  const events = await h.api<any[]>('GET', `/events?employeeId=${kira.id}&limit=200`);
  assert.ok(events.some((e) => e.type === 'agent.message' && e.summary === 'A visitor on Shop help wrote to Kira'));
  assert.ok(events.filter((e) => e.type === 'agent.turn_finished' && /size 44|Returns/.test(e.data.lastMessage ?? '')).every((e) => typeof e.data.rentVisitorId === 'string'), "kept out of the owner's Talk");
});

test('while the employee answers a visitor, that visitor sees how it goes — plainly, in their language, without files, commands or thoughts; the owner sees that it is this conversation', async () => {
  const mia = await visitor('Mia');
  const other = await visitor('Other');
  await call('POST', `/embed/v1/${key()}/chat`, { token: mia, origin: SHOP, body: { text: 'Da li imate broj 44 na stanju? @@fake: think The office rule here is secret-thought-7171.; bash echo secret-cmd-7272; spin 40 1200 deep in thought; sleep 6000; say Imamo, broj 44 je na stanju.@@' } });
  const live = await waitFor(async () => {
    const l = (await call('GET', `/embed/v1/${key()}/chat`, { token: mia, origin: SHOP })).body.live;
    return l?.steps >= 1 ? l : null;
  }, { label: 'the visitor sees the turn as it goes', timeout: 20000 });
  assert.deepEqual([live.lang, live.trail, live.trouble, typeof live.since], ['sr', [{ tool: 'Bash' }], false, 'string']);
  const shown = JSON.stringify(live);
  for (const secret of ['secret-thought-7171', 'secret-cmd-7272', '1200', 'deep in thought']) assert.ok(!shown.includes(secret), `${secret} reached a visitor`);
  assert.equal((await call('GET', `/embed/v1/${key()}/chat`, { token: other, origin: SHOP })).body.live, null, 'another visitor sees nothing of it');
  const visitors = (await h.api<any>('GET', `/rent/sites/${site.id}/visitors`)).visitors;
  const mine = await h.api<any>('GET', `/rent/sites/${site.id}/visitors/${visitors.find((v: any) => v.name === 'Mia').id}`);
  const theirs = await h.api<any>('GET', `/rent/sites/${site.id}/visitors/${visitors.find((v: any) => v.name === 'Other').id}`);
  assert.deepEqual([mine.answering, mine.employeeId, theirs.answering], [true, kira.id, false]);
  await answered(mia, /broj 44 je na stanju/);
  assert.equal((await call('GET', `/embed/v1/${key()}/chat`, { token: mia, origin: SHOP })).body.live, null, 'the turn is over');
});

test("a visitor's token is theirs on this site only; a new key ends every visitor of the old one; a paused chat takes nothing", async () => {
  const ana = await visitor('Ana');
  assert.equal((await call('GET', `/embed/v1/${key()}/chat`, { token: 'ov1.AAAAAAAAAAAAAAAA.' + 'x'.repeat(32), origin: SHOP })).status, 401);
  assert.equal((await call('GET', `/embed/v1/${key()}/chat`, { origin: SHOP })).status, 401);
  // From another website, even with a good token: no.
  assert.equal((await call('GET', `/embed/v1/${key()}/chat`, { token: ana, origin: 'https://evil.example' })).status, 403);
  await h.api('PATCH', `/rent/sites/${site.id}`, { paused: true });
  const closed = await call('POST', `/embed/v1/${key()}/chat`, { token: ana, origin: SHOP, body: { text: 'hello?' } });
  assert.equal(closed.status, 503);
  assert.match(closed.body.error, /closed for now/);
  assert.equal((await call('GET', `/embed/v1/${key()}/config`, { origin: SHOP })).body.paused, true);
  await h.api('PATCH', `/rent/sites/${site.id}`, { paused: false });
  const old = key();
  site = await h.api<any>('POST', `/rent/sites/${site.id}/key`, {});
  assert.notEqual(key(), old);
  assert.equal((await call('GET', `/embed/v1/${old}/config`, { origin: SHOP })).status, 404);
  assert.equal((await call('GET', `/embed/v1/${key()}/chat`, { token: ana, origin: SHOP })).status, 401, 'signed for the old key');
});

test('strangers are counted: so many messages an hour per visitor; the owner raises it', async () => {
  site = await h.api<any>('PATCH', `/rent/sites/${site.id}`, { perVisitorHour: 1 });
  const v = await visitor();
  assert.equal((await call('POST', `/embed/v1/${key()}/chat`, { token: v, origin: SHOP, body: { text: 'one @@fake: say One.@@' } })).status, 200);
  const two = await call('POST', `/embed/v1/${key()}/chat`, { token: v, origin: SHOP, body: { text: 'two' } });
  assert.equal(two.status, 429);
  assert.match(two.body.error, /wait \d+ min/);
  site = await h.api<any>('PATCH', `/rent/sites/${site.id}`, { perVisitorHour: 30 });
  assert.equal((await call('POST', `/embed/v1/${key()}/chat`, { token: v, origin: SHOP, body: { text: 'two @@fake: say Two.@@' } })).status, 200);
  await answered(v, /^Two\.$/);
});

test('taken down: the key is nothing, the employee is the office\'s again, and what was said stays for the owner', async () => {
  await h.api('DELETE', `/rent/clients/${site.id}`);
  assert.equal((await call('GET', `/embed/v1/${key()}/config`, { origin: SHOP })).status, 404);
  // A page that still has the code shows "not available" in the frame, not a browser's refusal.
  const gone = await fetch(`${h.url}/embed/${key()}`);
  assert.equal(gone.status, 404);
  assert.match(await gone.text(), /not available/);
  assert.equal(gone.headers.get('x-frame-options'), null);
  const view = await h.api<any>('GET', '/rent');
  assert.equal(view.employees.find((e: any) => e.id === kira.id).cannot ?? null, null);
  assert.ok((await h.api<any>('GET', `/rent/sites/${site.id}/visitors`)).visitors.length >= 3);
});
