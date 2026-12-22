/**
 * What kind of thing a browser runs on, by what it says it is (its User-Agent) — to call a sign-in by a name its owner
 * knows ("iPhone · Safari") where it can be ended (docs/SIGN-IN.md, "Where a member is signed in"). A courtesy, never a
 * lock: a browser can claim to be anything, and who may enter is decided by passwords and tokens (`access.ts`).
 *
 * (Until docs/PHONE.md a phone was turned away here, before anything else was looked at.)
 */

/** A phone's browser. Tablets and computers are not: Android tablets do not say "Mobile", iPads say they are Macs. */
export function isPhone(userAgent: unknown): boolean {
  const ua = typeof userAgent === 'string' ? userAgent : '';
  return /\bMobi|\biPhone\b|\biPod\b|Windows Phone|Opera Mini|IEMobile|BlackBerry/i.test(ua);
}

/** A device in words, made only of the words below: nothing of what the browser sent is kept or shown. */
export function deviceOf(userAgent: unknown): string {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 600) : '';
  const on = /\biPhone\b|\biPod\b/.test(ua) ? 'iPhone'
    : /\biPad\b/.test(ua) ? 'iPad'
    : /Android/i.test(ua) ? (isPhone(ua) ? 'Android phone' : 'Android tablet')
    : isPhone(ua) ? 'Phone'
    : /Macintosh/.test(ua) ? (/Version\/[\d.]+ Safari/.test(ua) ? 'Mac or iPad' : 'Mac')
    : /Windows/.test(ua) ? 'Windows computer'
    : /CrOS/.test(ua) ? 'Chromebook'
    : /Linux|X11/.test(ua) ? 'Linux computer'
    : 'Unknown device';
  const by = /Electron/.test(ua) ? 'the app'
    : /Edg(e|A|iOS)?\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome'
    // (Opened from its Home Screen icon, an iPhone's page says neither Safari nor a version.)
    : /iPhone|iPad|iPod/.test(ua) && !/Safari/.test(ua) ? 'Home Screen'
    : /Safari/.test(ua) ? 'Safari'
    : '';
  return by ? `${on} · ${by}` : on;
}
