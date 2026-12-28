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
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (n, d) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : d);
const WIN = arg('win');
const DIR = arg('dir');
const REPO = arg('repo');
const SHOTS = arg('shots');
if (!WIN || !DIR || !REPO) throw new Error('--win, --dir and --repo are needed');
const TASK = 'OrchBackToWorkTest';
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const at = () => `${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s`;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✖'} [${at()}] ${name}${detail ? ` — ${detail}` : ''}`);
};
const until = async (what, f, ms = 120_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) {
    const r = await Promise.resolve().then(f).catch(() => null);
    if (r) return r;
  }
  throw new Error(`timed out waiting for: ${what}`);
};
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
/** PowerShell on Windows, with nothing for two shells to quote. */
const ps = (script) => {
  const r = spawnSync('ssh', ['-o', 'BatchMode=yes', WIN, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 90_000 });
  return `${r.stdout ?? ''}`.trim();
};
const put = (name, text) => {
  const f = path.join(tmp, name);
  fs.writeFileSync(f, text);
  execFileSync('scp', ['-q', f, `${WIN}:${DIR.replace(/\\/g, '/')}/${name}`]);
};

const tmp = fs.mkdtempSync('/tmp/orch-btw-');
const home = path.join(tmp, 'home');
const sock = `orch-btw-${process.pid}`;
const children = new Set();
const word = crypto.randomBytes(16).toString('hex');

/** What the test put on the Windows computer goes again: the app, the entry, the folder; and what it started here. */
function cleanUp() {
  const exe = `${REPO}\\apps\\desktop\\node_modules\\electron\\dist\\electron.exe`;
  ps(`Get-CimInstance Win32_Process -Filter "name='electron.exe'" | Where-Object { $_.ExecutablePath -eq '${exe}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; $k='${RUN.replace('HKCU', 'HKCU:')}'; (Get-ItemProperty $k).PSObject.Properties | Where-Object { $_.Value -like '*${REPO}*--at-login*' } | ForEach-Object { Remove-ItemProperty $k -Name $_.Name }; Start-Sleep 1; Remove-Item -Recurse -Force '${DIR}' -ErrorAction SilentlyContinue`);
  linuxDown();
  wsl.close();
  for (const c of children) c.kill('SIGTERM');
}

/** The Linux the stand-in reaches: runs `-e <command…>` in a home folder of the test's own. */
const inWsl = new Set();
const wsl = net.createServer((c) => {
  let head = Buffer.alloc(0);
  c.on('error', () => undefined);
  const first = (d) => {
    head = Buffer.concat([head, d]);
    const nl = head.indexOf(10);
    if (nl < 0) return;
    c.off('data', first);
    c.pause();
    const [w, ...args] = head.subarray(0, nl).toString('utf8').split('\t');
    if (w !== word || args[0] !== '-e' || !['bash', 'true'].includes(args[1])) return void c.destroy();
    const p = spawn(args[1], args.slice(2), { cwd: home, detached: true, stdio: ['pipe', 'pipe', 'ignore'], env: { HOME: home, USER: process.env.USER, LANG: 'C.UTF-8', PATH: `${path.join(home, '.local/bin')}:/usr/local/bin:/usr/bin:/bin`, ORCH_NODE: process.execPath } });
    asked.push(`${at()} ${args.join(' ')}`);
    p.on('exit', (code, sig) => asked.push(`${at()} ended ${code ?? sig}`));
    inWsl.add(p);
    p.stdin.on('error', () => undefined);
    p.on('exit', () => (inWsl.delete(p), c.end()));
    c.write('k');
    p.stdin.write(head.subarray(nl + 1));
    c.pipe(p.stdin);
    p.stdout.pipe(c);
    c.resume();
  };
  c.on('data', first);
});
/** The computer goes down: everything that ran in its Linux is gone, tmux and all. */
const linuxDown = () => {
  spawnSync('tmux', ['-L', sock, 'kill-server']);
  for (const p of inWsl) try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ }
};

process.on('SIGTERM', () => (cleanUp(), process.exit(1)));
process.on('SIGINT', () => (cleanUp(), process.exit(1)));
const asked = [];
let say = async () => 'nothing yet';
let office;
let tunnel = null;
const untunnel = () => tunnel && (tunnel.kill(), (tunnel = null));
try {
  office = spawn(process.execPath, ['--no-warnings', path.join(root, 'scripts/dev-office.ts'), '--port', String(await freePort())], { stdio: ['ignore', 'pipe', 'ignore'], cwd: root });
  children.add(office);
  const info = await new Promise((resolve, reject) => {
    readline.createInterface({ input: office.stdout }).on('line', (l) => { try { const j = JSON.parse(l); if (j.url) resolve(j); } catch { /* not the ready line */ } });
    setTimeout(() => reject(new Error('the development office did not start')), 90_000);
  });
  const url = new URL(info.url);
  const api = async (method, p, body) => {
    const r = await fetch(`${url.origin}/api${p}`, { method, headers: { authorization: `Bearer ${url.searchParams.get('token')}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    if (r.status >= 400) throw new Error(`${method} ${p}: ${JSON.stringify(j)}`);
    return j;
  };
  const state = () => api('GET', '/state');

  fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true });
  fs.copyFileSync(path.join(info.base, 'fake-claude'), path.join(home, '.local/bin/claude'));
  fs.chmodSync(path.join(home, '.local/bin/claude'), 0o755);
  // Signed in, as far as the machine can see.
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'mila@example.test', organizationName: 'Mila' }, hasCompletedOnboarding: true }));
  const wslPort = await freePort();
  await new Promise((r) => wsl.listen(wslPort, '127.0.0.1', r));
  const doorPort = await freePort();
  const debugPort = await freePort();
  await api('POST', '/sharing', { open: true, port: doorPort, address: `https://127.0.0.1:${doorPort}` });
  const { invite } = await api('POST', '/guests', { name: 'Mila', role: 'colleague' });
  /** The network of the Windows computer: the way to the office and to its Linux. */
  const online = () => {
    tunnel = spawn('ssh', ['-N', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-R', `127.0.0.1:${doorPort}:127.0.0.1:${doorPort}`, '-R', `127.0.0.1:${wslPort}:127.0.0.1:${wslPort}`, '-L', `127.0.0.1:${debugPort}:127.0.0.1:${debugPort}`, WIN], { stdio: 'ignore' });
    children.add(tunnel);
  };
  online();

  ps(`New-Item -ItemType Directory -Force '${DIR}' | Out-Null`);
  put('wsl-stand-in.cs', fs.readFileSync(path.join(root, 'tests/windows/wsl-stand-in.cs')));
  console.log(ps(`& C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe /nologo /out:'${DIR}\\wsl.exe' '${DIR}\\wsl-stand-in.cs'`));
  const exe = `${REPO}\\apps\\desktop\\node_modules\\electron\\dist\\electron.exe`;
  const env = [
    `set PATH=${DIR};%PATH%`,
    `set ORCH_TEST_WSL=${wslPort}:${word}`,
    `set ORCH_USER_DATA=${DIR}\\data`,
    'set ORCH_NO_KEYCHAIN=1',
    'set ORCH_NO_CLOSE_CONFIRM=1',
    `set ORCH_TMUX_SOCKET=${sock}`,
    `set ORCH_ALLOW_ROOT=${home}`,
  ];
  /** Start a command from the signed-in desktop, as Windows starts what is in its list. */
  const onDesktop = (command) => {
    put('start.cmd', `@echo off\r\n${env.join('\r\n')}\r\nrem (what is in the folder it starts from is found before PATH)\r\ncd /d ${DIR}\r\nstart "" ${command}\r\n`);
    ps(`schtasks /create /tn ${TASK} /tr '${DIR}\\start.cmd' /sc once /st 23:59 /it /f; schtasks /run /tn ${TASK}; Start-Sleep 2; schtasks /delete /tn ${TASK} /f`);
  };
  const appPids = () => ps(`Get-CimInstance Win32_Process -Filter "name='electron.exe'" | Where-Object { $_.ExecutablePath -eq '${exe}' } | ForEach-Object { $_.ProcessId }`).split(/\s+/).filter(Boolean);
  const killApp = () => { for (const p of appPids()) ps(`Stop-Process -Id ${p} -Force -ErrorAction SilentlyContinue`); };
  const picture = (name) => {
    if (!SHOTS) return;
    put('shot.ps1', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing\r\n$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds\r\n$i=New-Object System.Drawing.Bitmap $b.Width,$b.Height\r\n[System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size)\r\n$i.Save('${DIR}\\shot.png')\r\n`);
    ps(`schtasks /create /tn ${TASK}Shot /tr 'powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ${DIR}\\shot.ps1' /sc once /st 23:59 /it /f; schtasks /run /tn ${TASK}Shot; Start-Sleep 6; schtasks /delete /tn ${TASK}Shot /f`);
    spawnSync('scp', ['-q', `${WIN}:${DIR.replace(/\\/g, '/')}/shot.png`, path.join(SHOTS, `${name}.png`)]);
  };
  /** The app's page whose address matches, to run a line of script in. */
  const page = async (match) => {
    const t = (await (await fetch(`http://127.0.0.1:${debugPort}/json`, { signal: AbortSignal.timeout(5000) })).json()).find((x) => x.type === 'page' && match.test(x.url));
    if (!t) return null;
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
    let n = 0;
    // (A page that is replaced by the next one never answers.)
    return (expression) => new Promise((resolve) => {
      const id = ++n;
      setTimeout(() => resolve('(no answer: the page went on)'), 20_000).unref();
      const on = (ev) => { const m = JSON.parse(ev.data); if (m.id === id) (ws.removeEventListener('message', on), resolve(m.result?.result?.value)); };
      ws.addEventListener('message', on);
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
    });
  };

  say = async () => {
    const js = await page(/^https:/);
    return js ? js('JSON.stringify(window.__office?.getState().myHost ?? document.body.innerText.slice(0, 300))') : (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).map((x) => `${x.type} ${x.url}`.slice(0, 120));
  };

  // ── The first time: Mila joins, and turns the switch on ──
  onDesktop(`"${exe}" "${REPO}\\apps\\desktop" --remote-debugging-port=${debugPort}`);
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
  const project = await api('POST', '/projects', { name: 'Notes', hostId: mila.id, repoPath: null });
  const hire = async (name, script) => {
    const folder = path.join(home, 'work', name);
    fs.mkdirSync(folder, { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder });
    const e = await api('POST', '/employees', { name, roleKey: 'backend', projectId: project.id, hostId: mila.id, workingDir: folder, autonomy: 'auto' });
    if (script) await api('POST', '/tasks', { projectId: project.id, title: `${name}'s part`, assigneeId: e.id, description: `@@fake: ${script}@@`, acceptance: 'Written.' });
    else await api('POST', `/employees/${e.id}/start`, {});
    return e;
  };
  const busy = [await hire('Nina', 'write a.txt draft; bash sh ../wait.sh; say waited'), await hire('Oleg', 'write b.txt draft; sleep 3600000')];
  const idle = await hire('Idle');
  const asks = await hire('Asks', 'ask Tabs or spaces?; sleep 3600000');
  const session = async (e) => (await state()).sessions.filter((s) => s.employeeId === e.id).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0];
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
  cleanUp();
  await sleep(3000);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `${failed} failed` : 'all good');
  process.exit(failed ? 1 : 0);
}
