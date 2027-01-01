import { ALIVE_PACE, familiarity, isFinished, personalityOf, type AliveCue, type AliveIntensity, type Employee, type Task } from '@orchffice/contracts';
import { chatLineOf } from '../office-chat.ts';
import { asksSomething } from '../task-talk.ts';
import type { Engine } from '../engine.ts';
import { choose, pairKey, score, type Candidate } from './attention.ts';
import { ACTIVE, isOver, propose, step, type Intent, type IntentEvent } from './intent.ts';
import { interruption, visitRefused, type Facts } from './policy.ts';
import { MAX_OPEN, delivered as deliveredC, isLive, promiseLine, queued, requeue, watch, type Commitment, type Condition } from './commitments.ts';

/**
 * Alive v2's director (docs/ALIVE-V2.md; the owner's plan "Alive Engine v2"): the one place that decides that an
 * employee goes over to a colleague with something to say, and that carries the visit through — reserved, walking,
 * there, said, or put off and taken up again. The outcome is the server's; every window draws the same thing from
 * `Employee.alive` (an `AliveCue`), and one window — given a lease — says when the walker is there. Nothing is said
 * from the corridor: the line is said only after that, when the office has checked again that both are still free.
 *
 * In this first version the reason is fixed and real: a task of the actor's in a project the colleague works on was
 * just finished or handed to review, and the line is the office's own sentence about it — no model turn, so no usage.
 *
 * Behind `OwnerSettings.aliveV2` (absent: off). Off, it only watches: it works out what it would do and keeps a log
 * without any text (`log`), and changes nothing — the v1 Alive (mind.ts) runs as before. Switched off while something
 * is under way, everything of it is cancelled and its cues are taken off the employees.
 */

/** A line of the director's log: what was decided and why, never what anyone said. */
export interface AliveLogLine {
  at: number;
  what: 'would-visit' | 'propose' | 'phase' | 'refused' | 'arrived-ignored' | 'promise';
  actorId?: string;
  targetId?: string;
  intentId?: string;
  phase?: string;
  revision?: number;
  reason?: string;
}

/** How often the director looks (ms): fast enough that a walk is stopped within seconds of the colleague getting work. */
export const TICK_MS = 2000;
/** At most one new visit begins in the office in this long. */
export const START_EVERY_MS = 15_000;
/** A finished task is news for this long. */
export const NEWS_MS = 30 * 60_000;
/** The same two are not visited about something new within this long of their last visit. */
export const PAIR_REST_MS = 2 * 3600_000;
/** How long a speaker stays at the colleague's desk after saying `line`: about the time it takes to read it. */
export const speakHold = (line: string): number => Math.max(4000, Math.min(9000, 2500 + line.length * 60));
/** Where it keeps what it started and said (the store's key-value part), and the shape of it. */
export const KEPT_KEY = 'alive.v2';
/** After saying "later" or "skip", an employee is not asked again for this long. */
export const ASK_REST_MS = 15 * 60_000;
/** After "skip", the same two are not brought together for this long (any reason but a promise). */
export const PAIR_SKIP_MS = 2 * 3600_000;
/** …doubled for every "skip" of the same two since they last really met, up to this (seen live: a coffee offered to the same two four times a day). */
export const PAIR_SKIP_MAX_MS = 24 * 3600_000;

/** What an employee answered when asked whether to go (`none`: it did not decide in time), and to what kind of reason. */
type Answer = { at: number; kind: string; choice: 'go' | 'later' | 'skip' | 'none' };
/** Answers are kept this long (GET /api/alive shows them per employee and kind). */
const ANSWERS_MS = 7 * 86_400_000;
/** The kind of reason behind a visit, from its cause. */
const kindOfCause = (causeId: string): string =>
  causeId.startsWith('pause:') ? 'pause' : causeId.startsWith('topic:') ? 'topic' : causeId.startsWith('help:') ? 'question' : causeId.startsWith('c:') ? 'promise' : 'news';

interface Kept {
  v: 1;
  intents: Intent[];
  delivered: Array<[string, number]>;
  pairAt: Array<[string, number]>;
  commitments?: Commitment[];
  pairVisits?: Array<[string, number[]]>;
  asks?: number[];
  skips?: Array<[string, number]>;
  answers?: Array<[string, Answer[]]>;
  rest?: Array<[string, number]>;
}
/** What was said is remembered this long (a task's news is news for 30 minutes; a little more is kept). */
export const REMEMBER_MS = 6 * 3600_000;

/** After a visit is put off in the middle of a walk, the walker is shown turning back for this long. */
export const RETURN_MS = 4000;

export class AliveDirector {
  private readonly eng: Engine;
  private intents = new Map<string, Intent>();
  /** Promises employees made to colleagues (`promise_to_tell`), until said or run out (and a while after). */
  private commitments = new Map<string, Commitment>();
  /** What was already said to whom (cause | target → when): said once. */
  private delivered = new Map<string, number>();
  /** When each pair last had a visit, and when each employee last had a chance. */
  private pairAt = new Map<string, number>();
  private chanceAt = new Map<string, number>();
  private lastStart = -Infinity;
  private n = 0;
  readonly log: AliveLogLine[] = [];
  /**
   * Which window may say when someone has arrived: a window open in the office that the room's people would see
   * (`room`: the member whose own computer the two work on; null: the office's own). Set by the server; null: none.
   */
  pickWindow: (room: string | null) => string | null = () => null;

  /** Something to keep changed since the last save; visits brought back from before a restart, not yet looked at. */
  private dirty = false;
  /**
   * Who said no to the office lately, and until when they are left alone: an actor for ASK_REST_MS after "skip" or
   * "later", and a pair for PAIR_SKIP_MS after "skip" — so several finished tasks are not asked about one by one.
   */
  private rest = new Map<string, number>();
  /** How many times each two said "skip" to being brought together since they last really met (`PAIR_SKIP_MAX_MS`). */
  private skips = new Map<string, number>();
  /** Per employee: what it answered when asked whether to go (`Answer`). */
  private answers = new Map<string, Answer[]>();
  /** Two who agreed on a coffee: they go to the break room once the line has been said. */
  private afterPause: Array<{ ids: string[]; at: number }> = [];
  private restored = false;

  constructor(eng: Engine) {
    this.eng = eng;
    // The same decision in words, for a session that began without the tool (a session keeps the tool list it started
    // with): the turn the office asked for ends with GO: …, LATER or SKIP (`decisionIn`).
    eng.core.bus.on('event', (e: { type: string; employeeId: string | null; data?: Record<string, unknown> }) => {
      if (e.type !== 'agent.turn_finished' || !e.employeeId || !String(e.data?.turnParty ?? '').startsWith('office:alive:')) return;
      const d = decisionIn(String(e.data?.lastMessage ?? ''));
      const who = eng.core.employees.get(e.employeeId);
      if (!d || !who) return;
      try {
        this.choose(who, d.action, d.line);
      } catch {
        /* (decided already, by the tool, or nothing to decide any more) */
      }
    });
    // What it had started and what it had said is kept across a restart of the office (the store's key-value part:
    // never sent to windows). A visit under way then is put off at the first look — its window and lease are gone.
    const kept = eng.core.store.kvGet<Kept | null>(KEPT_KEY, null);
    if (kept?.v === 1) {
      for (const i of kept.intents ?? []) this.intents.set(i.id, i);
      for (const [k, at] of kept.delivered ?? []) this.delivered.set(k, at);
      for (const [k, at] of kept.pairAt ?? []) this.pairAt.set(k, at);
      for (const c of kept.commitments ?? []) this.commitments.set(c.id, c);
      for (const [k, v] of kept.pairVisits ?? []) this.pairVisits.set(k, v);
      this.asks = kept.asks ?? [];
      for (const [k, until] of kept.rest ?? []) this.rest.set(k, until);
      for (const [k, n] of kept.skips ?? []) this.skips.set(k, n);
      for (const [k, list] of kept.answers ?? []) this.answers.set(k, list);
      this.restored = this.intents.size > 0;
    }
    const t = setInterval(() => this.tick(), TICK_MS);
    t.unref?.();
  }

  get on(): boolean {
    return this.eng.core.settings.aliveV2 === true;
  }

  get intensity(): AliveIntensity {
    const v = this.eng.core.settings.aliveIntensity;
    return v === 'calm' || v === 'social' ? v : 'natural';
  }

  private get pace(): { startEveryMs: number; turnsPerHour: number } {
    return ALIVE_PACE[this.intensity];
  }

  /** When the employees' own models were asked lately (the office's shared budget: `ALIVE_PACE.turnsPerHour`). */
  private asks: number[] = [];
  /** The visits each pair had (for how well they know each other: `familiarity`). */
  private pairVisits = new Map<string, number[]>();

  /** How much a reason of `actor`'s toward `target` is worth to them beyond the reason: their style and their history. */
  private styleOf(actor: Employee, targetId: string, now: number): number {
    const p = personalityOf(actor.id, actor.roleKey, actor.personality);
    return (p.sociability - 0.5) * 6 + Math.min(2, familiarity(this.pairVisits.get(pairKey(actor.id, targetId)) ?? [], now));
  }

  /** The last thing noted about each pair that is noted only when it changes ("would visit", "refused: why"). */
  private lastSaid = new Map<string, string>();

  private note(l: Omit<AliveLogLine, 'at'>, now: number): void {
    if ((l.what === 'would-visit' || l.what === 'refused') && l.actorId && l.targetId) {
      const k = `${l.actorId}>${l.targetId}`;
      const v = `${l.what}:${l.reason ?? ''}`;
      if (this.lastSaid.get(k) === v) return;
      this.lastSaid.set(k, v);
    }
    this.log.push({ at: now, ...l });
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
  }

  /** What it sees (GET /api/alive): on or watching, the visits under way, every possible visit with why it is not free, and the log. */
  inspect(now = Date.now()): { on: boolean; active: Intent[]; candidates: Array<{ actorId: string; targetId: string; causeId: string; score: number; refused: string | null }>; commitments: Commitment[]; log: AliveLogLine[]; answers: Record<string, Record<string, Partial<Record<Answer['choice'], number>>>> } {
    const facts = this.factsOnce(now);
    const cands = this.candidates(now).map((c) => {
      return { actorId: c.actorId, targetId: c.targetId, causeId: c.causeId, score: Math.round(score(c)), refused: this.refusal(c, facts, now) };
    });
    const answers: Record<string, Record<string, Partial<Record<Answer['choice'], number>>>> = {};
    for (const [who, list] of this.answers)
      for (const x of list.filter((y) => now - y.at < ANSWERS_MS)) {
        const k = ((answers[who] ??= {})[x.kind] ??= {});
        k[x.choice] = (k[x.choice] ?? 0) + 1;
      }
    return { on: this.on, active: this.active(), candidates: cands, commitments: [...this.commitments.values()], log: this.log.slice(-60), answers };
  }

  /**
   * Ask the actor's own model whether to go (one bounded turn): what the reason is, who is free, its style — and the one
   * tool to answer with. What the turn ends with is never said out loud (`office-chat.ts` leaves `alive:` turns alone).
   */
  private ask(i: Intent, a: Employee, b: Employee, kind: string, now: number): void {
    this.asks.push(now);
    this.move(i, { kind: 'ask', now });
    const p = personalityOf(a.id, a.roleKey, a.personality);
    const task = this.eng.core.tasks.get(i.causeId.startsWith('c:') ? (this.commitmentOf(i)?.taskId ?? '') : /^(help|topic):/.test(i.causeId) ? i.causeId.split(':')[1] : i.causeId.split(':')[0]);
    const why =
      kind === 'question'
        ? `${b.name} is stuck on "${task?.title ?? 'a task'}" — you work on the same project; you could offer a hand.`
        : kind === 'topic'
          ? `You have not talked with ${b.name} for a while; they work on "${task?.title ?? 'something'}" — you could ask how it is going.`
          : kind === 'pause'
            ? `You and ${b.name} have both had nothing to do for a while: you could ask them for a coffee (then you both go to the break room).`
            : kind === 'promise'
        ? `You promised ${b.name} to tell them when "${task?.title ?? 'a task'}" ${this.commitmentOf(i)?.condition === 'check_passed' ? 'passed its check' : 'was done'} — ${this.commitmentOf(i)?.outcome === 'cancelled' ? 'it was cancelled instead, so it will not be done' : 'and it has'}.`
        : `"${task?.title ?? 'A task of yours'}" ${task?.status === 'DONE' ? 'is done' : 'is ready for review'} — ${b.name} works on the same project.`;
    const style = p.conciseness > 0.65 ? ' (you are a person of few words)' : p.conciseness < 0.35 ? ' (you may say a little more, as you like to)' : '';
    const body = [
      `Something you could say to a colleague in person: ${why} ${b.name} is at their desk and free now.`,
      `Decide as you would yourself, with choose_alive_action: "go" — you walk over to them and, once you are there, say "line": your own words, one or two short sentences${style}, for example: ${i.line} — or "later" (you are in the middle of something; you may be reminded), or "skip" (it would be wrong or pointless to say: they know already, it is not theirs).`,
      'People here usually go: a colleague who hears it from you in person is how an office works together. Say something real in your line — what it means for them, a question, what comes next.',
      'That is all this turn is for: call the tool once, then end with NO_REPLY. Nothing you end this turn with is said to anyone.',
      'If you do not have choose_alive_action, do not look for it: end this turn with one line instead — GO: <your own words> — or LATER — or SKIP.',
    ].join('\n');
    this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, kind: 'system', toEmployeeId: a.id, channel: 'office', chat: `alive:${i.id}`, body });
  }

  /**
   * It said no to this kind of reason the last two times or more (skip, later, or no answer in time): not asked about it
   * for a while — 30 minutes after two, doubling with each more, up to a day — until it goes again. Seen live,
   * 2026-12-18: about a hundred asks a day, two thirds not taken up, each a turn of the employee's model.
   */
  saysNo(actorId: string, kind: string, now: number): boolean {
    const mine = (this.answers.get(actorId) ?? []).filter((x) => x.kind === kind).sort((x, y) => x.at - y.at);
    let n = 0;
    for (let k = mine.length - 1; k >= 0 && mine[k]!.choice !== 'go'; k--) n++;
    if (n < 2) return false;
    return now - mine.at(-1)!.at < Math.min(PAIR_SKIP_MAX_MS, ASK_REST_MS * 2 ** Math.min(n - 1, 10));
  }

  /** The actor answered whether to go (or did not, in time): kept, to see who keeps saying no, and to what. */
  private answered(i: Intent, choice: Answer['choice'], now: number): void {
    // (Its time ran out before the question even reached it — it was busy, or its machine away: not a no.)
    if (choice === 'none' && this.eng.core.messages.find((m) => m.toEmployeeId === i.actorId && m.chat === `alive:${i.id}` && m.delivery.status !== 'confirmed')) return;
    const list = (this.answers.get(i.actorId) ?? []).filter((x) => now - x.at < ANSWERS_MS);
    list.push({ at: now, kind: kindOfCause(i.causeId), choice });
    this.answers.set(i.actorId, list);
  }

  /** One of two said "skip" to being brought together: they are left alone — longer each time since they last met. */
  private skipped(a: string, b: string, now: number): void {
    const k = pairKey(a, b);
    const n = (this.skips.get(k) ?? 0) + 1;
    this.skips.set(k, n);
    this.rest.set(k, now + Math.min(PAIR_SKIP_MAX_MS, PAIR_SKIP_MS * 2 ** Math.min(n - 1, 10)));
    this.dirty = true;
  }

  /** The two really met (a visit was made): a "skip" after this rests them the usual time again. */
  private met(a: string, b: string, now: number): void {
    this.pairAt.set(pairKey(a, b), now);
    if (this.skips.delete(pairKey(a, b))) this.dirty = true;
  }

  /** `choose_alive_action`: the actor's model decided. Returns what to tell it; throws when there is nothing to decide. */
  choose(employee: Employee, action: string, line: string, now = Date.now()): string {
    const i = this.active().find((x) => x.actorId === employee.id && x.phase === 'proposed' && x.asked);
    if (!this.on || !i) throw new Error('There is nothing to decide now: the office asks you when there is.');
    const b = this.eng.core.employees.get(i.targetId);
    const name = b?.name ?? 'them';
    if (action === 'skip' || action === 'later') {
      this.rest.set(employee.id, now + ASK_REST_MS);
      if (action === 'skip') this.skipped(employee.id, i.targetId, now);
      else this.rest.set(pairKey(employee.id, i.targetId), now + ASK_REST_MS);
      this.move(i, { kind: 'chosen', now, choice: action });
      const promise = this.commitmentOf(i);
      if (action === 'skip') {
        // Not worth it: not brought up again (a promise they let go of is over).
        this.delivered.set(`${i.causeId}|${i.targetId}`, now);
        if (promise) this.commitments.set(promise.id, { ...promise, status: 'cancelled' });
      }
      this.dirty = true;
      this.project(now);
      this.save(now);
      return action === 'skip' ? 'All right — you leave it. End this turn with NO_REPLY.' : `All right — later. End this turn with NO_REPLY.`;
    }
    if (action !== 'go') throw new Error('action is "go", "later" or "skip".');
    const own = chatLineOf(String(line ?? '').replace(/^["“]|["”]$/g, '').trim());
    const said = own && own.length <= 240 ? own : i.line;
    this.move(i, { kind: 'chosen', now, choice: 'go', line: said });
    this.dirty = true;
    this.save(now);
    return `Then you go over to ${name} now; once you are there you say it. End this turn with NO_REPLY.`;
  }

  private commitmentOf(i: Intent): Commitment | undefined {
    return i.causeId.startsWith('c:') ? this.commitments.get(i.causeId.slice(2)) : undefined;
  }

  /** Live promises (for tests and the developer's view). */
  promises(): Commitment[] {
    return [...this.commitments.values()].filter(isLive);
  }

  /**
   * `promise_to_tell`: `owner` promises to tell a colleague when a task is done or its check passes. Kept by the
   * office; when it holds, the owner walks over (Alive v2). Returns what to tell the owner; throws a reason it cannot.
   */
  promise(owner: Employee, colleague: string, taskRef: string, when: string, now = Date.now()): string {
    if (!this.on) throw new Error('Promises to colleagues are kept only while Alive v2 is on (Settings → Employees). Tell them with send_message when it happens.');
    const wanted = colleague.trim().toLowerCase();
    if (!wanted) throw new Error('Whom: a colleague\'s name.');
    const live = this.eng.core.employees.filter((e) => !e.archived && e.id !== owner.id);
    const to = live.find((e) => e.name.toLowerCase() === wanted) ?? live.find((e) => e.name.toLowerCase().split(' ')[0] === wanted.split(' ')[0]);
    if (!to) throw new Error(`No colleague called "${colleague}". who_is_here and your team list the names.`);
    if (this.room(to) !== this.room(owner)) throw new Error(`${to.name} works in another room: you cannot walk over. Tell them with send_message when it happens.`);
    const ref = taskRef.trim().replace(/^#/, '');
    const task = this.eng.core.tasks.get(ref) ?? this.eng.core.tasks.find((t) => t.id.startsWith(ref) && ref.length >= 6) ?? this.eng.core.tasks.find((t) => t.title.toLowerCase() === ref.toLowerCase());
    if (!task) throw new Error(`No task "${taskRef}". Give its id or its exact title.`);
    const condition: Condition = /check|test|pass/i.test(when) ? 'check_passed' : 'task_closed';
    if (task.status === 'DONE' || (condition === 'check_passed' && task.evidence?.verification?.passed === true)) throw new Error(`"${task.title}" ${task.status === 'DONE' ? (task.cancelled ? 'was cancelled' : 'is done') : 'passed its check'} already: tell ${to.name} now (send_message, or go over: go).`);
    const mine = this.promises().filter((c) => c.ownerId === owner.id);
    if (mine.some((c) => c.toId === to.id && c.taskId === task.id && c.condition === condition)) return `You promised that already: when "${task.title}" ${condition === 'check_passed' ? 'passes its check' : 'is done'}, you go over to ${to.name} and tell them.`;
    if (mine.length >= MAX_OPEN) throw new Error(`You have ${MAX_OPEN} promises open already; keep those first.`);
    const c: Commitment = { id: `p${now.toString(36)}${(++this.n).toString(36)}`, ownerId: owner.id, toId: to.id, taskId: task.id, condition, status: 'open', createdAt: now };
    this.commitments.set(c.id, c);
    this.dirty = true;
    this.note({ what: 'promise', actorId: owner.id, targetId: to.id, phase: 'open' }, now);
    this.save(now);
    return `Kept. When "${task.title}" ${condition === 'check_passed' ? 'passes its check' : 'is done'}, you will walk over to ${to.name} and tell them — the office remembers it for you (for two days), and waits until you are both free.`;
  }

  /** The intents under way or put off (for tests and the developer's view). */
  active(): Intent[] {
    return [...this.intents.values()].filter((i) => !isOver(i));
  }

  private room(e: Employee): string | null {
    return this.eng.hosts.memberOfHost(e.hostId);
  }

  /** Everything the policy needs to know about an employee, from the engine. */
  facts(e: Employee, now = Date.now()): Facts {
    const s = this.eng.core.runningSessionOf(e.id);
    const settings = this.eng.core.settings;
    return {
      id: e.id,
      freeTime: settings.freeTime !== false,
      breakChat: settings.breakChat !== false,
      archived: !!e.archived,
      sessionUp: !!s,
      // (Not free for any other reason than a task or a wait — those have their own words.)
      busy: !!s && !this.eng.mind.isFree(e) && !this.eng.tasks.currentTask(e.id) && !s.waitingOn,
      task: !!this.eng.tasks.currentTask(e.id),
      waiting: !!s?.waitingOn || !!this.eng.comms.pending(e.id, false, true),
      chatting: this.eng.officeChat.chatting(now).includes(e.id),
      meeting: s?.activity === 'meeting',
      callingOn: !!e.callingOn,
      rented: this.eng.rent.isRented(e.id),
      watched: this.eng.mind.isWatched(e),
      room: this.room(e),
    };
  }

  /**
   * Reasons to go over to somebody, from what really happened: a task of the actor's finished (or handed to review)
   * lately, in a project a colleague also works on — news for that colleague, said once.
   */
  candidates(now = Date.now()): Candidate[] {
    const out: Candidate[] = [];
    const tasks = this.eng.core.tasks;
    // A promise whose condition is met: the strongest reason there is.
    const promised = new Set<string>();
    for (const c of this.commitments.values()) {
      // (Its task's plain news is left to the promise.)
      if (isLive(c) || c.status === 'delivered') promised.add(`${c.taskId}|${c.toId}`);
      if (c.status !== 'ready') continue;
      const actor = this.eng.core.employees.get(c.ownerId);
      const target = this.eng.core.employees.get(c.toId);
      const task = this.eng.core.tasks.get(c.taskId);
      if (!actor || !target || !task || actor.archived || target.archived) continue;
      out.push({
        actorId: actor.id,
        targetId: target.id,
        kind: 'promise',
        causeId: `c:${c.id}`,
        line: promiseLine(target.name, task.title, c.outcome ?? 'done'),
        waitedMs: now - (this.chanceAt.get(actor.id) ?? now - 30 * 60_000),
        pairRecent: false,
        style: this.styleOf(actor, target.id, now),
      });
    }
    // (Not a finished review — its verdict reaches the author through the office anyway — and not "ready for review" to
    // the colleague who reviews it, who was asked already: seen live, 2026-12-19, such news was skipped three times to
    // every once it was taken.)
    const recent = tasks.filter((t) => (isFinished(t) || t.status === 'REVIEW') && t.kind !== 'review' && !!t.assigneeId && now - Date.parse(t.updatedAt) < NEWS_MS);
    // (One walk over the board, not one for every piece of news: it is asked every few seconds, and a board has thousands.)
    const reviewers = new Set<string>();
    const lately = new Map<string, Set<string>>();
    if (recent.length)
      for (const x of tasks.all()) {
        if (!x.assigneeId) continue;
        if (x.kind === 'review' && x.reviewOf) reviewers.add(`${x.reviewOf}|${x.assigneeId}`);
        if (now - Date.parse(x.updatedAt) < 7 * 86400_000) lately.set(x.projectId, (lately.get(x.projectId) ?? new Set()).add(x.assigneeId));
      }
    const reviews = (t: Task, id: string) => t.reviewerId === id || reviewers.has(`${t.id}|${id}`);
    for (const t of recent) {
      const actor = this.eng.core.employees.get(t.assigneeId!);
      if (!actor || actor.archived) continue;
      for (const id of lately.get(t.projectId) ?? []) {
        if (id === actor.id) continue;
        const target = this.eng.core.employees.get(id);
        if (!target || target.archived) continue;
        const causeId = `${t.id}:${t.status}`;
        if (this.delivered.has(`${causeId}|${id}`) || promised.has(`${t.id}|${id}`)) continue;
        if (t.status === 'REVIEW' && reviews(t, id)) continue;
        const first = target.name.split(' ')[0] ?? target.name;
        out.push({
          actorId: actor.id,
          targetId: id,
          kind: 'news',
          causeId,
          line: t.status === 'DONE' ? `${first}, "${t.title.slice(0, 80)}" is done.` : `${first}, "${t.title.slice(0, 80)}" is ready for review.`,
          waitedMs: now - (this.chanceAt.get(actor.id) ?? now - 30 * 60_000),
          pairRecent: now - (this.pairAt.get(pairKey(actor.id, id)) ?? -Infinity) < PAIR_REST_MS,
          style: this.styleOf(actor, id, now),
        });
      }
    }
    out.push(...this.socialReasons(now));
    return out;
  }

  /**
   * Reasons people have besides news (the plan's table): a teammate stuck on something (`question`: offer a hand), a
   * teammate not talked to for a while (`topic`: how is it going), and two with nothing to do (`pause`: a coffee — both
   * go to the break room). Each from real state; each said once per its cause.
   */
  private socialReasons(now: number): Candidate[] {
    const out: Candidate[] = [];
    const tasks = this.eng.core.tasks;
    const week = tasks.filter((t) => !!t.assigneeId && now - Date.parse(t.updatedAt) < 7 * 86400_000);
    const projectsOf = new Map<string, Set<string>>();
    for (const t of week) projectsOf.set(t.assigneeId!, (projectsOf.get(t.assigneeId!) ?? new Set()).add(t.projectId));
    const newest = new Map<string, Task>();
    for (const t of week) if (!newest.has(t.assigneeId!) || t.updatedAt > newest.get(t.assigneeId!)!.updatedAt) newest.set(t.assigneeId!, t);
    const teammates = (a: string, b: string) => [...(projectsOf.get(a) ?? [])].some((p) => projectsOf.get(b)?.has(p));
    const live = this.eng.core.employees.filter((e) => !e.archived && !!this.eng.core.runningSessionOf(e.id));
    const first = (e: Employee) => e.name.split(' ')[0] ?? e.name;
    const waited = (id: string) => now - (this.chanceAt.get(id) ?? now - 30 * 60_000);
    const push = (actor: Employee, target: Employee, kind: Candidate['kind'], causeId: string, line: string) => {
      if (this.delivered.has(`${causeId}|${target.id}`)) return;
      out.push({ actorId: actor.id, targetId: target.id, kind, causeId, line, waitedMs: waited(actor.id), pairRecent: now - (this.pairAt.get(pairKey(actor.id, target.id)) ?? -Infinity) < PAIR_REST_MS, style: this.styleOf(actor, target.id, now) });
    };
    for (const t of tasks.filter((x) => x.status === 'BLOCKED' && !!x.assigneeId && now - Date.parse(x.updatedAt) < 2 * 3600_000)) {
      const target = this.eng.core.employees.get(t.assigneeId!);
      if (!target || target.archived) continue;
      for (const actor of live) if (actor.id !== target.id && teammates(actor.id, target.id)) push(actor, target, 'question', `help:${t.id}`, `${first(target)}, I saw "${t.title.slice(0, 70)}" is stuck — want a hand?`);
    }
    const day = Math.floor(now / 86400_000);
    const slot = Math.floor(now / (3 * 3600_000));
    for (const actor of live) {
      // (Only somebody who has had nothing social for a while starts small talk.)
      if (waited(actor.id) < 20 * 60_000) continue;
      for (const target of live) {
        if (target.id === actor.id || !teammates(actor.id, target.id)) continue;
        const theirs = newest.get(target.id);
        if (theirs && theirs.status !== 'DONE') push(actor, target, 'topic', `topic:${theirs.id}:${day}`, `${first(target)}, how is "${theirs.title.slice(0, 70)}" going?`);
        if (waited(target.id) >= 20 * 60_000) push(actor, target, 'pause', `pause:${pairKey(actor.id, target.id)}:${slot}`, `${first(target)}, coffee?`);
      }
    }
    return out;
  }

  private move(i: Intent, ev: IntentEvent): Intent {
    const next = step(i, ev);
    if (next !== i && i.asked && !next.asked) this.answered(i, ev.kind === 'chosen' ? (ev.choice as Answer['choice']) : 'none', ev.now);
    if (next !== i) {
      this.intents.set(i.id, next);
      this.dirty = true;
      // A visit carrying a promise that ends without saying it: the promise waits for the next chance.
      const c = this.commitmentOf(next);
      if (c && (next.phase === 'cancelled' || next.phase === 'deferred')) this.commitments.set(c.id, requeue(c));
      this.note({ what: 'phase', intentId: i.id, actorId: i.actorId, targetId: i.targetId, phase: next.phase, revision: next.revision, ...(next.reason && next.reason !== i.reason ? { reason: next.reason } : {}) }, ev.now);
    }
    return next;
  }

  /** A window says the walker is there. Counts only from the window that holds the lease, for the walk under way. */
  arrived(clientId: string, intentId: string, revision: number, leaseId: string, now = Date.now()): boolean {
    const i = this.intents.get(intentId);
    if (!this.on || !i || i.holder !== clientId) {
      this.note({ what: 'arrived-ignored', intentId, revision, reason: !i ? 'no such visit' : 'not the window holding the lease' }, now);
      return false;
    }
    const next = this.move(i, { kind: 'arrived', now, revision, leaseId });
    if (next === i) {
      this.note({ what: 'arrived-ignored', intentId, revision, reason: 'an older walk, or too late' }, now);
      return false;
    }
    this.advance(next, now);
    this.project(now);
    this.save(now);
    return true;
  }

  /** One look: what is under way moves on, perhaps one new visit begins, and every employee's cue is brought up to date. */
  tick(now = Date.now()): void {
    if (this.restored) {
      // Brought back from before a restart: whatever was on the way is put off (said already: over).
      this.restored = false;
      for (const i of this.active()) if (ACTIVE.has(i.phase)) this.move(i, { kind: 'busy', now, reason: 'the office restarted' });
    }
    this.tickOnce(now);
    this.save(now);
  }

  /** Keep what changed (not more often than it changes). */
  private save(now: number): void {
    if (!this.dirty) return;
    this.dirty = false;
    for (const [k, at] of this.delivered) if (now - at > REMEMBER_MS) this.delivered.delete(k);
    for (const [k, at] of this.pairAt) if (now - at > PAIR_REST_MS) this.pairAt.delete(k);
    for (const [id, c] of this.commitments) if (!isLive(c) && now - (c.readyAt ?? c.createdAt) > REMEMBER_MS) this.commitments.delete(id);
    const kept: Kept = { v: 1, intents: this.active(), delivered: [...this.delivered], pairAt: [...this.pairAt], commitments: [...this.commitments.values()], pairVisits: [...this.pairVisits], asks: this.asks.filter((t) => now - t < 3600_000), rest: [...this.rest].filter(([, until]) => until > now), skips: [...this.skips], answers: [...this.answers].map(([k, l]) => [k, l.filter((x) => now - x.at < ANSWERS_MS)] as [string, Answer[]]).filter(([, l]) => l.length) };
    this.eng.core.store.kvSet(KEPT_KEY, kept);
  }

  private tickOnce(now: number): void {
    for (const p of this.afterPause.filter((x) => now >= x.at)) {
      const since = new Date(now).toISOString();
      for (const id of p.ids) {
        const e = this.eng.core.employees.get(id);
        if (e && !e.archived) this.eng.core.put('employee', { ...e, doing: { kind: 'break', act: 'coffee', since } });
      }
    }
    this.afterPause = this.afterPause.filter((x) => now < x.at);
    for (const c of this.commitments.values()) {
      if (!isLive(c)) continue;
      const t = this.eng.core.tasks.get(c.taskId);
      const next = watch(c, t ? { status: t.status, checkPassed: t.evidence?.verification?.passed === true, cancelled: !!t.cancelled } : null, now);
      if (next !== c) {
        this.commitments.set(c.id, next);
        this.dirty = true;
        this.note({ what: 'promise', actorId: c.ownerId, targetId: c.toId, phase: next.status }, now);
      }
    }
    if (!this.on) {
      // Off: whatever was under way ends, and what it would do is only noted.
      for (const i of this.active()) this.move(i, { kind: 'revoked', now, reason: 'Alive v2 switched off' });
      this.project(now);
      if (now - this.lastStart >= START_EVERY_MS) {
        this.lastStart = now;
        const facts = this.factsOnce(now);
        for (const c of choose(this.candidates(now).filter((c) => this.refusal(c, facts, now) === null))) this.note({ what: 'would-visit', actorId: c.actorId, targetId: c.targetId, reason: c.kind }, now);
      }
      return;
    }
    for (const i of [...this.intents.values()]) if (!isOver(i)) this.advance(i, now);
    if (now - this.lastStart >= this.pace.startEveryMs) this.start(now);
    for (const [id, i] of this.intents) if (isOver(i) && now - i.expiresAt > 10 * 60_000) this.intents.delete(id);
    this.project(now);
  }

  /**
   * Everybody's facts for one look at the candidates, each read once: there are hundreds of candidates between a few dozen
   * people, and reading the facts anew for every pair held the whole office up for 100 ms every two seconds
   * (2026-12-22). Good only while nothing is changed: never kept past the look it was made for.
   */
  private factsOnce(now: number): (e: Employee) => Facts {
    const read = new Map<string, Facts>();
    return (e) => {
      let f = read.get(e.id);
      if (!f) read.set(e.id, (f = this.facts(e, now)));
      return f;
    };
  }

  private refusal(c: Candidate, facts: (e: Employee) => Facts, now: number): string | null {
    const a = this.eng.core.employees.get(c.actorId);
    const b = this.eng.core.employees.get(c.targetId);
    if (!a || !b) return 'gone';
    const no = visitRefused(facts(a), forCause(facts(b), c.causeId));
    // (What was promised is kept, and a hand to somebody stuck is worth it; news and small talk are not. Calm asks no model.)
    if (no || this.intensity === 'calm' || c.causeId.startsWith('c:') || c.causeId.startsWith('help:')) return no;
    const dear = [a, b].find((e) => this.eng.mind.tooDear(e, now));
    return dear ? `${dear.id}: a long conversation that is no longer cached` : null;
  }

  /** The colleague's facts for a visit about `causeId`: somebody stuck waits on an answer — they may still be offered a hand. */
  private targetFacts(b: Employee, causeId: string, now: number): Facts {
    return forCause(this.facts(b, now), causeId);
  }

  /** Perhaps begin one visit: the best reason in the office that beats silence, the two free, nobody already in one. */
  private start(now: number): void {
    const taken = new Set(this.active().flatMap((i) => [i.actorId, i.targetId]));
    const open = new Set(this.active().map((i) => `${i.causeId}|${i.targetId}`));
    // Who is free is asked before choosing: a busy colleague must not hide a free one (each weighs only its best few).
    const facts = this.factsOnce(now);
    const cands = this.candidates(now).filter((c) => {
      if (taken.has(c.actorId) || taken.has(c.targetId) || open.has(`${c.causeId}|${c.targetId}`)) return false;
      // (A promise is kept whatever they said lately: it is theirs.)
      if (c.kind !== 'promise' && ((this.rest.get(c.actorId) ?? 0) > now || (this.rest.get(pairKey(c.actorId, c.targetId)) ?? 0) > now)) return false;
      if (c.kind !== 'promise' && this.saysNo(c.actorId, c.kind, now)) return false;
      const why = this.refusal(c, facts, now);
      if (why) this.note({ what: 'refused', actorId: c.actorId, targetId: c.targetId, reason: why }, now);
      return !why;
    });
    for (const c of choose(cands)) {
      const a = this.eng.core.employees.get(c.actorId)!;
      const b = this.eng.core.employees.get(c.targetId)!;
      this.lastStart = now;
      this.chanceAt.set(a.id, now);
      const i = propose({ id: `v${now.toString(36)}${(++this.n).toString(36)}`, actorId: a.id, targetId: b.id, causeId: c.causeId, line: c.line, now });
      this.intents.set(i.id, i);
      const promise = this.commitmentOf(i);
      if (promise) this.commitments.set(promise.id, queued(promise, i.id));
      this.note({ what: 'propose', intentId: i.id, actorId: a.id, targetId: b.id, reason: c.kind }, now);
      // The employee's own model decides whether to go and what to say — when the office's budget allows; else the
      // office's own sentence, at once.
      this.asks = this.asks.filter((t) => now - t < 3600_000);
      if (this.asks.length < this.pace.turnsPerHour) this.ask(i, a, b, c.kind, now);
      else this.advance(i, now);
      return;
    }
  }

  /** Move one visit on as far as it can go now. */
  private advance(i: Intent, now: number): void {
    const a = this.eng.core.employees.get(i.actorId);
    const b = this.eng.core.employees.get(i.targetId);
    if (!a || !b) return void this.move(i, { kind: 'revoked', now, reason: 'gone' });
    const fa = this.facts(a, now);
    const fb = this.targetFacts(b, i.causeId, now);
    // (Speaking, the line it said itself makes it "in a conversation": that is this visit, not an interruption.)
    if (i.phase === 'speaking') {
      fa.chatting = fb.chatting = false;
      // Asked something: the question on its way to the colleague, and the turn they answer in, is no interruption either, and the visitor stays for it.
      if (this.eng.officeChat.awaitsAnswer(a.id, now)) {
        fb.busy = fb.waiting = false;
        i.expiresAt = Math.max(i.expiresAt, now + 1000);
      }
    }
    if (ACTIVE.has(i.phase)) {
      const cut = interruption(fa, fb);
      // (Not yet set off — the actor may be in the very turn that decides it: only a lost right ends it then.)
      if (cut && (cut.final || i.phase !== 'proposed')) i = this.move(i, cut.final ? { kind: 'revoked', now, reason: cut.reason } : { kind: 'busy', now, reason: cut.reason });
    } else if (i.phase === 'deferred' && !interruption(fa, fb)) {
      i = this.move(i, { kind: 'resume', now });
    }
    i = this.move(i, { kind: 'tick', now });
    // Decided (or nobody asked): it sets off as soon as both are free — a short while, if the decision's turn is still ending.
    if (i.phase === 'proposed' && !i.asked && !visitRefused(fa, fb)) i = this.move(i, { kind: 'reserve', now, ok: true });
    if (i.phase === 'reserved') {
      const holder = this.pickWindow(fa.room);
      if (holder) i = this.move(i, { kind: 'lease', now, leaseId: `L${now.toString(36)}${(++this.n).toString(36)}`, holder });
    }
    if (i.phase === 'arrived') {
      // There. Checked once more — both still free, still in the same room — and only then said.
      if (visitRefused(fa, fb)) return void this.move(i, { kind: 'busy', now, reason: visitRefused(fa, fb)! });
      // It stays while the line is read (about as long as it takes to read it), then goes on its way.
      i = this.move(i, { kind: 'speak', now, holdMs: speakHold(i.line) });
      this.eng.officeChat.say(a, i.line, now, { among: true });
      // The colleague hears it. A question costs them one turn, out of the same budget; a coffee is answered with a nod.
      if (!i.causeId.startsWith('pause:')) {
        this.asks = this.asks.filter((t) => now - t < 3600_000);
        const answer = asksSomething(i.line) && this.asks.length < this.pace.turnsPerHour && !this.eng.mind.tooDear(b, now);
        if (answer) this.asks.push(now);
        this.eng.officeChat.visited(a, b, i.line, answer, now);
      }
      this.delivered.set(`${i.causeId}|${i.targetId}`, now);
      const promise = this.commitmentOf(i);
      if (promise) this.commitments.set(promise.id, deliveredC(promise));
      this.met(i.actorId, i.targetId, now);
      const k = pairKey(i.actorId, i.targetId);
      this.pairVisits.set(k, [...(this.pairVisits.get(k) ?? []), now].slice(-12));
      // A coffee asked for: when the line has been said, both go to the break room for it.
      if (i.causeId.startsWith('pause:')) {
        this.afterPause.push({ ids: [a.id, b.id], at: now + speakHold(i.line) });
        // (The colleague's answer is their body's: a nod.)
        this.eng.core.put('employee', { ...b, gesture: { name: 'nod', at: new Date(now + 1200).toISOString() } });
      }
      this.dirty = true;
    }
  }

  /** Every employee's cue for the windows, written only when it changed. */
  private project(now: number): void {
    const want = new Map<string, AliveCue>();
    for (const i of this.intents.values()) {
      if (i.phase === 'walking' || i.phase === 'arrived' || i.phase === 'speaking') {
        want.set(i.actorId, { id: i.id, revision: i.revision, action: i.phase === 'walking' ? 'walk' : 'speak', targetId: i.targetId, holder: i.holder ?? null, leaseId: i.leaseId ?? null, since: new Date(i.expiresAt - (i.phase === 'walking' ? 30_000 : 15_000)).toISOString() });
      } else if (i.phase === 'deferred' && now - this.deferredAt(i) < RETURN_MS) {
        want.set(i.actorId, { id: i.id, revision: i.revision, action: 'return', targetId: i.targetId, holder: null, leaseId: null, since: new Date(this.deferredAt(i)).toISOString() });
      }
    }
    for (const e of this.eng.core.employees.all()) {
      const cue = want.get(e.id) ?? null;
      const was = e.alive ?? null;
      if ((was?.id ?? null) === (cue?.id ?? null) && (was?.revision ?? null) === (cue?.revision ?? null) && (was?.action ?? null) === (cue?.action ?? null)) continue;
      this.eng.core.put('employee', { ...e, alive: cue });
    }
  }

  /** When a visit was last put off (from the log). */
  private deferredAt(i: Intent): number {
    for (let k = this.log.length - 1; k >= 0; k--) {
      const l = this.log[k]!;
      if (l.intentId === i.id && l.phase === 'deferred') return l.at;
    }
    return -Infinity;
  }
}

/** The colleague's facts for a visit about `causeId` (a copy: the facts themselves may serve other candidates too). */
const forCause = (f: Facts, causeId: string): Facts => (causeId.startsWith('help:') ? { ...f, waiting: false } : { ...f });

/** A decision written as the last line of the office's question's turn: `GO: words`, `LATER` or `SKIP` (else none). */
export function decisionIn(text: string): { action: 'go' | 'later' | 'skip'; line: string } | null {
  const last = text.trim().split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
  const m = /^\**\s*(GO|LATER|SKIP)\b\s*\**\s*[:\-—]?\s*(.*)$/i.exec(last);
  if (!m) return null;
  const action = m[1]!.toLowerCase() as 'go' | 'later' | 'skip';
  return { action, line: action === 'go' ? m[2]!.trim() : '' };
}
