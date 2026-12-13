/**
 * This computer's host in an office, run as a process of its own: `node personal-host-cli.cjs`.
 *
 * The desktop app on Windows cannot host sessions itself (no tmux), so it starts this inside WSL2 and talks to it
 * over the process's own pipes (wsl-host.cjs):
 *
 *   stdin   one line of JSON: { address, token, fingerprint, agentEntry, allowedRoots }
 *           — the member's token arrives here, never on a command line. When stdin closes, the host stops.
 *   stdout  one line of JSON for every change of state: { state, reason, hostId }
 *
 * Everything else is personal-host.cjs as it runs on macOS and Linux: the relay, the enrolment and the agent.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { startPersonalHost } = require('./personal-host.cjs');

/** The app does not know this side's home folder: it writes `~` and paths relative to it. */
const fromHome = (p) => (p === '~' ? os.homedir() : path.resolve(os.homedir(), String(p)));

const say = (state) => process.stdout.write(`${JSON.stringify(state)}\n`);
let host = null;

/**
 * `--background <file>`: the room kept online after the app closed (room-background.cjs). What to join is in that file
 * (this user's only); it is read and deleted at once, and nothing listens to stdin — the process lives until it is told
 * to stop (SIGTERM, from the app when it takes the room back).
 */
const bg = process.argv.indexOf('--background');
const lines = bg > 0 ? null : readline.createInterface({ input: process.stdin });
if (bg > 0) {
  const file = process.argv[bg + 1];
  let line = '';
  try {
    line = fs.readFileSync(file, 'utf8');
  } catch {
    /* gone: said below */
  }
  try {
    fs.unlinkSync(file);
  } catch {
    /* already */
  }
  const stamp = (state) => process.stdout.write(`${new Date().toISOString()} ${JSON.stringify(state)}\n`);
  begin(line, stamp);
} else lines.once('line', (line) => begin(line, say));

function begin(line, report) {
  let opts;
  try {
    opts = JSON.parse(line);
  } catch {
    report({ state: 'unavailable', reason: 'The desktop app did not say which office to join.', hostId: null });
    return process.exit(1);
  }
  // The automated tests' knobs (a tmux server, a worker and folders of their own) are set on the app's side; pass them on.
  for (const [k, v] of Object.entries(opts.env || {})) if (/^ORCH_[A-Z_]+$/.test(k) && typeof v === 'string') process.env[k] = v;
  host = startPersonalHost({
    address: opts.address,
    token: opts.token,
    fingerprint: opts.fingerprint,
    node: process.execPath,
    agentEntry: fromHome(opts.agentEntry),
    PATH: process.env.PATH,
    allowedRoots: Array.isArray(opts.allowedRoots) ? opts.allowedRoots.map(fromHome) : undefined,
    onState: report,
  });
}

/** The app closed the office (or went away): stop the agent and the relay. The tmux sessions stay. */
const leave = () => {
  if (host) host.stop();
  setTimeout(() => process.exit(0), 400);
};
if (lines) lines.on('close', leave);
process.on('SIGTERM', leave);
process.on('SIGHUP', leave);
process.on('SIGINT', leave);
