/**
 * The tools a Mac needs to have employees of its own — Node.js and tmux — made ready once for the desktop app to
 * carry (docs/DOWNLOADS.md, "What the app brings along"). A member who opens the app has nothing to install: what is
 * already on their Mac is used, what is not comes from the app.
 *
 *   node    the official build from nodejs.org, checked against nodejs.org's SHASUMS256.txt
 *   tmux    built here from tmux's and libevent's release sources (checked against the SHA-256 pinned below), libevent
 *           linked in, ncurses from macOS itself — so the binary needs nothing that is not on every Mac
 *
 * Kept in .orchestrator-dev/mac-tools/<arch>/ and made again only when a version below changes.
 *   node scripts/mac-tools.mjs        make them (package.mjs calls `macTools()` itself)
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const NODE_VERSION = '22.23.5';
const TMUX = { version: '3.5a', url: 'https://github.com/tmux/tmux/releases/download/3.5a/tmux-3.5a.tar.gz', sha256: '16216bd0877170dfcc64157085ba9013610b12b082548c7c9542cc0103198951' };
const LIBEVENT = { version: '2.1.12-stable', url: 'https://github.com/libevent/libevent/releases/download/release-2.1.12-stable/libevent-2.1.12-stable.tar.gz', sha256: '92e6de1be9ec176428fd2367677e61ceffc2ee1cb119035037a27d346b0403bb' };
/** The oldest macOS the tools run on. */
const MACOS_MIN = '12.0';

const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function download(url, dest) {
  if (fs.existsSync(dest)) return dest;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not download ${url}: HTTP ${res.status}`);
  fs.writeFileSync(`${dest}.part`, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(`${dest}.part`, dest);
  return dest;
}

function checked(file, expected, what) {
  const actual = sha(file);
  if (expected && actual !== expected) {
    fs.rmSync(file, { force: true });
    throw new Error(`${what}: checksum mismatch (expected ${expected}, got ${actual})`);
  }
  return actual;
}

/** `{ dir, node, tmux }` for this Mac's architecture, made if they are not there yet. */
export async function macTools({ arch = process.arch, log = console.log } = {}) {
  if (process.platform !== 'darwin') throw new Error('the Mac tools are made on a Mac');
  const nodeArch = arch === 'arm64' ? 'arm64' : 'x64';
  const dir = path.join(root, '.orchestrator-dev', 'mac-tools', arch);
  const stamp = `node ${NODE_VERSION}, tmux ${TMUX.version}, libevent ${LIBEVENT.version}, macOS ${MACOS_MIN}`;
  const node = path.join(dir, 'node');
  const tmux = path.join(dir, 'tmux');
  if (fs.existsSync(node) && fs.existsSync(tmux) && fs.readFileSync(path.join(dir, 'VERSIONS'), 'utf8').trim() === stamp) return { dir, node, tmux };
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cache = path.join(root, '.orchestrator-dev', 'mac-tools', 'downloads');
  fs.mkdirSync(cache, { recursive: true });

  // ── Node.js: nodejs.org's own build, checked against its published checksums ──
  const nodeTar = `node-v${NODE_VERSION}-darwin-${nodeArch}.tar.gz`;
  const sums = fs.readFileSync(await download(`https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt`, path.join(cache, `node-v${NODE_VERSION}-SHASUMS256.txt`)), 'utf8');
  const expected = new RegExp(`^([0-9a-f]{64})\\s+${nodeTar.replace(/\./g, '\\.')}$`, 'm').exec(sums)?.[1];
  if (!expected) throw new Error(`${nodeTar} is not in nodejs.org's SHASUMS256.txt`);
  checked(await download(`https://nodejs.org/dist/v${NODE_VERSION}/${nodeTar}`, path.join(cache, nodeTar)), expected, nodeTar);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-mac-tools-'));
  try {
    execFileSync('tar', ['-xzf', path.join(cache, nodeTar), '-C', work, `node-v${NODE_VERSION}-darwin-${nodeArch}/bin/node`]);
    fs.copyFileSync(path.join(work, `node-v${NODE_VERSION}-darwin-${nodeArch}/bin/node`), node);
    fs.chmodSync(node, 0o755);
    log(`node ${NODE_VERSION} (nodejs.org, checksum verified)`);

    // ── tmux: from source, libevent linked in ──
    const tmuxTar = checkedSource(await download(TMUX.url, path.join(cache, path.basename(TMUX.url))), TMUX, 'tmux');
    const libeventTar = checkedSource(await download(LIBEVENT.url, path.join(cache, path.basename(LIBEVENT.url))), LIBEVENT, 'libevent');
    const prefix = path.join(work, 'prefix');
    const cflags = `-arch ${arch} -mmacosx-version-min=${MACOS_MIN} -O2`;
    const env = { ...process.env, CFLAGS: cflags, LDFLAGS: `-arch ${arch} -mmacosx-version-min=${MACOS_MIN}`, MACOSX_DEPLOYMENT_TARGET: MACOS_MIN, PKG_CONFIG_PATH: path.join(prefix, 'lib', 'pkgconfig') };
    const sh = (cmd, cwd) => execFileSync('/bin/sh', ['-c', cmd], { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] });
    execFileSync('tar', ['-xzf', libeventTar, '-C', work]);
    const le = path.join(work, `libevent-${LIBEVENT.version}`);
    sh(`./configure --prefix='${prefix}' --disable-shared --enable-static --disable-openssl --disable-samples --disable-libevent-regress --disable-debug-mode`, le);
    sh(`make -j${os.cpus().length} && make install`, le);
    execFileSync('tar', ['-xzf', tmuxTar, '-C', work]);
    const tx = path.join(work, `tmux-${TMUX.version}`);
    sh(`./configure --prefix='${prefix}' --disable-utf8proc LIBEVENT_CFLAGS='-I${prefix}/include' LIBEVENT_LIBS='${prefix}/lib/libevent_core.a' LIBNCURSES_CFLAGS='' LIBNCURSES_LIBS='-lncurses'`, tx);
    sh(`make -j${os.cpus().length}`, tx);
    fs.copyFileSync(path.join(tx, 'tmux'), tmux);
    fs.chmodSync(tmux, 0o755);
    execFileSync('codesign', ['--force', '--sign', '-', tmux]);
    // Nothing but what every Mac has.
    const links = execFileSync('otool', ['-L', tmux], { encoding: 'utf8' }).split('\n').slice(1).map((l) => l.trim().split(' ')[0]).filter(Boolean);
    const foreign = links.filter((l) => !l.startsWith('/usr/lib/') && !l.startsWith('/System/'));
    if (foreign.length) throw new Error(`tmux links to libraries a Mac does not have: ${foreign.join(', ')}`);
    log(`tmux ${TMUX.version} (built from source, libevent ${LIBEVENT.version} linked in; links only to ${links.join(', ')})`);
    for (const [bin, args] of [[node, ['-p', 'process.versions.node']], [tmux, ['-V']]]) execFileSync(bin, args, { stdio: 'ignore' });
    fs.writeFileSync(path.join(dir, 'VERSIONS'), `${stamp}\n`);
    return { dir, node, tmux };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** A source archive with its SHA-256 pinned above; with none pinned yet, says what it is so it can be. */
function checkedSource(file, src, what) {
  const actual = checked(file, src.sha256, `${what} ${src.version}`);
  if (!src.sha256) console.log(`${what} ${src.version}: sha256 ${actual} — pin it in scripts/mac-tools.mjs`);
  return file;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t = await macTools();
  console.log(t.dir);
}
