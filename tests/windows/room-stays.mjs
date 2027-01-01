#!/usr/bin/env node
/**
 * Orchffice is closed on Windows with "Keep my room online" (docs/MY-ROOM-BACKGROUND.md).
 *
 * Real: the packaged desktop app on Windows, its window closed as the X closes it, its question answered with the
 * mouse's own button, its icon by the clock clicked, an update put in by its own script; the office with its door, the
 * room's host, its agent, tmux. Stand-ins: WSL (wsl-stand-in.cs: each command goes to a Linux shell on the machine this
 * runs on, which does not fall asleep as WSL does) and Claude Code (the scripted worker).
 *
 *   node scripts/package.mjs --windows --no-app --keep-going --out <folder>
 *   node tests/windows/room-stays.mjs --win <ssh name> --dir 'C:\folder\of\its\own' --zip <that folder's windows-x64.zip> [--shots <dir>]
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { arg, bench } from './bench.mjs';

const [WIN, DIR, ZIP] = ['win', 'dir', 'zip'].map((n) => arg(n));
if (!WIN || !DIR || !ZIP) throw new Error('--win, --dir and --zip are needed');
const at = `${DIR}\\${path.basename(ZIP, '.zip')}`;
const exe = `${at}\\Orchestrator.exe`;
const { TASK, sleep, check, until, ps, put, home, asked, info, api, state, invite, onDesktop, appPids, picture, page, command, debugPort, say, session, hire, project, finish } = await bench({ win: WIN, dir: DIR, exe, shots: arg('shots') });

/** A PowerShell script on the signed-in desktop (the one with the screen), and what it wrote. */
const LIB = `
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class W {
  delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public static List<string> Seen() {
    var r = new List<string>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) { uint p; GetWindowThreadProcessId(h, out p); var t = new StringBuilder(200); GetWindowText(h, t, 200); var c = new StringBuilder(200); GetClassName(h, c, 200); r.Add(h + "|" + p + "|" + c + "|" + t); } return true; }, IntPtr.Zero);
    return r;
  }
}
'@
$own = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${DIR}\\*' } | ForEach-Object { $_.ProcessId })
function Seen { [W]::Seen() | Where-Object { $own -contains [int]$_.Split('|')[1] } }
function Find($name, $ms) {
  $c = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $name)
  for ($t = 0; $t -lt $ms; $t += 500) {
    foreach ($top in [System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)) {
      $e = $top.FindFirst('Subtree', $c); if ($e -and -not $e.Current.IsOffscreen) { return $e }
    }
    Start-Sleep -Milliseconds 500
  }
}
function Click($e, $right) {
  $r = $e.Current.BoundingRectangle
  [W]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null; Start-Sleep -Milliseconds 400
  if ($right) { [W]::mouse_event(8, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(16, 0, 0, 0, [UIntPtr]::Zero) } else { [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) }
}
# The icon by the clock: shown there, or behind the arrow. One left by an app that was killed goes when the mouse
# passes over it, and the others move up: so pass over all, and take one only when nothing went.
function Icons {
  foreach ($top in [System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)) {
    if (@('Shell_TrayWnd', 'NotifyIconOverflowWindow') -contains $top.Current.ClassName) {
      foreach ($x in $top.FindAll('Subtree', (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))) {
        if ($x.Current.Name -like 'Your room is*' -and -not $x.Current.IsOffscreen) { $x }
      }
    }
  }
}
function Living {
  for ($n = 0; $n -lt 10; $n++) {
    $all = @(Icons); if (-not $all.Count) { return }
    foreach ($x in $all) { $r = $x.Current.BoundingRectangle; [W]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null; Start-Sleep -Milliseconds 700 }
    $now = @(Icons); if ($now.Count -eq $all.Count) { return $now[0] }
  }
}
function Icon {
  $x = Living; if ($x) { return $x }
  $b = Find 'Notification Chevron' 2000; if (-not $b) { $b = Find 'Show hidden icons' 1000 }
  if ($b) { Click $b $false; Start-Sleep 1; Living }
}
`;
const shoot = (name) => `$at=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $pic=New-Object System.Drawing.Bitmap $at.Width,$at.Height; [System.Drawing.Graphics]::FromImage($pic).CopyFromScreen($at.Location,[System.Drawing.Point]::Empty,$at.Size); $pic.Save('${DIR}\\${name}.png')`;
const onScreen = async (script, shots = []) => {
  ps(`Remove-Item '${DIR}\\said.txt','${DIR}\\said.done' -ErrorAction SilentlyContinue`);
  put('do.ps1', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing\r\n${LIB}\r\n& { try {\r\n${script}\r\n} catch { "error: $_" } } *>&1 | Out-File -Encoding utf8 '${DIR}\\said.txt'\r\nSet-Content '${DIR}\\said.done' ok\r\n`);
  ps(`schtasks /create /tn ${TASK}Do /tr 'powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ${DIR}\\do.ps1' /sc once /st 23:59 /it /f; schtasks /run /tn ${TASK}Do; for ($i=0; $i -lt 60 -and -not (Test-Path '${DIR}\\said.done'); $i++) { Start-Sleep 1 }; schtasks /delete /tn ${TASK}Do /f`);
  if (arg('shots')) for (const n of shots) try { execFileSync('scp', ['-q', `${WIN}:${DIR.replace(/\\/g, '/')}/${n}.png`, path.join(arg('shots'), `${n}.png`)]); } catch { /* said by the check */ }
  return ps(`Get-Content -Encoding utf8 '${DIR}\\said.txt'`).replace(/^\ufeff/, '');
};
/** The office page alone, at a size. */
const shotOf = async (width, height, first) => {
  const t = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((x) => x.type === 'page' && /^https:/.test(x.url));
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok) => (ws.onopen = ok));
  let n = 0;
  const call = (method, params) => new Promise((ok) => { const id = ++n; const on = (ev) => { const m = JSON.parse(ev.data); if (m.id === id) (ws.removeEventListener('message', on), ok(m.result)); }; ws.addEventListener('message', on); ws.send(JSON.stringify({ id, method, params })); });
  await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await call('Runtime.evaluate', { expression: first });
  await sleep(2500);
  await call('Runtime.evaluate', { expression: `document.querySelector('[data-room-on-leave]')?.scrollIntoView({ block: 'center' })` });
  await sleep(500);
  const { data } = await call('Page.captureScreenshot', { format: 'png' });
  await call('Emulation.clearDeviceMetricsOverride', {});
  ws.close();
  return Buffer.from(data, 'base64');
};
const windows = async () => (await onScreen('Seen')).split(/\r?\n/).filter(Boolean);
/** The X of the office's window. */
const X = `Seen | Where-Object { $_ -like '*|Chrome_WidgetWin_1|*' } | ForEach-Object { [W]::PostMessage([IntPtr][int64]$_.Split('|')[0], 0x10, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }`;
const answer = (button, shot) => onScreen(`${X}\r\n$b = Find '${button}' 10000\r\nif (-not $b) { 'no question' } else { ${shot ? `${shoot(shot)}; ` : ''}Click $b $false; Start-Sleep 3; 'answered' }`, shot ? [shot] : []);

try {
  // ── The app as it was built, called an older one ──
  console.log('  putting the app on the Windows computer…');
  execFileSync('scp', ['-q', ZIP, `${WIN}:${DIR.replace(/\\/g, '/')}/app.zip`]);
  console.log(ps(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${DIR}\\app.zip', '${DIR}'); $p='${at}\\resources\\app\\package.json'; $j=Get-Content -Raw $p | ConvertFrom-Json; $j.build='0000001'; [IO.File]::WriteAllText($p, ($j | ConvertTo-Json)); Test-Path '${exe}'`));
  onDesktop(command);
  const connect = await until('the start screen', () => page(/connect\.html/));
  console.log(`  joining: ${JSON.stringify(await connect(`window.orchConnect.join(${JSON.stringify(invite)}).then((r) => r, (e) => String(e))`))}`);
  const mila = await until('her computer in the office', async () => (await state()).hosts.find((h) => h.memberId && h.status === 'online'), 120_000);
  const host = async () => (await state()).hosts.find((h) => h.id === mila.id);
  check('the computer came in, its room in the stand-in for WSL', true, mila.name);
  const office = () => until('the office page', () => page(/^https:/));
  check('My room can choose', (await (await office())('window.orchestrator.myHost.roomChoice()')) === 'ask');
  /** The room's agents, here where the stand-in runs them. */
  const agents = () => execFileSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(home) && /orchestrator-agent\.mjs/.test(l) && !/bash/.test(l)).map((l) => l.trim().split(' ')[0]);

  // ── Two in the middle of a task ──
  fs.mkdirSync(path.join(home, 'work'), { recursive: true });
  fs.writeFileSync(path.join(home, 'work/wait.sh'), 'until [ -e ../go ]; do sleep 1; done\n');
  fs.writeFileSync(path.join(home, 'work/count.sh'), 'i=0; while :; do i=$((i+1)); echo $i > count; sleep 1; done\n');
  const nina = await hire(mila.id, 'Nina', 'write a.txt draft; bash sh ../wait.sh; complete Written');
  const oleg = await hire(mila.id, 'Oleg', 'write b.txt draft; bash sh ../count.sh');
  const tasks = async () => (await state()).tasks;
  await until('both at it', async () => (await tasks()).filter((t) => [nina.id, oleg.id].includes(t.assigneeId) && t.status === 'IN_PROGRESS' && t.delivery.status === 'confirmed').length === 2 && fs.existsSync(path.join(home, 'work/Oleg/count')));
  const had = { Nina: (await session(nina)).id, Oleg: (await session(oleg)).id };
  const count = () => Number(fs.readFileSync(path.join(home, 'work/Oleg/count'), 'utf8'));
  const same = async () => (await session(nina)).id === had.Nina && (await session(oleg)).id === had.Oleg && (await session(oleg)).status === 'running';
  const agent = agents();
  check('two in the middle of a task, one agent', agent.length === 1, `agent ${agent}`);

  // ── 1. The X: Cancel, then "Keep my room online" ──
  check('the X asks; Cancel leaves everything', (await answer('Cancel', 'the-question')) === 'answered' && !!(await page(/^https:/)));
  let gone = 0;
  let looking = true;
  const watch = (async () => { while (looking) { if ((await host().catch(() => ({ status: 'online' }))).status !== 'online') gone++; await sleep(500); } })();
  const before = count();
  const kept = await answer('Keep my room online');
  await sleep(1000);
  picture('closed-room-online');
  const left = await windows();
  check('"Keep my room online": no window stays open, no console', kept === 'answered' && left.every((w) => !/Chrome_WidgetWin_1|ConsoleWindowClass|CASCADIA/.test(w)), `${left.join(' ; ') || 'none'}`);
  check('the app is there without a window', appPids().length > 0);
  fs.writeFileSync(path.join(home, 'work/go'), '');
  await until("Nina's task done with the app closed", async () => (await tasks()).some((t) => t.assigneeId === nina.id && t.status === 'DONE'));
  const next = await api('POST', '/tasks', { projectId: project().id, title: 'One more', assigneeId: nina.id, description: '@@fake: write c.txt more; complete Written@@', acceptance: 'Written.' });
  await until('a new task given and done with the app closed', async () => (await tasks()).some((t) => t.id === (next.id ?? next.task?.id) && t.status === 'DONE'));
  check('with the app closed one finished, got a new task and finished that', true);
  await sleep(60_000);
  looking = false;
  await watch;
  check('the other went on all the time', count() - before > 60 && (await same()), `counted ${count() - before} s`);
  check('the office never lost the computer, and it is the same agent', gone === 0 && String(agents()) === String(agent));

  // ── 2. Opened again: by starting the app, as from the Start menu ──
  onDesktop(command);
  await office();
  await sleep(5000);
  check('opened again: the same sessions, the same one agent', (await same()) && String(agents()) === String(agent) && (await host()).status === 'online');
  check('the page knows its room', JSON.parse(await (await office())('JSON.stringify(window.__office?.getState().myHost ?? null)'))?.state === 'online', String(await say()));
  check('no icon by the clock while the office is open', (await onScreen(`if (Icon) { 'icon' } else { 'none' }`)) === 'none');

  // My room, as the app shows it (attach by the page itself: nothing else on that screen is in the picture).
  for (const [name, width, height] of arg('shots') ? [['my-room-wide', 1440, 900], ['my-room-narrow', 1100, 700]] : []) {
    fs.writeFileSync(path.join(arg('shots'), `${name}.png`), await shotOf(width, height, `window.__office.getState().openPanel('myroom')`));
  }

  // ── 3. "Stays online" chosen: not asked; opened from the icon ──
  await (await office())(`window.orchestrator.myHost.setRoomChoice('keep')`);
  check('"Stays online": closed without a question', (await answer('Keep my room online')) === 'no question' && !(await page(/^https:/).catch(() => null)));
  const clicked = await onScreen(`$i = Icon; if (-not $i) { 'no icon' } else { $i.Current.Name; ${shoot('the-icon')}; Click $i $false }`, ['the-icon']);
  check('the icon says that the room is online', /^Your room is online/.test(clicked), clicked);
  await office();
  await sleep(4000);
  check('a click on it opens the office, with the same sessions and agent', (await same()) && String(agents()) === String(agent));

  // ── 4. An update waits when the window is closed ──
  const downloads = path.join(info.base, 'server', 'downloads');
  fs.mkdirSync(downloads, { recursive: true });
  const file = path.basename(ZIP);
  fs.copyFileSync(ZIP, path.join(downloads, file));
  fs.writeFileSync(path.join(downloads, 'latest.json'), JSON.stringify({ windows: [{ file, version: '9.9.9', build: '0000002', arch: 'x64', sha256: crypto.createHash('sha256').update(fs.readFileSync(ZIP)).digest('hex') }] }));
  const js = await office();
  await js('window.orchestrator.updates.check()');
  await until('the update is ready', async () => /ready/.test(JSON.stringify(await js('window.orchestrator.updates.get()'))), 600_000);
  // (The new one names its own build as it was packaged; offered nothing newer, it stays.)
  fs.rmSync(path.join(downloads, 'latest.json'));
  const from = count();
  const t0 = Date.now();
  await onScreen(`${X}\r\nStart-Sleep 2`);
  await until('the room away for the update', async () => (await host()).status !== 'online', 120_000);
  await until('the room back after the update', async () => (await host()).status === 'online', 400_000);
  check('closed with an update waiting: put in, and the room is back by itself', !/0000001/.test(ps(`Get-Content -Raw '${at}\\resources\\app\\package.json'`)), `${Math.round((Date.now() - t0) / 1000)} s`);
  const after = await windows();
  check('without a window', after.every((w) => !/Chrome_WidgetWin_1|ConsoleWindowClass/.test(w)), after.join(' ; ') || 'none');
  check('the sessions went on meanwhile, and there is one agent', (await same()) && count() > from && agents().length === 1, `counted ${count() - from} s`);
  check('WSL was held awake in between', asked.some((a) => / sleep 600$/.test(a)), asked.filter((a) => /sleep/.test(a)).join(', '));
  picture('after-the-update');

  // ── 5. "Take my room offline" in the icon's menu ──
  const menu = await onScreen(`$i = Icon; if (-not $i) { 'no icon' } else { Click $i $true; $m = Find 'Take my room offline' 5000; ${shoot('the-menu')}; if ($m) { Click $m $false; 'taken' } else { 'no menu' } }`, ['the-menu']);
  await until('the room offline', async () => (await host()).status === 'offline', 60_000);
  await until('the app gone', () => appPids().length === 0, 30_000);
  check('"Take my room offline" in its menu: the computer is out of the office, the app and the agent are gone', menu === 'taken' && agents().length === 0, menu);

  // ── 6. And from the question ──
  onDesktop(command);
  await sleep(5000);
  const start = await page(/connect\.html/).catch(() => null);
  if (start) console.log(`  opened again: ${JSON.stringify(await start('window.orchConnect.context().then((c) => window.orchConnect.joinSaved(c.joined[0].id)).then((r) => r, (e) => String(e))'))}`);
  await until('back', async () => (await host()).status === 'online', 120_000);
  await sleep(3000);
  check('opened again after that: the sessions are still the same', await same());
  await (await office())(`window.orchestrator.myHost.setRoomChoice('ask')`);
  const off = await answer('Take my room offline');
  await until('the room offline', async () => (await host()).status === 'offline', 60_000);
  await until('the app gone', () => appPids().length === 0, 30_000);
  check('"Take my room offline" in the question: out of the office, app and agent gone', off === 'answered' && agents().length === 0);
} catch (e) {
  check('went through', false, e.message);
  console.log(`  what the app says: ${JSON.stringify(await say().catch((x) => String(x)))}`);
  console.log(`  asked of the stand-in: ${asked.join(' | ')}`);
  console.log(`  update log: ${ps(`Get-Content '${DIR}\\data\\updates\\update.log' -Tail 30`)}`);
  picture('at-the-failure');
} finally {
  await finish();
}
