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
/** The Windows app: a zip of Orchestrator.exe and what it needs (`package.mjs --windows`). */
const WIN_FILE = /^orchestrator-desktop-[0-9][0-9A-Za-z.+-]{0,40}-windows-(arm64|x64)\.zip$/;

/** One entry of `latest.json`, when it names a file of that shape that is there. */
function entry(dir: string, raw: unknown, shape: RegExp): Download | null {
  const x = raw as Record<string, unknown> | null;
  if (!x || typeof x.file !== 'string' || !shape.test(x.file)) return null;
  try {
    const st = fs.statSync(path.join(dir, x.file));
    if (!st.isFile()) return null;
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    return { file: x.file, version: text(x.version, 40), build: text(x.build, 80), arch: shape.exec(x.file)![1]!, bytes: st.size, sha256: typeof x.sha256 === 'string' && /^[0-9a-f]{64}$/.test(x.sha256) ? x.sha256 : '' };
  } catch {
    return null;
  }
}

/** What the office offers: the newest macOS image and the newest Windows zips, as `latest.json` names them. */
export function latest(dataDir: string): { mac: Download | null; windows: Download[] } {
  const dir = path.join(dataDir, 'downloads');
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
    const windows = (Array.isArray(j?.windows) ? j.windows : []).slice(0, 4).map((w: unknown) => entry(dir, w, WIN_FILE)).filter((w: Download | null): w is Download => !!w);
    return { mac: entry(dir, j?.mac, FILE), windows };
  } catch {
    return { mac: null, windows: [] };
  }
}

/** The newest macOS app as `latest.json` names it — only a file of the right shape, that is there. */
export function latestMac(dataDir: string): Download | null {
  return latest(dataDir).mac;
}

/** Where the file is, when `name` is exactly the name of one offered now; null otherwise. */
export function downloadPath(dataDir: string, name: string): { path: string; download: Download; kind: 'mac' | 'windows' } | null {
  const all = latest(dataDir);
  if (all.mac && name === all.mac.file) return { path: path.join(dataDir, 'downloads', all.mac.file), download: all.mac, kind: 'mac' };
  const w = all.windows.find((x) => x.file === name);
  return w ? { path: path.join(dataDir, 'downloads', w.file), download: w, kind: 'windows' } : null;
}
