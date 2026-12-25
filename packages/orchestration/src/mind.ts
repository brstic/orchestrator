import { GESTURES as ALL_GESTURES, directsOthers, matchRole, personalityOf, roleByKey, styleWords, type BreakActivity, type Employee, type Task } from '@orchestrator/contracts';
import type { Engine } from './engine.ts';

/**
 * Employees as living people, with their own model as the mind (docs/ALIVE.md; the owner, 2026-12-13: "keep working on
 * the Alive system, so that they really are alive and really use their LLM as a brain — owners must really have the
 * impression that the agents are alive, real people").
 *
 * The picture alone (People.tsx, alive.ts) makes them move like people; here they decide like people:
 *
 * - **Free time** (`tick`): an employee with nothing to do for a while is asked, by its own session, what it does with
 *   its free time — and it decides: `go` somewhere (the break room, a colleague's desk, a person, back to its desk),
 *   `gesture`, say something (the words its turn ends with are said out loud where it is), write to someone, keep a
 *   lesson, or nothing. Gone to a colleague who is free, what it says starts a real talk between the two (office-chat.ts).
 * - **Somebody comes up to it** (`approached`): a person walks up to an employee away from its desk; it is told who,
 *   and reacts as it likes — a greeting, a question, a gesture, or nothing.
 *
 * Each of these is a turn of the employee's own Claude (or Codex), so: only while somebody is in the office to see it
 * (for an employee on a member's computer: while that member is), at most once in `FREE_EVERY_MS` each, at most
 * `FREE_PER_HOUR` in the office, and a switch — Settings → Employees → "Free time: employees decide what to do"
 * (`OwnerSettings.freeTime`, absent = on).
 */

/** From this many tokens on, a conversation whose cache has run out is not woken for a break (`Mind.tooDear`). */
const DEAR_TOKENS = 50_000;

/** Idle this long before its free time is its own to spend. */
export const FREE_AFTER_MS = 4 * 60_000;
/** An employee is asked about its free time at most this often. */
export const FREE_EVERY_MS = 20 * 60_000;
/** At most this many free-time turns begin in the office in an hour. */
export const FREE_PER_HOUR = 12;
/** What it went to do lasts this long at most; then it is back to how the picture places it. */
export const DOING_MS = 6 * 60_000;
/** An employee reacts to the same person walking up to it at most this often. */
export const APPROACH_REST_MS = 10 * 60_000;

export type Doing = NonNullable<Employee['doing']>;
/** Words it said, short enough to be told back to it. */
const short = (s: string): string => (s.length > 90 ? `${s.slice(0, 89)}…` : s);
const GESTURES = new Set<string>(ALL_GESTURES);
/** What it is told it does, for each gesture (`gesture` tool). */
const DID: Record<string, string> = { thumbsUp: 'give a thumbs up', headShake: 'shake your head', facepalm: 'put your face in your hand', think: 'put your hand to your chin, thinking', checkWatch: 'look at your watch', nod: 'nod', laugh: 'laugh', stretch: 'stretch' };
/** The words for each thing to do in the break room (`go`), and what it is told when it gets there. */
// (In this order: "water the plant" is the plant, not the cooler.)
const ACTIVITY_WORDS: Array<[BreakActivity, RegExp, string]> = [
  ['darts', /dart|pikado/, 'You go to the dartboard in the break room and pick up the darts. Whoever comes to the other place at the line plays with you, turn about.'],
  ['coffee', /coffee|kafa|kafu|espresso/, 'You go to the coffee machine in the break room and make yourself a coffee.'],
  ['read', /\bread|book|magazine|newspaper|časopis|casopis|knjig|novine|čita|cita/, 'You sit down on the sofa in the break room with a magazine and leaf through it.'],
  ['tv', /\btv\b|television|sofa|couch|televizor/, 'You sit down on the sofa in the break room, in front of the TV.'],
  ['plant', /plant|biljk|cvet|flower/, 'You take the watering can and water the big plant in the break room.'],
  ['water', /water|cooler|voda|vodu/, 'You go to the water cooler in the break room and get a cup of water.'],
  ['fridge', /fridge|frižider|frizider|snack|\beat\b|food|lunch|ručak/, 'You go to the fridge in the break room and look for something.'],
  ['phone', /phone|telefon|mobil/, 'You stand about in the break room with your phone for a bit.'],
  ['sink', /sink|wash|dishes|sudoper|operi/, 'You wash a cup at the sink in the break room.'],
];
/** Free time left unspent this many times in a row at most counts toward asking less often (the gap doubles each time: 16× at most). */
export const QUIET_MAX = 5;
/** How many of its own free-time choices an employee is reminded of (so it does not do the same thing every time). */
const REMEMBER_CHOICES = 3;

export class Mind {
  private readonly eng: Engine;
  private freeAt = new Map<string, number>();
  private startedAt: number[] = [];
  private approachedAt = new Map<string, number>();
  /** What each employee did with its free time lately (`go`, `gesture`), newest last: told back to it next time. */
  private choices = new Map<string, Array<{ what: string; at: number }>>();

  constructor(eng: Engine) {
    this.eng = eng;
    const t = setInterval(() => this.tick(), 30_000);
    t.unref?.();
  }

  get on(): boolean {
    return this.eng.core.settings.freeTime !== false;
  }

  private memberOf(e: Employee): string | null {
    return this.eng.hosts.memberOfHost(e.hostId);
  }

  /** Whether somebody who would see it is in the office: for a member's own employee, that member; else anyone. */
  isWatched(e: Employee): boolean {
    return this.watched(e);
  }

  private watched(e: Employee): boolean {
    const member = this.memberOf(e);
    if (member) return this.eng.callOn.here(member);
    return this.eng.comms.people().some((p) => this.eng.callOn.here(p.id));
  }

  /**
   * Since when it has had nothing to do. Real Claude Code rests at its prompt as `waiting_input` (the turn ended): that
   * is free too — unless it waits on someone (`waitingOn`) or has a task going.
   */
  /**
   * A question to it now would pay for its whole conversation again: it is long, and Claude's cache of it has run out.
   * Not worth that for how it spends its break (2026-12-24: such turns cost seven times what the others did).
   */
  tooDear(e: Employee, now = Date.now()): boolean {
    const held = this.eng.core.runningSessionOf(e.id)?.usage?.context;
    return !!held && held.tokens >= DEAR_TOKENS && now >= Date.parse(held.cachedUntil);
  }

  /** It has nothing to do now (its session is up and resting, with no task going and nobody it waits on). */
  isFree(e: Employee): boolean {
    return this.idleSince(e) !== null;
  }

  private idleSince(e: Employee): number | null {
    const s = this.eng.core.runningSessionOf(e.id);
    if (!s || s.inTurn) return null;
    const free = s.activity === 'idle' || s.activity === 'task_complete' || (s.activity === 'waiting_input' && !s.waitingOn && !this.eng.tasks.currentTask(e.id));
    return free ? Date.parse(s.activitySince) || null : null;
  }

  /** Who is free long enough, watched, and due: asked what it does with its free time. */
  tick(now = Date.now()): string[] {
    if (!this.on) return [];
    this.startedAt = this.startedAt.filter((t) => now - t < 3600_000);
    const asked: string[] = [];
    // (What they went to do is over after a while: the picture places them as before.)
    for (const e of this.eng.core.employees.filter((x) => !!x.doing && now - Date.parse(x.doing.since) > DOING_MS)) this.eng.core.put('employee', { ...e, doing: null });
    this.remindBusy(now);
    this.nobodyFor(now);
    for (const e of this.eng.core.employees.filter((x) => !x.archived)) {
      if (this.startedAt.length >= FREE_PER_HOUR) break;
      // One at a time, a little apart: several due together are not asked in the same moment — people do not all get
      // up at once, and it is a burst of turns (seen live, 2026-12-18: three in one second, in step all evening).
      if (now - Math.max(-Infinity, ...this.startedAt) < (this.eng.core.timings.freeSpacingMs ?? 90_000)) break;
      // In the middle of a visit the office carries (Alive v2): not asked about anything else now.
      if (e.alive) continue;
      const since = this.idleSince(e);
      if (since === null || now - since < FREE_AFTER_MS || now - this.lastFree(e.id) < this.freeGap(e)) continue;
      if (e.callingOn || this.eng.comms.pending(e.id) || this.eng.officeChat.chatting(now).includes(e.id) || this.eng.rent.isRented(e.id)) continue;
      if (!this.watched(e)) {
        // Nobody in to see it: no free time is spent on a show — but work of its own making goes on (once a day, with
        // nothing open in its project): the owner, 2026-12-17, "agents must work by themselves".
        const plan = this.somethingUnanswered(e, now) ?? this.somethingToPropose(e, now) ?? this.somethingToTakeOn(e, now);
        if (!plan) continue;
        this.gaveFree(e.id, now);
        this.startedAt.push(now);
        this.eng.officeChat.tell(e, [`You have no work right now, and nobody is in the office (it is ${new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}).`, plan, 'If you find nothing worth doing, end with NO_REPLY.'].join('\n'), now);
        asked.push(e.id);
        continue;
      }
      if (this.tooDear(e, now)) continue;
      this.gaveFree(e.id, now);
      this.startedAt.push(now);
      this.eng.officeChat.tell(e, this.freeTimePrompt(e, now), now);
      asked.push(e.id);
    }
    return asked;
  }

  /** What it is told when its free time is its own: where it is, who is about, what it can do. */
  freeTimePrompt(e: Employee, now = Date.now()): string {
    const member = this.memberOf(e);
    const people = this.eng.comms.people().filter((p) => this.eng.callOn.here(p.id) && (!member || p.id === member || p.owner));
    const mates = this.eng.core.employees
      .filter((x) => !x.archived && x.id !== e.id && this.memberOf(x) === member && !this.eng.rent.isRented(x.id))
      .slice(0, 12)
      .map((x) => {
        const s = this.eng.core.runningSessionOf(x.id);
        const task = this.eng.tasks.currentTask(x.id);
        const state = !s ? 'asleep / not in' : this.isFree(x) ? 'free' : task ? `working on "${task.title.slice(0, 60)}"` : 'busy';
        return `${x.name} (${x.roleKey}) — ${state}`;
      });
    const last = this.eng.core.tasks.filter((t) => t.assigneeId === e.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const hour = new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    // Who is in the break room now, and at what (as they chose it): something to join, or somebody to talk with.
    const inBreak = this.eng.core.employees
      .filter((x) => !x.archived && x.id !== e.id && x.doing?.kind === 'break' && now - Date.parse(x.doing.since) < DOING_MS && this.memberOf(x) === member)
      .map((x) => (x.doing?.act ? `${x.name} (${x.doing.act})` : x.name));
    const mine = this.lately(e.id, now);
    const go = this.someoneToGoTo(e, member, now);
    const plan = this.somethingUnanswered(e, now) ?? this.somethingToPropose(e, now) ?? this.somethingToTakeOn(e, now);
    return [
      `You have no work right now: this is your free time in the office (it is ${hour}). You are a person who works here, not a program waiting for input — decide for yourself what you do with the next few minutes, as a real colleague would. People here talk to each other: about the work, what comes next, what could be better — and about nothing much, too.`,
      `In the office now: ${people.length ? people.map((p) => `${p.name}${p.owner ? ' (owner)' : ''}`).join(', ') : 'nobody you know'}.`,
      `Your colleagues: ${mates.length ? mates.join('; ') : 'none'}.`,
      last ? `What you worked on last: "${last.title.slice(0, 100)}".` : '',
      inBreak.length ? `In the break room now: ${inBreak.join(', ')}.` : 'The break room is empty.',
      go ? `Someone to go to: ${go}` : '',
      plan ?? '',
      this.manner(e),
      mine.length ? `What you did with your last free time: ${mine.join('; ')}. People vary what they do — unless you really want the same again; and nobody says the same thing to the same person twice: if they have not answered, they have seen it.` : '',
      'What you can do (one or two things, keep it small): go somewhere with the `go` tool — "break room" or something to do there ("coffee", "darts" — a game with whoever joins you, "tv", "water", "plant" — water the office plant, "fridge", "phone", "read" — a magazine on the sofa), a colleague\'s name (to their desk: if they are free you will talk), a person\'s name (to walk up to them), or "desk"; make a gesture with `gesture` (a wave, a nod, a laugh, a stretch…); write to someone (message_person); keep something you learned (record_lesson); look something up for yourself; or simply rest.',
      'Whatever you end this turn with is said out loud where you are then — to the colleague you went to, the person you walked up to, whoever is near: something real, in your own words (an idea for your project, a question about theirs, what you learned, a plan for what comes next — or a joke). Said at your own desk, with nobody near, nobody hears it: to say something to a colleague, go to them first (`go` with their name), or write to them (send_message) — words for someone who is not there are lost. End with NO_REPLY only if you truly have nothing to say or do.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * When each employee was last asked to propose work for its project, and told of a task it may take over (once a day
   * at most) — kept in the store: every new version restarts the office, and "once a day" is to hold across that.
   */
  private daily: Record<string, number> | null = null;
  private lastAsked(key: string): number {
    this.daily ??= this.eng.core.store.kvGet<Record<string, number>>('mind.daily', {});
    return this.daily[key] ?? -Infinity;
  }
  private asked(key: string, now: number): void {
    this.lastAsked(key);
    const d = this.daily!;
    d[key] = now;
    for (const [k, at] of Object.entries(d)) if (now - at > 2 * 86_400_000) delete d[k];
    this.eng.core.store.kvSet('mind.daily', d);
  }

  /**
   * Work of their own making (the owner, 2026-12-17: "agents must be more and more autonomous, work by themselves"):
   * free, with nothing open in their project — no task waiting, ready, under way, in review or stuck — they are asked to
   * look at it and propose one concrete thing it needs. The board takes it as any proposal (the boss releases it, or
   * the project's policy does). Once a day per employee; never over open work.
   */
  private somethingToPropose(e: Employee, now: number): string | null {
    const project = e.projectId ? this.eng.core.projects.get(e.projectId) : undefined;
    if (!project || (project as { status?: string }).status === 'archived') return null;
    if (now - this.lastAsked(`propose:${e.id}`) < 86_400_000) return null;
    if (this.eng.core.tasks.filter((t) => t.projectId === project.id && t.status !== 'DONE').length) return null;
    this.asked(`propose:${e.id}`, now);
    return `Nothing is open in ${project.name}, your project. Look at it as its owner would — a bug you noticed, a test that is missing, a rough edge, the next thing it needs — and if you find one worth doing, propose it with propose_tasks (one concrete task, with why); the boss releases it. Then tell a colleague about it if you like.`;
  }

  /**
   * A request left unanswered by a colleague who stays busy (seen live, 2026-12-17: one asked a colleague for material at
   * 20:48 and nothing came for hours — the colleague was never free, so the free-time reminder never reached it): after
   * two hours the one it was addressed to is told, between its turns, once a day per request; none older than a week.
   */
  private remindBusy(now: number): void {
    for (const c of this.eng.core.collabs.filter((x) => x.status === 'open' && now - Date.parse(x.createdAt) >= 2 * 3600_000 && now - Date.parse(x.createdAt) < 7 * 86_400_000)) {
      const to = this.eng.core.employees.get(c.toEmployeeId);
      if (!to || to.archived || !this.eng.core.runningSessionOf(to.id) || this.isFree(to)) continue;
      if (now - this.lastAsked(`answer:${c.id}`) < 86_400_000) continue;
      this.asked(`answer:${c.id}`, now);
      const who = this.eng.core.employees.get(c.fromEmployeeId)?.name ?? 'A colleague';
      const hours = Math.floor((now - Date.parse(c.createdAt)) / 3600_000);
      this.eng.comms.sendMessage({
        from: { kind: 'system', id: null, name: 'the office' },
        toEmployeeId: to.id,
        kind: 'system',
        taskId: c.taskId,
        // (Threaded to the request: shown in the middle of a long turn, not after it — comms `holdsSomebody`.)
        threadId: c.id,
        body: `${who} asked you ${hours} h ago and has no answer yet: "${c.summary.slice(0, 160)}" (request ${c.id}). When you reach a pause in what you are doing, answer it with respond_to_request (request "${c.id}"): help, make it a task of its own, or decline and say why — even "not before tomorrow" is an answer.`,
      });
    }
  }

  /**
   * Ready work nobody of its project can ever take (seen live, 2026-12-18: a security task, made by the only employee of
   * its project — a reverse engineer — stood ready and nobody's for a day): the scheduler gives work only to a role that
   * takes its kind, and nothing said so. After an hour, whoever put it on the board is told — once a day per task, for a
   * week — to give it to a colleague who does that work (anywhere in the office) or say it to the boss.
   */
  private nobodyFor(now: number): void {
    for (const t of this.eng.core.tasks.filter((x) => x.status === 'READY' && x.released && !x.assigneeId && !x.personId)) {
      const waited = now - Date.parse(t.updatedAt);
      if (waited < 3600_000 || waited > 7 * 86_400_000) continue;
      const project = this.eng.core.projects.get(t.projectId);
      if (!project || project.status !== 'active' || this.canEverTake(t)) continue;
      const by = /^employee:(.+)$/.exec(t.history?.[0]?.by ?? '')?.[1];
      const maker = by ? this.eng.core.employees.find((e) => e.name === by && !e.archived) : undefined;
      if (!maker || now - this.lastAsked(`nobody:${t.id}`) < 86_400_000) continue;
      this.asked(`nobody:${t.id}`, now);
      const kind = t.roleHint ?? t.kind;
      const people = this.eng.core.employees.filter((e) => !e.archived && (e.projectId === t.projectId || !!e.alsoProjectIds?.includes(t.projectId)));
      this.eng.comms.sendMessage({
        from: { kind: 'system', id: null, name: 'the office' },
        toEmployeeId: maker.id,
        kind: 'system',
        taskId: t.id,
        body: `${t.key} "${t.title.slice(0, 100)}", which you put on the board, has been ready for ${Math.floor(waited / 3600_000)} h and nobody has it: nobody on ${project.name} takes ${kind} work (${people.length ? people.map((e) => `${e.name} — ${roleByKey(e.roleKey)?.title ?? e.roleKey}`).join(', ') : 'nobody works on it'}), so the office gives it to no one. Give it to a colleague who does that work — give_task with ${t.key} and their name (get_team shows everyone, on every project) — take it yourself if you can, or if it is for nobody here, tell the boss (ask_boss).`,
      });
    }
  }

  /** Whether anybody who could ever be given this task by the scheduler works on its project (free or not). */
  private canEverTake(t: Task): boolean {
    const wanted = t.roleHint ? (roleByKey(t.roleHint) ?? matchRole(t.roleHint)) : undefined;
    const side = this.eng.hosts.memberOfHost(this.eng.core.projects.get(t.projectId)?.hostId ?? null);
    return !!this.eng.core.employees.find((e) => {
      if (e.archived || e.selfDriven || directsOthers(e.roleKey)) return false;
      // (As the scheduler picks: of the project, lent to it, or of no project on the project's side of the office.)
      const of = e.projectId === t.projectId || !!e.alsoProjectIds?.includes(t.projectId) || (e.projectId === null && this.eng.hosts.memberOfHost(e.hostId) === side);
      if (!of) return false;
      if (wanted) return e.roleKey === wanted.key || (e.roleKey === 'fullstack' && (wanted.key === 'backend' || wanted.key === 'frontend'));
      return roleByKey(e.roleKey)?.handles.includes(t.kind) ?? false;
    });
  }

  /**
   * A colleague's request left unanswered (seen live, 2026-12-17: requests between colleagues stood open for hours, some
   * since November — once the turn it arrived in had passed, nothing brought it back): free, with a request addressed to
   * it open for half an hour or more, it is reminded to answer it. The oldest first; once a day per request; one older
   * than a week is left (whoever asked has moved on).
   */
  private somethingUnanswered(e: Employee, now: number): string | null {
    const c = this.eng.core.collabs
      .filter((x) => x.toEmployeeId === e.id && x.status === 'open')
      .filter((x) => now - Date.parse(x.createdAt) >= 30 * 60_000 && now - Date.parse(x.createdAt) < 7 * 86_400_000)
      .filter((x) => now - this.lastAsked(`answer:${x.id}`) >= 86_400_000)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!c) return null;
    this.asked(`answer:${c.id}`, now);
    const who = this.eng.core.employees.get(c.fromEmployeeId)?.name ?? 'A colleague';
    const mins = Math.floor((now - Date.parse(c.createdAt)) / 60_000);
    const ago = mins >= 120 ? `${Math.floor(mins / 60)} h` : `${mins} min`;
    return `A request to you is unanswered: ${who} asked you ${ago} ago: "${c.summary.slice(0, 160)}" (request ${c.id}). Answer it now with respond_to_request (request "${c.id}"): help and say what you did, make it a task of its own, or decline and say why — do not leave ${who} without an answer.`;
  }

  /**
   * Work waiting behind somebody busy (the owner, 2026-12-17: "agents must work by themselves"): ready work in their
   * project, given to a colleague who is busy with something else, has waited an hour or more — they are told they may
   * take it over (`give_task` with their own name) and tell the colleague. The oldest first; once a day per task.
   */
  private somethingToTakeOn(e: Employee, now: number): string | null {
    // (Only where employees may move work on the board: Settings → Employees.)
    if (this.eng.core.settings.employeesManageBoard === false) return null;
    const mine = new Set([e.projectId, ...(e.alsoProjectIds ?? [])].filter(Boolean));
    const waiting = this.eng.core.tasks
      .filter((t) => t.status === 'READY' && t.released && !t.personId && mine.has(t.projectId) && !!t.assigneeId && t.assigneeId !== e.id && now - Date.parse(t.updatedAt) >= 3600_000)
      .filter((t) => {
        const who = this.eng.core.employees.get(t.assigneeId!);
        // Only work of a kind its role takes (seen live: an SEO task offered to the documentation engineer).
        const fits = t.kind === 'review' ? false : (roleByKey(e.roleKey)?.handles.includes(t.kind) ?? false);
        return fits && !!who && !who.archived && !this.isFree(who) && this.eng.core.tasks.get(t.reviewOf ?? '')?.assigneeId !== e.id;
      })
      .filter((t) => now - this.lastAsked(`take:${e.id}:${t.id}`) >= 86_400_000)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    const t = waiting[0];
    if (!t) return null;
    this.asked(`take:${e.id}:${t.id}`, now);
    const who = this.eng.core.employees.require(t.assigneeId!);
    const hours = Math.floor((now - Date.parse(t.updatedAt)) / 3600_000);
    return `Ready work is waiting: ${t.key} "${t.title.slice(0, 80)}" has waited ${hours} h for ${who.name}, who is busy with something else. If it is in your line, take it over — give_task with ${t.key} and your own name — and tell ${who.name} you did; if it is not yours, leave it.`;
  }

  /**
   * A colleague to suggest going to in free time, and why (the owner, 2026-12-17: "agents must be alive, talk to each
   * other, plan, improve" — told only that nothing was required, they nearly always stayed quiet): somebody free, in
   * the same room (a member's computer, or the office's own), of the same project first, then whoever was last at
   * work; with what they did last, so there is something real to talk about. Null: nobody free.
   */
  private someoneToGoTo(e: Employee, member: string | null, now: number): string | null {
    // In a conversation means talking with somebody — not merely having just been told one's own free time.
    const talking = (x: Employee) => this.eng.officeChat.chatting(now).includes(x.id) && (this.freeAt.get(x.id) ?? -Infinity) !== this.eng.officeChat.lastInAt(x.id);
    const free = this.eng.core.employees.filter((x) => !x.archived && x.id !== e.id && this.memberOf(x) === member && !this.eng.rent.isRented(x.id) && !x.alive && this.isFree(x) && !talking(x));
    if (!free.length) return null;
    const lastOf = (x: Employee) => this.eng.core.tasks.filter((t) => t.assigneeId === x.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const same = (x: Employee) => !!e.projectId && x.projectId === e.projectId;
    // Same project first; then whoever has the freshest work to talk about; by name to keep it the same in a tie.
    const pick = [...free].sort((a, b) => Number(same(b)) - Number(same(a)) || (lastOf(b)?.updatedAt ?? '').localeCompare(lastOf(a)?.updatedAt ?? '') || a.name.localeCompare(b.name))[0]!;
    const project = pick.projectId ? this.eng.core.projects.get(pick.projectId)?.name : undefined;
    const task = lastOf(pick);
    const about = [
      same(pick) && project ? `${pick.name} also works on ${project} and is free` : `${pick.name} is free`,
      task ? `; the last thing they worked on was "${task.title.slice(0, 80)}" (${task.status === 'DONE' ? (task.cancelled ? 'cancelled' : 'done') : task.status.toLowerCase().replace(/_/g, ' ')})` : '',
      same(pick) ? ' — go over (`go` with their name) and talk: what comes next on it, what could be better, who does what.' : ' — go over (`go` with their name) and ask how it went, or tell them something you learned.',
    ];
    return about.join('');
  }

  /** A person walked up to an employee away from its desk: it is told so, and reacts as it likes. False: not now. */
  approached(person: { id: string; name: string; owner: boolean; boss: boolean }, employeeId: string, now = Date.now()): boolean {
    if (!this.on) return false;
    const e = this.eng.core.employees.get(employeeId);
    if (!e || e.archived || this.idleSince(e) === null || e.callingOn || this.eng.rent.isRented(e.id)) return false;
    const key = `${person.id}|${e.id}`;
    if (now - (this.approachedAt.get(key) ?? -Infinity) < APPROACH_REST_MS) return false;
    this.startedAt = this.startedAt.filter((t) => now - t < 3600_000);
    if (this.startedAt.length >= FREE_PER_HOUR * 2) return false;
    this.approachedAt.set(key, now);
    this.startedAt.push(now);
    const who = person.boss ? 'the boss' : person.owner ? `${person.name}, an owner of this office` : `${person.name}, a colleague the boss invited`;
    const mine = this.lately(e.id, now);
    const body = [
      `${who[0]!.toUpperCase()}${who.slice(1)} just walked up to you where you are standing (you are away from your desk). React as you would: a word, a question, a gesture (gesture tool) — or nothing (NO_REPLY). What you end with is said to them out loud.`,
      this.manner(e),
      // (Seen live, 2026-12-18: the same reminder to an owner three times in an afternoon — twice in free time, then once more when they walked up.)
      mine.length ? `What you did and said lately: ${mine.join('; ')}. Nobody says the same thing to the same person twice: if you have told them already, they know — say something else, or just greet them.` : '',
    ].filter(Boolean).join('\n');
    this.eng.officeChat.tell(e, body, now, { person: true, personName: person.name });
    return true;
  }

  /** `go`: where the employee goes, as it decided. Returns what to tell it. */
  go(e: Employee, where: string, now = Date.now()): string {
    const w = where.trim().toLowerCase();
    const since = new Date(now).toISOString();
    if (!w) throw new Error('Say where: "break room", a colleague\'s or a person\'s name, or "desk".');
    if (['desk', 'my desk', 'back', 'back to my desk', 'work'].includes(w)) {
      this.eng.core.put('employee', { ...e, doing: { kind: 'desk', since } });
      return 'You go back to your desk.';
    }
    const activity = ACTIVITY_WORDS.find(([, re]) => re.test(w));
    if (activity) {
      this.eng.core.put('employee', { ...e, doing: { kind: 'break', act: activity[0], since } });
      this.chose(e.id, `${activity[0] === 'tv' ? 'sat on the sofa' : activity[0] === 'read' ? 'read a magazine on the sofa' : activity[0] === 'darts' ? 'played darts' : `went for the ${activity[0]}`} in the break room`, now);
      return `${activity[2]} What you end this turn with is said out loud there.`;
    }
    if (/break|kitchen|lounge|pauza|kuhinj/.test(w)) {
      this.eng.core.put('employee', { ...e, doing: { kind: 'break', since } });
      this.chose(e.id, 'went to the break room', now);
      return 'You go to the break room. Whoever is there may talk with you; what you end this turn with is said out loud there.';
    }
    const mate = this.eng.comms.resolveTeammate(e, where);
    if (mate && mate.id !== e.id) {
      if (this.memberOf(mate) !== this.memberOf(e)) throw new Error(`${mate.name} works in another member's room: you can write to them (send_message), not walk over.`);
      this.eng.core.put('employee', { ...e, doing: { kind: 'visit', targetId: mate.id, targetName: mate.name, since } });
      this.chose(e.id, `went over to ${mate.name}`, now);
      const free = this.isFree(mate);
      return free ? `You walk over to ${mate.name}'s desk. They are free: what you end this turn with is said to them, and they will answer.` : `You walk over to ${mate.name}'s desk; they are busy working, so keep it short — they will not answer now.`;
    }
    const plain = (x: string) => x.normalize('NFKC').trim().toLowerCase();
    const person = this.eng.comms.people().find((p) => plain(p.name) === plain(where) || plain(p.name).split(' ')[0] === plain(where));
    if (person) {
      if (!this.eng.callOn.here(person.id)) throw new Error(`${person.name} is not in the office now. Write to them instead (message_person).`);
      this.eng.core.put('employee', { ...e, doing: { kind: 'person', targetId: person.id, targetName: person.name, since } });
      this.chose(e.id, `walked up to ${person.name}`, now);
      return `You walk up to ${person.name}. What you end this turn with is said to them out loud; if they answer, you hear it.`;
    }
    throw new Error(`There is no place or person called "${where}" here. Try "break room", "desk", a colleague's name or a person's name (who_is_here).`);
  }

  /** `gesture`: shown in every window, on its character. */
  gesture(e: Employee, name: string, now = Date.now()): string {
    if (!GESTURES.has(name)) throw new Error(`One of: ${[...GESTURES].join(', ')}.`);
    this.eng.core.put('employee', { ...e, gesture: { name, at: new Date(now).toISOString() } });
    return `You ${DID[name] ?? name}.`;
  }

  /**
   * Free time left unspent — it ended with NO_REPLY and did nothing (no `go`, no `gesture`) — again and again: each time
   * after the first, it is asked after twice the gap before (seen live, 2026-12-18: three employees asked every hour all
   * day, quiet every time — a turn each, for nothing). Anything it does with it, or work it has had since, and the gap
   * is the usual one again. Kept in the store: a new version restarts the office, and the count is to hold across it.
   */
  private quietCount: Record<string, { n: number; at: number }> | null = null;
  private quiet(): Record<string, { n: number; at: number }> {
    return (this.quietCount ??= this.eng.core.store.kvGet<Record<string, { n: number; at: number }>>('mind.quiet', {}));
  }

  /** When it was last asked about its free time (also before a restart of the office, if it had been quiet). */
  /**
   * When each employee was last given free time — also kept in the store: every new version restarts the office, and
   * kept only in memory it made every free employee due in the same second after it (seen live, 2026-12-18: seven at
   * once, then five at once an hour later).
   */
  private freeKept: Record<string, number> | null = null;
  private gaveFree(employeeId: string, now: number): void {
    this.freeAt.set(employeeId, now);
    this.freeKept ??= this.eng.core.store.kvGet<Record<string, number>>('mind.free', {});
    this.freeKept[employeeId] = now;
    for (const [k, at] of Object.entries(this.freeKept)) if (now - at > 86_400_000) delete this.freeKept[k];
    this.eng.core.store.kvSet('mind.free', this.freeKept);
  }

  private lastFree(employeeId: string): number {
    this.freeKept ??= this.eng.core.store.kvGet<Record<string, number>>('mind.free', {});
    return Math.max(this.freeAt.get(employeeId) ?? -Infinity, this.freeKept[employeeId] ?? -Infinity, this.quiet()[employeeId]?.at ?? -Infinity);
  }

  /** How long after the last time it is asked again: the usual gap, or more if it left its free time unspent again and again. */
  freeGap(e: Employee): number {
    const q = this.quiet()[e.id];
    if (!q) return FREE_EVERY_MS;
    const worked = !!this.eng.core.tasks.find((t) => t.assigneeId === e.id && Date.parse(t.updatedAt) > q.at);
    if (worked) {
      this.forgetQuiet(e.id);
      return FREE_EVERY_MS;
    }
    return FREE_EVERY_MS * 2 ** Math.max(0, Math.min(q.n, QUIET_MAX) - 1);
  }

  /** Its free-time turn is over (office-chat.ts): did it do anything with it? */
  freeTimeOver(employeeId: string, said: string | null): void {
    const at = this.freeAt.get(employeeId);
    if (at === undefined) return;
    // What it said is remembered with what it did: told back next time, so it does not say the same to the same person
    // again (seen live, 2026-12-18: the same reminder to an owner, in nearly the same words, two hours apart).
    if (said) this.chose(employeeId, `said "${short(said)}"`, Math.max(at, Date.now()));
    const did = !!said || (this.choices.get(employeeId) ?? []).some((c) => c.at >= at);
    if (did) return this.forgetQuiet(employeeId);
    const q = this.quiet();
    q[employeeId] = { n: (q[employeeId]?.n ?? 0) + 1, at };
    this.eng.core.store.kvSet('mind.quiet', q);
  }

  private forgetQuiet(employeeId: string): void {
    const q = this.quiet();
    if (!(employeeId in q)) return;
    delete q[employeeId];
    this.eng.core.store.kvSet('mind.quiet', q);
  }

  /** It said this to a person who walked up to it (office-chat.ts): remembered with what it did, and told back to it. */
  saidTo(employeeId: string, person: string, line: string): void {
    this.chose(employeeId, `said to ${person} "${short(line)}"`, Date.now());
  }

  /**
   * Its style in the office (Alive v2's four values — its own, or as an owner set them), in words, for it to act on:
   * before, only the visits Alive v2 carries used it, so an owner's choice changed little of what it did (2026-12-18).
   */
  private manner(e: Employee): string {
    const words = styleWords(personalityOf(e.id, e.roleKey, e.personality));
    return words === 'even-keeled' ? '' : `Your manner in the office: ${words}. Be that way (it is not a mood: you always work at full).`;
  }

  /** What it did and said lately, with how long ago — told back to it, so it varies and does not repeat itself. */
  private lately(employeeId: string, now: number): string[] {
    return (this.choices.get(employeeId) ?? []).map((c) => `${c.what} (${Math.max(1, Math.round((now - c.at) / 60_000))} min ago)`);
  }

  /** Remember what it chose to do with its free time (told back to it next time, so it varies). */
  private chose(id: string, what: string, now: number): void {
    const list = [...(this.choices.get(id) ?? []), { what, at: now }].filter((c) => now - c.at < 6 * 3600_000);
    this.choices.set(id, list.slice(-REMEMBER_CHOICES));
  }
}
