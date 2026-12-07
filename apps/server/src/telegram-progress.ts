import { LIVE_TOOL_ACTIVITY, LIVE_WORDS, kiloOf, stepWords, stepsNow, tookFor, type ChatLang, type LiveWords, type PulseStep, type SessionPulse } from '@orchestrator/contracts';

export { chatLanguage, toCyrillic, type ChatLang } from '@orchestrator/contracts';

/**
 * The Telegram message that says how a turn goes (docs/LIVE.md), in the language the person writes to the employee in,
 * drawn with Telegram's HTML: a bold head with an hourglass that turns at every edit, what they do this moment, what
 * they wrote, their newest thought as a quote, the steps done, and the counts in small letters.
 *
 * The words of the message are the office's and follow the person; what comes from the employee — their thought, what
 * they wrote, a command's own description — stays as they wrote it. Steps of the tools the office knows are said anew
 * in the person's language from their tool and target (`PulseStep.tool`, `target`).
 */

/** A step in the person's language, as Telegram HTML. */
function stepHtml(step: PulseStep, lang: ChatLang): string {
  const w = stepWords(step, lang);
  if (!w) return esc(step.text);
  return `${esc(w.verb)} ${w.quoted ? `„${esc(w.target)}“` : code(w.target)}`;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const code = (s: string): string => `<code>${esc(s)}</code>`;

export interface ProgressInput {
  name: string;
  lang: ChatLang;
  pulse: SessionPulse | null;
  now: number;
  /** When the person's message reached the session (the clock, when there is no pulse yet). */
  since?: number;
  /** Their message has not reached the session yet. */
  queued?: boolean;
  activity?: string | null;
  detail?: string | null;
  said?: string | null;
  /** How many times the message has been drawn: the hourglass turns with it. */
  tick?: number;
}

/**
 * The message, as Telegram HTML:
 *
 *   ⏳ Kira radi · 1 min 23 s
 *   ▸ Pokreće npm test
 *
 *   💬 Found it, fixing the validator.
 *   ┃ 💭 So the second trim drops the domain.
 *
 *   ✓ Čita src/login.ts
 *   ✓ Menja src/validate.ts
 *   4 koraka · 8,2k tokena · duboko zamišljen
 */
export function progressHtml(p: ProgressInput): string {
  const w: LiveWords = LIVE_WORDS[p.lang];
  if (p.queued) return `⏳ <i>${esc(w.queued(p.name))}</i>`;
  const pulse = p.pulse;
  const since = pulse ? Date.parse(pulse.since) : (p.since ?? p.now);
  const glass = (p.tick ?? 0) % 2 ? '⌛' : '⏳';
  const parts: string[] = [`${glass} <b>${esc(p.name)} ${esc(w.working)}</b> · ${tookFor(p.now - since)}`];
  const recent = pulse?.recent ?? [];
  // What they do this moment: the step in hand when a tool runs, else the activity in words (with whom they wait).
  const { inHand, done } = stepsNow(recent, p.activity);
  const doing = p.activity ? w.doing[p.activity] : undefined;
  if (inHand) parts.push(`▸ ${stepHtml(inHand, p.lang)}`);
  else if (doing) parts.push(`▸ <b>${esc(doing)}</b>${p.detail?.trim() && !LIVE_TOOL_ACTIVITY.has(p.activity!) && p.activity !== 'thinking' ? ` — ${esc(p.detail.trim())}` : '…'}`);
  const mind: string[] = [];
  if (p.said) mind.push(`💬 ${esc(p.said)}`);
  if (pulse?.thought) mind.push(`<blockquote>💭 <i>${esc(pulse.thought)}</i></blockquote>`);
  if (mind.length) parts.push('', ...mind);
  const steps = done.slice(-3).map((s) => `✓ ${stepHtml(s, p.lang)}`);
  const phase = pulse?.line?.phase && !/^thinking$/.test(pulse.line.phase) && !/^(ran|running) tool/.test(pulse.line.phase) && !/^thought for/.test(pulse.line.phase) ? (w.phase[pulse.line.phase] ?? pulse.line.phase) : '';
  const facts = [pulse?.steps ? w.steps(pulse.steps) : '', pulse?.line?.tokens ? w.tokens(kiloOf(pulse.line.tokens, p.lang)) : '', phase].filter(Boolean);
  if (steps.length || facts.length) parts.push('', ...steps);
  if (facts.length) parts.push(`<i>${esc(facts.join(' · '))}</i>`);
  if (pulse?.trouble) parts.push('', `⚠️ <b>${esc(w.trouble)}</b>`, `<i>${esc(pulse.trouble)}</i>`);
  return parts.join('\n');
}

/** The same without the marks (for `/status`, which is sent as plain text). */
export function progressPlain(p: ProgressInput): string {
  return progressHtml(p)
    .replace(/<\/?blockquote>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
