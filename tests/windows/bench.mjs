/**
 * What the Windows checks share (back-to-work.mjs, room-stays.mjs): an office here with its door, a member's desktop app
 * on a Windows computer reached with ssh, and a stand-in for WSL there (wsl-stand-in.cs) that hands each command to a
 * Linux shell here. Everything it puts on the Windows computer goes again with `cleanUp`.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const arg = (n, d) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : d);

export async function bench({ win: WIN, dir: DIR, exe, run, shots: SHOTS, env: more = [] }) {
const TASK = `Orch${path.win32.basename(DIR)}Test`;
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const exeName = path.win32.basename(exe);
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
  ps(`Get-CimInstance Win32_Process -Filter "name='${exeName}'" | Where-Object { $_.ExecutablePath -eq '${exe}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; $k='${RUN.replace('HKCU', 'HKCU:')}'; (Get-ItemProperty $k).PSObject.Properties | Where-Object { $_.Value -like '*${exe}*--at-login*' } | ForEach-Object { Remove-ItemProperty $k -Name $_.Name }; Start-Sleep 1; Remove-Item -Recurse -Force '${DIR}' -ErrorAction SilentlyContinue`);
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
    if (w !== word || args[0] !== '-e' || !['bash', 'true', 'sleep'].includes(args[1])) return void c.destroy();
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
let tunnel = null;
const untunnel = () => tunnel && (tunnel.kill(), (tunnel = null));
try {
  const office = spawn(process.execPath, ['--no-warnings', path.join(root, 'scripts/dev-office.ts'), '--port', String(await freePort())], { stdio: ['ignore', 'pipe', 'ignore'], cwd: root });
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
  const env = [
    `set PATH=${DIR};%PATH%`,
    `set ORCH_TEST_WSL=${wslPort}:${word}`,
    `set ORCH_USER_DATA=${DIR}\\data`,
    'set ORCH_NO_KEYCHAIN=1',
    `set ORCH_TMUX_SOCKET=${sock}`,
    `set ORCH_ALLOW_ROOT=${home}`,
    ...more,
  ];
  /** Start a command from the signed-in desktop, as Windows starts what is in its list. */
  const onDesktop = (command) => {
    put('start.cmd', `@echo off\r\n${env.join('\r\n')}\r\nrem (what is in the folder it starts from is found before PATH)\r\ncd /d ${DIR}\r\nstart "" ${command}\r\n`);
    ps(`schtasks /create /tn ${TASK} /tr '${DIR}\\start.cmd' /sc once /st 23:59 /it /f; schtasks /run /tn ${TASK}; Start-Sleep 2; schtasks /delete /tn ${TASK} /f`);
  };
  const appPids = () => ps(`Get-CimInstance Win32_Process -Filter "name='${exeName}'" | Where-Object { $_.ExecutablePath -eq '${exe}' } | ForEach-Object { $_.ProcessId }`).split(/\s+/).filter(Boolean);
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

  /** The app, as a person starts it. */
  const command = `${run ?? `"${exe}"`} --remote-debugging-port=${debugPort}`;
  const say = async () => {
    const js = await page(/^https:/);
    return js ? js('JSON.stringify(window.__office?.getState().myHost ?? document.body.innerText.slice(0, 300))') : (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).map((x) => `${x.type} ${x.url}`.slice(0, 120));
  };
  const session = async (e) => (await state()).sessions.filter((s) => s.employeeId === e.id).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0];
  let project = null;
  /** An employee on the member's computer, in a folder of their own, with a scripted task (or only started). */
  const hire = async (hostId, name, script) => {
    project ??= await api('POST', '/projects', { name: 'Notes', hostId, repoPath: null });
    const folder = path.join(home, 'work', name);
    fs.mkdirSync(folder, { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder });
    const e = await api('POST', '/employees', { name, roleKey: 'backend', projectId: project.id, hostId, workingDir: folder, autonomy: 'auto' });
    if (script) await api('POST', '/tasks', { projectId: project.id, title: `${name}'s part`, assigneeId: e.id, description: `@@fake: ${script}@@`, acceptance: 'Written.' });
    else await api('POST', `/employees/${e.id}/start`, {});
    return e;
  };
  const finish = async () => {
    cleanUp();
    await sleep(3000);
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(failed ? `${failed} failed` : 'all good');
    process.exit(failed ? 1 : 0);
  };
  return { RUN, TASK, sleep, check, until, at, ps, put, home, sock, asked, info, api, state, invite, online, untunnel, linuxDown, onDesktop, appPids, killApp, picture, page, command, debugPort, say, session, hire, project: () => project, finish };
} catch (e) {
  cleanUp();
  throw e;
}
}
