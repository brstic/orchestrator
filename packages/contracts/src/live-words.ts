/**
 * The words of a turn as it goes (docs/LIVE.md), in the language a person writes to the employee in — Serbian (Latin or
 * Cyrillic) or English — for the Telegram message (`apps/server/src/telegram-progress.ts`) and the Rent portal's card
 * (`RentPortal.tsx`). The office's words follow the person; what comes from the employee stays as they wrote it. Steps of
 * the tools the office knows are said anew from their tool and target (`PulseStep.tool`, `target`).
 */

export type ChatLang = 'en' | 'sr' | 'sr-Cyrl';

/**
 * Serbian words as people write them on a keyboard without the marks (šta → sta, zašto → zasto), and some with them:
 * the small words of every sentence and what is said to a colleague at work. Not words English has too ("to", "on",
 * "me", "a", "i", "no"): those decide nothing.
 */
const SR_WORDS = new Set(
  (
    'je da li ne sta šta sto što kako ovo ono ova ovaj taj ta te ti mi vi oni se si sam smo ste su bi bio bila bilo bude biti ' +
    'za sa s na u od do iz po pre posle kod kroz preko oko ka ako kao jer pa ili ali nego vec već jos još samo sve svi svaki nista ništa nesto nešto neki neka neko ' +
    'kad kada gde gdje zasto zašto koji koja koje kakav kakva koliko zato onda sada sad tada ovde ovdje tu tamo evo eto ' +
    'nije nisu nisam nema nemam nemoj nemojte ima imam imas imaš imamo imate hocu hoću hoces hoćeš hoce hoće moze može mozes možeš mogu moramo mora moras moraš treba trebam trebalo ' +
    'uradi uradio uradila uradite napravi napravio napravite pogledaj proveri provjeri sredi resi reši popravi dodaj obrisi obriši pokreni pusti stavi vrati posalji pošalji javi reci kazi kaži probaj probao ' +
    'molim hvala izvini brate bre aj ajde hajde jel jesi jeste jesu dobro lose loše bolje gore odlicno odlično ' +
    'mene tebe njega nje nas vas njih meni tebi njemu njoj nama vama njima moj moja moje tvoj tvoja tvoje nas naš nasa naša njegov njen ' +
    'radi radis radiš radimo rade radio radila posao zadatak greska greška opet uvek uvijek nikad stalno uporno malo mnogo vise više manje ' +
    'srpski srpskom srpskog engleski engleskom pricaj pričaj pricas pričaš pricam pričam kazem kažem pisem pišem odgovaraj odgovori odgovara'
  ).split(' '),
);
/** Russian words Serbian does not have (a Russian message without the letters Serbian lacks). */
const RU_WORDS = new Set('что это где почему пожалуйста есть нет мне вы сделай посмотри происходит сейчас только хорошо спасибо можно нужно'.split(' '));
const EN_WORDS = new Set('the is are an and of you your please can could would should what how it this that these those do does did with for in we have has had be been there check make look why when where which all just now was were will not but from about my our their they them he she his her if then than also only'.split(' '));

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

/** The office's own words for a turn as it goes, in one language. */
export interface LiveWords {
  queued: (name: string) => string;
  working: string;
  doing: Record<string, string>;
  steps: (n: number) => string;
  tokens: (n: string) => string;
  phase: Record<string, string>;
  trouble: string;
  tool: Record<string, string>;
  /** A step said without what it was at — for a website's visitors, who are not shown files or commands (docs/LIVE.md). */
  plain: Record<string, string>;
  /** The Rent portal's card (docs/LIVE.md): its head before anything is known, the tokens, the AI service failing. */
  workingOnIt: string;
  written: (n: string) => string;
  slow: (name: string) => string;
}

const EN: LiveWords = {
  queued: (name) => `${name} is finishing something else first — your message is next.`,
  working: 'is working',
  doing: { thinking: 'Thinking', planning: 'Planning', reading: 'Reading', researching: 'Looking things up', reviewing: 'Reviewing', coding: 'Writing', debugging: 'Debugging', testing: 'Running the tests', running_command: 'Running', waiting_command: 'A command is running', delegating: 'Working with helpers', waiting_answer: 'Waiting for a decision', needs_approval: 'Waiting for approval', waiting_input: 'Waiting', meeting: 'In a meeting' },
  steps: (n) => `${n} ${n === 1 ? 'step' : 'steps'}`,
  tokens: (n) => `${n} tokens`,
  phase: {},
  trouble: 'The API is not answering — trying again',
  tool: { Read: 'Read', Edit: 'Edit', MultiEdit: 'Edit', Write: 'Write', NotebookEdit: 'Edit', Grep: 'Search', Glob: 'Find files', WebFetch: 'Open', WebSearch: 'Search the web', Bash: 'Run', Task: 'Helper', Agent: 'Helper', ImageGeneration: 'Picture' },
  plain: { Read: 'Reads a file', Edit: 'Changes a file', MultiEdit: 'Changes a file', Write: 'Writes a file', NotebookEdit: 'Changes a notebook', Grep: 'Searches', Glob: 'Looks for files', WebFetch: 'Opens a web page', WebSearch: 'Searches the web', Bash: 'Runs a command', Task: 'Asks a helper', Agent: 'Asks a helper', ImageGeneration: 'Makes a picture' },
  workingOnIt: 'Working on it',
  written: (n) => `${n} tokens written`,
  slow: (name) => `The AI service is slow to answer right now — ${name} keeps trying. Nothing for you to do.`,
};

const SR: LiveWords = {
  queued: (name) => `${name} prvo završava nešto drugo — tvoja poruka je sledeća.`,
  working: 'radi',
  doing: { thinking: 'Razmišlja', planning: 'Planira', reading: 'Čita', researching: 'Istražuje', reviewing: 'Pregleda', coding: 'Piše', debugging: 'Traži grešku', testing: 'Pokreće testove', running_command: 'Pokreće', waiting_command: 'Komanda radi', delegating: 'Radi sa pomoćnicima', waiting_answer: 'Čeka odluku', needs_approval: 'Čeka odobrenje', waiting_input: 'Čeka', meeting: 'Na sastanku' },
  steps: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'korak' : 'koraka'}`,
  tokens: (n) => `${n} tokena`,
  phase: { 'still thinking': 'i dalje razmišlja', 'thinking more': 'razmišlja duže', 'thinking some more': 'razmišlja još', 'deep in thought': 'duboko zamišljen' },
  trouble: 'API ne odgovara — pokušava ponovo',
  tool: { Read: 'Čita', Edit: 'Menja', MultiEdit: 'Menja', Write: 'Piše', NotebookEdit: 'Menja', Grep: 'Traži', Glob: 'Traži fajlove', WebFetch: 'Otvara', WebSearch: 'Pretražuje web', Bash: 'Pokreće', Task: 'Pomoćnik', Agent: 'Pomoćnik', ImageGeneration: 'Slika' },
  plain: { Read: 'Čita fajl', Edit: 'Menja fajl', MultiEdit: 'Menja fajl', Write: 'Piše fajl', NotebookEdit: 'Menja svesku', Grep: 'Pretražuje', Glob: 'Traži fajlove', WebFetch: 'Otvara web stranicu', WebSearch: 'Pretražuje web', Bash: 'Pokreće komandu', Task: 'Pita pomoćnika', Agent: 'Pita pomoćnika', ImageGeneration: 'Pravi sliku' },
  workingOnIt: 'Radi na tome',
  written: (n) => `${n} napisanih tokena`,
  slow: (name) => `AI servis trenutno sporo odgovara — ${name} pokušava ponovo. Ne moraš ništa da radiš.`,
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
const SR_CYRL: LiveWords = {
  queued: (name) => `${name} ${toCyrillic('prvo završava nešto drugo — tvoja poruka je sledeća.')}`,
  working: toCyrillic(SR.working),
  doing: Object.fromEntries(Object.entries(SR.doing).map(([k, v]) => [k, toCyrillic(v)])),
  steps: (n) => toCyrillic(SR.steps(n)),
  tokens: (n) => `${n} ${toCyrillic('tokena')}`,
  phase: Object.fromEntries(Object.entries(SR.phase).map(([k, v]) => [k, toCyrillic(v)])),
  trouble: `API ${toCyrillic('ne odgovara — pokušava ponovo')}`,
  tool: Object.fromEntries(Object.entries(SR.tool).map(([k, v]) => [k, toCyrillic(v)])),
  plain: Object.fromEntries(Object.entries(SR.plain).map(([k, v]) => [k, toCyrillic(v)])),
  workingOnIt: toCyrillic(SR.workingOnIt),
  written: (n) => `${n} ${toCyrillic('napisanih tokena')}`,
  slow: (name) => `AI ${toCyrillic('servis trenutno sporo odgovara')} — ${name} ${toCyrillic('pokušava ponovo. Ne moraš ništa da radiš.')}`,
};

export const LIVE_WORDS: Record<ChatLang, LiveWords> = { en: EN, sr: SR, 'sr-Cyrl': SR_CYRL };

/** "8 s", "2 min 05 s", "1 h 12 min" (the same in both languages). */
export function tookFor(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
}

/** "8.2k" in English, "8,2k" in Serbian. */
export function kiloOf(n: number, lang: ChatLang): string {
  const s = n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k` : String(n);
  return lang === 'en' ? s : s.replace('.', ',');
}

/**
 * A step in the person's language: a known tool's word and what it was at (`quoted`: a search, said in quotes; else a
 * file or a command, said as code). null: say the step as the employee's step said it (`text`).
 */
export function stepWords(step: { text: string; tool?: string; target?: string | null }, lang: ChatLang): { verb: string; target: string; quoted: boolean } | null {
  const verb = step.tool ? LIVE_WORDS[lang].tool[step.tool] : undefined;
  if (!verb || !step.target) return null;
  // (In English a command keeps the words Claude Code gave it, when it gave some; in Serbian the command itself.)
  if (step.tool === 'Bash' && lang === 'en' && !step.text.startsWith('$ ')) return null;
  const target = step.target.length > 70 ? `${step.target.slice(0, 69)}…` : step.target;
  return { verb, target, quoted: step.tool === 'Grep' || step.tool === 'WebSearch' };
}

/** Activities in which the newest step is the one in hand (a tool runs), not one already done. */
export const LIVE_TOOL_ACTIVITY: ReadonlySet<string> = new Set(['reading', 'coding', 'debugging', 'testing', 'running_command', 'researching']);

/** The newest steps split into the one in hand (when a tool runs) and those done before it. */
export function stepsNow<T>(recent: readonly T[], activity: string | null | undefined): { inHand: T | null; done: T[] } {
  const inHand = activity && LIVE_TOOL_ACTIVITY.has(activity) && recent.length ? recent[recent.length - 1]! : null;
  return { inHand, done: inHand ? recent.slice(0, -1) : [...recent] };
}

/**
 * What an employee is told with a person's message in Serbian (2026-12-07; the owner: "why do the agents keep talking
 * to me in English — if I talk to them in Serbian they should answer in Serbian"). Their instructions and the office's
 * words around a message are English, which pulls their answer to English unless told. Nothing for English.
 */
export function answerInLanguage(lang: ChatLang | null | undefined, who = 'They'): string {
  if (lang === 'sr') return `(${who} wrote in Serbian: write your answer in Serbian, in Latin letters — not in English. Code, commands, file names and quoted text stay as they are.)`;
  if (lang === 'sr-Cyrl') return `(${who} wrote in Serbian, in Cyrillic: write your answer in Serbian, in Cyrillic letters — not in English. Code, commands, file names and quoted text stay as they are.)`;
  return '';
}
