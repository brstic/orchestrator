import { useEffect, useState } from 'react';

/** The newest macOS app the office offers (`GET /download`, docs/DOWNLOADS.md); nothing is shown when there is none. */
interface Mac {
  file: string;
  version: string;
  build: string;
  arch: string;
  bytes: number;
  url: string;
}

let asked: Promise<Mac | null> | null = null;
function newestMac(): Promise<Mac | null> {
  asked ??= fetch('/download', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j?.mac && typeof j.mac.url === 'string' && j.mac.url.startsWith('/download/') ? (j.mac as Mac) : null))
    .catch(() => null);
  return asked;
}

const archName = (a: string) => (a === 'arm64' ? 'Apple silicon (M1 and later)' : a === 'x64' ? 'Intel' : a);
const mb = (b: number) => `${Math.round(b / 1048576)} MB`;
/** "abc1234 2026-12-11T10:00Z" → "11 Dec 2026" */
function builtOn(build: string): string | null {
  const m = /(\d{4})-(\d{2})-(\d{2})T/.exec(build);
  if (!m) return null;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export default function AppDownload({ where }: { where: 'top' | 'end' }) {
  const [mac, setMac] = useState<Mac | null>(null);
  useEffect(() => {
    let live = true;
    void newestMac().then((m) => live && setMac(m));
    return () => {
      live = false;
    };
  }, []);
  if (!mac) return null;
  const on = builtOn(mac.build);
  return (
    <div className={`ent-download ent-download-${where}`} data-download="mac">
      <a className="ent-download-button" href={mac.url} download={mac.file}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
          <path d="M12 3v12m0 0-5-5m5 5 5-5M4 19h16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Download for macOS
      </a>
      <p className="ent-download-meta">
        {archName(mac.arch)} · {mb(mac.bytes)} · version {mac.version}
        {on ? `, built ${on}` : ''}
      </p>
      {where === 'end' && (
        <p className="ent-download-note">
          Open the disk image and drag Orchestrator into Applications. It is not notarized by Apple yet: the first time, right-click the app and choose <b>Open</b> (or allow it in System Settings → Privacy &amp; Security). Then use the invitation link you were given.
        </p>
      )}
    </div>
  );
}
