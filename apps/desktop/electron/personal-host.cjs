/**
 * This computer's place in an office someone else hosts.
 *
 * While a member (a colleague or an owner) has an office open, the app runs a host agent here:
 * the same agent a shared machine runs, enrolled as this member's own computer. Claude Code
 * sessions started through it run on this computer, in this person's folders, and sit in their
 * room in the office. Closing the office stops the agent; the tmux sessions stay and are picked
 * up again next time.
 *
 * The office's door has a certificate made on the host's machine, which neither the agent nor
 * Claude Code's MCP client would trust. So both talk to a relay on this computer's loopback
 * instead; the relay connects to the office and accepts the certificate the invitation named (or
 * one publicly trusted for the office's domain). It forwards two things and nothing else: the agent's WebSocket and the worker endpoint.
 */
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const tls = require('node:tls');

/** A server name for TLS: not sent when the office is addressed by IP (an IP is not a valid one). */
const sni = (hostname) => (net.isIP(hostname) ? {} : { servername: hostname });

const FORWARD_HTTP = /^\/(mcp|healthz)$/;
const FORWARD_UPGRADE = /^\/ws\/agent$/;

/**
 * Is this the office? Yes when its certificate is exactly the one the invitation names (an office reached by address,
 * with a certificate made on its own machine), or one the system trusts for that name (an office behind a domain,
 * where the certificate is renewed every few months and cannot be pinned).
 */
const trusted = (socket, fingerprint) => socket.getPeerCertificate().fingerprint256 === fingerprint || socket.authorized === true;

/** A TLS connection to the office that exists only if its certificate is the pinned one or a publicly trusted one. */
function connectPinned(office, fingerprint) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: office.hostname, port: Number(office.port) || 443, ...sni(office.hostname), rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] });
    socket.setTimeout(10000, () => socket.destroy(new Error('the office did not answer')));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      if (!trusted(socket, fingerprint)) return socket.destroy(new Error('the certificate at that address is not the one from the invitation'));
      socket.setTimeout(0);
      socket.removeListener('error', reject);
      resolve(socket);
    });
  });
}

/**
 * How long an answer from the office's tools is waited for, once the office is reached. Some of them wait for a person:
 * `ask_boss`, a comment that asks and waits, waiting for a colleague — up to four minutes each, and Claude Code itself
 * gives them ten (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`, registry.ts). It was 60 seconds: every such question asked on a
 * member's computer failed after a minute, and the employee asked it again. Fifteen minutes, as the office's door
 * behind a domain waits too.
 */
const MCP_WAIT_MS = 15 * 60_000;
/** How long reaching the office may take before it is said that it did not answer. */
const CONNECT_WAIT_MS = 15_000;

/**
 * An HTTPS request to the office that is sent only once the certificate has been checked against the pinned one.
 * `send(req)` writes the body and ends the request. `waitMs`: how long its answer is waited for once it is sent.
 */
function requestPinned(office, fingerprint, options, send, onResponse, onError, waitMs = 60_000) {
  const req = https.request({ host: office.hostname, port: Number(office.port) || 443, ...sni(office.hostname), rejectUnauthorized: false, agent: false, timeout: CONNECT_WAIT_MS, ...options });
  req.on('socket', (socket) =>
    socket.once('secureConnect', () => {
      if (!trusted(socket, fingerprint)) return req.destroy(new Error('the certificate at that address is not the one from the invitation'));
      req.setTimeout(waitMs);
      send(req);
    }),
  );
  req.on('timeout', () => req.destroy(new Error('the office did not answer')));
  req.on('response', onResponse);
  req.on('error', onError);
}

const head = (first, headers) => `${[first, ...Object.entries(headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => `${k}: ${x}`) : v === undefined ? [] : [`${k}: ${v}`]))].join('\r\n')}\r\n\r\n`;

/**
 * The relay: plain HTTP on this computer only, pinned TLS to the office. Resolves to { port, close }.
 *
 * `preferredPort`: the port it had the last time. A session that is still running was started with that address for
 * the office's tools, and Claude Code keeps it for as long as the session lives — so the relay comes back on the same
 * port whenever it can, and those sessions reach the office again. Taken by something else: any free port.
 */
function startRelay(address, fingerprint, preferredPort = 0) {
  const office = new URL(address);
  const sockets = new Set();
  const pipeTo = async (client, firstLine, headers, body) => {
    let upstream;
    try {
      upstream = await connectPinned(office, fingerprint);
    } catch (e) {
      client.end(`HTTP/1.1 502 Bad Gateway\r\ncontent-type: application/json\r\nconnection: close\r\n\r\n${JSON.stringify({ error: `this computer could not reach the office: ${e.message}` })}`);
      return;
    }
    sockets.add(upstream);
    const end = () => {
      client.destroy();
      upstream.destroy();
      sockets.delete(upstream);
    };
    upstream.on('error', end);
    client.on('error', end);
    upstream.on('close', end);
    client.on('close', end);
    upstream.write(head(firstLine, { ...headers, host: office.host }));
    if (body && body.length) upstream.write(body);
    client.pipe(upstream);
    upstream.pipe(client);
  };
  const server = http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    if (!FORWARD_HTTP.test(pathname)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      return void res.end(JSON.stringify({ error: 'not forwarded' }));
    }
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () =>
      requestPinned(
        office,
        fingerprint,
        { method: req.method, path: req.url, headers: { ...req.headers, host: office.host, connection: 'close' } },
        (up) => up.end(Buffer.concat(chunks)),
        (up) => {
          res.writeHead(up.statusCode || 502, up.headers);
          up.pipe(res);
        },
        (e) => {
          if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: `this computer could not reach the office: ${e.message}` }));
        },
        pathname === '/mcp' ? MCP_WAIT_MS : 60_000,
      ),
    );
  });
  server.on('upgrade', (req, socket, first) => {
    const pathname = (req.url || '/').split('?')[0];
    if (!FORWARD_UPGRADE.test(pathname)) return void socket.destroy();
    void pipeTo(socket, `${req.method} ${req.url} HTTP/1.1`, req.headers, first);
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  return new Promise((resolve, reject) => {
    const listen = (port) => {
      const failed = (e) => (port && (e.code === 'EADDRINUSE' || e.code === 'EACCES') ? listen(0) : reject(e));
      server.once('error', failed);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', failed);
        resolve({
          port: server.address().port,
          close: () => {
            for (const s of sockets) s.destroy();
            server.close();
          },
        });
      });
    };
    listen(Number.isInteger(preferredPort) && preferredPort > 1023 && preferredPort < 65536 ? preferredPort : 0);
  });
}

/** One request to the office's API through a pinned connection (the token is sent only after the certificate is checked). */
function askOffice(address, fingerprint, token, method, route, body) {
  const payload = body ? JSON.stringify(body) : '';
  return new Promise((resolve, reject) =>
    requestPinned(
      new URL(address),
      fingerprint,
      { method, path: `/api${route}`, timeout: 15000, headers: { accept: 'application/json', ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) } },
      (req) => {
        req.setHeader('authorization', `Bearer ${token}`);
        req.end(payload);
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (text += d));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode, body: json });
        });
      },
      reject,
    ),
  );
}

/** Where this computer keeps what it needs for one office (keyed by the office's certificate, so two offices never mix). */
const homeFor = (fingerprint) => path.join(process.env.ORCH_OFFICES_HOME || path.join(os.homedir(), '.orchestrator', 'offices'), crypto.createHash('sha256').update(fingerprint).digest('hex').slice(0, 16), 'agent');

/**
 * Start this computer's host in an office. `onState` is told { state, reason, hostId } as things change:
 *   starting → online          the room is there
 *   unavailable                this computer cannot host sessions (says why); the office still works
 *   stopped
 */
function startPersonalHost(opts) {
  // Windows has no tmux: there the same host runs inside WSL2, started and watched from here (wsl-host.cjs).
  if (process.platform === 'win32') return require('./wsl-host.cjs').startPersonalHostInWsl(opts);
  const { address, token, fingerprint, node, agentEntry, PATH, onState, allowedRoots } = opts;
  let stopped = false;
  let relay = null;
  let child = null;
  let state = { state: 'starting', reason: null, hostId: null };
  const set = (next) => {
    state = { ...state, ...next };
    try {
      onState(state);
    } catch {
      /* the window is gone */
    }
  };
  const env = { ...process.env, PATH };
  const home = homeFor(fingerprint);
  const config = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    } catch {
      return null;
    }
  };

  /** The port the relay had last time on this computer for this office (see startRelay): remembered, else the one the agent last connected through. */
  const lastRelayPort = () => {
    try {
      return Number(fs.readFileSync(path.join(home, 'relay-port'), 'utf8').trim()) || 0;
    } catch {
      try {
        return Number(new URL((config() || {}).serverUrl).port) || 0;
      } catch {
        return 0;
      }
    }
  };

  const enroll = async (server) => {
    const res = await askOffice(address, fingerprint, token, 'POST', '/me/host', {});
    if (res.status !== 200 || !res.body || !res.body.token) throw new Error((res.body && res.body.error) || `the office refused (${res.status})`);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    // Not spawnSync: the relay the login goes through lives in this very process and must keep answering.
    await new Promise((resolve, reject) => {
      let out = '';
      // (The enrollment token goes in the environment, not on the command line, where other users of this computer could read it.)
      const login = spawn(node, ['--disable-warning=ExperimentalWarning', agentEntry, 'login', '--server', server], { env: { ...env, ORCH_AGENT_HOME: home, ORCH_ENROLLMENT_TOKEN: res.body.token }, cwd: os.homedir(), stdio: ['ignore', 'pipe', 'pipe'] });
      login.stdout.on('data', (d) => (out += d));
      login.stderr.on('data', (d) => (out += d));
      login.on('error', reject);
      login.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`this computer could not be enrolled: ${out.trim().split('\n').pop()}`))));
    });
  };

  /** For the automated tests only: a tmux server and a worker binary of their own, so a test never touches a person's sessions. */
  const applyTestKnobs = () => {
    if (!process.env.ORCH_TMUX_SOCKET && !process.env.ORCH_CLAUDE_BIN && !process.env.ORCH_ALLOW_ROOT) return;
    const cfg = config();
    if (!cfg) return;
    if (process.env.ORCH_TMUX_SOCKET) cfg.tmuxSocketName = process.env.ORCH_TMUX_SOCKET;
    if (process.env.ORCH_CLAUDE_BIN) cfg.claudeBin = process.env.ORCH_CLAUDE_BIN;
    if (process.env.ORCH_ALLOW_ROOT) cfg.allowedRoots = [process.env.ORCH_ALLOW_ROOT];
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  };

  /**
   * The folders sessions on this computer may work in, when the caller names them (under WSL: the Linux home and
   * the person's Windows folders). Written on every start, so a change takes effect the next time the office opens.
   */
  const applyRoots = () => {
    if (!Array.isArray(allowedRoots) || !allowedRoots.length) return;
    const cfg = config();
    if (!cfg) return;
    const roots = allowedRoots.filter((r) => typeof r === 'string' && path.isAbsolute(r) && fs.existsSync(r));
    if (!roots.length || JSON.stringify(cfg.allowedRoots) === JSON.stringify(roots)) return;
    cfg.allowedRoots = roots;
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  };

  const run = (server, retried) => {
    if (stopped) return;
    applyRoots();
    applyTestKnobs();
    const started = Date.now();
    let err = '';
    child = spawn(node, ['--disable-warning=ExperimentalWarning', agentEntry, 'connect', '--server', server, '--quiet'], { env: { ...env, ORCH_AGENT_HOME: home }, cwd: os.homedir(), stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    // The agent has no "connected" line to wait for; the office itself shows the host online. Give it a moment, then say so.
    const up = setTimeout(() => !stopped && child && set({ state: 'online', reason: null, hostId: (config() || {}).hostId || null }), 1500);
    child.on('exit', async (code) => {
      clearTimeout(up);
      child = null;
      if (stopped) return;
      // Exit code 2: the office does not know this computer any more (revoked, or a new office database). Enroll again, once.
      if (code === 2 && !retried && Date.now() - started < 20000) {
        try {
          fs.rmSync(path.join(home, 'config.json'), { force: true });
          await enroll(server);
          return run(server, true);
        } catch (e) {
          return set({ state: 'unavailable', reason: e.message });
        }
      }
      // Exit code 3: another agent already runs for this folder (another copy of the app, most likely). It said so.
      if (code === 3) return set({ state: 'unavailable', reason: (err.trim().split('\n').pop() || 'Another host agent is already running on this computer.').replace(/^error: /, '') });
      set({ state: 'unavailable', reason: `The host agent on this computer stopped (${code}). ${err.trim().split('\n').pop() || ''}`.trim() });
    });
  };

  (async () => {
    try {
      if (!node) throw new Error('Sessions on this computer need Node.js 22.18 or newer.');
      if (spawnSync('tmux', ['-V'], { env, stdio: 'ignore' }).status !== 0) throw new Error('Sessions on this computer need tmux (macOS: brew install tmux; Linux: your package manager).');
      relay = await startRelay(address, fingerprint, lastRelayPort());
      if (stopped) return relay.close();
      try {
        fs.mkdirSync(home, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(home, 'relay-port'), String(relay.port), { mode: 0o600 });
      } catch {
        /* not remembered: the next start takes any free port */
      }
      const server = `http://127.0.0.1:${relay.port}`;
      if (!(config() || {}).credential) await enroll(server);
      if (stopped) return;
      run(server, false);
    } catch (e) {
      set({ state: 'unavailable', reason: e.message });
    }
  })();

  return {
    state: () => state,
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (child) child.kill('SIGTERM');
      if (relay) relay.close();
      set({ state: 'stopped', reason: null });
    },
  };
}

/**
 * On a Mac, the folders employees may work in: the person's home and their own disks under /Volumes — never the alias
 * of the startup disk there (it is the whole machine). The owner, 2026-11-30: a folder on an external disk was refused
 * ("outside this host's allowed roots"). A disk connected later counts from the next start of the app.
 */
function macRoots(volumes = '/Volumes', home = require('node:os').homedir()) {
  const out = [home];
  let names = [];
  try {
    names = fs.readdirSync(volumes);
  } catch {
    return out;
  }
  for (const name of names) {
    // (macOS's own volumes: recovery, preboot, updates, and those it names by an id.)
    if (name.startsWith('.') || /^(Recovery|Preboot|VM|Update|xarts|iSCPreboot|Hardware)$/i.test(name) || /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(name)) continue;
    const p = path.join(volumes, name);
    try {
      if (fs.realpathSync(p) === '/' || !fs.statSync(p).isDirectory()) continue;
    } catch {
      continue;
    }
    out.push(p);
  }
  return out;
}

module.exports = { startPersonalHost, startRelay, askOffice, homeFor, macRoots, MCP_WAIT_MS };
