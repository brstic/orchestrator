import { useEffect, useState } from 'react';

/** What the office offers for download (`GET /download`, docs/DOWNLOADS.md); nothing is shown when there is none. */
interface Download {
  file: string;
  version: string;
  build: string;
  arch: string;
  bytes: number;
  url: string;
}
interface Offered {
  mac: Download | null;
  windows: Download[];
}

const valid = (d: unknown): d is Download => !!d && typeof (d as Download).url === 'string' && (d as Download).url.startsWith('/download/');

let asked: Promise<Offered> | null = null;
function offered(): Promise<Offered> {
  asked ??= fetch('/download', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => ({ mac: valid(j?.mac) ? j.mac : null, windows: Array.isArray(j?.windows) ? j.windows.filter(valid) : [] }))
    .catch(() => ({ mac: null, windows: [] }));
  return asked;
}

const macArch = (a: string) => (a === 'arm64' ? 'Apple silicon (M1 and later)' : a === 'x64' ? 'Intel' : a);
const winArch = (a: string) => (a === 'arm64' ? 'ARM' : a === 'x64' ? '64-bit (most PCs)' : a);
const mb = (b: number) => `${Math.round(b / 1048576)} MB`;
/** "abc1234 2026-12-11T10:00Z" → "11 Dec 2026" */
function builtOn(build: string): string | null {
  const m = /(\d{4})-(\d{2})-(\d{2})T/.exec(build);
  if (!m) return null;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const Arrow = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
    <path d="M12 3v12m0 0-5-5m5 5 5-5M4 19h16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The visitor's own system, to put its button first (a guess from the browser; both are always there). */
const onWindows = () => typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

export default function AppDownload({ where }: { where: 'top' | 'end' }) {
  const [got, setGot] = useState<Offered | null>(null);
  useEffect(() => {
    let live = true;
    void offered().then((o) => live && setGot(o));
    return () => {
      live = false;
    };
  }, []);
  if (!got || (!got.mac && !got.windows.length)) return null;
  const { mac } = got;
  const win = got.windows.find((w) => w.arch === 'x64') ?? got.windows[0];
  const winOther = got.windows.filter((w) => w !== win);

  const macBlock = mac && (
    <div className="ent-download-one" data-download="mac" key="mac">
      <a className="ent-download-button" href={mac.url} download={mac.file}>
        <Arrow />
        Download for macOS
      </a>
      <p className="ent-download-meta">
        {macArch(mac.arch)} · {mb(mac.bytes)} · version {mac.version}
        {builtOn(mac.build) ? `, built ${builtOn(mac.build)}` : ''}
      </p>
    </div>
  );
  const winBlock = win && (
    <div className="ent-download-one" data-download="windows" key="windows">
      <a className="ent-download-button" href={win.url} download={win.file}>
        <Arrow />
        Download for Windows
      </a>
      <p className="ent-download-meta">
        {winArch(win.arch)} · {mb(win.bytes)} · version {win.version} · not yet tried on Windows
        {winOther.map((w) => (
          <span key={w.file}>
            {' · '}
            <a href={w.url} download={w.file}>
              {winArch(w.arch)}
            </a>
          </span>
        ))}
      </p>
    </div>
  );

  return (
    <div className={`ent-download ent-download-${where}`}>
      <div className="ent-download-row">{onWindows() ? [winBlock, macBlock] : [macBlock, winBlock]}</div>
      {where === 'end' && (
        <>
          {mac && (
            <p className="ent-download-note">
              <b>macOS:</b> open the disk image and drag Orchestrator into Applications. It is not notarized by Apple yet: the first time, right-click the app and choose <b>Open</b> (or allow it in System Settings → Privacy &amp; Security). Then use the invitation link you were given.
            </p>
          )}
          {win && (
            <p className="ent-download-note">
              <b>Windows:</b> unzip it and run <b>Orchestrator.exe</b>. It is not signed yet: if Windows warns, choose <b>More info → Run anyway</b>. Then use the invitation link you were given. For a room of your own the app sets up Node.js, tmux and Claude Code inside WSL2 by itself; if WSL2 is not on the PC yet, the app offers to set it up (Windows asks your permission and wants a restart). This build has not been tried on a Windows PC yet.
            </p>
          )}
        </>
      )}
    </div>
  );
}
