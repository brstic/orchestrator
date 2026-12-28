/**
 * One agent to a data folder (docs/ARCHITECTURE.md, "One agent to a folder"). Two agents with one identity put each
 * other out of the office, and the second took the socket on which the first one's sessions report.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { HostAgent } from '../src/agent.ts';
import { defaultConfig, paths, saveConfig } from '../src/config.ts';

// (The office's own WebSocket server, which comes with its web framework.)
const server = createRequire(path.join(import.meta.dirname, '../../server/package.json'));
const { WebSocketServer } = createRequire(server.resolve('@fastify/websocket'))('ws');

const CLI = path.join(import.meta.dirname, '../src/cli.ts');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => boolean, ms = 15000) => {
  for (const end = Date.now() + ms; !ok(); await sleep(30)) if (Date.now() > end) throw new Error(`waited for: ${what}`);
};

/** An office that lets every agent in, and replaces the older connection of a machine as the real one does. */
async function office(onHello?: (ws: any) => void) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(wss, 'listening');
  const seen = { hellos: 0, closed: 0, current: null as any };
  wss.on('connection', (ws: any) => {
    ws.on('close', () => seen.closed++);
    ws.on('message', (raw: unknown) => {
      if (JSON.parse(String(raw)).t !== 'hello') return;
      seen.hellos++;
      seen.current?.close(4004, 'replaced by a newer connection');
      seen.current = ws;
      ws.send(JSON.stringify({ t: 'welcome', hostId: 'h1', serverTime: new Date().toISOString(), name: 'test' }));
      onHello?.(ws);
    });
  });
  return { seen, url: `http://127.0.0.1:${(wss.address() as net.AddressInfo).port}`, close: () => (wss.clients.forEach((c: any) => c.terminate()), wss.close()) };
}

const homes: string[] = [];
const children: ChildProcess[] = [];
after(() => {
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
  for (const h of homes) fs.rmSync(h, { recursive: true, force: true });
});
function folder(serverUrl: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-one-'));
  homes.push(home);
  const cfg = { ...defaultConfig(), serverUrl, hostId: 'h1', credential: 'x', name: 'test', allowedRoots: [home], tmuxSocketName: `orch-one-${process.pid}`, claudeBin: '/bin/false', codexBin: '/bin/false', linkGraceSeconds: 1 };
  saveConfig(cfg, home);
  return { home, cfg, p: paths(home) };
}
/** The agent as it really runs: a process of its own. */
function connect(home: string, ...more: string[]) {
  const child = spawn(process.execPath, ['--no-warnings', CLI, 'connect', ...more], { env: { ...process.env, ORCH_AGENT_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const run = { child, err: '', out: '', code: null as number | null };
  child.stderr.on('data', (d) => (run.err += d));
  child.stdout.on('data', (d) => (run.out += d));
  child.on('exit', (code) => (run.code = code));
  return run;
}
const up = (p: ReturnType<typeof paths>, pid: number) => () => fs.existsSync(p.pid) && fs.readFileSync(p.pid, 'utf8') === String(pid);

test('a second agent on the same folder leaves with a clear sentence; the first keeps its socket, pid file, settings and connection', async () => {
  const o = await office();
  const { home, p } = folder(o.url);
  const first = connect(home);
  await until('the first is up', up(p, first.child.pid!));
  await until('and in the office', () => o.seen.hellos === 1);
  const socket = fs.statSync(p.socket);
  const config = fs.readFileSync(p.config, 'utf8');

  const second = connect(home, '--quiet', '--server', 'http://127.0.0.1:9');
  await until('the second has left', () => second.code !== null, 30000);
  assert.equal(second.code, 3);
  assert.match(second.err.trim().split('\n').pop()!, new RegExp(`Another host agent \\(process ${first.child.pid}\\) is already running for `));

  assert.equal(first.code, null);
  const now = fs.statSync(p.socket);
  assert.deepEqual([now.ino, now.ctimeMs], [socket.ino, socket.ctimeMs], 'the same socket, untouched');
  assert.equal(fs.readFileSync(p.pid, 'utf8'), String(first.child.pid));
  assert.equal(fs.readFileSync(p.config, 'utf8'), config, 'nor is the address changed under it');
  assert.deepEqual([o.seen.hellos, o.seen.closed], [1, 0], 'the first was never put out of the office');

  first.child.kill('SIGTERM');
  await until('the first has left', () => first.code !== null);
  assert.deepEqual([fs.existsSync(p.socket), fs.existsSync(p.pid)], [false, false], 'and puts its own things away');
  o.close();
});

test('a socket and a pid file left by a crash do not keep an agent from starting, whoever has that pid now', async () => {
  const o = await office();
  const { home, p } = folder(o.url);
  const crashed = connect(home);
  await until('it is up', up(p, crashed.child.pid!));
  crashed.child.kill('SIGKILL');
  await once(crashed.child, 'exit');
  assert.ok(fs.existsSync(p.socket) && fs.existsSync(p.pid), 'both are left behind');
  fs.writeFileSync(p.pid, String(process.pid));

  const next = connect(home);
  await until('the next one is up', up(p, next.child.pid!));
  assert.deepEqual(fs.readdirSync(home).filter((f) => f.startsWith('agent.sock')), ['agent.sock']);
  next.child.kill('SIGTERM');
  await once(next.child, 'exit');
  o.close();
});

test('two that start at the same moment over a leftover socket: one stays', async () => {
  const o = await office();
  const { home, p } = folder(o.url);
  const crashed = connect(home);
  await until('it is up', up(p, crashed.child.pid!));
  crashed.child.kill('SIGKILL');
  await once(crashed.child, 'exit');
  const two = [connect(home), connect(home)];
  await until('one has left', () => two.some((x) => x.code !== null), 40000);
  const stays = two.find((x) => x.code === null);
  assert.ok(stays, 'not both');
  assert.equal(two.find((x) => x !== stays)!.code, 3);
  await until('the other is up', up(p, stays.child.pid!));
  stays.child.kill('SIGTERM');
  await once(stays.child, 'exit');
  o.close();
});

test('a restart: the new agent waits for the one that is just leaving, and takes over', async () => {
  const o = await office();
  const { home, p } = folder(o.url);
  const old = connect(home);
  await until('the old one is up', up(p, old.child.pid!));
  const next = connect(home);
  await sleep(1500);
  assert.equal(next.code, null, 'it waits');
  old.child.kill('SIGTERM');
  await until('the new one is up', up(p, next.child.pid!));
  assert.ok(old.code === 0 && next.code === null);
  await until('and in the office', () => o.seen.hellos === 2);
  await sleep(500);
  assert.ok(fs.existsSync(p.socket), 'the old one took only its own socket with it');
  next.child.kill('SIGTERM');
  await once(next.child, 'exit');
  o.close();
});

test('an agent whose place in the office was taken by another does not come straight back, and says why', async () => {
  const o = await office((ws) => setTimeout(() => ws.close(4004, 'replaced by a newer connection'), 100));
  const { home, cfg } = folder(o.url);
  const said: string[] = [];
  const agent = new HostAgent(cfg, home, (level, msg) => said.push(`${level} ${msg}`));
  await agent.start();
  await sleep(4000);
  assert.equal(o.seen.hellos, 1, 'once, not in a loop');
  assert.match(said.join('\n'), /error .*another agent.*same identity.*1 minute/is);
  await agent.stop();
  o.close();
});

test('any other lost connection is still tried again at once', async () => {
  const o = await office((ws) => setTimeout(() => ws.close(1012, 'restart'), 50));
  const { home, cfg } = folder(o.url);
  const agent = new HostAgent(cfg, home, () => undefined);
  await agent.start();
  await until('it came back', () => o.seen.hellos >= 3, 6000);
  await agent.stop();
  o.close();
});
