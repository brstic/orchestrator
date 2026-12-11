/**
 * The desktop app, for download from the office's own address (docs/DOWNLOADS.md). `pnpm deploy:server` puts the
 * newest macOS disk image in `<data dir>/downloads/` with `latest.json` beside it; nothing else there is ever served.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface Download {
  file: string;
  version: string;
  build: string;
  arch: string;
  bytes: number;
  sha256: string;
}

const FILE = /^Orchestrator-[0-9][0-9A-Za-z.+-]{0,40}-(arm64|x64)\.dmg$/;

/** The newest macOS app as `latest.json` names it — only a file of the right shape, that is there. */
export function latestMac(dataDir: string): Download | null {
  const dir = path.join(dataDir, 'downloads');
  try {
    const mac = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'))?.mac;
    if (!mac || typeof mac.file !== 'string' || !FILE.test(mac.file)) return null;
    const st = fs.statSync(path.join(dir, mac.file));
    if (!st.isFile()) return null;
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    return { file: mac.file, version: text(mac.version, 40), build: text(mac.build, 80), arch: FILE.exec(mac.file)![1]!, bytes: st.size, sha256: /^[0-9a-f]{64}$/.test(mac.sha256) ? mac.sha256 : '' };
  } catch {
    return null;
  }
}

/** Where the file is, when `name` is exactly the newest one's name; null otherwise. */
export function downloadPath(dataDir: string, name: string): { path: string; download: Download } | null {
  const mac = latestMac(dataDir);
  if (!mac || name !== mac.file) return null;
  return { path: path.join(dataDir, 'downloads', mac.file), download: mac };
}
