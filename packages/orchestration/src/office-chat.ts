import type { Employee } from '@orchffice/contracts';
import type { Engine } from './engine.ts';
import { NOTHING_ASKED } from './task-talk.ts';

/**
 * Employees in the office chat (docs/OFFICE-CHAT.md). The owner, 2026-12-13: "when agents are away from their desks,
 * resting, and I am near one and ask it something, let it answer and talk with me" — "and among themselves too, the
 * same way, in the chat".
 *
 * What a person says out loud near an employee who is away from their desk (`heard`), and what two employees on a
 * break together say to each other (`breakChat`), reaches the employee as a message of its own kind (channel
 * `office`). Its turn is that conversation's (`Comms.partyOfMessage`: `office:<conversation>`), so the words the turn
 * ends with are what the employee says: the office puts them in the chat under its name (`onSaid`), and in a break
 * chat hands them to the other one, by turns, up to `BREAK_LINES` lines.
 *
 * Who is near whom is the picture's (the server does not know where anybody's character stands): the window of the
 * person who speaks says which employees hear it, the window that draws two of them talking in the break room asks
 * for their talk. The office checks the rest: that the person may write to that employee, that the employee has a
 * session, the limits below — every line is a turn of the employee's own Claude.
 */

/** Lines in one break chat, both of them together; then the break is over. */
export const BREAK_LINES = 8;
/** A visitor who asked something stays this long for the answer, and this long once it has been said. */
export const ANSWER_WAIT_MS = 30_000;
const ANSWER_READ_MS = 5000;
/**
 * What a break chat is for (the owner, 2026-12-13: "the point of their chat among themselves is that they learn new
 * things through it, exchange experience, and generally talk"): what is worth keeping, they keep.
 */
export const BREAK_LEARN =
  '(If your colleague told you something you did not know and that will help your own work, keep it: call record_lesson first (the rule, when it applies, and that it came from them), then end your turn with what you say to them. Only what is really useful; small talk is just small talk.)';
/** The same two talk again after this long at the earliest. */
export const PAIR_REST_MS = 20 * 60_000;
/** At most this many break chats begin in the office in an hour. */
export const BREAK_CHATS_PER_HOUR = 6;
/** What one employee is told out loud, by people, at most in ten minutes. */
export const HEARD_PER_TEN_MINUTES = 12;
/** How long an employee stays in a chat after its last line: it stays where it is meanwhile (on its break). */
export const CHATTING_MS = 90_000;

export interface SaidLine {
  employeeId: string;
  name: string;
  text: string;
  ts: string;
  /**
   * Said among employees — a break chat, a visit, its own free time where nobody but colleagues hears it — not to or
   * with a person. The chat keeps such lines in a channel of their own (the owner, 2026-12-17: "let them talk, but in a
   * channel of their own, as in WoW, so it does not mix with our conversations").
   */
  among: boolean;
}

interface Conversation {
  id: string;
  /** A break chat: the two of them, in the order they began. Null: a person spoke to them, or it is the employee's own free time. */
  pair: [string, string] | null;
  /** The employee's own free time (mind.ts): what it says, said where it went — to the colleague it went to, if free. */
  mind?: string;
  /** A person is a party: they spoke, or walked up to the employee. */
  person?: boolean;
  /** The person who walked up to the employee (mind.ts `approached`): what it says to them is remembered for next time. */
  personName?: string;
  /** One question put to a colleague at their desk (`visited`): who asked. One answer, and it is over. */
  askedBy?: string;
  lines: number;
  at: number;
}

const clean = (s: string): string =>
  s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** What the employee said, as one line of the chat: its words, without formatting, at most 300 characters. Null: nothing (or "NO_REPLY"). */
export function chatLineOf(last: string): string | null {
  if (/^\W*NO_REPLY\b/i.test(last.trim())) return null;
  const text = clean(last);
  if (!text) return null;
  return text.length > 300 ? `${text.slice(0, 297).trimEnd()}…` : text;
}

/** Words that speak to everyone near ("good morning, everyone"): then all of them hear it as theirs. */
const EVERYONE = /\b(svima|svi vi|vi svi|ekipa|ekipo|dru[sš]tvo|narode|everyone|everybody|all of you|guys|y'all|folks|team)\b/iu;
/** Talking on with the one just spoken to: for this long, a line naming nobody (and looking at nobody) is theirs. */
export const TALKING_WITH_MS = 2 * 60_000;

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Does this word of what was said call `name` (a word of an employee's name), in its plain or a Serbian vocative form? */
function calls(word: string, name: string): boolean {
  if (word === name) return true;
  if (name.length < 2) return false;
  // Ivan → Ivane, Bo → Bone, Petar → Petre (a letter or two more); Ava → Avo, Marko → Marku (the last vowel changed).
  if (word.startsWith(name) && word.length <= name.length + 2) return true;
  return name.length >= 3 && /[aeiou]$/.test(name) && word.length === name.length && word.slice(0, -1) === name.slice(0, -1) && /[aeiou]$/.test(word);
}

/**
 * Whom a person speaks to, of the employees near them (docs/OFFICE-CHAT.md, "Whom you speak to" — the owner,
 * 2026-12-17: "not all of them in one voice; recognise whom I address, whom I look at"):
 * 1. those named in it (a whole name, or a word of it no other one near shares; a Serbian vocative counts), or all of
 *    them when it is said to everyone ("svima", "everyone");
 * 2. else the one the person is looking at;
 * 3. else the one(s) they were just talking with, if still near;
 * 4. else the nearest.
 */
export function addressees(text: string, near: Array<{ id: string; name: string }>, facing: string | null, talkingWith: string[]): string[] {
  if (!near.length) return [];
  const said = plain(text);
  if (EVERYONE.test(said)) return near.map((e) => e.id);
  const words = said.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const named = near.filter((e) => {
    const full = plain(e.name).trim();
    if (full.includes(' ') && said.includes(full)) return true;
    const own = full.split(/\s+/).filter((w) => w.length >= 2 && !near.some((o) => o.id !== e.id && plain(o.name).split(/\s+/).includes(w)));
    return own.some((n) => words.some((w) => calls(w, n)));
  });
  if (named.length) return named.map((e) => e.id);
  if (facing && near.some((e) => e.id === facing)) return [facing];
  const still = talkingWith.filter((id) => near.some((e) => e.id === id));
  if (still.length) return still;
  return [near[0]!.id];
}

export class OfficeChat {
  /** Told of every line an employee says (the server puts it in the chat). */
  onSaid: ((line: SaidLine) => void) | null = null;
  private conversations = new Map<string, Conversation>();
  private heardAt = new Map<string, number[]>();
  private pairAt = new Map<string, number>();
  private chatsAt: number[] = [];
  /** When each employee last was in a chat (said or was told something). */
  private lastIn = new Map<string, number>();
  /** Whom each person spoke to last, and when: a next line naming nobody goes on with them (`addressees`). */
  private talkingWith = new Map<string, { ids: string[]; at: number }>();
  /** Who asked a colleague something at their desk (`visited`), when, and when it was answered. */
  private askedAt = new Map<string, { at: number; answered: number | null }>();
  private n = 0;
  private readonly eng: Engine;

  constructor(eng: Engine) {
    this.eng = eng;
    eng.core.bus.on('event', (e: { type: string; employeeId: string | null; data?: Record<string, unknown> }) => {
      if (e.type !== 'agent.turn_finished' || !e.employeeId) return;
      const party = e.data && typeof e.data.turnParty === 'string' ? e.data.turnParty : null;
      if (!party?.startsWith('office:')) return;
      // Alive v2 asked the employee whether to go over to somebody (`choose_alive_action`): that turn is never said out loud.
      if (party.startsWith('office:alive:')) return;
      this.answered(e.employeeId, party.slice('office:'.length), String(e.data?.lastMessage ?? ''));
    });
  }

  /** Whether the office lets employees talk on their breaks (Settings → Employees). Absent: yes. */
  get breaksOn(): boolean {
    return this.eng.core.settings.breakChat !== false;
  }

  /** Employees in a chat right now (said or were told something within `CHATTING_MS`): they stay where they are. */
  /** When this employee was last in the office chat (told something, or said something). */
  lastInAt(employeeId: string): number | undefined {
    return this.lastIn.get(employeeId);
  }

  chatting(now = Date.now()): string[] {
    return [...this.lastIn].filter(([, at]) => now - at < CHATTING_MS).map(([id]) => id);
  }

  private live(employeeId: string): Employee | null {
    const e = this.eng.core.employees.get(employeeId);
    if (!e || e.archived || !this.eng.core.runningSessionOf(employeeId)) return null;
    return e;
  }

  /**
   * A person said `text` out loud and these employees heard it (they are near, away from their desks). Each is told
   * it as a message of the office chat; its answer comes back in the chat. Returns who was told.
   */
  heard(from: { id?: string; name: string; owner: boolean; boss: boolean }, text: string, employeeIds: string[], now = Date.now(), facing: string | null = null): string[] {
    const said = text.trim().slice(0, 300);
    if (!said) return [];
    // Of those near (and able to answer), only the ones spoken to are told — not everyone around in one voice.
    const near = [...new Set(employeeIds)].slice(0, 3).map((id) => this.live(id)).filter((e): e is Employee => !!e);
    const key = from.id ?? from.name;
    const lately = this.talkingWith.get(key);
    const to = addressees(said, near, facing, lately && now - lately.at < TALKING_WITH_MS ? lately.ids : []);
    const told: string[] = [];
    for (const id of to) {
      const e = near.find((x) => x.id === id)!;
      const times = (this.heardAt.get(id) ?? []).filter((t) => now - t < 10 * 60_000);
      if (times.length >= HEARD_PER_TEN_MINUTES) continue;
      times.push(now);
      this.heardAt.set(id, times);
      const c = this.begin(null, now);
      c.person = true;
      const who = from.boss ? 'the boss' : from.owner ? `${from.name} (an owner of this office)` : `${from.name} (a colleague the boss invited; not the boss)`;
      this.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: who }, fromOwner: from.owner, ...(from.id ? { personId: from.id } : {}), toEmployeeId: e.id, channel: 'office', chat: c.id, said, body: said });
      this.lastIn.set(e.id, now);
      told.push(e.id);
      // It came over to tell this person something: they answered.
      if (from.id) this.eng.callOn.answeredBy(from.id, e.id);
    }
    if (told.length) this.talkingWith.set(key, { ids: told, at: now });
    return told;
  }

  /**
   * Two employees are on a break together (the picture has them standing to talk): the first is asked to say
   * something to the other; the other answers, by turns. Refused (false) when the office has breaks switched off, when
   * either has no session or is busy, when they talked lately, or when the office had enough break chats this hour.
   * Only two of the office's own, or two of one member's own computers: what is said in a member's room is theirs.
   */
  breakChat(aId: string, bId: string, now = Date.now()): boolean {
    if (!this.breaksOn || aId === bId) return false;
    const a = this.live(aId);
    const b = this.live(bId);
    if (!a || !b) return false;
    const idle = (e: Employee) => this.eng.core.runningSessionOf(e.id)?.activity === 'idle';
    if (!idle(a) || !idle(b)) return false;
    if (this.memberOf(a) !== this.memberOf(b)) return false;
    const key = [a.id, b.id].sort().join('|');
    if (now - (this.pairAt.get(key) ?? -Infinity) < PAIR_REST_MS) return false;
    this.chatsAt = this.chatsAt.filter((t) => now - t < 3600_000);
    if (this.chatsAt.length >= BREAK_CHATS_PER_HOUR) return false;
    if ([...this.conversations.values()].some((c) => c.pair && now - c.at < CHATTING_MS && (c.pair.includes(a.id) || c.pair.includes(b.id)))) return false;
    this.pairAt.set(key, now);
    this.chatsAt.push(now);
    const c = this.begin([a.id, b.id], now);
    const role = (e: Employee) => (e.roleKey ? ` (${e.roleKey})` : '');
    const lately = this.lately(b);
    this.eng.comms.sendMessage({
      from: { kind: 'system', id: null, name: 'the office' },
      kind: 'system',
      toEmployeeId: a.id,
      channel: 'office',
      chat: c.id,
      body:
        `You are on a break in the office's break room, standing next to ${b.name}${role(b)}${lately ? `, who has lately been working on "${lately}"` : ''}. ` +
        `Talk with them out loud, as colleagues do over coffee: this is where you learn from each other. Share something real from your own recent work — a trick that worked, a mistake to avoid, how something in a project really works — or ask what they have learned; or just chat. One or two short sentences a turn.\n` +
        `${BREAK_LEARN}`,
    });
    this.lastIn.set(a.id, now);
    this.lastIn.set(b.id, now);
    return true;
  }

  /** What this employee has been working on lately: its task now, or the one it touched last. */
  private lately(e: Employee): string | null {
    const now = this.eng.tasks.currentTask(e.id);
    if (now) return now.title.slice(0, 120);
    const last = this.eng.core.tasks.filter((t) => t.assigneeId === e.id).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt))[0];
    return last ? last.title.slice(0, 120) : null;
  }

  private memberOf(e: Employee): string | null {
    return e.hostId ? (this.eng.core.hosts.get(e.hostId)?.memberId ?? null) : null;
  }

  private begin(pair: [string, string] | null, now: number): Conversation {
    // Old ones go: nothing is kept but what is going on.
    for (const [id, c] of this.conversations) if (now - c.at > 30 * 60_000) this.conversations.delete(id);
    const c: Conversation = { id: `c${now.toString(36)}${(++this.n).toString(36)}`, pair, lines: 0, at: now };
    this.conversations.set(c.id, c);
    return c;
  }

  /**
   * The employee's own free time, or something it is told that it reacts to as it likes (mind.ts): `body` is what the
   * office tells it; the words its turn ends with are said out loud where it is.
   */
  tell(e: Employee, body: string, now = Date.now(), opts: { person?: boolean; personName?: string } = {}): void {
    const c = this.begin(null, now);
    c.mind = e.id;
    if (opts.person) c.person = true;
    if (opts.personName) c.personName = opts.personName;
    this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, kind: 'system', toEmployeeId: e.id, channel: 'office', chat: c.id, body });
    this.lastIn.set(e.id, now);
  }

  /** The employee says this out loud (it came over to somebody: `call-on.ts`). */
  say(e: Employee, text: string, now = Date.now(), opts: { among?: boolean } = {}): void {
    const line = chatLineOf(text);
    if (!line) return;
    this.lastIn.set(e.id, now);
    this.onSaid?.({ employeeId: e.id, name: e.name, text: line, ts: new Date(now).toISOString(), among: opts.among ?? false });
  }

  /**
   * `a` came over to `b` (Alive v2) and said `line`: `b` hears it. Until 2027-01-01 only the people watching did, so an
   * offered hand was never answered. `answer`: `b` is asked for one answer, out loud, and `a` is told it; otherwise it
   * is read in a turn `b` has anyway.
   */
  visited(a: Employee, b: Employee, line: string, answer: boolean, now = Date.now()): void {
    if (!answer) return this.quietly(a, b, line);
    const c = this.begin(null, now);
    c.askedBy = a.id;
    this.askedAt.set(a.id, { at: now, answered: null });
    this.eng.comms.sendMessage({ from: { kind: 'employee', id: a.id, name: a.name }, toEmployeeId: b.id, channel: 'office', chat: c.id, said: line, body: line });
    this.lastIn.set(b.id, now);
  }

  /** Does `askerId`, at a colleague's desk, still wait for the answer to what it asked (or is the answer just being read)? */
  awaitsAnswer(askerId: string, now = Date.now()): boolean {
    const q = this.askedAt.get(askerId);
    return !!q && (q.answered === null ? now - q.at < ANSWER_WAIT_MS : now - q.answered < ANSWER_READ_MS);
  }

  /** What `from` said to `to` in person, for `to`'s next turn: it wakes nobody. */
  private quietly(from: Employee, to: Employee, line: string): void {
    this.eng.comms.sendMessage({ from: { kind: 'employee', id: from.id, name: from.name }, toEmployeeId: to.id, fyi: true, said: line, body: `Said to you in person, in the office: "${line}"\n${NOTHING_ASKED}` });
  }

  /** A turn of the office chat ended: what it ended with is said out loud — and, in a break chat, handed to the other. */
  private answered(employeeId: string, conversationId: string, last: string, now = Date.now()): void {
    const e = this.eng.core.employees.get(employeeId);
    const line = chatLineOf(last);
    const c = this.conversations.get(conversationId);
    if (c?.askedBy) {
      this.conversations.delete(c.id);
      // (Nothing to say: nobody stands there waiting for it.)
      if (line) this.askedAt.set(c.askedBy, { at: c.at, answered: now });
      else this.askedAt.delete(c.askedBy);
    }
    // Its own free time (not a person walking up to it): whether it did anything with it — asked less often if not.
    if (e && c?.mind === e.id && !c.person && !c.pair) this.eng.mind.freeTimeOver(e.id, line);
    // What it said to a person who walked up to it: told back to it next time, as what it said in its free time is.
    if (e && line && c?.mind === e.id && c.personName) this.eng.mind.saidTo(e.id, c.personName, line);
    if (!e || !line) return;
    this.lastIn.set(e.id, now);
    // Among themselves, unless a person is a party: one spoke or walked up, or it went up to one (or came over to one).
    const among = !!c && !c.person && e.doing?.kind !== 'person' && !e.callingOn;
    this.onSaid?.({ employeeId: e.id, name: e.name, text: line, ts: new Date(now).toISOString(), among });
    if (c?.askedBy) {
      const asker = this.live(c.askedBy);
      if (asker) this.quietly(e, asker, line);
      return;
    }
    // Said on its own free time, standing at a colleague's desk: the colleague hears it — and, if free, they talk.
    if (c && !c.pair && c.mind === e.id && e.doing?.kind === 'visit' && e.doing.targetId) {
      const b = this.live(e.doing.targetId);
      if (b && this.breaksOn && this.eng.mind.isFree(b) && this.memberOf(b) === this.memberOf(e)) {
        c.pair = [e.id, b.id];
        c.lines = 0;
      }
    }
    if (!c?.pair) return;
    c.lines++;
    c.at = now;
    const other = c.pair[0] === e.id ? c.pair[1] : c.pair[0];
    if (c.lines >= BREAK_LINES || !this.breaksOn || !this.live(other)) return;
    const last2 = c.lines >= BREAK_LINES - 1;
    this.eng.comms.sendMessage({
      from: { kind: 'employee', id: e.id, name: e.name },
      toEmployeeId: other,
      channel: 'office',
      chat: c.id,
      said: line,
      body: line + (last2 ? `\n(The break is nearly over: this is your last line in this talk. ${BREAK_LEARN})` : ''),
    });
    this.lastIn.set(other, now);
  }
}
