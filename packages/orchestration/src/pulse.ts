import type { PulseStep, SessionPulse } from '@orchestrator/contracts';
import { redactSecrets, truncate } from '@orchestrator/contracts';

/**
 * The turn in progress, as it goes (`AgentSession.pulse`, `docs/LIVE.md`).
 *
 * A turn can think for minutes without running a single tool, and then nothing reaches the office: no hook fires, and
 * everyone waiting (the owner on Telegram, a client in the Rent portal) saw "thinking…" and nothing else. Three things
 * are known all the same, and they are put together here:
 *
 * - **the steps**: each tool the turn began (hooks), in words;
 * - **the newest thought**: the end of the thinking Claude Code wrote to its transcript before its latest step (read by
 *   the machine with the step, `orch_thought`);
 * - **the working line** Claude Code draws in its terminal — "✻ Cogitating… (1m 12s · ↓ 3.4k tokens · still thinking)" —
 *   and the line that replaces it when the API fails ("Overloaded · retrying in 12s · attempt 3/10"). The office
 *   already has every session's screen; the line is read from it. Only the interactive CLI draws it.
 *
 * Nothing here is kept: a pulse lives in memory and on the wire, from a turn's prompt to its end.
 */

/** How many of the newest steps a pulse carries. */
export const PULSE_STEPS = 6;

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const plain = (line: string): string => line.replace(ANSI, '').replace(/\s+$/, '');

/** "1h 2m 3s", "2m 05s", "45s" → seconds; null when it is not a duration. */
export function durationSeconds(text: string): number | null {
  const m = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/.exec(text.trim());
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** "↓ 3.4k tokens" → 3400; null when it is not a token count. */
export function tokenCount(text: string): number | null {
  const m = /^[↓↑]?\s*([\d.,]+)\s*([kKmM])?\s+tokens?$/.exec(text.trim());
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const k = m[2]?.toLowerCase();
  return Math.round(k === 'k' ? n * 1000 : k === 'm' ? n * 1_000_000 : n);
}

export interface WorkingLine {
  /** Claude Code's word for what it does ("Cogitating"), or the step of its plan in hand ("Running the tests"). */
  verb: string;
  seconds: number | null;
  tokens: number | null;
  /** "thinking", "deep in thought", "thought for 6s", "running tool for 12s"… */
  phase: string | null;
}

/**
 * Claude Code's working line, from the bottom of its screen: a spinner, a few words ending in "…", and in brackets the
 * time, the tokens and what it does. Only a line with such brackets counts (a conversation can hold "…" and brackets
 * too, but not a duration and a token count beside a spinner at the bottom of the screen).
 */
export function workingLine(lines: readonly string[]): WorkingLine | null {
  // (The line stands above the input box: among the last lines that have anything on them.)
  const tail = lines.map(plain).filter((l) => l.trim()).slice(-14);
  for (let i = tail.length - 1; i >= 0; i--) {
    const m = /^\s*[^\w\s(]{1,2}\s+(.{1,120}?)…\s*\((.+)\)\s*$/u.exec(tail[i]!);
    if (!m) continue;
    let seconds: number | null = null;
    let tokens: number | null = null;
    let phase: string | null = null;
    let known = false;
    for (const part of m[2]!.split(/\s+·\s+/)) {
      const p = part.trim();
      const d = durationSeconds(p);
      const t = d === null ? tokenCount(p) : null;
      if (d !== null && seconds === null) (seconds = d), (known = true);
      else if (t !== null) (tokens = t), (known = true);
      else if (/esc to interrupt|ctrl\+|to show|to hide/i.test(p)) known = true;
      else if (!phase && /^[a-z][a-z ]{2,40}(?:for \d+[hms][\dhms ]*)?$/i.test(p)) phase = p;
    }
    if (!known) continue;
    return { verb: m[1]!.trim(), seconds, tokens, phase };
  }
  return null;
}

/**
 * The API is failing and Claude Code waits to try again: the line it draws instead of its working line. Its own
 * words, without the spinner; null when there is none.
 */
export function troubleLine(lines: readonly string[]): string | null {
  const tail = lines.map(plain).filter((l) => l.trim()).slice(-14);
  for (let i = tail.length - 1; i >= 0; i--) {
    const l = tail[i]!;
    if (!/retrying in \d|retrying…|retrying once|will retry in|next try in|No response from the API|Waiting for API response|attempt \d+\/\d+/i.test(l)) continue;
    return truncate(redactSecrets(l.replace(/^\s*[^\w\s]{1,2}\s+/u, '').replace(/\s+/g, ' ').trim()), 160);
  }
  return null;
}

/** A new turn: nothing done yet. */
export function pulseStart(at: string): SessionPulse {
  return { since: at, steps: 0, recent: [], thought: null, thoughtAt: null, line: null, movedAt: null, trouble: null };
}

/** The turn began a tool. */
export function pulseStep(p: SessionPulse, text: string, at: string, what?: { tool: string; target: string | null }): SessionPulse {
  const step: PulseStep = { text: truncate(text, 160), at, ...(what ? { tool: what.tool, target: what.target } : {}) };
  return { ...p, steps: p.steps + 1, recent: [...p.recent, step].slice(-PULSE_STEPS), trouble: null };
}

/**
 * The end of a thought, short enough for one look: its last paragraph (what it is about to do), without Markdown marks,
 * secrets hidden, at most `max` characters. null when nothing is left.
 */
export function thoughtOf(text: string, max = 280): string | null {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*>]\s+|\d+[.)]\s+)/, '').replace(/[*_`]{1,3}/g, '').trim())
        .filter(Boolean)
        .join(' '),
    )
    .filter((p) => p.length > 0);
  const last = paragraphs[paragraphs.length - 1];
  if (!last) return null;
  return truncate(redactSecrets(last), max);
}

/** The turn's newest thought. */
export function pulseThought(p: SessionPulse, thought: string, at: string): SessionPulse {
  return thought === p.thought ? p : { ...p, thought, thoughtAt: at };
}

/**
 * What the screen says now. `changed`: 'news' when someone looking should see it at once (the line came or went,
 * its words or phase changed, the API began or stopped failing), 'tick' when only the time or the tokens moved,
 * null when nothing did.
 */
export function pulseScreen(p: SessionPulse, lines: readonly string[], at: string): { pulse: SessionPulse; changed: 'news' | 'tick' | null } {
  const w = workingLine(lines);
  const trouble = troubleLine(lines);
  const was = p.line;
  // (A screen without the line — a redraw, a dialog over it — keeps the last one read: it comes back with the next.)
  const line = w ? { ...w, at } : was;
  const moved = !!w && w.tokens !== null && w.tokens !== (was?.tokens ?? null);
  const news = trouble !== p.trouble || (!!w && (!was || w.verb !== was.verb || w.phase !== was.phase));
  const tick = !news && !!w && !!was && (w.seconds !== was.seconds || w.tokens !== was.tokens);
  if (!news && !tick) return { pulse: p, changed: null };
  return { pulse: { ...p, line, trouble, movedAt: moved ? at : p.movedAt }, changed: news ? 'news' : 'tick' };
}
