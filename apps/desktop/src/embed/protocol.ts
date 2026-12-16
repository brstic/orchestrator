/**
 * External Rent's chat (`docs/EMBED.md`): what the chat's page and the loader on a website say to each other, and the
 * small rules both sides share. Kept apart from React so that it can be tested alone.
 *
 * The loader (`public/embed.js`, on the website's page) puts the chat's page in a frame and speaks to it with
 * `postMessage` — only to the frame it made, at the office's origin; the page answers only its parent.
 */
import type { Appearance } from '@orchestrator/contracts';

/** How a website's chat looks and who answers (`GET /embed/v1/:key/config`). */
export interface ChatConfig {
  name: string;
  title: string;
  greeting: string;
  color: string;
  position: 'right' | 'left';
  theme: 'dark' | 'light' | 'auto';
  launcher: string;
  paused: boolean;
  agent: ChatAgent | null;
  office: string;
}

export interface ChatAgent {
  name: string;
  title: string;
  appearance: Appearance | null;
  state: string;
  busy: boolean;
  doing: string | null;
  rest: 'asleep' | 'waking' | null;
}

/** A line of a visitor's conversation, as the office shows it to them. */
/** How the employee's answer to this visitor goes (the server's `VisitLive`, docs/LIVE.md "Website chat"). */
export interface ChatLive {
  since: string;
  steps: number;
  lang: 'en' | 'sr' | 'sr-Cyrl';
  activity: string | null;
  trail: Array<{ tool: string }>;
  trouble: boolean;
}

export interface ChatLine {
  id: string;
  from: 'visitor' | 'agent' | 'note';
  text: string;
  ts: string;
  /** How far the visitor's own line got: queued, sent, confirmed (the employee has it), failed. */
  delivery?: string;
}

/** The loader to the chat. */
export type ToChat =
  | { orch: 'init'; token: string | null; name: string | null; page: string | null; open: boolean; mode: 'bubble' | 'inline' }
  | { orch: 'open' }
  | { orch: 'close' }
  | { orch: 'send'; text: string }
  | { orch: 'name'; name: string | null };

/** The chat to the loader. */
export type FromChat =
  | { orch: 'ready' }
  | { orch: 'token'; token: string | null }
  | { orch: 'message'; line: { from: 'agent' | 'note'; text: string; ts: string } }
  | { orch: 'unread'; count: number }
  | { orch: 'close' }
  | { orch: 'config'; color: string; position: 'right' | 'left'; title: string };

export function isToChat(v: unknown): v is ToChat {
  return !!v && typeof v === 'object' && typeof (v as { orch?: unknown }).orch === 'string' && ['init', 'open', 'close', 'send', 'name'].includes((v as { orch: string }).orch);
}

/** New lines into what is shown: in order, each once (`whole`: these are all of them, from the start). */
export function mergeLines(shown: ChatLine[], fresh: ChatLine[], whole: boolean): ChatLine[] {
  if (whole) return fresh;
  if (!fresh.length) return shown;
  const at = new Map(shown.map((l, i) => [l.id, i]));
  const out = shown.slice();
  for (const l of fresh) {
    const i = at.get(l.id);
    if (i === undefined) {
      at.set(l.id, out.length);
      out.push(l);
    } else out[i] = l;
  }
  return out;
}

/** How far a visitor's lines got, told again with each answer: written into what is shown. */
export function withDelivery(shown: ChatLine[], pending: ChatLine[]): ChatLine[] {
  if (!pending.length) return shown;
  const by = new Map(pending.map((l) => [l.id, l.delivery]));
  return shown.map((l) => (by.has(l.id) && by.get(l.id) !== l.delivery ? { ...l, delivery: by.get(l.id) } : l));
}

/**
 * Is the employee working on an answer to the visitor now (the dots)? Their last word is the visitor's and the employee
 * has it (or is waking up for it). A message still waiting while they finish something else is not "typing" (`waiting`).
 */
export function answering(lines: ChatLine[], agent: ChatAgent | null): boolean {
  const last = lines[lines.length - 1];
  if (!last || last.from !== 'visitor' || !agent) return false;
  if (agent.rest === 'waking') return true;
  return last.delivery === 'sent' || last.delivery === 'confirmed' || (last.delivery === undefined && agent.busy);
}

/** The visitor's last message waits in line: the employee is busy with something else and has not taken it yet. */
export function waiting(lines: ChatLine[], agent: ChatAgent | null): boolean {
  const last = lines[lines.length - 1];
  return !!agent && !!last && last.from === 'visitor' && last.delivery === 'queued' && agent.rest !== 'waking' && agent.state !== 'away';
}

/** What is said under the employee's name in the chat's heading. */
export function stateWords(config: Pick<ChatConfig, 'paused' | 'agent'>, typing: boolean): string {
  const a = config.agent;
  if (config.paused) return 'Closed for now';
  if (!a) return 'Not available';
  if (typing) return a.rest === 'waking' ? 'Waking up…' : 'Typing…';
  if (a.rest === 'asleep') return 'Resting — your message wakes them';
  if (a.rest === 'waking') return 'Waking up…';
  if (a.state === 'away') return 'Away — they answer when back';
  return 'Online';
}

/** Black or white, whichever reads on this colour (WCAG's relative luminance). */
export function inkOn(hex: string): '#ffffff' | '#0b0d12' {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#ffffff';
  const n = parseInt(m[1]!, 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // (White when it reads well enough — 4:1 — or better than black: a brand's violet or blue keeps white words on it.)
  const white = 1.05 / (L + 0.05);
  return white >= 4 || white >= (L + 0.05) / 0.05 ? '#ffffff' : '#0b0d12';
}
