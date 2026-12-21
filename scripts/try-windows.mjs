#!/usr/bin/env node
/**
 * The trial run of a Windows app before the office offers it (docs/DOWNLOADS.md, "The trial run"):
 *
 *   node scripts/try-windows.mjs --office <https address of the office> <zip>
 *
 * Copies the zip to the Windows test computer (`ssh win`, docs/DEVELOPMENT.md), and there (scripts/windows/try-app.ps1)
 * unpacks it into a folder of its own under C:\orch-test, starts Orchestrator.exe for up to 40 s with a profile of its
 * own (no updates, no agent, nobody's login or settings), checks that it reaches the office, stops it by its PID and
 * deletes everything it made. Prints one line; exits 0 when it passed, 3 when it could not be tried (the computer
 * does not answer, an ARM zip), 1 when it failed. `offer-windows.mjs --try` runs it.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const at = argv.indexOf('--office');
const office = at >= 0 ? argv[at + 1] : undefined;
const zip = argv.filter((a, i) => i !== at && i !== at + 1 && !a.startsWith('--'))[0];
const host = process.env.ORCH_WINDOWS_TRY_HOST || 'win';
const done = (code, line) => {
  console.log(line);
  process.exit(code);
};
if (!zip || !office || !/^https?:\/\//.test(office)) done(2, 'usage: try-windows.mjs --office <url> <zip>');
if (/-windows-arm64\.zip$/.test(zip)) done(3, 'no ARM computer to try it on');

const ssh = (args, timeout) => spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ...args], { encoding: 'utf8', timeout });
const scp = (from, to) => spawnSync('scp', ['-q', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', from, to], { encoding: 'utf8', timeout: 20 * 60_000 });

if (ssh([host, 'echo ok'], 40_000).stdout?.trim() !== 'ok') done(3, 'the Windows test computer does not answer');
const id = `try-${crypto.randomBytes(4).toString('hex')}`;
const remoteZip = `C:\\orch-test\\${id}.zip`;
const remoteScript = `C:\\orch-test\\${id}.ps1`;
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'windows', 'try-app.ps1');
const cleanup = () => ssh([host, `del /q "${remoteZip}" "${remoteScript}" 2>nul & if exist "C:\\orch-test\\${id}" rmdir /s /q "C:\\orch-test\\${id}"`], 60_000);
let sent = scp(zip, `${host}:C:/orch-test/${id}.zip`);
if (sent.status === 0) sent = scp(script, `${host}:C:/orch-test/${id}.ps1`);
if (sent.status !== 0) {
  cleanup();
  done(3, `the zip could not be copied to the Windows test computer${sent.error ? ` (${sent.error.code})` : ''}`);
}
const run = ssh([host, `powershell -NoProfile -ExecutionPolicy Bypass -File "${remoteScript}" -Zip "${remoteZip}" -Dir "C:\\orch-test\\${id}" -Office "${office}"`], 5 * 60_000);
cleanup(); // (the script deletes what it made; this takes the script itself, and anything a broken run left)
const last = ((run.stdout || '').trim().split(/\r?\n/).pop() || '').replace(/[^\x20-\x7e]+/g, '-'); // (PowerShell's own code page)
if (last.startsWith('PASS') && run.status === 0) done(0, 'tried on the Windows test computer: it started and reached the office');
if (run.status === 255 && !last) done(3, 'the Windows test computer stopped answering during the trial');
done(1, `the trial run on the Windows test computer failed: ${(last.replace(/^FAIL /, '') || (run.stderr || '').trim().split('\n').pop() || `exit ${run.status}`).slice(0, 200)}`);
