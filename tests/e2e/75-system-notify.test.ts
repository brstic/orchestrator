/**
 * A service on the office's machine tells an employee something (docs/SYSTEM-NOTIFY.md): a watchdog that killed a
 * process choking the server wakes the employee whose process it was — with a lasting token of its own, from this
 * machine only, never through the door.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { createHarness, waitFor, type Harness } from './harness.ts';
import { SystemInbox } from '../../apps/server/src/system-inbox.ts';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
let h: Harness;
let bo: { id: string };
let token = '';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
const call = (base: string, method: string, p: string, body?: unknown, auth: string | null = token) =>
  fetch(`${base}${p}`, { method, headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, body: (await r.json().catch(() => null)) as any }));

before(async () => {
  h = await createHarness({ timings: { sleepTickMs: 200, sleepIdleMs: 2000 } });
  const repo = h.makeRepo('ops');
  const project = await h.project('Ops', repo);
  bo = await h.employee('Bo', 'backend', { projectId: project.id, workingDir: repo, autonomy: 'auto' });
  token = SystemInbox.makeToken(path.join(h.tmp, 'server'), 'srv-watchdog').token;
});
after(async () => {
  await h.cleanup();
});

test('with its token, from this machine, a service wakes a sleeping employee with a message from it — once per dedupe_key', async () => {
  await h.api('POST', `/employees/${bo.id}/start`, {});
  const up = await waitFor(async () => ((await h.session(bo.id))?.status === 'running' ? h.session(bo.id) : null), { label: 'Bo at work', timeout: 20_000 });
  await waitFor(async () => ((await h.session(bo.id))?.asleepSince ? true : null), { label: 'Bo asleep', timeout: 20_000 });

  assert.equal((await call(h.url, 'POST', '/system/notify', { to: 'Bo', text: 'x' }, null)).status, 401);
  assert.equal((await call(h.url, 'POST', '/system/notify', { to: 'Bo', text: 'x' }, h.token)).status, 401, "the owner's token is not a service's");
  const who = await call(h.url, 'GET', `/system/whois?tmux=${encodeURIComponent(up!.tmuxSession)}`);
  assert.deepEqual([who.status, who.body.employee], [200, 'Bo']);

  const r = await call(h.url, 'POST', '/system/notify', { to: 'Bo', text: 'I killed pid 4242 (find /) of yours: it choked the disk. Search in your own folder.', dedupe_key: 'kill-4242' });
  assert.deepEqual([r.status, r.body.delivered, r.body.employee], [200, true, 'Bo']);
  const again = await call(h.url, 'POST', '/system/notify', { to: 'Bo', text: 'again', dedupe_key: 'kill-4242' });
  assert.equal(again.body.duplicate, true);
  // Woken, and it reads the message as from the service.
  await waitFor(async () => ((await h.session(bo.id))?.status === 'running' ? true : null), { label: 'Bo woken', timeout: 20_000 });
  const msg = await waitFor(async () => (await h.state()).messages?.find((m: any) => m.toEmployeeId === bo.id && /killed pid 4242/.test(m.body)), { label: 'the message' });
  assert.equal(msg.from.name, 'srv-watchdog (a service on this machine)');
  await waitFor(async () => (await h.api<any[]>('GET', `/events?employeeId=${bo.id}&limit=200`)).some((e) => e.type === 'agent.message_delivered') || null, { label: 'delivered', timeout: 20_000 });
});

test('not through the door: there it does not exist', async () => {
  const port = await freePort();
  await h.api('POST', '/sharing', { open: true, port });
  const r = await call(`https://127.0.0.1:${port}`, 'POST', '/system/notify', { to: 'Bo', text: 'from outside' });
  assert.equal(r.status, 404);
  assert.equal((await call(`https://127.0.0.1:${port}`, 'GET', '/system/whois?session=x')).status, 404);
  await h.api('POST', '/sharing', { open: false });
});

test('left in the inbox folder: the office delivers it', async () => {
  const spool = path.join(h.tmp, 'server', 'system-inbox');
  fs.writeFileSync(path.join(spool, `${Date.now()}.json`), JSON.stringify({ from: 'srv-watchdog', to: 'Bo', text: 'Queued while you were away.', dedupe_key: 'q-1' }));
  await waitFor(async () => (await h.state()).messages?.some((m: any) => m.toEmployeeId === bo.id && /Queued while you were away/.test(m.body)) || null, { label: 'spooled message', timeout: 15_000 });
  assert.deepEqual(fs.readdirSync(spool), []);
});
