import { FOR_OWNERS, newId, nowIso, standsStill, truncate, type AgentSession, type Employee, type Task } from '@orchestrator/contracts';
import { inputBox, plainScreen, withoutDim } from './comms.ts';
import type { Engine } from './engine.ts';

/**
 * Nobody stays silent with an open task (docs/BACK-TO-WORK.md).
 *
 * A machine that comes back — the computer was restarted, its app was closed, the internet was gone, the office itself was
 * updated — is looked after until everybody on it who was in the middle of a task is going on:
 *  - a session that ended is started again and told to go on (`Sessions.sessionDied` sends the word, `expect` keeps watch),
 *    a few at a time (`room`), and tried again when a start fails;
 *  - a session that is still there but stands still is told to go on, also when its turn ended in an error, or ended while
 *    nothing on that machine could hear it;
 *  - a turn that ended with an error of the connection is gone on with after a while;
 *  - who could not be brought back is told to the project manager, with why: one message for all of them.
 * Whoever had no task in progress, waits for an answer or is blocked is left alone.
 */

/** Sessions of one machine that may be starting at the same time while it comes back. */
const AT_ONCE = 2;
/** A start counts until its session shows a sign of life, or this long. */
const START_SETTLES_MS = 25_000;
/** How long after a machine came back its starts are counted. */
const RETURN_LASTS_MS = 20 * 60_000;
/** Who is signed in is asked right after a machine connects: a start waits this long for the answer. */
const LOGIN_WAIT_MS = 15_000;
/** What went wrong for this long is told; whoever nothing was tried for, after the longer one. */
const TELL_AFTER_MS = 3 * 60_000;
const TELL_ANYWAY_MS = 20 * 60_000;
/** A computer away this long, with somebody on it in the middle of a task — and not longer than a day: that is known by then. */
const AWAY_MS = 15 * 60_000;
const AWAY_OLD_MS = 24 * 3600_000;
/** "Go on" is said at most this often to whoever stands still; what came sooner is looked at again then. */
const AGAIN_MS = 30 * 60_000;
/** Still "in a turn" and nothing heard since the machine came back: its screen is looked at after this long. */
const QUIET_MS = 2 * 60_000;
/** After a turn that ended with an error: gone on with after these, then the project manager is told. */
const AFTER_ERROR_MS = [60_000, 5 * 60_000, 15 * 60_000];

const KEY = 'bring-back';
const BACK = 'The office is back';

interface Waiting {
  taskId: string;
  hostId: string;
  since: number;
  /** Why the last session ended. */
  why: string;
  /** Since when it does not work, and what the office was told. */
  failing?: { since: number; why: string };
  /** The office does not try any more by itself. */
  givenUp?: boolean;
  told?: boolean;
}
interface Kept {
  waiting: Record<string, Waiting>;
  /** Computers whose absence was told: machine → when it was last seen. */
  away: Record<string, string>;
}

export class BringBack {
  private readonly eng: Engine;
  private kept: Kept | null = null;
  private readonly connectedAt = new Map<string, number>();
  private readonly failed = new Map<string, { n: number; at: number; taskId: string; why: string; signedOut: boolean; told: boolean }>();
  /** The last screen of a session that says it is in a turn and is not heard from. */
  private readonly screens = new Map<string, string>();
  private readonly later = new Map<string, NodeJS.Timeout>();
  private askedLogins = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(eng: Engine) {
    this.eng = eng;
  }

  private get core() {
    return this.eng.core;
  }

  start(): void {
    this.timer = setInterval(() => void this.tick().catch((e) => this.core.log('error', `bringing people back: ${(e as Error).stack}`)), this.core.timings.bringBackTickMs ?? 20_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const t of this.later.values()) clearTimeout(t);
    this.later.clear();
  }

  private state(): Kept {
    if (!this.kept) {
      const had = this.core.store.kvGet<Partial<Kept>>(KEY, {});
      this.kept = { waiting: had.waiting ?? {}, away: had.away ?? {} };
    }
    return this.kept;
  }

  private save(): void {
    this.core.store.kvSet(KEY, this.state());
  }

  // ───────────── sessions that ended ─────────────

  /** Their session ended in the middle of this task. `again`: the office starts it again; else it does not try any more. */
  expect(employee: Employee, task: Task, why: string, again: boolean): void {
    if (!employee.hostId) return;
    this.state().waiting[employee.id] = { taskId: task.id, hostId: employee.hostId, since: Date.now(), why: truncate(why, 200), ...(again ? {} : { givenUp: true }) };
    this.save();
  }

  /**
   * Why the session of somebody who is being brought back is not started now: a text (they are signed out), 'later'
   * (who is signed in is not known yet, a moment after the machine connected); null: go ahead.
   */
  hold(employee: Employee): string | null {
    if (!this.state().waiting[employee.id]) return null;
    const out = this.eng.sessions.signedOut(employee);
    if (out === true) return this.signedOutText(employee);
    const back = this.connectedAt.get(employee.hostId ?? '');
    if (out === null && back !== undefined && Date.now() - back < (this.core.timings.loginWaitMs ?? LOGIN_WAIT_MS)) return 'later';
    return null;
  }

  private signedOutText(e: Employee): string {
    return `signed out of ${e.executionMode === 'codex_managed' ? 'ChatGPT' : 'Claude'} on ${this.core.hosts.get(e.hostId ?? '')?.name ?? 'their machine'}: a person has to sign in there`;
  }

  /** May one more session be started on this machine now? Counted only while it is coming back: the computer has just been started too. */
  room(hostId: string | null): boolean {
    const back = this.connectedAt.get(hostId ?? '');
    if (back === undefined || Date.now() - back > RETURN_LASTS_MS) return true;
    const settles = this.core.timings.startSettlesMs ?? START_SETTLES_MS;
    const starting = this.core.employees.filter((e) => {
      if (e.hostId !== hostId || e.archived) return false;
      if (this.eng.sessions.isStarting(e.id)) return true;
      const s = this.core.runningSessionOf(e.id);
      if (!s) return this.eng.tasks.isStarting(e.id);
      if (s.origin !== 'managed') return false;
      const began = Date.parse(s.startedAt);
      return began >= back && Date.now() - began < settles && !(s.lastEventAt && Date.parse(s.lastEventAt) >= began);
    });
    return starting.length < AT_ONCE;
  }

  // ───────────── sessions that are still there ─────────────

  /** A machine is connected again. */
  connected(hostId: string): void {
    this.connectedAt.set(hostId, Date.now());
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId)) this.screens.delete(s.id);
    const s = this.state();
    if (s.away[hostId]) {
      delete s.away[hostId];
      this.save();
    }
    this.lookAgain(hostId, this.core.timings.resumeAfterReconnectMs);
  }

  private lookAgain(hostId: string, ms: number): void {
    clearTimeout(this.later.get(hostId));
    const t = setTimeout(() => {
      this.later.delete(hostId);
      this.goOn(hostId);
    }, ms);
    t.unref?.();
    this.later.set(hostId, t);
  }

  /** The task somebody stands still on: not in a turn, not waiting for anybody or for a command, nothing blocked. */
  private standsOn(s: AgentSession): { employee: Employee; task: Task } | null {
    if (s.status !== 'running' || s.inTurn === true || s.waitingOn) return null;
    // ("Blocked" is also what a turn that ended in an error leaves; a task that is blocked is not the current one.)
    if (!['idle', 'waiting_input', 'unknown', 'blocked'].includes(s.activity)) return null;
    const employee = this.core.employees.get(s.employeeId);
    if (!employee || employee.archived || this.eng.background.busy(s.id)) return null;
    if (this.core.gateway.isHumanControlled(s.id) || this.core.gateway.isPaused(s.id)) return null;
    const task = this.eng.tasks.currentTask(employee.id);
    if (!task || task.status !== 'IN_PROGRESS' || task.delivery.status !== 'confirmed') return null;
    if (this.asks(employee.id)) return null;
    return { employee, task };
  }

  /** Waits for an answer to a question of theirs. */
  asks(employeeId: string): boolean {
    return !!this.core.questions.find((q) => q.employeeId === employeeId && standsStill(q) && q.channel !== 'system');
  }

  /**
   * Waits for an answer that finds them without their session too, and brings them back (`Comms.answer`). A held command,
   * Claude Code's own question and a prompt in the terminal are not such: they end with the session (`Comms.sessionEnded`).
   */
  waitsForAnswer(employeeId: string): boolean {
    return !!this.core.questions.find((q) => q.employeeId === employeeId && standsStill(q) && q.channel === 'mcp_tool');
  }

  /** Those on this machine standing still with a task in progress are told to go on. */
  private goOn(hostId: string): void {
    if (this.core.hosts.get(hostId)?.status !== 'online') return;
    let next = Infinity;
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId)) {
      const on = this.standsOn(s);
      if (!on) continue;
      // (Machines connect again often: said once in half an hour — and looked at again when that is over.)
      const said = this.core.messages.filter((m) => m.toEmployeeId === on.employee.id && m.body.startsWith(BACK)).reduce((t, m) => Math.max(t, Date.parse(m.createdAt)), 0);
      const wait = said + AGAIN_MS - Date.now();
      if (wait > 0) {
        next = Math.min(next, wait);
        continue;
      }
      this.tell(on.employee, on.task, `${BACK}: it was out of reach for a moment.`);
    }
    if (next < Infinity) this.lookAgain(hostId, next + 1000);
  }

  private tell(employee: Employee, task: Task, what: string): void {
    this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: employee.id, kind: 'system', taskId: task.id, wake: true, body: `${what} Go on with ${task.key} "${truncate(task.title, 100)}" where you left off — look at what is already done first (git status, the ticket).` });
  }

  /**
   * "In a turn" since before the machine went away, and nothing heard since it came back: a turn that ended while nothing
   * on that machine listened (the app was closed) is not reported by anybody. Its screen tells: at work it changes every
   * second; twice the same, with an empty input box, is a turn that is over.
   */
  private async quietTurns(now: number): Promise<void> {
    const quiet = this.core.timings.quietTurnMs ?? QUIET_MS;
    for (const s of this.core.sessions.filter((x) => x.status === 'running' && x.inTurn === true && x.mode === 'interactive_cli' && x.origin === 'managed')) {
      const back = this.connectedAt.get(s.hostId);
      const heard = Date.parse(s.lastEventAt ?? s.startedAt);
      const employee = this.core.employees.get(s.employeeId);
      if (back === undefined || heard >= back || now - back < quiet || !employee || !this.eng.tasks.currentTask(employee.id) || this.eng.background.busy(s.id) || !this.core.agents.isOnline(s.hostId)) continue;
      const r = await this.core.agents.rpc<{ text?: unknown }>(s.hostId, { method: 'term.history', params: { sessionId: s.id, lines: 1, colours: true } }, 8000).catch(() => null);
      if (!r) continue;
      const lines = String(r.text ?? '').split('\n');
      const seen = plainScreen(lines).join('\n').trim();
      const same = this.screens.get(s.id) === seen;
      this.screens.set(s.id, seen);
      const still = this.core.sessions.get(s.id);
      if (!same || inputBox(withoutDim(lines))?.text !== '' || /esc to interrupt/i.test(seen) || still?.inTurn !== true || still.lastEventAt !== s.lastEventAt) continue;
      this.screens.delete(s.id);
      still.inTurn = false;
      this.core.put('session', still);
      this.eng.sessions.setActivity(still, 'waiting_input', 'The turn ended while its machine was out of reach');
      const on = this.standsOn(still);
      if (on) this.tell(on.employee, on.task, `${BACK}: your machine was out of its reach, and your last turn ended meanwhile.`);
      this.eng.comms.schedulePump(employee.id);
    }
  }

  // ───────────── turns that ended with an error ─────────────

  /** A turn ended with an error that is not a limit of the account or a refused model: the connection, the service, the sign-in. */
  turnFailed(session: AgentSession, employee: Employee, error: string, said: string): void {
    const task = this.eng.tasks.currentTask(employee.id);
    if (!task) return;
    const had = this.failed.get(employee.id);
    const n = had && had.taskId === task.id ? had.n + 1 : 1;
    const signedOut = error === 'authentication_failed' || /please run \/login|not logged in|invalid authentication|oauth token/i.test(said);
    this.failed.set(employee.id, { n, at: Date.now(), taskId: task.id, why: truncate(said || error || 'no reason given', 200), signedOut, told: had?.taskId === task.id ? had.told : false });
  }

  /** A turn ended as it should: the next error counts anew. */
  turnDone(employeeId: string): void {
    this.failed.delete(employeeId);
  }

  private afterErrors(now: number, tell: (employee: Employee, task: Task, why: string) => void): void {
    const waits = this.core.timings.afterErrorMs ?? AFTER_ERROR_MS;
    for (const [id, f] of this.failed) {
      const s = this.core.runningSessionOf(id);
      const task = this.eng.tasks.currentTask(id);
      const employee = this.core.employees.get(id);
      if (!employee || task?.id !== f.taskId) {
        this.failed.delete(id);
        continue;
      }
      // (No session, or no machine: that is looked after by the others.)
      if (!s || !this.core.agents.isOnline(s.hostId)) continue;
      const signedOut = f.signedOut && this.eng.sessions.signedOut(employee) !== false;
      if (signedOut) this.askLogins(employee.hostId!, now);
      if (signedOut || f.n > waits.length) {
        if (!f.told && this.standsOn(s)) {
          f.told = true;
          tell(employee, task, signedOut ? this.signedOutText(employee) : `${f.n} turns in a row ended with an error: ${f.why}`);
        }
        continue;
      }
      if (now - f.at < waits[f.n - 1]! || this.eng.comms.pending(id)) continue;
      const on = this.standsOn(s);
      if (!on) continue;
      f.at = now;
      this.tell(on.employee, on.task, `Your last turn ended with an error (${f.why}).`);
    }
  }

  // ───────────── looking after them ─────────────

  private askLogins(hostId: string, now: number): void {
    if (now - (this.askedLogins.get(hostId) ?? 0) < 5 * 60_000) return;
    this.askedLogins.set(hostId, now);
    void this.eng.sessions.learnAccounts(hostId).catch(() => undefined);
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const lines = new Map<string, { manager: Employee | null; lines: string[]; quiet: boolean; employee: Employee; task: Task }>();
      const add = (employee: Employee, task: Task, why: string, quiet = false) => {
        const manager = task.personId ? null : this.eng.tasks.managerOn(task, [employee.id]);
        // (Without a manager: a notice for each computer, to the owners and to the member whose computer it is.)
        const key = `${manager?.id ?? `boss:${employee.hostId}`}:${quiet}`;
        const to = lines.get(key) ?? { manager, lines: [], quiet, employee, task };
        to.lines.push(`- ${employee.name}, ${task.key} "${truncate(task.title, 80)}": ${why}`);
        lines.set(key, to);
      };
      this.ended(now, add);
      this.afterErrors(now, add);
      this.away(now, add);
      for (const to of lines.values()) this.report(to);
      await this.quietTurns(now);
    } finally {
      this.ticking = false;
    }
  }

  /** Whose session ended in the middle of a task: back at work, tried again, or told. */
  private ended(now: number, tell: (employee: Employee, task: Task, why: string) => void): void {
    const { waiting } = this.state();
    const before = JSON.stringify(waiting);
    const ready = new Map<string, Array<() => void>>();
    const undecided = new Set<string>();
    for (const [id, w] of Object.entries(waiting)) {
      const employee = this.core.employees.get(id);
      const task = this.eng.tasks.currentTask(id);
      if (!employee || employee.archived || task?.id !== w.taskId || employee.hostId !== w.hostId) {
        delete waiting[id];
        continue;
      }
      const current = this.core.runningSessionOf(id);
      // (One that is only starting proves nothing yet.)
      const running = current?.status === 'running' ? current : undefined;
      if (running && !this.eng.comms.pending(id)) {
        delete waiting[id];
        continue;
      }
      // (Away again: `away` speaks of that. What did not work before counts from when it is back.)
      if (!this.core.agents.isOnline(w.hostId)) {
        delete w.failing;
        continue;
      }
      const out = this.eng.sessions.signedOut(employee) === true;
      if (out) this.askLogins(w.hostId, now);
      const problem = w.givenUp && !current ? `their session keeps ending (${w.why}); the office does not start it again by itself` : out ? this.signedOutText(employee) : running ? null : this.eng.comms.wakeProblem(id);
      if (problem) w.failing = { since: w.failing?.since ?? now, why: problem };
      else if (running) delete w.failing;
      // Tried again: nothing else does (a failed start was looked at only when something new came).
      if (!current && !w.givenUp) this.eng.comms.schedulePump(id, 0);
      if (w.told) continue;
      const after = this.core.timings.bringBackTellMs ?? TELL_AFTER_MS;
      const from = Math.max(w.since, this.connectedAt.get(w.hostId) ?? 0);
      if (w.failing && (w.givenUp || now - w.failing.since >= after)) {
        const why = w.failing.why;
        ready.set(w.hostId, [...(ready.get(w.hostId) ?? []), () => ((w.told = true), tell(employee, task, why))]);
      } else if (now - from >= TELL_ANYWAY_MS) {
        ready.set(w.hostId, [...(ready.get(w.hostId) ?? []), () => ((w.told = true), tell(employee, task, running ? 'the session is up, but has not taken the word to go on: look at the terminal' : 'the session has not come up'))]);
      } else undecided.add(w.hostId);
    }
    // One message for a machine, when it is known of everybody on it.
    for (const [hostId, say] of ready) if (!undecided.has(hostId)) for (const f of say) f();
    if (JSON.stringify(waiting) !== before) this.save();
  }

  /** A computer that stays away with somebody on it in the middle of a task: told once each time. */
  private away(now: number, tell: (employee: Employee, task: Task, why: string, quiet: boolean) => void): void {
    const s = this.state();
    for (const host of this.core.hosts.filter((h) => h.status === 'offline' && !!h.lastSeenAt)) {
      const gone = now - Date.parse(host.lastSeenAt!);
      if (gone < (this.core.timings.awayTellMs ?? AWAY_MS) || gone > AWAY_OLD_MS || s.away[host.id]) continue;
      const people = this.core.employees.filter((e) => !e.archived && e.hostId === host.id).flatMap((employee) => {
        const task = this.eng.tasks.currentTask(employee.id);
        return task && !this.waitsForAnswer(employee.id) ? [{ employee, task }] : [];
      });
      if (!people.length) continue;
      s.away[host.id] = host.lastSeenAt!;
      this.save();
      const why = `${host.name} has been away for ${Math.round(gone / 60_000)} minutes${host.memberId ? ' (switched off, nobody signed in, or the app is closed)' : ''}; they go on by themselves when it is back`;
      for (const p of people) tell(p.employee, p.task, why, true);
    }
  }

  private report(to: { manager: Employee | null; lines: string[]; quiet: boolean; employee: Employee; task: Task }): void {
    const list = to.lines.join('\n');
    const who = to.lines.length === 1 ? `${to.employee.name} is` : `${to.lines.length} people are`;
    this.core.event({ type: 'session.lost', source: 'server', summary: `${who} in the middle of a task and could not be brought back; ${to.manager ? `${to.manager.name} was told` : 'the owners were told'}`, employeeId: to.employee.id, taskId: to.task.id, data: { bringBack: true, lines: to.lines, id: newId(), at: nowIso() } });
    if (to.manager) {
      this.eng.comms.sendMessage({
        from: { kind: 'system', id: null, name: 'the office' },
        toEmployeeId: to.manager.id,
        kind: 'system',
        ...(to.quiet ? { fyi: true } : {}),
        body: `In the middle of a task and could not be brought back:\n${list}${to.quiet ? '\nNothing to do unless it is urgent: then give it to somebody else (give_task).' : '\nTell the person who can put it right, or give the task to somebody else (give_task).'}`,
      });
      return;
    }
    const member = this.eng.hosts.memberOfHost(to.employee.hostId);
    this.eng.comms.notify({ kind: 'session_lost', severity: 'warning', title: `${to.lines.length === 1 ? `${to.employee.name} is` : `${to.lines.length} employees are`} not back at work`, body: list, employeeId: to.employee.id, taskId: to.task.id, projectId: to.task.projectId, for: [FOR_OWNERS, ...(member ? [member] : [])] });
  }
}
