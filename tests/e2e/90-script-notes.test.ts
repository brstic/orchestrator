/**
 * A script writes one line on its ticket (docs/SCRIPT-NOTES.md): the key is made on the office's machine with
 * office-admin.mjs, kept in a file only its user can read, and opens nothing but that one ticket's conversation.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { createHarness, type Harness } from './harness.ts';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const run = promisify(execFile);
let h: Harness;
let ticket: { id: string; key: string };
let other: { id: string; key: string };
let key = '';
let file = '';

const office = (...args: string[]) => run('node', [path.resolve('scripts/office-admin.mjs'), ...args], { env: { ...process.env, ORCH_SERVER_HOME: path.join(h.tmp, 'server'), ORCH_PORT: new URL(h.url).port } });
const call = (method: string, p: string, auth: string | null, body?: string, type = 'text/plain', base = h.url) =>
  fetch(`${base}${p}`, { method, headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...(body === undefined ? {} : { 'content-type': type }) }, body }).then(async (r) => ({ status: r.status, body: (await r.json().catch(() => null)) as any }));
const comments = async (id: string) => ((await h.api<any>('GET', `/tasks/${id}`)).comments ?? []) as any[];

before(async () => {
  h = await createHarness();
  const repo = h.makeRepo('ops');
  const project = await h.project('Ops', repo, { policy: { autoAssign: false } });
  await h.employee('Bo', 'backend', { projectId: project.id, workingDir: repo });
  const make = (title: string) => h.api<any>('POST', '/tasks', { title, description: 'x', projectId: project.id });
  [ticket, other] = [await make('Watch the sites'), await make('Something else')];
});
after(async () => {
  await h.cleanup();
});

test('the key is made on the office\'s machine, into a file only its user can read, and is never printed', async () => {
  const { stdout } = await office('note-key', 'Site', 'check', '--ticket', ticket.key, '--tell', 'Bo', '--every', '3');
  file = path.join(h.tmp, 'server', 'note-keys', 'site-check.key');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  key = fs.readFileSync(file, 'utf8').trim();
  assert.match(key, /^orch_note_/);
  assert.ok(!stdout.includes(key));
  // A second one under the name is refused and the first file stays; one the office refuses leaves no file.
  await assert.rejects(office('note-key', 'Site check', '--ticket', ticket.key), /is there already/);
  await assert.rejects(office('note-key', 'Lost', '--ticket', 'T-999'), /no ticket/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['site-check.key']);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), key);
});

test('it writes on its ticket, as text or as JSON; whatever else the request names is not looked at', async () => {
  assert.deepEqual(await call('POST', '/api/notes', key, 'shop.example answers 503'), { status: 200, body: { ok: true } });
  assert.deepEqual(await call('POST', '/api/notes', key, JSON.stringify({ text: 'second', task: other.key, taskId: other.id }), 'application/json'), { status: 200, body: { ok: true } });
  assert.deepEqual((await comments(ticket.id)).map((c) => [c.from.kind, c.from.name, c.body]), [['script', 'Site check', 'shop.example answers 503'], ['script', 'Site check', 'second']]);
  assert.deepEqual(await comments(other.id), []);
});

test('it opens nothing else, and nothing else opens it', async () => {
  for (const [method, p] of [['GET', '/api/state'], ['GET', '/api/notes/keys'], ['GET', '/api/notes'], ['GET', `/api/tasks/${ticket.id}`], ['POST', `/api/tasks/${other.id}/comments`], ['DELETE', '/api/notes/keys/x'], ['POST', '/system/notify'], ['GET', '/system/whois?session=x']] as const) {
    const r = await call(method, p, key, method === 'POST' ? '{"text":"x"}' : undefined, 'application/json');
    assert.ok([401, 404].includes(r.status), `${method} ${p} → ${r.status}`);
    assert.deepEqual(Object.keys(r.body ?? {}).filter((k) => !['error', 'message', 'statusCode'].includes(k)), [], `${method} ${p} says nothing of the office`);
  }
  for (const no of [null, 'orch_note_wrong', h.token]) assert.equal((await call('POST', '/api/notes', no, 'x')).status, 401);
  assert.equal((await call('POST', `/api/notes?token=${key}`, null, 'x')).status, 401, 'not in an address');
});

test('through the door the address does not exist, and no key can be made', async () => {
  const port = await new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
  await h.api('POST', '/sharing', { open: true, port });
  const n = (await comments(ticket.id)).length;
  assert.equal((await call('POST', '/api/notes', key, 'from outside', 'text/plain', `https://127.0.0.1:${port}`)).status, 404);
  assert.ok((await call('POST', '/api/notes/keys', h.token, '{}', 'application/json', `https://127.0.0.1:${port}`)).status >= 401);
  assert.equal((await comments(ticket.id)).length, n);
  await h.api('POST', '/sharing', { open: false });
});

test('revoked: the key is refused at once and its file is gone', async () => {
  assert.match((await office('note-keys')).stdout, new RegExp(`Site check → ${ticket.key}, tells Bo, expected every 3 h, last heard from 20`));
  // By the spelling of its file too: it is the key that is revoked, not only the file taken away.
  assert.match((await office('note-revoke', 'site-check')).stdout, /The key of "Site check" is revoked, and its file is removed/);
  assert.equal((await call('POST', '/api/notes', key, 'x')).status, 401);
  assert.ok(!fs.existsSync(file));
  // Only a file left behind: that is all that is said to be removed.
  fs.writeFileSync(file, 'x', { mode: 0o600 });
  assert.match((await office('note-revoke', 'Site check')).stdout, /^No key called "Site check" is in use; the file it left is removed\./);
  assert.match((await office('note-keys')).stdout, /No script may write/);
});
