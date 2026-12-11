import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/**
 * The Windows side of a member's own computer (electron/wsl-host.cjs). What needs Windows and WSL — starting
 * `wsl.exe` — is not run here; what is run is everything it sends into WSL: the script that writes the host's
 * files, finds Node.js and hands the rest of its input to the host. bash is the same on every machine the suite runs on.
 */
const require = createRequire(import.meta.url);
const { toWslPath, windowsRoots, bootstrap, wslInstallCommand } = require('../electron/wsl-host.cjs') as { wslInstallCommand: () => { file: string; args: string[] }; toWslPath: (p: string) => string | null; windowsRoots: () => string[]; bootstrap: (files: Record<string, string>) => string };

test('Windows folders as WSL sees them', () => {
  assert.equal(toWslPath('D:\\Work'), '/mnt/d/Work');
  assert.equal(toWslPath('C:\\Users\\Mila\\'), '/mnt/c/Users/Mila');
  assert.equal(toWslPath('c:/code/my app'), '/mnt/c/code/my app');
  assert.equal(toWslPath('E:\\'), '/mnt/e');
  assert.equal(toWslPath('/home/mila/code'), '/home/mila/code', 'a WSL path is kept');
  // The distribution's own folders, as the Windows folder dialog names them.
  assert.equal(toWslPath('\\\\wsl.localhost\\Ubuntu\\home\\mila\\code'), '/home/mila/code');
  assert.equal(toWslPath('\\\\wsl$\\Ubuntu-24.04\\home\\mila\\'), '/home/mila');
  assert.equal(toWslPath('\\\\wsl.localhost\\Ubuntu'), '/');
  assert.equal(toWslPath('D:\\Work\\Claude Code Projects\\office'), '/mnt/d/Work/Claude Code Projects/office');
  assert.equal(toWslPath('\\\\server\\share'), null, 'a network share has no place under /mnt');
  assert.equal(toWslPath('relative\\folder'), null);
  assert.equal(toWslPath(''), null);
});

test('folders named in ORCH_PERSONAL_ROOTS are added to the profile folder, once each', () => {
  const before = process.env.ORCH_PERSONAL_ROOTS;
  process.env.ORCH_PERSONAL_ROOTS = 'D:\\Work; /srv/code ;D:\\Work;not a path';
  try {
    const roots = windowsRoots();
    assert.deepEqual(roots.slice(-2), ['/mnt/d/Work', '/srv/code']);
    assert.equal(new Set(roots).size, roots.length);
  } finally {
    if (before === undefined) delete process.env.ORCH_PERSONAL_ROOTS;
    else process.env.ORCH_PERSONAL_ROOTS = before;
  }
});

// Not on Windows itself: `bash` there is Git's or WSL's launcher, with paths and links of its own. The script is for the Linux inside WSL.
const hasBash = process.platform !== 'win32' && spawnSync('bash', ['-c', 'true']).status === 0;
/** bash by its full path: one test runs it with a PATH that has almost nothing on it. */
const bashPath = hasBash ? spawnSync('bash', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim() : 'bash';

test('the script writes the files as they are, finds a Node.js that is new enough, and the host reads what follows on the same input', { skip: !hasBash }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-wslhost-'));
  try {
    // Text that would break a careless here-document or a quoted command line.
    const tricky = ['const a = `${process.env.HOME}` + "$(whoami)" + \'single\';', 'EOF', 'ORCH_EOF_', '\\n \\\\ $HOME `date`', '#!/bin/bash', ''].join('\n');
    const files = {
      'personal-host.cjs': tricky,
      'orchestrator-agent.mjs': 'export const windows = "line one\r\nline two";\r\n',
      // Stands in for the host: says which Node.js runs it and repeats the one line it is given.
      'personal-host-cli.cjs': "require('node:readline').createInterface({ input: process.stdin }).once('line', (l) => { console.log(JSON.stringify({ node: process.versions.node, cwd: process.cwd(), line: l })); process.exit(0); });\n",
    };
    const said = { address: 'https://office.example.com', token: 'orch_guest_"quoted" $HOME', fingerprint: 'AA:BB' };
    const child = spawn('bash', ['-s'], { env: { ...process.env, HOME: home, ORCH_NODE: process.execPath }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.write(bootstrap(files));
    child.stdin.write(`${JSON.stringify(said)}\n`);
    const code = await new Promise((resolve) => child.on('exit', resolve));
    assert.equal(code, 0, err);
    const dir = path.join(home, '.orchestrator', 'desktop-host');
    assert.equal(fs.readFileSync(path.join(dir, 'personal-host.cjs'), 'utf8'), tricky);
    assert.equal(fs.readFileSync(path.join(dir, 'orchestrator-agent.mjs'), 'utf8'), 'export const windows = "line one\nline two";\n', 'Windows line ends are not carried into WSL');
    if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700, 'the folder is the person\'s alone');
    const reply = JSON.parse(out.trim().split('\n').pop()!);
    assert.equal(reply.node, process.versions.node);
    assert.equal(fs.realpathSync(reply.cwd), fs.realpathSync(home), 'the host starts in the home folder');
    assert.deepEqual(JSON.parse(reply.line), said, 'the office and the token arrive on the input, untouched');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('without a Node.js that is new enough the host says so in words, and nothing else runs', { skip: !hasBash }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-wslhost-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  // An old Node.js on PATH (as a distribution ships it), and the tools the script itself uses.
  fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  for (const tool of ['mkdir', 'chmod', 'cat', 'dirname', 'printf']) {
    const found = spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
    if (found.startsWith('/')) fs.symlinkSync(found, path.join(bin, tool));
  }
  try {
    const child = spawn(bashPath, ['-s'], { env: { HOME: home, PATH: bin }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stdin.write(bootstrap({ 'personal-host-cli.cjs': 'process.exit(7)\n' }));
    child.stdin.end('{}\n');
    const code = await new Promise((resolve) => child.on('exit', resolve));
    assert.equal(code, 0);
    const state = JSON.parse(out.trim().split('\n').pop()!);
    assert.equal(state.state, 'unavailable');
    assert.match(state.reason, /Node\.js 22\.18/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/** A WSL distribution with nothing in it: only the plain tools a fresh Ubuntu has (no Node.js, tmux or Claude Code). */
function bareDistribution(home: string, extra: Record<string, string> = {}): string {
  const bin = path.join(home, 'sysbin');
  fs.mkdirSync(bin);
  for (const tool of ['mkdir', 'chmod', 'cat', 'dirname', 'printf', 'cp', 'mv', 'uname', 'bash', 'rm']) {
    const found = spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
    if (found.startsWith('/')) fs.symlinkSync(found, path.join(bin, tool));
  }
  for (const [name, text] of Object.entries(extra)) fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  return bin;
}
/** The app's vendor/linux folder, for this machine's processor (or another one). */
function appTools(home: string, arch: string): string {
  const dir = path.join(home, 'app', 'vendor', 'linux');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'node'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'tmux'), '#!/bin/sh\necho "tmux 3.5a"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'VERSIONS'), `node 22.23.5, tmux 3.5a (static), linux-${arch}\n`);
  return dir;
}
const thisArch = () => (['x86_64', 'x64'].includes(spawnSync('uname', ['-m'], { encoding: 'utf8' }).stdout.trim()) ? 'x64' : 'arm64');
/** Stands in for the host: says which Node.js runs it and which tmux and claude it would start. */
const reportingHost = "const { execSync } = require('node:child_process'); const w = (c) => { try { return execSync('command -v ' + c, { shell: '/bin/sh' }).toString().trim(); } catch { return null; } }; console.log(JSON.stringify({ node: process.execPath, tmux: w('tmux'), claude: w('claude'), terminfo: process.env.TERMINFO_DIRS })); process.exit(0);\n";

async function runBootstrap(home: string, bin: string, tools: string | null) {
  const child = spawn(bashPath, ['-s'], { env: { HOME: home, PATH: bin }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  child.stdin.write(bootstrap({ 'personal-host-cli.cjs': reportingHost }, { tools } as never));
  child.stdin.end('{}\n');
  const code = await new Promise((resolve) => child.on('exit', resolve));
  return { code, err, lines: out.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) };
}

test('on a WSL with nothing in it the app puts in Node.js, tmux and Claude Code by itself, for this person only', { skip: !hasBash }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-wslhost-'));
  try {
    // curl hands out an installer that puts claude in ~/.local/bin, as claude.ai/install.sh does.
    const bin = bareDistribution(home, { curl: '#!/bin/sh\nprintf \'%s\\n\' \'mkdir -p "$HOME/.local/bin"; printf "#!/bin/sh\\n" > "$HOME/.local/bin/claude"; chmod 755 "$HOME/.local/bin/claude"\'\n' });
    const tools = appTools(home, thisArch());
    const first = await runBootstrap(home, bin, tools);
    assert.equal(first.code, 0, first.err);
    const said = first.lines.map((l) => l.reason).filter(Boolean);
    assert.ok(said.some((r) => /Setting up Node\.js and tmux/.test(r)), 'it says what it is doing');
    assert.ok(said.some((r) => /Installing Claude Code/.test(r)));
    const host = first.lines.pop();
    const own = path.join(home, '.orchestrator', 'tools');
    assert.equal(host.tmux, path.join(own, 'tmux'), 'the app\'s tmux, from the copy in the home folder (not from the Windows drive)');
    assert.equal(host.claude, path.join(home, '.local', 'bin', 'claude'));
    assert.match(host.terminfo, /\/usr\/share\/terminfo/);
    assert.equal(fs.readFileSync(path.join(own, 'VERSIONS'), 'utf8'), fs.readFileSync(path.join(tools, 'VERSIONS'), 'utf8'));
    // The next start copies nothing and installs nothing: it goes straight to the host.
    const again = await runBootstrap(home, bin, tools);
    assert.equal(again.lines.length, 1, JSON.stringify(again.lines));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('tools for another processor are not copied, and a Claude Code that will not install is said in words', { skip: !hasBash }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-wslhost-'));
  try {
    const wrong = appTools(home, thisArch() === 'x64' ? 'arm64' : 'x64');
    const none = await runBootstrap(home, bareDistribution(home), wrong);
    assert.equal(none.lines.pop().state, 'unavailable');
    assert.ok(!fs.existsSync(path.join(home, '.orchestrator', 'tools', 'node')));
    fs.rmSync(path.join(home, 'sysbin'), { recursive: true });
    fs.rmSync(path.join(home, 'app'), { recursive: true });
    // Node.js and tmux come; the installer fails (no network).
    const bin = bareDistribution(home, { curl: '#!/bin/sh\necho "curl: (6) Could not resolve host" >&2\nexit 6\n' });
    const failed = await runBootstrap(home, bin, appTools(home, thisArch()));
    const last = failed.lines.pop();
    assert.equal(last.state, 'unavailable');
    assert.match(last.reason, /Claude Code could not be installed/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Set up WSL starts wsl --install with nothing for cmd.exe to misread (it said "Windows cannot find \'up\'")', () => {
  const { file, args } = wslInstallCommand();
  // Node quotes an argument with a space as \"…\", which cmd.exe's start reads as words of their own.
  for (const a of [file, ...args]) assert.doesNotMatch(a, /[\s"]/, `no space or quote in ${JSON.stringify(a)}`);
  assert.ok(args.includes('wsl.exe') || file === 'wsl.exe');
  assert.ok(args.includes('--install'));
});
