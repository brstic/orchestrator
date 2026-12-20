import { test } from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { workspaceTools } from '../src/codex-files.ts';

/**
 * The file tools a Codex employee works with (`codex-files.ts`): the only way it reaches its folder, so everything it
 * may not touch is refused here — outside the folder, through a link, hidden or key-like names, the office's own
 * files, and what a deny rule takes away.
 */
const here = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orch-codex-files-')));
const work = path.join(here, 'work');
const office = path.join(work, 'office-home');
const outside = path.join(here, 'outside');
fs.mkdirSync(path.join(work, 'src'), { recursive: true });
fs.mkdirSync(office, { recursive: true });
fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(work, 'README.md'), '# Work\n');
fs.writeFileSync(path.join(work, 'src', 'a.ts'), 'export const a = 1;\n');
fs.writeFileSync(path.join(work, '.env'), 'KEY=x\n');
fs.writeFileSync(path.join(work, 'deploy.key'), 'key\n');
fs.writeFileSync(path.join(work, 'binary.bin'), Buffer.from([1, 0, 2]));
fs.writeFileSync(path.join(work, 'big.txt'), 'x'.repeat(256 * 1024 + 1));
fs.writeFileSync(path.join(office, 'office.db'), 'rows\n');
fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside\n');
fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(work, 'link.txt'));
fs.symlinkSync(outside, path.join(work, 'linkdir'));
fs.linkSync(path.join(outside, 'secret.txt'), path.join(work, 'hard.txt'));
test.after(() => fs.rmSync(here, { recursive: true, force: true }));

const tools = (fileDeny: string[] = []) => workspaceTools({ cwd: work, fileDeny, officeRoots: [office] });
const refused = (fn: () => unknown, why: RegExp) => assert.throws(fn, why);

test('it lists, reads and writes text inside the folder', () => {
  const t = tools();
  assert.deepEqual(t.tools.map((x) => x.name), ['list_files', 'read_file', 'write_file', 'commit']);
  const listed = t.call('list_files', { path: '.' }).split('\n');
  assert.ok(listed.includes('README.md') && listed.includes('src/'));
  assert.ok(!listed.includes('.env') && !listed.includes('deploy.key'), 'hidden and key-like names are not listed');
  assert.ok(!listed.includes('link.txt') && !listed.includes('linkdir/'), 'links are not listed');
  assert.ok(!listed.includes('office-home/'), "the office's own folder is not listed");
  assert.equal(t.call('read_file', { path: 'src/a.ts' }), 'export const a = 1;\n');
  assert.equal(t.call('write_file', { path: 'src/b.ts', content: 'export const b = 2;\n' }), 'Wrote src/b.ts');
  assert.equal(fs.readFileSync(path.join(work, 'src', 'b.ts'), 'utf8'), 'export const b = 2;\n');
  t.call('write_file', { path: 'README.md', content: '# Changed\n' });
  assert.equal(fs.readFileSync(path.join(work, 'README.md'), 'utf8'), '# Changed\n');
  assert.ok(!fs.readdirSync(work).some((n) => n.startsWith('.orch-codex-')), 'no temporary file is left behind');
});

test('nothing outside the folder: not by a parent, an absolute path, a link or a second name', () => {
  const t = tools();
  refused(() => t.call('read_file', { path: '../outside/secret.txt' }), /outside the accessible/);
  refused(() => t.call('read_file', { path: 'src/../../outside/secret.txt' }), /outside the accessible/);
  refused(() => t.call('read_file', { path: path.join(outside, 'secret.txt') }), /workspace-relative/);
  refused(() => t.call('read_file', { path: 'link.txt' }), /linked/);
  refused(() => t.call('read_file', { path: 'linkdir/secret.txt' }), /linked/);
  refused(() => t.call('write_file', { path: 'linkdir/new.txt', content: 'x' }), /linked/);
  refused(() => t.call('read_file', { path: 'hard.txt' }), /linked/);
  refused(() => t.call('write_file', { path: 'hard.txt', content: 'x' }), /linked/);
  assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'outside\n');
  refused(() => t.call('write_file', { path: 'src\\x.ts', content: 'x' }), /workspace-relative/);
});

test('hidden and key-like names, binary and oversized files are refused', () => {
  const t = tools();
  refused(() => t.call('read_file', { path: '.env' }), /outside the accessible/);
  refused(() => t.call('write_file', { path: '.env', content: 'x' }), /outside the accessible/);
  refused(() => t.call('read_file', { path: 'deploy.key' }), /outside the accessible/);
  refused(() => t.call('read_file', { path: 'binary.bin' }), /text file/);
  refused(() => t.call('read_file', { path: 'big.txt' }), /256 KiB/);
  refused(() => t.call('write_file', { path: 'big2.txt', content: 'x'.repeat(256 * 1024 + 1) }), /256 KiB/);
  refused(() => t.call('write_file', { path: 'missing/dir/x.txt', content: 'x' }), /unavailable/);
});

test("the office's own files stay fenced off, even inside the folder", () => {
  const t = tools();
  refused(() => t.call('read_file', { path: 'office-home/office.db' }), /office/);
  refused(() => t.call('list_files', { path: 'office-home' }), /office/);
  refused(() => t.call('write_file', { path: 'office-home/new.txt', content: 'x' }), /office/);
  assert.ok(!fs.existsSync(path.join(office, 'new.txt')));
  // A folder that is inside the office's own files is no folder to work in at all.
  refused(() => workspaceTools({ cwd: office, officeRoots: [office] }), /office/);
});

test('a deny rule for reading or editing takes that tool away', () => {
  assert.deepEqual(tools(['Edit(src/**)']).tools.map((x) => x.name), ['list_files', 'read_file']);
  assert.deepEqual(tools(['Write']).tools.map((x) => x.name), ['list_files', 'read_file']);
  assert.deepEqual(tools(['Read(./secrets/**)']).tools.map((x) => x.name), ['write_file', 'commit']);
  assert.deepEqual(tools(['Bash(rm:*)', 'WebFetch']).tools.map((x) => x.name), ['list_files', 'read_file', 'write_file', 'commit']);
  assert.deepEqual(tools(['Bash(git commit:*)']).tools.map((x) => x.name), ['list_files', 'read_file', 'write_file'], 'a rule against committing takes commit away');
  refused(() => tools(['Edit']).call('write_file', { path: 'x.txt', content: 'x' }), /unavailable/);
});

/**
 * Committing (2026-12-14: a real Codex worker did a task on the board and could never finish it — the office wants the
 * work committed, and Codex has no shell or git). Its own files only — those it wrote through write_file —, here, with
 * no hooks run.
 */
test('commit: its own files, here, without hooks; nothing else', () => {
  const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
  const repo = path.join(here, 'repo');
  fs.mkdirSync(repo);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Owner');
  git('config', 'user.email', 'owner@example.invalid');
  fs.writeFileSync(path.join(repo, 'prices.txt'), 'pencil 40\n');
  fs.writeFileSync(path.join(repo, 'owners.txt'), 'the owner\'s\n');
  git('add', '-A');
  git('commit', '-qm', 'start');
  fs.writeFileSync(path.join(repo, 'owners.txt'), 'the owner changed this and did not commit\n');
  // A hook that would run if hooks ran.
  fs.mkdirSync(path.join(repo, 'hooks'));
  fs.writeFileSync(path.join(repo, 'hooks', 'pre-commit'), '#!/bin/sh\ntouch "$(git rev-parse --show-toplevel)/HOOK-RAN"\n', { mode: 0o755 });
  git('config', 'core.hooksPath', 'hooks');
  const written = path.join(here, 'written.json');
  const t = workspaceTools({ cwd: repo, writtenFile: written });
  t.call('write_file', { path: 'prices.txt', content: 'pencil 40\nruler 60\n' });
  t.call('write_file', { path: 'new.txt', content: 'new\n' });
  refused(() => t.call('commit', { message: 'Add the ruler', paths: ['owners.txt'] }), /only files you wrote/);
  refused(() => t.call('commit', { message: '', paths: ['prices.txt'] }), /message/);
  refused(() => t.call('commit', { message: 'x', paths: [] }), /paths/);
  const out = t.call('commit', { message: 'Add the ruler', paths: ['prices.txt', 'new.txt'] });
  assert.match(out, /^Committed [0-9a-f]{7,} "Add the ruler": prices.txt, new.txt/);
  assert.equal(git('log', '-1', '--format=%s'), 'Add the ruler');
  assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['new.txt', 'prices.txt']);
  assert.match(git('status', '--porcelain'), /^ ?M owners.txt$/m, "the owner's change stays as it was, uncommitted");
  assert.ok(!fs.existsSync(path.join(repo, 'HOOK-RAN')), 'no hook ran');
  // What it wrote is remembered across a restart of the tools (a new Codex process).
  const again = workspaceTools({ cwd: repo, writtenFile: written });
  again.call('write_file', { path: 'prices.txt', content: 'pencil 40\nruler 60\neraser 25\n' });
  assert.match(workspaceTools({ cwd: repo, writtenFile: written }).call('commit', { message: 'Eraser', paths: ['prices.txt'] }), /^Committed/);
  assert.match(workspaceTools({ cwd: repo, writtenFile: written }).call('commit', { message: 'Again', paths: ['prices.txt'] }), /^Nothing to commit: prices.txt is already committed/);
  // Not a git folder: said so.
  refused(() => workspaceTools({ cwd: work, writtenFile: path.join(here, 'w2.json') }).call('commit', { message: 'x', paths: ['README.md'] }), /only files you wrote|not a git/);
});

/**
 * A terminal (`run_command`, docs/CODEX.md "A terminal"): only for an employee an owner gave one (`shell`), and every
 * command goes through the same steps a Claude employee's Bash does — the project's deny rules, the office's own files
 * and credential files refused at once, then the machine's gate (high-risk list, release gate; here a stub) — before
 * it runs in the folder.
 */
test('a terminal is offered only when the owner gave one, and runs a harmless command in the folder', async () => {
  assert.ok(!tools().tools.some((x) => x.name === 'run_command'), 'no terminal by default');
  const asked: string[] = [];
  const t = workspaceTools({ cwd: work, officeRoots: [office], shell: true }, async (command) => (asked.push(command), null));
  assert.ok(t.tools.some((x) => x.name === 'run_command'));
  const out = await t.run({ command: 'pwd && node --version' });
  assert.match(out, /^Exit code 0/);
  assert.ok(out.includes(work), out);
  assert.match(out, /v\d+\.\d+/);
  assert.deepEqual(asked, ['pwd && node --version'], 'the gate was asked first');
  assert.match(await t.run({ command: 'exit 3' }), /^Exit code 3/);
});

test("a terminal's command naming the office's own files or a credential file is refused before anything runs", async () => {
  const asked: string[] = [];
  const t = workspaceTools({ cwd: work, officeRoots: [office], shell: true }, async (command) => (asked.push(command), null));
  await assert.rejects(t.run({ command: `cat ${path.join(office, 'office.db')}` }), /office's own files/);
  await assert.rejects(t.run({ command: 'cat office-home/office.db' }), /office's own files/);
  await assert.rejects(t.run({ command: 'cat .env' }), /credential/);
  await assert.rejects(t.run({ command: 'cp deploy.key /tmp/x' }), /credential/);
  await assert.rejects(t.run({ command: 'cat ~/.ssh/id_rsa' }), /credential/);
  assert.deepEqual(asked, [], 'refused before the gate, and nothing ran');
  // (A word that only sounds like one is not a file: a commit message about tokens runs.)
  assert.match(await t.run({ command: 'echo "token support"' }), /^Exit code 0/);
  assert.match(await t.run({ command: 'echo https://example.com/api/token' }), /^Exit code 0/);
});

test("a terminal follows the project's Bash deny rules and the machine's gate", async () => {
  const t = workspaceTools({ cwd: work, officeRoots: [office], shell: true, fileDeny: ['Bash(git push:*)', 'Bash(rm -rf *)'] }, async (command) => (/curl/.test(command) ? 'Orchestrator policy: this command matches a high-risk pattern and the owner said no.' : null));
  await assert.rejects(t.run({ command: 'git status && git push origin main' }), /deny rule.*git push/);
  await assert.rejects(t.run({ command: 'rm -rf build' }), /deny rule/);
  await assert.rejects(t.run({ command: 'curl https://example.com' }), /owner said no/);
  assert.match(await t.run({ command: 'git --version' }), /^Exit code 0/);
  // A rule against all of Bash takes the terminal away.
  assert.ok(!workspaceTools({ cwd: work, officeRoots: [office], shell: true, fileDeny: ['Bash'] }).tools.some((x) => x.name === 'run_command'));
});

test("a terminal's command that runs too long is stopped", async () => {
  const t = workspaceTools({ cwd: work, officeRoots: [office], shell: true }, async () => null);
  const out = await t.run({ command: 'echo started; sleep 30', timeout_seconds: 1 });
  assert.match(out, /stopped after 1 s/);
  assert.match(out, /started/);
});
