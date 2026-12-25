import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HostAgent } from '../src/agent.ts';
import { defaultConfig } from '../src/config.ts';

/**
 * Seen on the live office: a turn ended while the connection was already dead and the machine did not know it yet. The
 * end of the turn was sent into that connection, nobody answered within its five seconds, and it was thrown away: the
 * office took the employee for working for hours, and gave them nothing.
 */
test('the end of a turn that the office never answered is kept and sent again', async () => {
  const home = fs.mkdtempSync(path.join('/tmp', 'orch-agent-'));
  const cfg = { ...defaultConfig(), serverUrl: 'http://127.0.0.1:9', hostId: 'h1', credential: 'x', name: 'test', allowedRoots: [home], tmuxSocketName: `orch-end-${process.pid}`, linkGraceSeconds: 30 };
  const agent = new HostAgent(cfg, home, () => undefined);
  const inner = agent as unknown as { connected: boolean; send: (m: any) => boolean; outbox: Array<{ id: string; payload: any }>; tracked: Map<string, any>; p: { socket: string }; saveState: () => void; scheduleUsage: () => void; report: () => unknown };
  await agent.start();
  try {
    const sent: any[] = [];
    inner.connected = true;
    inner.send = (m) => { sent.push(m); return true; }; // taken by the socket, and never answered
    inner.scheduleUsage = () => undefined;
    inner.saveState = () => undefined;
    inner.report = () => ({});
    inner.tracked.set('s1', { sessionId: 's1', hookToken: 'tok', mode: 'codex_managed', origin: 'managed', hookLaunch: 'l1', launchId: 'l1', hooksSeen: true, codexThreadId: 't1', hookEvents: ['Stop'], cwd: home, paneId: '%1' });
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request({ socketPath: inner.p.socket, path: '/hook', method: 'POST', headers: { 'content-type': 'application/json', 'x-orch-token': 'tok', 'x-orch-session': 's1', 'x-orch-launch': 'l1' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode!)); });
      req.on('error', reject);
      req.end(JSON.stringify({ hook_event_name: 'Stop', session_id: 't1', cwd: home }));
    });
    assert.equal(status, 200, 'the worker is let go');
    const asked = sent.find((m) => m.t === 'hook.request');
    assert.ok(asked, 'the office was asked');
    assert.deepEqual(inner.outbox.map((e) => [e.id, e.payload.hook_event_name]), [[asked.event.id, 'Stop']], 'and the event waits for it, under the same name');
  } finally {
    inner.connected = false;
    inner.tracked.clear();
    await agent.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
