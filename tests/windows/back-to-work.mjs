#!/usr/bin/env node
/**
 * A Windows computer goes down in the middle of its employees' tasks and comes back (docs/BACK-TO-WORK.md).
 *
 * Real: the desktop app on Windows, its "Start with Windows" switch and the entry Windows keeps for it, the office with
 * its door, the room's host, its agent, tmux. Stand-ins: WSL (wsl-stand-in.cs hands each command to a Linux shell on the
 * machine this runs on), Claude Code (the scripted worker), and signing in to Windows (the command Windows keeps in its
 * list is started from the signed-in desktop; the computer itself is not restarted).
 *
 *   node tests/windows/back-to-work.mjs --win <ssh name> --dir 'C:\folder\of\its\own' --repo 'C:\clone' [--shots <dir>]
 * The clone on Windows stands at the same commit, with its packages installed and the built agent in place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { arg, bench } from './bench.mjs';

const REPO = arg('repo');
if (!arg('win') || !arg('dir') || !REPO) throw new Error('--win, --dir and --repo are needed');
const exe = `${REPO}\\apps\\desktop\\node_modules\\electron\\dist\\electron.exe`;
const { RUN, sleep, check, until, ps, home, asked, api, state, invite, online, untunnel, linuxDown, onDesktop, appPids, killApp, picture, page, command: start, debugPort, say, session, hire, finish } = await bench({ win: arg('win'), dir: arg('dir'), exe, run: `"${exe}" "${REPO}\\apps\\desktop"`, shots: arg('shots'), env: ['set ORCH_NO_CLOSE_CONFIRM=1'] });
try {
  // ── The first time: Mila joins, and turns the switch on ──
  onDesktop(start);
  const connect = await until('the start screen', () => page(/connect\.html/));
  console.log(`  joining: ${JSON.stringify(await connect(`window.orchConnect.join(${JSON.stringify(invite)}).then((r) => r, (e) => String(e))`))}`);
  const mila = await until('her computer in the office', async () => (await state()).hosts.find((h) => h.memberId && h.status === 'online'), 90_000);
  check('the computer came in, its room in the stand-in for WSL', true, mila.name);
  const inOffice = await until('the office page', () => page(/^https:/));
  const get = 'window.orchestrator.myHost.startWithWindows()';
  check('"Start with Windows" is off by default', (await inOffice(get))?.on === false && !ps(`(Get-ItemProperty '${RUN.replace('HKCU', 'HKCU:')}').PSObject.Properties | Where-Object { $_.Value -like '*--at-login*' } | ForEach-Object { $_.Name }`));
  const on = await inOffice('window.orchestrator.myHost.setStartWithWindows(true)');
  check('switched on: it says so, and which office opens', on?.on === true && !!on.office, JSON.stringify(on));
  const entry = () => ps(`(Get-ItemProperty '${RUN.replace('HKCU', 'HKCU:')}').PSObject.Properties | Where-Object { $_.Value -like '*--at-login*' } | ForEach-Object { $_.Value }`);
  const command = entry();
  check('Windows has it in its list', command.includes('--at-login') && command.includes(exe), command);

  // ── Two in the middle of a task, one idle, one asking ──
  fs.mkdirSync(path.join(home, 'work'), { recursive: true });
  fs.writeFileSync(path.join(home, 'work/wait.sh'), 'until [ -e ../go ]; do sleep 1; done\n');
  const busy = [await hire(mila.id, 'Nina', 'write a.txt draft; bash sh ../wait.sh; say waited'), await hire(mila.id, 'Oleg', 'write b.txt draft; sleep 3600000')];
  const idle = await hire(mila.id, 'Idle');
  const asks = await hire(mila.id, 'Asks', 'ask Tabs or spaces?; sleep 3600000');
  const taskOf = async (e) => (await state()).tasks.find((t) => t.assigneeId === e.id);
  await until('everybody at it', async () => {
    const s = await state();
    const up = (e) => s.sessions.some((x) => x.employeeId === e.id && x.status === 'running');
    return [...busy, idle, asks].every(up) && busy.every((e) => s.tasks.some((t) => t.assigneeId === e.id && t.status === 'IN_PROGRESS' && t.delivery.status === 'confirmed')) && s.questions.some((q) => q.employeeId === asks.id && q.status === 'open');
  });
  check('two in the middle of a task, one idle, one waiting for an answer', true);
  await sleep(5000);
  const settled = async () => Object.fromEntries(await Promise.all([...busy, idle, asks].map(async (e) => [e.name, await session(e)])));
  const goneOn = async (since) => {
    const s = await state();
    return busy.every((e) => {
      const x = s.sessions.find((y) => y.employeeId === e.id && y.status === 'running');
      return x && x.lastEventAt && Date.parse(x.lastEventAt) > since && s.messages.some((m) => m.toEmployeeId === e.id && Date.parse(m.createdAt) > since && /Go on with|Continue T-/.test(m.body) && ['confirmed', 'delivered'].includes(m.delivery?.status));
    });
  };

  // ── 1. Only the app is restarted: the sessions stay up in tmux; Nina's turn ends while nothing listens ──
  let since = Date.now();
  const had = await settled();
  killApp();
  await until('the office sees it gone', async () => (await state()).hosts.find((h) => h.id === mila.id)?.status === 'offline', 90_000);
  fs.writeFileSync(path.join(home, 'work/go'), '');
  await sleep(5000);
  onDesktop(command);
  await until('her computer is back', async () => (await state()).hosts.find((h) => h.id === mila.id)?.status === 'online', 120_000);
  const back = Date.now();
  const told = async (e, from) => (await state()).messages.find((m) => m.toEmployeeId === e.id && Date.parse(m.createdAt) > from && /Go on with|Continue T-/.test(m.body) && ['confirmed', 'delivered'].includes(m.delivery?.status));
  await until('Nina told to go on', () => told(busy[0], since), 300_000);
  const now1 = await settled();
  check('only the app restarted: the sessions are the same ones', [...busy, idle, asks].every((e) => now1[e.name].id === had[e.name].id && now1[e.name].status === 'running'));
  check('whose turn ended while the app was closed is told to go on', true, `${Math.round((Date.now() - back) / 1000)} s after the computer was back`);
  check('who is still at it is left at it', now1.Oleg.inTurn === true && !(await told(busy[1], since)));
  check('nothing is said to the idle one and the one waiting', !(await told(idle, since)) && !(await told(asks, since)));

  // ── 2. The computer goes down and comes back; the network and "WSL" a little later than the app ──
  since = Date.now();
  untunnel();
  killApp();
  linuxDown();
  await until('the office sees it gone', async () => (await state()).hosts.find((h) => h.id === mila.id)?.status === 'offline', 90_000);
  check('the computer is down: the app, the room and every session', appPids().length === 0);
  onDesktop(command);
  const signedIn = Date.now();
  await sleep(20_000);
  online();
  await until('both go on', () => goneOn(since), 240_000);
  check('after "signing in" both go on with their task, without a click', true, `${Math.round((Date.now() - signedIn) / 1000)} s after the sign-in, the network having come after 20 s`);
  await sleep(15_000);
  const after = await settled();
  check('the same conversations went on', busy.every((e) => after[e.name].status === 'running'));
  check('the idle one was not woken', after.Idle.status !== 'running', after.Idle.status);
  check('the one waiting for an answer was not woken', after.Asks.status !== 'running', after.Asks.status);
  check('their tasks are still in progress', (await Promise.all(busy.map(taskOf))).every((t) => t.status === 'IN_PROGRESS'));
  picture('after-the-restart');
  const q = (await state()).questions.find((x) => x.employeeId === asks.id && x.status === 'open');
  await api('POST', `/questions/${q.id}/answer`, { answer: 'Spaces' });
  await until('the answer wakes them', async () => (await session(asks)).status === 'running', 90_000);
  check('the answer brings the one who waited back', true);

  // ── 3. Opened a second time by hand: still one app ──
  const before = appPids().length;
  onDesktop(command.replace(' --at-login', ''));
  await sleep(8000);
  check('opened again by hand: the app that is there comes to the front, no second one', appPids().length <= before + 1 && (await state()).hosts.find((h) => h.id === mila.id).status === 'online', `${before} → ${appPids().length} processes`);

  // ── 4. The switch off again ──
  // (Its windows are reached only when it is started with a port for that.)
  killApp();
  onDesktop(`${command} --remote-debugging-port=${debugPort}`);
  const again = await until('the office page', () => page(/^https:/));
  const off = await again('window.orchestrator.myHost.setStartWithWindows(false)');
  check('switched off: Windows starts nothing any more', off?.on === false && entry() === '', JSON.stringify(off));
  killApp();
} catch (e) {
  check('went through', false, e.message);
  console.log(`  what the app says: ${JSON.stringify(await say().catch((x) => String(x)))}`);
  console.log(`  asked of the stand-in: ${asked.join(' | ')}`);
} finally {
  await finish();
}
