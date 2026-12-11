/**
 * The tools a Windows PC needs to have employees of its own — Node.js and tmux, for Linux, the inside of WSL — made
 * ready once for the Windows app to carry (docs/DOWNLOADS.md, "Windows: what the app sets up"). The app copies them into
 * the person's WSL distribution: nothing is installed there by hand, and nothing needs a password.
 *
 *   node    the official Linux build from nodejs.org, checked against nodejs.org's SHASUMS256.txt
 *   tmux    built from tmux's release source (SHA-256 pinned below) in an Alpine container, linked statically with
 *           musl, libevent and ncurses: one file that runs on any Linux of that architecture
 *
 * Needs Docker (on a Mac: `colima start`). Kept in .orchestrator-dev/linux-tools/<arch>/, made again only when a version
 * below changes.
 *   node scripts/linux-tools.mjs [x64|arm64]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NODE_VERSION } from './mac-tools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMUX = { version: '3.5a', url: 'https://github.com/tmux/tmux/releases/download/3.5a/tmux-3.5a.tar.gz', sha256: '16216bd0877170dfcc64157085ba9013610b12b082548c7c9542cc0103198951' };
/** The container tmux is built in (pinned: the same build every time). */
const ALPINE = 'alpine:3.20';

const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function download(url, dest) {
  if (fs.existsSync(dest)) return dest;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not download ${url}: HTTP ${res.status}`);
  fs.writeFileSync(`${dest}.part`, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(`${dest}.part`, dest);
  return dest;
}

/** `{ dir, node, tmux }` for Linux on `arch` (x64 or arm64), made if they are not there yet. */
export async function linuxTools({ arch = 'x64', log = console.log } = {}) {
  if (!['x64', 'arm64'].includes(arch)) throw new Error(`no Linux tools for ${arch}`);
  const dir = path.join(root, '.orchestrator-dev', 'linux-tools', arch);
  const stamp = `node ${NODE_VERSION}, tmux ${TMUX.version} (static, ${ALPINE}), linux-${arch}`;
  const node = path.join(dir, 'node');
  const tmux = path.join(dir, 'tmux');
  if (fs.existsSync(node) && fs.existsSync(tmux) && fs.existsSync(path.join(dir, 'VERSIONS')) && fs.readFileSync(path.join(dir, 'VERSIONS'), 'utf8').trim() === stamp) return { dir, node, tmux };
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cache = path.join(root, '.orchestrator-dev', 'linux-tools', 'downloads');
  fs.mkdirSync(cache, { recursive: true });

  // ── Node.js ──
  const nodeTar = `node-v${NODE_VERSION}-linux-${arch}.tar.gz`;
  const sums = fs.readFileSync(await download(`https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt`, path.join(cache, `node-v${NODE_VERSION}-SHASUMS256.txt`)), 'utf8');
  const expected = new RegExp(`^([0-9a-f]{64})\\s+${nodeTar.replace(/\./g, '\\.')}$`, 'm').exec(sums)?.[1];
  if (!expected) throw new Error(`${nodeTar} is not in nodejs.org's SHASUMS256.txt`);
  const nodeFile = await download(`https://nodejs.org/dist/v${NODE_VERSION}/${nodeTar}`, path.join(cache, nodeTar));
  if (sha(nodeFile) !== expected) {
    fs.rmSync(nodeFile, { force: true });
    throw new Error(`${nodeTar}: checksum mismatch`);
  }
  // (Under the repository, not the system's temp folder: a Mac's Docker VM sees only the home folder.)
  const work = fs.mkdtempSync(path.join(root, '.orchestrator-dev', 'linux-tools', 'work-'));
  try {
    execFileSync('tar', ['-xzf', nodeFile, '-C', work, `node-v${NODE_VERSION}-linux-${arch}/bin/node`]);
    fs.copyFileSync(path.join(work, `node-v${NODE_VERSION}-linux-${arch}/bin/node`), node);
    fs.chmodSync(node, 0o755);
    log(`node ${NODE_VERSION} linux-${arch} (nodejs.org, checksum verified)`);

    // ── tmux, static ──
    const tmuxTar = await download(TMUX.url, path.join(cache, path.basename(TMUX.url)));
    if (sha(tmuxTar) !== TMUX.sha256) {
      fs.rmSync(tmuxTar, { force: true });
      throw new Error(`tmux ${TMUX.version}: checksum mismatch`);
    }
    fs.copyFileSync(tmuxTar, path.join(work, 'tmux.tar.gz'));
    const platform = arch === 'arm64' ? 'linux/arm64' : 'linux/amd64';
    const build = [
      'set -e',
      'apk add --no-cache build-base libevent-dev libevent-static ncurses-dev ncurses-static bison >/dev/null',
      'cd /tmp && tar -xzf /work/tmux.tar.gz && cd tmux-*',
      // (The terminal descriptions are looked for where Debian and Ubuntu keep them too: see TERMINFO_DIRS in wsl-host.cjs.)
      './configure --enable-static --disable-utf8proc >/dev/null',
      'make -j4 >/dev/null',
      'strip tmux',
      'cp tmux /work/tmux',
    ].join(' && ');
    execFileSync('docker', ['run', '--rm', '--platform', platform, '-v', `${work}:/work`, ALPINE, 'sh', '-c', build], { stdio: ['ignore', 'ignore', 'inherit'] });
    fs.copyFileSync(path.join(work, 'tmux'), tmux);
    fs.chmodSync(tmux, 0o755);
    // Static: no interpreter, nothing to load (checked by the ELF header, without running it).
    const elf = fs.readFileSync(tmux);
    const progHeaders = elf.readBigUInt64LE(0x20);
    const count = elf.readUInt16LE(0x38);
    const size = elf.readUInt16LE(0x36);
    for (let i = 0; i < count; i++) if (elf.readUInt32LE(Number(progHeaders) + i * size) === 3) throw new Error('tmux was not linked statically (it names an interpreter)');
    log(`tmux ${TMUX.version} linux-${arch} (static, built from source in ${ALPINE})`);
    fs.writeFileSync(path.join(dir, 'VERSIONS'), `${stamp}\n`);
    return { dir, node, tmux };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const arch of process.argv.slice(2).length ? process.argv.slice(2) : ['x64', 'arm64']) console.log((await linuxTools({ arch })).dir);
}
