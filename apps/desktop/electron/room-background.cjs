/**
 * Keeping this computer's room in an office online while the app is closed (docs/MY-ROOM-BACKGROUND.md; the owner,
 * 2026-12-13: "one should not have to be in the office through Orchestrator for the room's service to keep running in
 * the background — when leaving Orchestrator, ask: do you want to keep your room online?").
 *
 * The room is the personal host (personal-host.cjs: the relay and the agent that runs this computer's employees). On
 * leaving, when the person says so, the app hands it to a process of its own — `node personal-host-cli.cjs
 * --background <file>` — that is not the app's child and outlives it. When the app comes back to an office it takes
 * the room back: it stops that process first (`stopBackground`), so there is never more than one.
 *
 * Everything here is this person's, in the app's own folder (`dir`): `room-background.json` says which process it is
 * and for which office; the office's address and the member's token travel in a file of its own, readable by this user
 * only, that the process reads and deletes at once (never on a command line, where other users could see it).
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const PIDFILE = 'room-background.json';
const LOG = 'room-background.log';
const CHOICE = 'room-choice.json';

/** What the person chose to be done with their room on leaving: 'ask' (the default), 'keep' or 'stop'. */
function roomChoice(dir) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dir, CHOICE), 'utf8')).onLeave;
    return c === 'keep' || c === 'stop' ? c : 'ask';
  } catch {
    return 'ask';
  }
}

function setRoomChoice(dir, onLeave) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, CHOICE), JSON.stringify({ onLeave }));
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** The room process running in the background, if there is one (and it is ours: its command line says so). */
function backgroundRoom(dir) {
  let info;
  try {
    info = JSON.parse(fs.readFileSync(path.join(dir, PIDFILE), 'utf8'));
  } catch {
    return null;
  }
  if (!info || !Number.isInteger(info.pid) || !alive(info.pid)) return null;
  // A pid is reused after a restart: only a process that is our room counts.
  const cmd = spawnSync('ps', ['-p', String(info.pid), '-o', 'command='], { encoding: 'utf8' }).stdout || '';
  return /personal-host-cli\.cjs/.test(cmd) && /--background/.test(cmd) ? info : null;
}

/**
 * Hand the room to a process of its own. `opts`: what personal-host-cli.cjs reads (address, token, fingerprint,
 * agentEntry, allowedRoots); `node`: the Node.js to run it with; `env`: its environment (PATH with tmux and claude).
 */
function startBackground({ dir, node, cli, opts, env }) {
  fs.mkdirSync(dir, { recursive: true });
  stopBackground(dir);
  const file = path.join(dir, `room-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(opts), { mode: 0o600 });
  const log = fs.openSync(path.join(dir, LOG), 'a', 0o600);
  const child = spawn(node, [cli, '--background', file], { detached: true, stdio: ['ignore', log, log], env });
  child.unref();
  fs.closeSync(log);
  fs.writeFileSync(path.join(dir, PIDFILE), JSON.stringify({ pid: child.pid, address: opts.address, since: new Date().toISOString() }));
  return child.pid;
}

/** Stop the room running in the background (the app takes it back, or the person took it offline). Waits up to 4 s. */
function stopBackground(dir) {
  const info = backgroundRoom(dir);
  try {
    fs.unlinkSync(path.join(dir, PIDFILE));
  } catch {
    /* none */
  }
  if (!info) return false;
  try {
    process.kill(info.pid, 'SIGTERM');
  } catch {
    return false;
  }
  const until = Date.now() + 4000;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  while (alive(info.pid) && Date.now() < until) Atomics.wait(nap, 0, 0, 100);
  return true;
}

module.exports = { roomChoice, setRoomChoice, backgroundRoom, startBackground, stopBackground };
