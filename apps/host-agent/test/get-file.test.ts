import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostAgent } from '../src/agent.ts';
import { defaultConfig } from '../src/config.ts';

/**
 * What the machine's agent hands to the office as "a file an employee attached". On a member's own computer the
 * office is somebody else's machine, so the request itself is not trusted: not the working folder it names, either.
 * (Outside every temporary folder on purpose — those are allowed anyway.)
 */
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', '.cache', `orch-getfile-${process.pid}`);
const home = path.join(here, 'agent-home');
const work = path.join(here, 'work');
const elsewhere = path.join(here, 'elsewhere');
fs.mkdirSync(path.join(work, 'src'), { recursive: true });
fs.mkdirSync(elsewhere, { recursive: true });
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(path.join(work, 'shot.png'), 'png');
fs.writeFileSync(path.join(work, '.env'), 'TOKEN=x');
fs.writeFileSync(path.join(work, 'id_ed25519_work'), 'key');
fs.writeFileSync(path.join(work, 'aws-credentials.txt'), 'key');
fs.writeFileSync(path.join(elsewhere, 'notes.txt'), 'other');
const agent = new HostAgent({ ...defaultConfig(), serverUrl: 'http://127.0.0.1:9', name: 'test', allowedRoots: [work] }, home, () => undefined);
const get = (file: string, cwd: string | null) => (agent as unknown as { getFile: (p: { path: string; cwd: string | null; sessionId: null; offset: number; length: number }) => { name: string } }).getFile({ path: file, cwd, sessionId: null, offset: 0, length: 100 });

test('a file is taken from inside the working folder, by a name that is not a key\'s', () => {
  assert.equal(get('shot.png', work).name, 'shot.png');
  assert.equal(get(path.join(work, 'shot.png'), work).name, 'shot.png');
  assert.throws(() => get('.env', work), /hidden file/);
  assert.throws(() => get('id_ed25519_work', work), /looks like a key or a credential/);
  assert.throws(() => get('aws-credentials.txt', work), /looks like a key or a credential/);
  assert.throws(() => get(work, work), /is not a file/);
});

test('the working folder the office names is not believed: it must be a folder, and one this machine allows', () => {
  // "The folder is this very file" used to leave nothing below it to check.
  assert.throws(() => get(path.join(work, '.env'), path.join(work, '.env')), /cannot be attached from there|hidden file/);
  // A folder outside what this machine lets the office work in is no working folder.
  assert.throws(() => get(path.join(elsewhere, 'notes.txt'), elsewhere), /cannot be attached from there/);
  assert.throws(() => get('notes.txt', elsewhere), /cannot be attached from there/);
  // Nor is a parent of the allowed folder.
  assert.throws(() => get(path.join(elsewhere, 'notes.txt'), here), /cannot be attached from there/);
});

test('a ChatGPT (Codex) employee with a terminal gives files from the folder it works in — no other place, no credential, nothing of the office\'s (T-1788)', () => {
  fs.mkdirSync(path.join(work, 'secrets'), { recursive: true });
  fs.writeFileSync(path.join(work, 'secrets', 'shot.png'), 'png');
  fs.writeFileSync(path.join(work, 'my-token.txt'), 'x');
  const inOffice = path.join(home, 'inner');
  fs.mkdirSync(inOffice, { recursive: true });
  fs.writeFileSync(path.join(inOffice, 'shot.png'), 'png');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-getfile-'));
  fs.writeFileSync(path.join(tmp, 'shot.png'), 'png');
  const tracked = (agent as unknown as { tracked: Map<string, unknown> }).tracked;
  const session = (id: string, cwd: string, shell: boolean) => tracked.set(id, { sessionId: id, mode: 'codex_managed', origin: 'managed', cwd, repoRoot: null, spec: shell ? { codexShell: true } : {} });
  const by = (id: string, file: string, cwd: string) => (agent as unknown as { getFile: (p: object) => { name: string } }).getFile({ path: file, cwd, sessionId: id, offset: 0, length: 100 });
  session('shell', work, true);
  session('plain', work, false);
  session('office', inOffice, true);
  try {
    assert.equal(by('shell', 'shot.png', work).name, 'shot.png');
    assert.throws(() => by('plain', 'shot.png', work), /cannot be attached from there/, 'without a terminal: only the pictures it made, as before');
    assert.throws(() => by('shell', path.join(tmp, 'shot.png'), work), /cannot be attached from there/, 'not a temporary folder');
    assert.throws(() => by('shell', path.join(elsewhere, 'notes.txt'), work), /cannot be attached from there/);
    assert.throws(() => by('shell', '.env', work), /hidden file/);
    assert.throws(() => by('shell', 'secrets/shot.png', work), /looks like a key or a credential/);
    assert.throws(() => by('shell', 'my-token.txt', work), /looks like a key or a credential/);
    assert.throws(() => by('office', 'shot.png', inOffice), /office's own files/);
  } finally {
    for (const id of ['shell', 'plain', 'office']) tracked.delete(id);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test.after(() => fs.rmSync(here, { recursive: true, force: true }));
void os;
