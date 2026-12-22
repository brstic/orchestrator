/**
 * The office as a chat (docs/CHAT-VIEW.md): `/chat` is the office's own page, served at its own address and through the
 * door, so the page opens as the chat; like the office itself it is not for a phone.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startServer, type RunningServer } from '../../apps/server/src/server.ts';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
process.removeAllListeners('warning');

let server: RunningServer;
let tmp = '';
let doorUrl = '';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-chat-'));
  const ui = path.join(tmp, 'ui');
  fs.mkdirSync(ui, { recursive: true });
  fs.writeFileSync(path.join(ui, 'index.html'), '<!doctype html><html><head><title>office</title></head><body><div id="root"></div></body></html>');
  server = await startServer({ dataDir: path.join(tmp, 'server'), host: '127.0.0.1', port: 0, quiet: true, uiDir: ui });
  const port = await freePort();
  const opened = await fetch(`${server.url}/api/sharing`, { method: 'POST', headers: { authorization: `Bearer ${server.ownerToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ open: true, port }) });
  assert.equal(opened.status, 200);
  doorUrl = `https://127.0.0.1:${port}`;
});
after(async () => {
  await server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('/chat is the office’s page, at its own address and through the door; its files are found from there', async () => {
  for (const base of [server.url, doorUrl]) {
    for (const p of ['/chat', '/chat/']) {
      const r = await fetch(`${base}${p}`);
      const html = await r.text();
      assert.equal(r.status, 200, `${base}${p}`);
      assert.match(r.headers.get('content-type') ?? '', /text\/html/);
      assert.match(html, /<head><base href="\/">/, 'the built files are found from the root, not from /chat/');
      assert.match(html, /id="root"/);
    }
  }
});

test('a phone gets the same page: what it is shown there is the page’s to decide', async () => {
  const r = await fetch(`${server.url}/chat`, { headers: { 'user-agent': PHONE } });
  assert.match(await r.text(), /id="root"/);
  assert.equal(r.status, 200);
});
