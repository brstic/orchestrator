import type { PulseStep, SessionPulse } from '@orchestrator/contracts';

/**
 * The Telegram message that says how a turn goes (docs/LIVE.md), in the language the person writes to the employee in,
 * drawn with Telegram's HTML: a bold head with an hourglass that turns at every edit, what they do this moment, what
 * they wrote, their newest thought as a quote, the steps done, and the counts in small letters.
 *
 * The words of the message are the office's and follow the person; what comes from the employee — their thought, what
 * they wrote, a command's own description — stays as they wrote it. Steps of the tools the office knows are said anew
 * in the person's language from their tool and target (`PulseStep.tool`, `target`).
 */

export type ChatLang = 'en' | 'sr' | 'sr-Cyrl';

const SR_WORDS = new Set('je da li sta šta sto što kako ovo ono nije ima imam mi ti se za sam si smo su može moze mozes možeš uradi uradio napravi pogledaj proveri molim hvala gde gdje zašto zasto koji koja koje sve samo jos još ali ili kad kada sada sad treba trebam evo ajde aj bre ok dobro super nesto nešto ne nisam radi radiš radis'.split(' '));
/** Russian words Serbian does not have (a Russian message without the letters Serbian lacks). */
const RU_WORDS = new Set('что это где почему пожалуйста есть нет мне вы сделай посмотри происходит сейчас только хорошо спасибо можно нужно'.split(' '));
const EN_WORDS = new Set('the is are a an to and of you your please can could what how it this that do does with for on in i we have has be there check make look why when where which all just now'.split(' '));

/**
 * The language of what a person wrote: Serbian in Cyrillic or in Latin letters (by its letters and its small words),
 * else English. `before`: the language they wrote in last (kept when this message says nothing either way: "ok", a picture).
 */
export function chatLanguage(text: string, before: ChatLang | null = null): ChatLang {
  const t = text.toLowerCase();
  const cyrillic = (t.match(/[Ѐ-ӿ]/g) ?? []).length;
  const latin = (t.match(/[a-zčćšžđ]/g) ?? []).length;
  // (Russian, Ukrainian, Bulgarian have letters Serbian does not: those are not Serbian, and fall back to English.)
  if (cyrillic > latin) return /[ыэъёщяюєіїґ]/.test(t) || t.split(/[^\u0400-\u04ff]+/).some((w) => RU_WORDS.has(w)) ? 'en' : 'sr-Cyrl';
  if (/[čćšžđ]/.test(t)) return 'sr';
  const words = t.split(/[^a-z]+/).filter(Boolean);
  const sr = words.filter((w) => SR_WORDS.has(w)).length;
  const en = words.filter((w) => EN_WORDS.has(w)).length;
  if (sr > en) return 'sr';
  if (en > sr) return 'en';
  return before ?? 'en';
}

interface Words {
  queued: (name: string) => string;
  working: string;
  doing: Record<string, string>;
  steps: (n: number) => string;
  tokens: (n: string) => string;
  phase: Record<string, string>;
  trouble: string;
  tool: Record<string, string>;
}

const EN: Words = {
  queued: (name) => `${name} is finishing something else first — your message is next.`,
  working: 'is working',
  doing: { thinking: 'Thinking', planning: 'Planning', reading: 'Reading', researching: 'Looking things up', reviewing: 'Reviewing', coding: 'Writing', debugging: 'Debugging', testing: 'Running the tests', running_command: 'Running', waiting_command: 'A command is running', delegating: 'Working with helpers', waiting_answer: 'Waiting for a decision', needs_approval: 'Waiting for approval', waiting_input: 'Waiting', meeting: 'In a meeting' },
  steps: (n) => `${n} ${n === 1 ? 'step' : 'steps'}`,
  tokens: (n) => `${n} tokens`,
  phase: {},
  trouble: 'The API is not answering — trying again',
  tool: { Read: 'Read', Edit: 'Edit', MultiEdit: 'Edit', Write: 'Write', NotebookEdit: 'Edit', Grep: 'Search', Glob: 'Find files', WebFetch: 'Open', WebSearch: 'Search the web', Bash: 'Run', Task: 'Helper', Agent: 'Helper' },
};

const SR: Words = {
  queued: (name) => `${name} prvo završava nešto drugo — tvoja poruka je sledeća.`,
  working: 'radi',
  doing: { thinking: 'Razmišlja', planning: 'Planira', reading: 'Čita', researching: 'Istražuje', reviewing: 'Pregleda', coding: 'Piše', debugging: 'Traži grešku', testing: 'Pokreće testove', running_command: 'Pokreće', waiting_command: 'Komanda radi', delegating: 'Radi sa pomoćnicima', waiting_answer: 'Čeka odluku', needs_approval: 'Čeka odobrenje', waiting_input: 'Čeka', meeting: 'Na sastanku' },
  steps: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'korak' : 'koraka'}`,
  tokens: (n) => `${n} tokena`,
  phase: { 'still thinking': 'i dalje razmišlja', 'thinking more': 'razmišlja duže', 'thinking some more': 'razmišlja još', 'deep in thought': 'duboko zamišljen' },
  trouble: 'API ne odgovara — pokušava ponovo',
  tool: { Read: 'Čita', Edit: 'Menja', MultiEdit: 'Menja', Write: 'Piše', NotebookEdit: 'Menja', Grep: 'Traži', Glob: 'Traži fajlove', WebFetch: 'Otvara', WebSearch: 'Pretražuje web', Bash: 'Pokreće', Task: 'Pomoćnik', Agent: 'Pomoćnik' },
};

const CYR: Record<string, string> = { a: 'а', b: 'б', c: 'ц', č: 'ч', ć: 'ћ', d: 'д', đ: 'ђ', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'ј', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', r: 'р', s: 'с', š: 'ш', t: 'т', u: 'у', v: 'в', z: 'з', ž: 'ж' };
/** Serbian Latin letters to Cyrillic (lj, nj, dž as one letter), keeping the case; for the office's own words only. */
export function toCyrillic(text: string): string {
  return text.replace(/dž|Dž|DŽ|lj|Lj|LJ|nj|Nj|NJ|[a-zčćđšž]/gi, (m) => {
    const l = m.toLowerCase();
    const c = l === 'dž' ? 'џ' : l === 'lj' ? 'љ' : l === 'nj' ? 'њ' : (CYR[l] ?? m);
    return m[0] === m[0]!.toUpperCase() && m[0] !== m[0]!.toLowerCase() ? c.toUpperCase() : c;
  });
}
const SR_CYRL: Words = {
  queued: (name) => `${name} ${toCyrillic('prvo završava nešto drugo — tvoja poruka je sledeća.')}`,
  working: toCyrillic(SR.working),
  doing: Object.fromEntries(Object.entries(SR.doing).map(([k, v]) => [k, toCyrillic(v)])),
  steps: (n) => toCyrillic(SR.steps(n)),
  tokens: (n) => `${n} ${toCyrillic('tokena')}`,
  phase: Object.fromEntries(Object.entries(SR.phase).map(([k, v]) => [k, toCyrillic(v)])),
  trouble: `API ${toCyrillic('ne odgovara — pokušava ponovo')}`,
  tool: Object.fromEntries(Object.entries(SR.tool).map(([k, v]) => [k, toCyrillic(v)])),
};

const WORDS: Record<ChatLang, Words> = { en: EN, sr: SR, 'sr-Cyrl': SR_CYRL };

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const code = (s: string): string => `<code>${esc(s)}</code>`;

/** "8 s", "2 min 05 s", "1 h 12 min" (the same in both languages). */
export function tookFor(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
}

/** "8.2k" in English, "8,2k" in Serbian. */
function kilo(n: number, lang: ChatLang): string {
  const s = n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k` : String(n);
  return lang === 'en' ? s : s.replace('.', ',');
}

/** A step in the person's language: a known tool by its word and what it was at; anything else as the employee's step said it. */
function stepHtml(step: PulseStep, w: Words, lang: ChatLang): string {
  const verb = step.tool ? w.tool[step.tool] : undefined;
  if (!verb || !step.target) return esc(step.text);
  // (In English a command keeps the words Claude Code gave it, when it gave some; in Serbian the command itself.)
  if (step.tool === 'Bash' && lang === 'en' && !step.text.startsWith('$ ')) return esc(step.text);
  const target = step.target.length > 70 ? `${step.target.slice(0, 69)}…` : step.target;
  return `${esc(verb)} ${step.tool === 'Grep' || step.tool === 'WebSearch' ? `„${esc(target)}“` : code(target)}`;
}

const TOOL_ACTIVITY = new Set(['reading', 'coding', 'debugging', 'testing', 'running_command', 'researching']);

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
  const w = WORDS[p.lang];
  if (p.queued) return `⏳ <i>${esc(w.queued(p.name))}</i>`;
  const pulse = p.pulse;
  const since = pulse ? Date.parse(pulse.since) : (p.since ?? p.now);
  const glass = (p.tick ?? 0) % 2 ? '⌛' : '⏳';
  const parts: string[] = [`${glass} <b>${esc(p.name)} ${esc(w.working)}</b> · ${tookFor(p.now - since)}`];
  const recent = pulse?.recent ?? [];
  // What they do this moment: the step in hand when a tool runs, else the activity in words (with whom they wait).
  const inHand = p.activity && TOOL_ACTIVITY.has(p.activity) && recent.length ? recent[recent.length - 1]! : null;
  const done = inHand ? recent.slice(0, -1) : recent;
  const doing = p.activity ? w.doing[p.activity] : undefined;
  if (inHand) parts.push(`▸ ${stepHtml(inHand, w, p.lang)}`);
  else if (doing) parts.push(`▸ <b>${esc(doing)}</b>${p.detail?.trim() && !TOOL_ACTIVITY.has(p.activity!) && p.activity !== 'thinking' ? ` — ${esc(p.detail.trim())}` : '…'}`);
  const mind: string[] = [];
  if (p.said) mind.push(`💬 ${esc(p.said)}`);
  if (pulse?.thought) mind.push(`<blockquote>💭 <i>${esc(pulse.thought)}</i></blockquote>`);
  if (mind.length) parts.push('', ...mind);
  const steps = done.slice(-3).map((s) => `✓ ${stepHtml(s, w, p.lang)}`);
  const phase = pulse?.line?.phase && !/^thinking$/.test(pulse.line.phase) && !/^(ran|running) tool/.test(pulse.line.phase) && !/^thought for/.test(pulse.line.phase) ? (w.phase[pulse.line.phase] ?? pulse.line.phase) : '';
  const facts = [pulse?.steps ? w.steps(pulse.steps) : '', pulse?.line?.tokens ? w.tokens(kilo(pulse.line.tokens, p.lang)) : '', phase].filter(Boolean);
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
