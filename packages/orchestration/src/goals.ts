import type { AgentSession, Employee, EmployeeGoal } from '@orchestrator/contracts';
import { nowIso, redactSecrets, truncate } from '@orchestrator/contracts';
import { EngineError } from './core.ts';
import type { Engine } from './engine.ts';

/**
 * Goals — the office's `/goal`. An employee is given a condition ("every test in packages/api passes and the branch is
 * pushed") and keeps working toward it, turn after turn, until it holds: when a turn ends and it does not, the office
 * sends them on through the Stop hook it already holds for every session (as Claude Code's own `/goal` does with a
 * Stop hook of its own). They say when it holds (`goal_met`, with how they know); where a person gave a command to
 * check it by, that command decides.
 *
 * What stops it besides being met: a person clears it; three turns in a row in which they did nothing at all (no
 * tool used — going round in words is not work); and a ceiling of turns, so that a goal nobody watches cannot spend
 * an account for ever. Either way the owner is told.
 *
 * What pauses it (the office does not send them on, the goal stands): a question of theirs that is open, a wait for a
 * colleague, a command of theirs running in the background, a blocker they reported, the session paused or somebody
 * at its terminal. Whatever ends that gives them a new turn, and at its end the goal is there again.
 *
 * Who sets one: whoever may give that employee work (an owner, or a colleague for a shared employee or their own), and
 * the employee for themselves (`set_goal`) — not over a person's goal. A command to check by is given only by a
 * person: it runs on the machine outside Claude Code's permissions, as a project's verification command does.
 *
 * A client of the Rent portal sets one for an employee they rent (`docs/RENT.md`, "A goal"): words only, never over a
 * goal somebody else gave, and the turns it sends the employee on are that client's — what they say goes into the
 * client's conversation, and so does how it ended. An employee who ends a turn of a client's goal with a question to
 * the client is not sent on: the goal waits for the client's answer.
 */

/** Turns in a row without anything done after which a goal stops. */
export const GOAL_IDLE_TURNS = 3;
/** The most turns the office sends anybody on toward one goal. */
export const GOAL_MAX_TURNS = 100;
const CONDITION_MAX = 2000;
const CHECK_MAX = 500;
const CHECK_TIMEOUT_MS = 10 * 60_000;

export type GoalSetter = { kind: 'owner'; id: string | null; name: string } | { kind: 'client'; id: string; name: string } | { kind: 'employee'; id: string; name: string };

const actorOf = (by: GoalSetter) => (by.kind === 'owner' ? `owner:${by.name}` : by.kind === 'client' ? `client:${by.name}` : `employee:${by.name}`);
/** A turn's last words ask the one it answers something: the last line ends with a question mark. */
export const endsWithQuestion = (text: string): boolean => /\?\s*[)*_"'»”]*\s*$/.test(String(text).trim().split('\n').filter((l) => l.trim()).pop() ?? '');

export class Goals {
  private eng: Engine;

  constructor(eng: Engine) {
    this.eng = eng;
    const t = setInterval(() => void this.pump(), 3000);
    t.unref?.();
  }

  /** Until when a `/goal` just typed holds the prompt (ms, by employee): until its turn begins, five seconds at most. */
  private typing = new Map<string, number>();
  /**
   * Is a `/goal` on its way into their prompt? The turn it starts is known only from its hook, a moment later: what is
   * typed in between stands in the terminal through all the work, and is sent when it is over (they began again).
   */
  holdsPrompt(employeeId: string): boolean {
    return (this.typing.get(employeeId) ?? 0) > Date.now();
  }
  /** A turn of theirs began. */
  turnBegan(employeeId: string): void {
    this.typing.delete(employeeId);
  }

  private pumping: Promise<void> | null = null;
  private again: Promise<void> | null = null;

  /**
   * Claude Code's own `/goal` (the owner, 2026-12-17: "when I set a goal it must really do /goal in Claude Code, not
   * only in the office"): a person's goal is typed into the employee's interactive session as `/goal <condition>` —
   * at its prompt, never over a turn in progress — and `/goal clear` when the office's goal ends. The office's goal
   * goes on beside it (seen in the office, `goal_met`, the check, the limits).
   */
  pump(): Promise<void> {
    // One at a time. Asked meanwhile, one more runs after the one in flight (it may have read the goals before this
    // change), and the caller waits for that one.
    if (!this.pumping) {
      this.pumping = this.pumpOnce().finally(() => (this.pumping = null));
      return this.pumping;
    }
    this.again ??= this.pumping.then(() => {
      this.again = null;
      return this.pump();
    });
    return this.again;
  }

  private async pumpOnce(): Promise<void> {
    {
      for (const e of this.core.employees.filter((x) => x.goal?.inSession === 'to_type' || x.goal?.inSession === 'to_clear')) {
        const g = e.goal!;
        const s = this.core.runningSessionOf(e.id);
        if (g.inSession === 'to_type' && g.status !== 'active') {
          this.mark(e.id, { inSession: null });
          continue;
        }
        if (g.inSession === 'to_clear' && s?.id !== g.inSessionId) {
          // That session is gone: its /goal went with it.
          this.mark(e.id, { inSession: 'cleared' });
          continue;
        }
        if (!s || s.mode !== 'interactive_cli' || s.status !== 'running' || s.inTurn || !this.core.agents.isOnline(s.hostId)) continue;
        // (A message typed there and not taken yet has the prompt: the next look.)
        if (this.eng.comms.holdsPrompt(e.id)) continue;
        const text = g.inSession === 'to_type' ? `/goal ${g.condition.replace(/\s+/g, ' ').trim()}` : '/goal clear';
        // Marked before it is typed: the turn the /goal starts may end before the paste answers, and that turn's Stop
        // must see it typed (sent on as usual), not still waiting for the prompt (let end, and then nothing goes on).
        if (g.inSession === 'to_type') this.mark(e.id, { inSession: 'typed', inSessionId: s.id });
        this.typing.set(e.id, Date.now() + 15_000);
        try {
          await this.core.agents.rpc(s.hostId, { method: 'session.paste', params: { sessionId: s.id, text, submit: true } }, 15000);
          if (g.inSession === 'to_clear' || !s.capabilities.hooks) this.typing.delete(e.id);
          else if (this.typing.has(e.id)) this.typing.set(e.id, Date.now() + 5000);
          // (Read again: the goal may have ended while it was being typed — then it is to be cleared next.)
          const now = this.core.employees.get(e.id)?.goal;
          if (!now || now.setAt !== g.setAt) continue;
          if (g.inSession === 'to_clear') this.mark(e.id, { inSession: 'cleared' });
          else this.mark(e.id, { inSession: now.status === 'active' ? 'typed' : 'to_clear', inSessionId: s.id });
        } catch {
          this.typing.delete(e.id);
          // Tried again on the next pump (if the goal is still the same and active).
          const now = this.core.employees.get(e.id)?.goal;
          if (g.inSession === 'to_type' && now?.setAt === g.setAt && now.inSession === 'typed' && now.status === 'active') this.mark(e.id, { inSession: 'to_type', inSessionId: null });
        }
      }
    }
  }

  private mark(employeeId: string, patch: Partial<EmployeeGoal>): void {
    const e = this.core.employees.get(employeeId);
    if (e?.goal) this.core.put('employee', { ...e, goal: { ...e.goal, ...patch } });
  }

  private get core() {
    return this.eng.core;
  }

  active(employeeId: string | null | undefined): EmployeeGoal | null {
    const g = employeeId ? this.core.employees.get(employeeId)?.goal : null;
    return g && g.status === 'active' ? g : null;
  }

  /** Give an employee a goal (it replaces the one they had). They are told at once, and started if they have no session. */
  set(employeeId: string, input: { condition: unknown; check?: unknown }, by: GoalSetter): EmployeeGoal {
    const e = this.core.employees.require(employeeId);
    if (e.archived) throw new EngineError(`${e.name} has left the team`, 409);
    const condition = typeof input.condition === 'string' ? input.condition.trim() : '';
    if (!condition) throw new EngineError('Say what has to be true for the goal to be met.', 400);
    if (condition.length > CONDITION_MAX) throw new EngineError(`A goal is said in at most ${CONDITION_MAX} characters.`, 400);
    const check = typeof input.check === 'string' && input.check.trim() ? input.check.trim() : null;
    if (check && by.kind !== 'owner') throw new EngineError(by.kind === 'client' ? 'A goal from the portal is said in words only.' : 'Only a person gives a command to check a goal by.', 403);
    if (check && check.length > CHECK_MAX) throw new EngineError(`A command to check by is at most ${CHECK_MAX} characters.`, 400);
    const was = this.active(e.id);
    if (by.kind === 'employee' && was && was.setBy.kind !== 'employee') {
      throw new EngineError(`You already have a goal ${was.setBy.name} gave you: "${truncate(was.condition, 200)}". It stays until it is met or ${was.setBy.name} clears it.`, 409);
    }
    // A client does not take over a goal somebody else gave — the office's, or another client's (whose words it does not show).
    if (by.kind === 'client' && was && !(was.setBy.kind === 'client' && was.setBy.id === by.id) && was.setBy.kind !== 'employee') {
      throw new EngineError(`${e.name} is already working toward another goal. You can give them yours once that one is done — or just write to them.`, 409);
    }
    // Somebody of the office gives another goal over a client's: the client is told that theirs stopped.
    if (was && was.setBy.kind === 'client' && !(by.kind === 'client' && by.id === was.setBy.id)) this.eng.rent.goalEnded(was.setBy.id!, e.id, 'stopped', 'The office gave them other work to finish first.');
    // Claude Code's own /goal too, for a person's goal in an interactive session (`pump`). Over a goal that was typed,
    // the new /goal replaces it in Claude Code as it does here.
    const interactive = (this.core.runningSessionOf(e.id)?.mode ?? e.executionMode) === 'interactive_cli';
    const goal: EmployeeGoal = { condition, check, setBy: { kind: by.kind, id: by.id, name: by.name }, setAt: nowIso(), status: 'active', turns: 0, idle: 0, endedAt: null, outcome: null, inSession: by.kind === 'owner' && interactive ? 'to_type' : null };
    this.core.put('employee', { ...e, goal });
    if (was?.toldBy) this.eng.comms.withdraw(was.toldBy, 'The goal ended before it was delivered: another took its place');
    // (Typed before the office's message is delivered, so Claude Code's /goal is what the session starts on.)
    if (goal.inSession) void this.pump();
    this.core.audit(actorOf(by), 'goal.set', e.id, { employee: e.name, condition: truncate(redactSecrets(condition), 400), check: check ? truncate(redactSecrets(check), 200) : null, replaced: was ? truncate(was.condition, 200) : null });
    this.core.event({ type: 'agent.goal', source: 'server', summary: `${e.name}'s goal${by.kind === 'owner' ? ` (from ${by.name})` : by.kind === 'client' ? ` (from ${by.name}, a client)` : ''}: ${truncate(condition, 160)}`, employeeId: e.id, projectId: e.projectId ?? null, data: { phase: 'set', condition: truncate(condition, 400), check, by: by.name } });
    // They are told in their session — unless they set it themselves, in which case they know. (A client's goal is given
    // in the client's conversation, as their line: `Rent.setGoal`.)
    if (by.kind === 'owner') {
      const told = this.eng.comms.sendMessage({
        from: { kind: 'system', id: null, name: 'The office' },
        toEmployeeId: e.id,
        kind: 'system',
        body: `${by.name} has given you a goal:\n\n${condition}\n\n${GOAL_RULES(check)}`,
      });
      this.mark(e.id, { toldBy: told.id });
    }
    return goal;
  }

  /** Clear an employee's goal (a person, or the employee for a goal they set themselves). */
  clear(employeeId: string, by: GoalSetter, why = 'cleared'): EmployeeGoal | null {
    const e = this.core.employees.require(employeeId);
    const g = this.active(e.id);
    if (!g) return null;
    if (by.kind === 'employee' && g.setBy.kind !== 'employee') throw new EngineError(`${g.setBy.name} gave you this goal; only a person can clear it. If you cannot reach it, say so with report_blocker.`, 403);
    if (by.kind === 'client' && !(g.setBy.kind === 'client' && g.setBy.id === by.id)) throw new EngineError('This goal is not yours to stop.', 403);
    this.end(e, g, 'stopped', `${why} by ${by.name}`);
    this.core.audit(actorOf(by), 'goal.cleared', e.id, { employee: e.name, condition: truncate(g.condition, 200) });
    return this.core.employees.require(e.id).goal ?? null;
  }

  /** The employee says the goal holds. With a command to check by, that command decides. */
  async met(employee: Employee, session: AgentSession | undefined, evidence: unknown): Promise<{ text: string; isError: boolean }> {
    const g = this.active(employee.id);
    if (!g) return { text: 'You have no goal right now.', isError: true };
    const how = typeof evidence === 'string' ? evidence.trim() : '';
    if (how.length < 10) return { text: 'Say how you know the goal holds (what you ran, what you saw), in "evidence".', isError: true };
    if (g.check) {
      const host = session?.hostId ?? employee.hostId;
      const cwd = session?.cwd ?? employee.workingDir;
      if (!host || !cwd) return { text: 'The office cannot tell where to check your goal (no session, no folder). Tell the boss with report_blocker.', isError: true };
      let res: { exitCode: number | null; timedOut?: boolean; outputTail?: string };
      try {
        res = await this.core.agents.rpc(host, { method: 'verify.run', params: { cwd, command: g.check, timeoutMs: CHECK_TIMEOUT_MS } }, CHECK_TIMEOUT_MS + 20_000);
      } catch (e) {
        return { text: `The office could not run the check (${(e as Error).message}). Your goal stands; tell the boss with report_blocker if this persists.`, isError: true };
      }
      if (res.exitCode !== 0 || res.timedOut) {
        this.core.event({ type: 'agent.goal', source: 'server', summary: `${employee.name} said their goal holds; the check did not pass (${res.timedOut ? 'timed out' : `exit ${res.exitCode}`})`, employeeId: employee.id, data: { phase: 'check_failed', condition: truncate(g.condition, 400), check: g.check, exitCode: res.exitCode, quiet: true } });
        return { text: `Not yet: the check "${g.check}" ${res.timedOut ? 'timed out' : `ended with exit code ${res.exitCode}`}.\n\nOutput (tail):\n${truncate(String(res.outputTail ?? ''), 3000)}\n\nYour goal stands. Keep working toward it.`, isError: true };
      }
    }
    this.end(employee, g, 'met', truncate(redactSecrets(how), 1000));
    return { text: `Goal met${g.check ? ` — "${g.check}" passes` : ''}. Well done. The office will not send you on toward it any more.`, isError: false };
  }

  /**
   * A turn of theirs is ending (the Stop hook, held): the words that send them on toward their goal, or null when it
   * does not hold them — no goal, or something they wait for. `didSomething`: a tool was used in this turn.
   */
  onStop(employee: Employee, session: AgentSession, didSomething: boolean, lastWords = ''): string | null {
    const g = this.active(employee.id);
    if (!g) return null;
    // They reported that they cannot go on: the owner has it; sending them on would only repeat it.
    if (session.activity === 'blocked') return null;
    // Claude Code's own /goal waits for the prompt to be typed (`pump`): the turn is let end, so the prompt comes back —
    // sent on from here, the session would never be at its prompt, and /goal never typed. From then on both send it on.
    if (g.inSession === 'to_type' && session.mode === 'interactive_cli') return null;
    const client = g.setBy.kind === 'client' ? g.setBy.id : null;
    if (client) {
      // The client is no longer theirs (the rental ended, the client was let go): the goal ends with it.
      if (!this.eng.rent.rentalBy(client, employee.id) || !this.eng.rent.active(client)) {
        this.end(employee, g, 'stopped', `${g.setBy.name} no longer rents them`);
        return null;
      }
      // They asked the client something: the goal waits for the answer (whatever the client writes is a turn of its own,
      // and at its end the goal is there again).
      if (endsWithQuestion(lastWords)) return null;
    }
    const idle = didSomething ? 0 : g.idle + 1;
    if (idle >= GOAL_IDLE_TURNS) {
      this.end(employee, g, 'stopped', `no progress: ${GOAL_IDLE_TURNS} turns in a row ended without anything done`);
      this.eng.comms.notify({ kind: 'blocked', severity: 'warning', title: `${employee.name} stopped working toward their goal`, body: `Three turns in a row ended without anything done, so the office no longer sends them on. The goal was: "${truncate(g.condition, 300)}". Look at their terminal, or give them the goal again with what is missing.`, employeeId: employee.id, sessionId: session.id });
      return null;
    }
    if (g.turns >= GOAL_MAX_TURNS) {
      this.end(employee, g, 'stopped', `the office sent them on ${GOAL_MAX_TURNS} times and it still did not hold`);
      this.eng.comms.notify({ kind: 'blocked', severity: 'warning', title: `${employee.name}'s goal is not met after ${GOAL_MAX_TURNS} turns`, body: `The office stopped sending them on toward "${truncate(g.condition, 300)}". Look at where they are, and give it again if it should go on.`, employeeId: employee.id, sessionId: session.id });
      return null;
    }
    const next: EmployeeGoal = { ...g, turns: g.turns + 1, idle };
    this.core.put('employee', { ...this.core.employees.require(employee.id), goal: next });
    // What comes next is the client's turn: what it ends with is said in their conversation.
    if (client) this.eng.rent.goalTurn(employee.id, client);
    return `Goal not yet met — keep working toward it:\n\n${g.condition}\n\n${GOAL_RULES(g.check, client ? g.setBy.name : null)}${idle ? `\n\nThat turn ended without anything done (${idle} of ${GOAL_IDLE_TURNS}): do the next concrete step now.` : ''}`;
  }

  /** For `get_current_task`: what they work toward, if anything. */
  describe(employeeId: string): string | null {
    const g = this.active(employeeId);
    if (!g) return null;
    return `Your goal (${g.setBy.kind === 'owner' ? `from ${g.setBy.name}` : g.setBy.kind === 'client' ? `from ${g.setBy.name}, a client who rents you` : 'you set it'}, ${g.turns} turns so far): ${g.condition}${g.check ? `\nChecked by: ${g.check}` : ''}\nKeep working until it holds, then call goal_met with how you know.`;
  }

  private end(employee: Employee, g: EmployeeGoal, status: 'met' | 'stopped', outcome: string): void {
    const e = this.core.employees.require(employee.id);
    // Claude Code's /goal ends with it: typed → `/goal clear` at the next prompt; not typed yet → never.
    const was = e.goal?.setAt === g.setAt ? e.goal.inSession : g.inSession;
    const inSession = was === 'typed' ? 'to_clear' : was === 'to_type' ? null : was;
    this.core.put('employee', { ...e, goal: { ...g, status, endedAt: nowIso(), outcome, inSession } });
    if (inSession === 'to_clear') void this.pump();
    // Its message may still wait for a turn to end: told of it now, they would begin again.
    const toldBy = (e.goal?.setAt === g.setAt ? e.goal.toldBy : g.toldBy) ?? null;
    if (toldBy) this.eng.comms.withdraw(toldBy, 'The goal ended before it was delivered');
    const summary = status === 'met' ? `${e.name} met their goal: ${truncate(g.condition, 140)}` : `${e.name}'s goal stopped (${truncate(outcome, 120)}): ${truncate(g.condition, 120)}`;
    this.core.event({ type: 'agent.goal', source: 'server', summary, employeeId: e.id, projectId: e.projectId ?? null, data: { phase: status, condition: truncate(g.condition, 400), turns: g.turns, outcome: truncate(outcome, 400) } });
    if (g.setBy.kind === 'client') this.eng.rent.goalEnded(g.setBy.id!, e.id, status, outcome);
    if (status === 'met' && g.setBy.kind === 'owner') this.eng.comms.notify({ kind: 'task_completed', severity: 'success', title: `${e.name} met the goal you gave them`, body: `"${truncate(g.condition, 300)}" — ${truncate(outcome, 500)}`, employeeId: e.id });
  }
}

/** What an employee with a goal is told each time: how to go on, and how to finish. `client`: a client's goal (their name). */
export function GOAL_RULES(check: string | null, client: string | null = null): string {
  if (client)
    return [
      `Treat it as your directive: work toward it now, step after step, until it fully holds — all of it, not a first part — without stopping to ask what to do next. The office sends you on each time your turn ends until it holds; what each turn ends with is shown to ${client} on the portal, so end each with a line or two on what is done and what comes next.`,
      `When it holds, call goal_met with how you know (what you ran, what you saw) — ${client} is shown that too, so say it for them.`,
      `If something is truly ${client}'s to decide or give (a choice, access, a file), ask them in your reply and end it with the question: the office then waits for their answer before sending you on.`,
    ].join('\n');
  return [
    'Treat it as your directive: work toward it now, step after step, without stopping to ask what to do next. The office sends you on each time your turn ends until it holds.',
    `When it holds, call goal_met with how you know (what you ran, what you saw)${check ? ` — the office then runs \`${check}\` to confirm` : ''}.`,
    'If you truly cannot go on (something only a person can give you), say so with report_blocker or ask_boss; the office waits for the answer.',
  ].join('\n');
}
