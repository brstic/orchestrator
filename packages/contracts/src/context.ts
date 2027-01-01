/**
 * The central context (`docs/CONTEXT.md`): short facts in layers that every employee always holds, whoever they talk
 * to — put in front of the model by the machine's agent when a session starts, after every compaction, and as a change
 * at the next prompt when the facts change. These types and the two renderings are shared by the office (which
 * compiles a pack per employee) and the machine's agent (which hands it to Claude Code), so both say it the same way.
 */
import type { ID, ISODate } from './entities.ts';

/** Where a fact belongs, and so who holds it. */
export type ContextLayer = 'office' | 'project' | 'client' | 'role' | 'self' | 'person';
export const CONTEXT_LAYERS: ContextLayer[] = ['office', 'project', 'role', 'client', 'person', 'self'];

export interface ContextFact {
  id: ID;
  layer: ContextLayer;
  /** What it is about: a project's id, a client's id, a role's key, an employee's id, a person's id; null for the office. */
  scope: string | null;
  /** A few words: what it is. */
  title: string;
  /** The fact itself, short (Markdown). */
  text: string;
  /** In front of the employee always (the pack); false: found on demand (`get_context`). */
  always: boolean;
  /** Kept from rented employees (an office fact that is the office's business only). */
  notForClients?: boolean;
  /** When somebody should look at it again (it may be out of date by then). */
  reviewBy?: ISODate | null;
  /** proposed: waits for a person (an employee's proposal); archived: no longer held. */
  status: 'active' | 'proposed' | 'archived';
  createdAt: ISODate;
  createdBy: string;
  updatedAt: ISODate;
  updatedBy: string;
}

/** One fact as an employee is given it. */
export interface ContextItem {
  id: ID;
  layer: ContextLayer;
  /** Under which heading it stands ("Office", "Project Shop", "Your role: reviewer", …). */
  section: string;
  title: string;
  text: string;
}

/** What one employee holds: the facts, in order, and a version that changes when any of them does. */
export interface ContextPack {
  rev: string;
  items: ContextItem[];
  /** How many facts there are beyond these, on demand. */
  onDemand: number;
  /** Facts that still hold but are not in `items` for want of room or because their tickets are finished: leaving the pack, they are not said to be gone. */
  aside?: string[];
  /**
   * The task in hand and the goal, in words — given only after a compaction (or /clear), when the prompt that brought
   * the task is gone. Not a fact: it does not change `rev`, and is never said as a change.
   */
  inHand?: string | null;
}

/** About 4,000 tokens: what every employee has in front of them always. Past it the window warns; past the hard cap the rest is on demand. */
export const CONTEXT_BUDGET_CHARS = 16_000;
export const CONTEXT_HARD_CAP_CHARS = 24_000;
/** The share of it one's own notes may take: the office's rules and the project's facts need room too. */
export const CONTEXT_OWN_CHARS = 8_000;
/** So long after it was last written, a note of an employee's that is only about finished tickets waits on demand. */
export const CONTEXT_FINISHED_DAYS = 3;

/**
 * How much of the context is put in front of a Claude model at once. Claude Code measures every text a hook gives and,
 * above 10,000 characters, puts it in a file and shows the model only its first 2,000 (its hooks reference; seen 11,557
 * times on one machine). So a longer pack goes in parts: the first at the start, the rest with the next prompt or the
 * next tool call's result.
 */
export const CONTEXT_PART_CHARS = 9_500;
/** The task in hand goes whole into the first part, so it is bounded: with the headings around it, it stays within one. */
export const IN_HAND_MAX_CHARS = 8_200;
const IN_HAND_CUT = '… (cut — the whole of it: get_current_task)';
/** What is in hand within its bound: the ticket is cut, never the goal after it — nothing else would say that to a session just summarised. */
export function inHandWithin(ticket: string, goal: string | null = null): string {
  const room = IN_HAND_MAX_CHARS - (goal ? goal.length + 1 : 0);
  const said = ticket.length > room ? `${ticket.slice(0, Math.max(0, room - IN_HAND_CUT.length))}${IN_HAND_CUT}` : ticket;
  return goal ? `${said}\n${goal}` : said;
}

/** What a session was given so far; `owed`: how many facts of the pack it has not been given yet. */
export interface ContextGiven extends ContextPack {
  owed?: number;
}

const INTRO =
  "# The office's central context\nWhat everybody in this office is to know, kept by the office. It holds whatever conversation you are in. Where it and anything you were told earlier disagree, this is the newer word. Facts not shown here are found with get_context; propose a fact others should know with propose_context.";

const IN_HAND_TITLE = '# What you have in hand';
const IN_HAND_INTRO =
  "Your conversation was just summarised. This is the office's record of your work as it stands now; where the summary differs, this is right. Go on from there: do not start over, and do not read again what the summary already tells you.";

/** The whole pack as the model reads it; `inHand`: with the task in hand, for a conversation that was just summarised. */
export function renderContext(pack: ContextPack, inHand = false): string {
  const out: string[] = [INTRO, `(version ${pack.rev})`];
  let section = '';
  for (const it of pack.items) {
    if (it.section !== section) {
      out.push('', `## ${it.section}`);
      section = it.section;
    }
    out.push(`- **${it.title}** — ${it.text.trim()}`);
  }
  if (pack.onDemand) out.push('', `(${pack.onDemand} more fact${pack.onDemand === 1 ? '' : 's'} on demand: get_context.)`);
  if (inHand && pack.inHand) out.push('', IN_HAND_TITLE, IN_HAND_INTRO, '', pack.inHand);
  return out.join('\n');
}

/** What changed between two packs, as the model reads it at its next prompt; null when nothing did. */
export function renderContextChange(before: ContextPack | null, after: ContextPack): string | null {
  if (!before) return renderContext(after);
  if (before.rev === after.rev) return null;
  const was = new Map(before.items.map((i) => [i.id, i]));
  const now = new Map(after.items.map((i) => [i.id, i]));
  const lines: string[] = [];
  for (const it of after.items) {
    const old = was.get(it.id);
    if (!old) lines.push(`- New (${it.section}): **${it.title}** — ${it.text.trim()}`);
    else if (old.text !== it.text || old.title !== it.title || old.section !== it.section) lines.push(`- Changed (${it.section}): **${it.title}** — ${it.text.trim()}`);
  }
  const aside = new Set(after.aside ?? []);
  for (const it of before.items) if (!now.has(it.id) && !aside.has(it.id)) lines.push(`- No longer holds (${it.section}): **${it.title}**`);
  if (!lines.length) return null;
  return [`# The office's central context changed (version ${before.rev} → ${after.rev})`, 'This replaces what you were told before about these:', ...lines].join('\n');
}

/**
 * The next part a session is to be given: from the start (`given` null) or after what it was given before — what
 * changed, what no longer holds and what is still owed, the pack's order kept. Null when it holds everything.
 * `given` in the answer is what the session holds once it has read the text.
 */
export function nextContextPart(given: ContextGiven | null, now: ContextPack, inHand = false, limit = CONTEXT_PART_CHARS): { text: string; given: ContextGiven } | null {
  if (given && given.rev === now.rev && !given.owed) return null;
  const aside = new Set(now.aside ?? []);
  const had = (given?.items ?? []).filter((i) => !aside.has(i.id));
  const was = new Map(had.map((i) => [i.id, i]));
  const ids = new Set(now.items.map((i) => i.id));
  const differs = (a: ContextItem, b: ContextItem) => a.text !== b.text || a.title !== b.title || a.section !== b.section;
  const gone = had.filter((i) => !ids.has(i.id));
  const todo = now.items.filter((i) => !was.has(i.id) || differs(was.get(i.id)!, i));
  if (given && !todo.length && !gone.length) return null;
  // Only the rest of what was begun: it goes on under the same headings. Otherwise every line says what happened to it.
  const goesOn = !given || (!!given.owed && !gone.length && todo.every((i) => !was.has(i.id)));
  const more = (n: number) => `(${n} more fact${n === 1 ? '' : 's'} of this context follow${n === 1 ? 's' : ''} by ${n === 1 ? 'itself' : 'themselves'} with the next message or tool result.)`;
  const out: string[] = !given
    ? [INTRO, `(version ${now.rev})`]
    : goesOn
      ? [`# The office's central context, continued (version ${now.rev})`]
      : [`# The office's central context changed (version ${given.rev} → ${now.rev})`, 'This replaces what you were told before about these:'];
  const foot: string[] = [];
  if (!given && now.onDemand) foot.push('', `(${now.onDemand} more fact${now.onDemand === 1 ? '' : 's'} on demand: get_context.)`);
  if (!given && inHand && now.inHand) foot.push('', IN_HAND_TITLE, IN_HAND_INTRO, '', inHandWithin(now.inHand));
  const room = limit - more(now.items.length).length - 4;
  let size = [...out, ...foot].join('\n').length;
  const held = new Map(was);
  // The task in hand has taken the room: a fact that does not fit beside it waits for the next part, whole.
  let begun = !given && inHand && !!now.inHand;
  for (const it of gone) {
    const line = `- No longer holds (${it.section}): **${it.title}**`;
    if (begun && size + line.length + 1 > room) break;
    out.push(line);
    size += line.length + 1;
    held.delete(it.id);
    begun = true;
  }
  let section = '';
  let left = todo.length;
  for (const it of held.size === was.size - gone.length ? todo : []) {
    const head = goesOn && it.section !== section ? `\n## ${it.section}\n` : '';
    let line = `${head}${goesOn ? '- ' : `- ${was.has(it.id) ? 'Changed' : 'New'} (${it.section}): `}**${it.title}** — ${it.text.trim()}`;
    if (size + line.length + 1 > room) {
      if (begun) break;
      // One fact longer than a whole part: its beginning, and where the rest of it is.
      const cut = ' … (cut: get_context has the whole of it)';
      line = `${line.slice(0, Math.max(200, room - size - cut.length - 1))}${cut}`;
    }
    out.push(line);
    size += line.length + 1;
    section = it.section;
    held.set(it.id, it);
    begun = true;
    left--;
  }
  const waitingGone = gone.filter((i) => held.has(i.id)).length;
  const owed = left + waitingGone;
  if (left) foot.unshift('', more(left));
  return {
    text: [...out, ...foot].join('\n'),
    given: { ...now, items: [...now.items.filter((i) => held.has(i.id)).map((i) => held.get(i.id)!), ...gone.filter((i) => held.has(i.id))], ...(owed ? { owed } : {}) },
  };
}
