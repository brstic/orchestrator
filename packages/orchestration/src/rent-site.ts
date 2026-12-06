/**
 * External Rent (`docs/EMBED.md`): what a website the office put an employee on is — its key, the sites that may show
 * it, how its chat looks, its limits — and the counting that keeps strangers from spending the employee.
 *
 * Pure: no store, no engine. `Rent` keeps the sites (they are clients of a kind of their own) and their visitors.
 */
import crypto from 'node:crypto';
import type { RentSite } from '@orchestrator/contracts';
import { EngineError } from './core.ts';

export const SITE_LIMITS = { origins: 20, brief: 4000, title: 60, greeting: 400, launcher: 30, text: 2000, name: 40, visitors: 2000, perVisitorHour: 200, perDay: 20_000, newVisitorsPerHour: 30 };

export const SITE_DEFAULTS: Omit<RentSite, 'key' | 'origins' | 'title' | 'greeting'> = { brief: '', color: '#7c5cff', position: 'right', theme: 'auto', launcher: '', perVisitorHour: 30, perDay: 500, paused: false };

/** A key for the snippet: public (it stands in a page's source), long enough not to be guessed, and recognisable. */
export function newSiteKey(): string {
  return `orch_pk_${crypto.randomBytes(18).toString('base64url')}`;
}

/** Looks like a key the office makes (before anything is looked up with it). */
export function isSiteKey(s: unknown): s is string {
  return typeof s === 'string' && /^orch_pk_[A-Za-z0-9_-]{16,64}$/.test(s);
}

/**
 * A website as the owner types it — `shop.example.com`, `https://shop.example.com/pricing`, `localhost:3000` — as the
 * origin a browser sends (`https://shop.example.com`). `*`: any site. Null: not a website.
 */
export function originOf(input: string): string | null {
  const s = input.trim().replace(/\/+$/, '');
  if (!s) return null;
  if (s === '*') return '*';
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i.test(s);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `${local ? 'http' : 'https'}://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname || u.username || u.password) return null;
    // (A wildcard below one name: `*.example.com`.)
    if (u.hostname.startsWith('*.') ? !/^\*\.[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) : !/^([a-z0-9-]+\.)*[a-z0-9-]+$|^\[[0-9a-f:]+\]$/i.test(u.hostname)) return null;
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    // (`new URL` refuses `*.` in a host on some versions: read it by hand.)
    const m = /^(https?):\/\/\*\.([a-z0-9.-]+\.[a-z]{2,})(:\d+)?$/i.exec(withScheme);
    return m ? `${m[1]!.toLowerCase()}://*.${m[2]!.toLowerCase()}${m[3] ?? ''}` : null;
  }
}

/** May a page of this origin show the chat (and speak to its API from the browser)? */
export function originAllowed(site: Pick<RentSite, 'origins'>, origin: string | null | undefined): boolean {
  if (site.origins.includes('*')) return true;
  if (!origin) return false;
  const o = origin.toLowerCase();
  return site.origins.some((allowed) => {
    if (allowed === o) return true;
    const star = /^(https?):\/\/\*\.(.+)$/.exec(allowed);
    if (!star) return false;
    const m = /^(https?):\/\/([^/]+)$/.exec(o);
    return !!m && m[1] === star[1] && (m[2]!.endsWith(`.${star[2]}`) || m[2] === star[2]);
  });
}

/** `frame-ancestors` for the chat's page: the office itself (its own preview) and the sites allowed. */
export function frameAncestors(site: Pick<RentSite, 'origins'>): string {
  if (site.origins.includes('*')) return "frame-ancestors 'self' https: http:";
  return `frame-ancestors 'self' ${site.origins.join(' ')}`.trim();
}

const text = (v: unknown, max: number): string =>
  String(v ?? '')
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
const line = (v: unknown, max: number): string => text(v, max).replace(/[<>]/g, '').replace(/\s+/g, ' ');
const whole = (v: unknown, min: number, max: number, dflt: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt;
};

/** A site from what the owner sent, on top of what it was (`base`): every field checked. Throws in the owner's words. */
export function siteFrom(input: Record<string, unknown>, base: RentSite): RentSite {
  const out: RentSite = { ...base };
  if (input.origins !== undefined) {
    const list = Array.isArray(input.origins) ? input.origins.map(String) : String(input.origins ?? '').split(/[\s,]+/);
    const origins: string[] = [];
    for (const raw of list.filter((x) => x.trim())) {
      const o = originOf(raw);
      if (!o) throw new EngineError(`"${raw.trim().slice(0, 80)}" is not a website address: write it as shop.example.com or https://shop.example.com`);
      if (!origins.includes(o)) origins.push(o);
    }
    if (origins.length > SITE_LIMITS.origins) throw new EngineError(`at most ${SITE_LIMITS.origins} websites`);
    out.origins = origins.includes('*') ? ['*'] : origins;
  }
  if (input.brief !== undefined) out.brief = text(input.brief, SITE_LIMITS.brief);
  if (input.title !== undefined) out.title = line(input.title, SITE_LIMITS.title) || base.title;
  if (input.greeting !== undefined) out.greeting = text(input.greeting, SITE_LIMITS.greeting);
  if (input.launcher !== undefined) out.launcher = line(input.launcher, SITE_LIMITS.launcher);
  if (input.color !== undefined) {
    const c = String(input.color ?? '').trim();
    if (!/^#[0-9a-f]{6}$/i.test(c)) throw new EngineError('the colour is written as #rrggbb');
    out.color = c.toLowerCase();
  }
  if (input.position !== undefined) out.position = input.position === 'left' ? 'left' : 'right';
  if (input.theme !== undefined) out.theme = input.theme === 'dark' || input.theme === 'light' ? input.theme : 'auto';
  if (input.perVisitorHour !== undefined) out.perVisitorHour = whole(input.perVisitorHour, 1, SITE_LIMITS.perVisitorHour, base.perVisitorHour);
  if (input.perDay !== undefined) out.perDay = whole(input.perDay, 1, SITE_LIMITS.perDay, base.perDay);
  if (input.paused !== undefined) out.paused = input.paused === true;
  return out;
}

/** A visitor's name, if they give one: a short line, nothing that could pass for markup or for the office's own words. */
export function visitorName(v: unknown): string | null {
  return line(v, SITE_LIMITS.name).replace(/[[\]{}`*_#|]/g, '') || null;
}

/** What a visitor writes: kept as written, within the limit; control characters out. */
export function visitorText(v: unknown): string {
  return String(v ?? '')
    .replace(/\r\n/g, '\n')
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim()
    .slice(0, SITE_LIMITS.text);
}

/**
 * Counting what strangers do, in windows: so many in an hour for one visitor, so many in a day for a site, so many new
 * visitors in an hour from one address. Kept in memory — a restart of the office starts the counts again (said in
 * `docs/EMBED.md`).
 */
export class Counter {
  private hits = new Map<string, number[]>();
  private now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** How many were counted for this key within the window. */
  count(key: string, windowMs: number): number {
    const t = this.now();
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list.length;
  }

  /** Counted one more, if fewer than `max` are in the window; false (and not counted) when the window is full. */
  take(key: string, max: number, windowMs: number): boolean {
    if (this.count(key, windowMs) >= max) return false;
    const list = this.hits.get(key) ?? [];
    list.push(this.now());
    this.hits.set(key, list.slice(-Math.max(max, 1)));
    return true;
  }

  /** When the oldest in the window leaves it (ms from now): when one more may be counted. */
  freeIn(key: string, windowMs: number): number {
    const list = this.hits.get(key) ?? [];
    return list.length ? Math.max(0, windowMs - (this.now() - list[0]!)) : 0;
  }
}
