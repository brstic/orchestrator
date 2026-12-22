#!/usr/bin/env node
/**
 * Closes every session the office started on this machine, lets the tmux server they lived in end by itself, and
 * starts the people who are needed again, one at a time. For the one case that needs it: tmux itself was updated, and
 * the running server keeps the old program until its last session is gone (docs/OPERATIONS.md, "tmux").
 *
 *   node scripts/renew-sessions.mjs                      only says who would be closed and started, and what is in the way
 *   node scripts/renew-sessions.mjs --go --first "A,B"   does it; A and B are started first, then whoever has a task in progress
 *
 * It must not run inside one of the sessions it closes: `systemd-run --user --collect --unit=office-renew …`.
 * Every step is written to --record before the next one. Run again with the same --record after it was cut off, it goes
 * on from there, and starts nobody who already has a session. It never kills the tmux server or a process.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { busyWith } from './renew-sessions-busy.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const home = path.join(os.homedir(), '.orchestrator-office');
const GO = process.argv.includes('--go');
const URL_ = arg('url', 'http://127.0.0.1:4600');
const TOKEN = fs.readFileSync(arg('token-file', path.join(home, 'server', 'owner-token')), 'utf8').trim();
const HOST = arg('host-id', null) ?? JSON.parse(fs.readFileSync(path.join(home, 'agent', 'config.json'), 'utf8')).hostId;
const SOCKET = arg('tmux-socket', null);
const FIRST = arg('first', '').split(',').map((x) => x.trim()).filter(Boolean);
const RECORD = path.resolve(arg('record', path.join(home, 'renew-sessions.json')));
const UP_S = Number(arg('up-seconds', 180));
const AFTER_S = Number(arg('after-seconds', 300));
/** How often it looks again at somebody who became busy while the others were being closed (every 10 s after the first five). */
const BUSY_ROUNDS = Number(arg('busy-rounds', 30));
/** How long the office may be away (a restart of its own, a gateway's 502) before this gives up. */
const RETRY_S = Number(arg('retry-seconds', 300));

const nap = (s) => new Promise((r) => setTimeout(r, s * 1000));
const say = (...words) => {
  const line = `${new Date().toISOString().slice(0, 19)}Z ${words.join(' ')}`;
  console.log(line);
  if (GO) fs.appendFileSync(`${RECORD}.log`, `${line}\n`);
};
const api = async (method, pathname, body) => {
  const res = await fetch(`${URL_}/api${pathname}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${pathname}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const tmux = (...a) => {
  try {
    return execFileSync('tmux', [...(SOCKET ? ['-L', SOCKET] : []), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
/** Which tmux server runs: its process and when it began. Empty: none. */
const tmuxServer = () => tmux('display-message', '-p', '#{pid} #{start_time}');

async function look() {
  let st;
  for (const until = Date.now() + RETRY_S * 1000; ; ) {
    try {
      st = await api('GET', '/state');
      break;
    } catch (e) {
      if (Date.now() >= until) throw e;
      say(`the office does not answer (${e.message}): asked again`);
      await nap(2);
    }
  }
  const here = st.sessions
    .filter((s) => s.hostId === HOST && s.origin === 'managed' && (s.status === 'running' || s.status === 'starting'))
    .map((s) => ({ session: s, employee: st.employees.find((e) => e.id === s.employeeId) }))
    .filter((x) => x.employee);
  const work = (id) => st.tasks.filter((t) => t.assigneeId === id && t.status === 'IN_PROGRESS').map((t) => t.key);
  return { st, here, work };
}

/** What a person is in the middle of that must finish first; null when nothing. */
function inTheWay(session) {
  const pane = Number(tmux('display-message', '-p', '-t', `=${session.tmuxSession}:`, '#{pane_pid}'));
  const said = [session.activityDetail ?? '', ...(session.background ?? []).map((b) => JSON.stringify(b))];
  return busyWith(pane ? execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) : '', pane, said);
}

let rec = null;
const save = () => {
  fs.writeFileSync(`${RECORD}.new`, JSON.stringify(rec, null, 1), { mode: 0o600 });
  fs.renameSync(`${RECORD}.new`, RECORD);
};
const row = (x, work) => ({ id: x.employee.id, name: x.employee.name, work: work(x.employee.id), activity: x.session.activity, inTurn: !!x.session.inTurn, state: 'to close', tries: 0, message: null });
const describe = (p) => `${p.name}: ${p.activity}${p.inTurn ? ', in the middle of a turn' : ''}${p.work.length ? `, ${p.work.join(', ')}` : ''}`;

async function begin() {
  const { st, here, work } = await look();
  const people = here.map((x) => row(x, work));
  say(`tmux server: ${tmuxServer() || 'none'}. Sessions to close: ${people.length}`);
  for (const p of people) say(`  ${describe(p)}`);
  const missing = FIRST.filter((n) => !people.some((p) => p.name === n));
  if (missing.length) throw new Error(`--first names somebody without a session: ${missing.join(', ')}`);
  const names = new Set(here.map((x) => x.session.tmuxSession));
  const strangers = tmux('list-sessions', '-F', '#{session_name}').split('\n').filter((n) => n && !names.has(n));
  const busy = here.map((x) => [x.employee.name, inTheWay(x.session)]).filter(([, why]) => why);
  for (const [name, why] of busy) say(`  in the way: ${name} (${why})`);
  if (strangers.length) say(`  in the way: sessions the office did not start, the tmux server would not end: ${strangers.join(', ')}`);
  const without = st.employees.filter((e) => e.hostId === HOST && !e.archived && !people.some((p) => p.id === e.id)).map((e) => e.name);
  if (!GO) return say('Nothing was touched (no --go).');
  if (busy.length || strangers.length) throw new Error('nothing was closed: the above has to finish first');
  rec = { phase: 'closing', startedAt: new Date().toISOString(), oldServer: tmuxServer(), without, people };
  save();
}

async function close() {
  for (let round = 0; ; round++) {
    const { here, work } = await look();
    for (const x of here) {
      let p = rec.people.find((q) => q.id === x.employee.id);
      // (Somebody the office started while the others were being closed.)
      if (!p) rec.people.push((p = row(x, work)));
      const why = inTheWay(x.session);
      if (why && round < BUSY_ROUNDS) {
        say(`waiting for ${p.name}: ${why}`);
        continue;
      }
      if (why) {
        // Never cut off, and the others do not stay closed for it: they are started again, and the end says so.
        say(`${p.name} is still busy (${why}) and stays as they are`);
        p.state = 'never closed';
        save();
        continue;
      }
      // (Written down first: whatever ends this before the answer comes, they are named as perhaps closed.)
      p.state = 'not known';
      save();
      try {
        await api('POST', `/employees/${p.id}/stop`);
        say(`closed ${p.name}`);
        p.state = 'closed';
      } catch (e) {
        say(`could not close ${p.name}: ${e.message}`);
        p.state = round < BUSY_ROUNDS ? 'not known' : 'never closed';
      }
      save();
    }
    if (tmuxServer() !== rec.oldServer || rec.people.some((p) => p.state === 'never closed')) break;
    if (round >= 40) {
      // The people come first: they are started again on the old server, and the end says so.
      say(`the old tmux server is still there with: ${tmux('list-sessions', '-F', '#{session_name}').replace(/\n/g, ', ')}`);
      break;
    }
    await nap(round < 5 ? 1 : 10);
  }
  // (A stop whose answer was lost may have worked: what counts is who has a session.)
  const { here } = await look();
  for (const p of rec.people) if (p.state === 'to close' || p.state === 'not known') p.state = here.some((x) => x.employee.id === p.id) ? 'never closed' : 'closed';
  say(`tmux server now: ${tmuxServer() || 'none'}`);
  rec.phase = 'starting';
  save();
}

const wakeText = (p) =>
  `This is the office's restart script, not a person. Your session was closed and opened again because tmux was updated.` +
  (p.work.length ? ` You had ${p.work.join(', ')} in progress${p.inTurn ? ' and were in the middle of a turn' : ''}: check whether a command was cut off halfway, then go on with it.` : ' Nothing is asked of you.');

/** Up means at work: the session runs and has taken the message that waited for it. */
async function up(p) {
  const until = Date.now() + UP_S * 1000;
  while (Date.now() < until) {
    const { st, here } = await look();
    const taken = st.messages.find((m) => m.id === p.message)?.delivery.status === 'confirmed';
    if (taken && here.some((x) => x.employee.id === p.id && x.session.status === 'running')) return true;
    await nap(2);
  }
  return false;
}

async function start(p) {
  while (p.tries < 2) {
    p.tries++;
    p.state = 'starting';
    save();
    try {
      const has = async () => (await look()).here.some((x) => x.employee.id === p.id);
      if (p.tries === 2) {
        say(`${p.name} did not come up in ${UP_S} s: closed and started once more`);
        await api('POST', `/employees/${p.id}/stop`);
        await nap(2);
      }
      if (!(await has())) await api('POST', `/employees/${p.id}/start`, { resume: true }).catch(async (e) => { if (!(await has())) throw e; });
      if (!p.message) {
        p.message = (await api('POST', `/employees/${p.id}/message`, { body: wakeText(p) })).id;
        save();
      }
      if (await up(p)) {
        p.state = 'up';
        say(`up: ${p.name}${p.tries > 1 ? ' (second start)' : ''}`);
        return save();
      }
    } catch (e) {
      say(`${p.name}: ${e.message}`);
    }
  }
  p.state = 'failed';
  say(`NOT UP after two starts: ${p.name}`);
  save();
}

async function open() {
  const rank = (p) => (FIRST.includes(p.name) ? FIRST.indexOf(p.name) : p.work.length ? FIRST.length : Infinity);
  for (const p of [...rec.people].sort((a, b) => rank(a) - rank(b))) {
    if (['up', 'failed', 'never closed'].includes(p.state)) continue;
    // (Somebody the office opened meanwhile by itself, for a message, is not closed.)
    if (rank(p) === Infinity) p.state = (await look()).here.some((x) => x.employee.id === p.id) ? 'up' : 'left closed';
    // (Cut off while this one was being started: the same start is looked at again, not counted as a new one.)
    else {
      if (p.state === 'starting') p.tries = Math.max(0, p.tries - 1);
      await start(p);
    }
  }
  rec.phase = 'done';
  save();
}

async function report() {
  const names = (state) => rec.people.filter((p) => p.state === state).map((p) => p.name).join(', ') || 'nobody';
  const now = tmuxServer();
  say(`tmux server: ${now || 'none'} (before: ${rec.oldServer || 'none'})${now === rec.oldServer ? ' THE OLD ONE STILL RUNS' : ''}`);
  say(`up: ${names('up')}`);
  say(`failed twice: ${names('failed')}`);
  say(`never closed: ${names('never closed')}`);
  say(`not started, had a session: ${names('left closed')}`);
  say(`had no session before: ${rec.without.join(', ') || 'nobody'}`);
  if (AFTER_S) await nap(AFTER_S);
  const { here } = await look();
  say(`${AFTER_S} s later:`);
  for (const x of here) say(`  ${x.employee.name}: ${x.session.status}, ${x.session.activity}`);
  const gone = rec.people.filter((p) => p.state === 'up' && !here.some((x) => x.employee.id === p.id)).map((p) => p.name);
  say(`up before and gone now: ${gone.join(', ') || 'nobody'}`);
}

/** Whatever ends this early: nobody stays closed without being named, and how to go on is said. */
function stopped(why) {
  say(`stopped: ${why}`);
  if (rec && rec.phase !== 'done') {
    const names = (is) => rec.people.filter(is).map((p) => p.name).join(', ');
    say(`CLOSED RIGHT NOW: ${names((p) => !['to close', 'not known', 'never closed', 'up'].includes(p.state)) || 'nobody'}`);
    const unsure = names((p) => p.state === 'not known');
    if (unsure) say(`perhaps closed (the office did not confirm it): ${unsure}`);
    const words = [process.execPath, path.resolve(process.argv[1]), ...process.argv.slice(2)].map((w) => (/^[\w./:=,@-]+$/.test(w) ? w : `'${w.replaceAll("'", "'\\''")}'`));
    say(`go on with: systemd-run --user --collect --unit=office-renew ${words.join(' ')}`);
  }
  process.exitCode = 1;
}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => (stopped(signal), process.exit(1)));

try {
  if (GO && fs.existsSync(RECORD)) rec = JSON.parse(fs.readFileSync(RECORD, 'utf8'));
  if (rec?.phase === 'done') throw new Error(`${RECORD} is of a finished run; move it away to begin a new one`);
  if (rec) say(`going on from "${rec.phase}" (${RECORD})`);
  else await begin();
  if (rec?.phase === 'closing') await close();
  if (rec?.phase === 'starting') await open();
  if (rec) await report();
} catch (e) {
  stopped(e.message);
}
