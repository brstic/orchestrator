/**
 * A phone is let in as any browser is (docs/PHONE.md): the office's page, the door, an invitation, the API and the live
 * link answer it by the same rules — a token, a role — and none of them because it is a phone.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, type Harness } from './harness.ts';

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let h: Harness;
const get = (route: string, ua: string, extra: Record<string, string> = {}, method = 'GET', body?: unknown) =>
  fetch(`${h.url}${route}`, { method, headers: { 'user-agent': ua, ...(body ? { 'content-type': 'application/json' } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });

before(async () => {
  h = await createHarness();
});
after(async () => {
  await h?.cleanup();
});

test('what a phone asks for is answered exactly as a computer is', async () => {
  const auth = { authorization: `Bearer ${h.token}` };
  const asks: Array<[string, string, Record<string, string>?, unknown?]> = [
    ['GET', '/healthz'],
    ['GET', '/api/me', auth],
    ['GET', '/api/me'],
    ['GET', '/api/me', { authorization: 'Bearer orch_guest_nobody' }],
    ['GET', '/office.webmanifest'],
    ['GET', '/join/ABCD-EFGH-JKLM'],
    ['POST', '/join', {}, { code: 'ABCD-EFGH-JKLM' }],
    ['POST', '/login', {}, { username: 'Nobody', password: 'not a password here' }],
    ['POST', '/mcp', {}, { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
  ];
  for (const [method, route, extra, body] of asks) {
    const [phone, desk] = [await get(route, PHONE, extra, method, body), await get(route, DESKTOP, extra, method, body)];
    assert.equal(phone.status, desk.status, `${method} ${route}`);
    assert.equal(await phone.text(), await desk.text(), `${method} ${route}`);
  }
  assert.equal((await get('/api/me', PHONE)).status, 401, 'without a token it is nobody');
});

test('the live link opens for a phone with a token, and not without one', async () => {
  const link = (token: string) =>
    new Promise<string>((resolve) => {
      const ws = new WebSocket(`${h.url.replace(/^http/, 'ws')}/ws/client`, { headers: { 'user-agent': PHONE }, protocols: ['orch.v1', `orch.token.${token}`] } as any);
      ws.addEventListener('message', () => (resolve('in'), ws.close()));
      ws.addEventListener('close', (ev) => resolve(`closed ${ev.code}`));
      ws.addEventListener('error', () => undefined);
    });
  assert.equal(await link(h.token), 'in');
  assert.equal(await link('orch_guest_nobody'), 'closed 4003');
});

test('installed on a Home Screen it is an app of its own, under the office’s name', async () => {
  const r = await get('/office.webmanifest', PHONE);
  assert.match(r.headers.get('content-type') ?? '', /manifest\+json/);
  const m = (await r.json()) as any;
  assert.deepEqual([m.display, m.start_url, m.scope], ['standalone', '/', '/']);
  assert.ok(m.name && m.short_name.length <= 12 && m.icons.some((i: any) => i.sizes === '512x512'));
});
