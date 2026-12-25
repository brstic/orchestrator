import type { AgentSession, Employee } from '@orchestrator/contracts';
import type { Engine } from './engine.ts';
import { inputBox, withoutDim } from './comms.ts';

/** Under this many tokens a summary saves too little for what it loses. */
export const LONG_ENOUGH = 120_000;
/** How long an employee rests before it: many come back sooner, and then nothing was to be saved. */
export const RESTED_MS = 50 * 60_000;
/** The summary reads the whole conversation: only while the cache still holds it for this long. */
const MARGIN_MS = 3 * 60_000;
/** A summary that has not come by then is given up: messages go through again. */
const GIVE_UP_MS = 4 * 60_000;
/** What a session may be doing: between turns, with nothing of its own going on. */
const RESTING = new Set(['idle', 'waiting_input', 'task_complete', 'blocked', 'waiting_answer']);

/** An input box with nothing typed in it; what Claude Code proposes there itself, in dim letters, is nothing typed. */
export function emptyBox(lines: string[]): boolean {
  return inputBox(withoutDim(lines))?.text === '';
}

/**
 * A summary at rest (docs/EFFICIENCY.md): the provider keeps a conversation in its cache for an hour after the last
 * step. Whoever is written to later pays for all of it again, at twenty times what reading it from the cache costs. So
 * a long conversation whose employee has rested for 50 minutes is summarised with Claude Code's own `/compact`,
 * while it is still cheap to read; what they are given afterwards is the same as after any summary (the task in hand,
 * the central context, MEN).
 */
export class RestSummary {
  private eng: Engine;
  private timer: NodeJS.Timeout | null = null;
  /** Sessions a summary was asked of, and when. */
  private asked = new Map<string, number>();
  /** The step after which it was last asked: never twice for the same one. */
  private askedFor = new Map<string, string>();
  /** The step after which its input box kept it from being asked: said once in the log. */
  private boxSaid = new Map<string, string>();
  private looking = false;

  constructor(eng: Engine) {
    this.eng = eng;
  }

  private get core() {
    return this.eng.core;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Is a summary being made there now? Nothing else is typed meanwhile. */
  busy(sessionId: string, now = Date.now()): boolean {
    const at = this.asked.get(sessionId);
    return at !== undefined && now - at < GIVE_UP_MS;
  }

  /** The session began again: after the summary, or because it was started anew or ended. */
  over(session: AgentSession, summarised: boolean): void {
    // What was cached was the long conversation: the next step writes anew, about 90,000 tokens, so not for a break; and
    // there is nothing left to summarise, after a restart of the office too. (On the caller's own copy: it is the one
    // that is stored when the hook has been dealt with. A summary Claude Code made itself counts the same.)
    const held = session.usage?.context;
    if (summarised && held) session.usage = { ...session.usage!, context: { ...held, cachedUntil: held.at } };
    const at = this.asked.get(session.id);
    if (at === undefined) return;
    this.asked.delete(session.id);
    if (!session.employeeId) return;
    if (summarised) {
      this.core.log('info', `summary at rest: ${this.core.employees.get(session.employeeId)?.name ?? session.id}, ${Math.round((Date.now() - at) / 1000)} s`);
    }
    this.eng.comms.schedulePump(session.employeeId);
  }

  /** Why the conversation is left as it is, in words; null when it is to be summarised now. */
  left(employee: Employee, s: AgentSession, now = Date.now()): string | null {
    const core = this.core;
    if (!core.settings.compactAtRest) return 'switched off';
    if (s.origin !== 'managed' || s.mode !== 'interactive_cli') return 'not a Claude Code session of the office';
    if (employee.selfDriven) return "a person's own session";
    if (s.status !== 'running' || !core.agents.isOnline(s.hostId)) return 'not running, or its machine is away';
    if (!s.capabilities.hooks || s.inTurn !== false || !RESTING.has(s.activity)) return `it is ${s.activity}`;
    const held = s.usage?.context;
    if (!held) return 'how long it is cannot be told';
    if (held.tokens < LONG_ENOUGH) return 'it is short';
    if (this.askedFor.get(s.id) === held.at) return 'asked already';
    // (A session that is put to sleep sooner is summarised before that.)
    const sleep = this.eng.sleeper.idleMs();
    const rest = sleep > 0 ? Math.min(RESTED_MS, Math.max(sleep - 5 * 60_000, sleep / 2)) : RESTED_MS;
    if (now - Date.parse(held.at) < rest) return 'they have not rested long enough';
    if (now > Date.parse(held.cachedUntil) - MARGIN_MS) return 'the cache has run out';
    if (s.background?.length) return 'a command of theirs is running in the background';
    if (s.control !== 'AGENT_CONTROLLED' || core.gateway.isPaused(s.id) || core.gateway.isHumanControlled(s.id)) return 'someone is at its terminal';
    if (this.eng.comms.pending(employee.id)) return 'something is on its way to them';
    if (this.eng.meetings.isBusy(employee.id) || this.eng.meetings.activeFor(employee.id)) return 'they are in a meeting';
    return null;
  }

  /**
   * Is its input box there and empty? Typed only then: never after somebody's half-written words, never into a dialog.
   * Looked at now — a terminal that stands still sends no screens, and after a restart the office has none.
   */
  private async boxEmpty(s: AgentSession): Promise<boolean> {
    const seen = (await this.core.agents.rpc(s.hostId, { method: 'term.history', params: { sessionId: s.id, lines: 60, colours: true } }).catch(() => null)) as { text?: unknown; colours?: unknown } | null;
    if (typeof seen?.text !== 'string') return false;
    const now = seen.text.split('\n');
    if (emptyBox(now)) return true;
    if (seen.colours === true) return false;
    // An agent from before `colours` sends plain text, where Claude Code's proposal looks typed. The last picture of the
    // screen has the colours: it is believed when the same words stand in the box now.
    const last = this.core.gateway.screens.get(s.id)?.lines;
    return !!last && emptyBox(last) && inputBox(last)?.text === inputBox(now)?.text;
  }

  async tick(now = Date.now()): Promise<number> {
    if (this.looking) return 0;
    this.looking = true;
    try {
      return await this.look(now);
    } finally {
      this.looking = false;
    }
  }

  private async look(now: number): Promise<number> {
    for (const [id, at] of this.asked) {
      if (now - at < GIVE_UP_MS) continue;
      this.asked.delete(id);
      const s = this.core.sessions.get(id);
      this.core.log('warn', `summary at rest: none came for ${this.core.employees.get(s?.employeeId ?? '')?.name ?? id}`);
      if (s?.employeeId) this.eng.comms.schedulePump(s.employeeId);
    }
    for (const id of this.askedFor.keys()) if (this.core.sessions.get(id)?.status !== 'running') this.askedFor.delete(id);
    for (const id of this.boxSaid.keys()) if (this.core.sessions.get(id)?.status !== 'running') this.boxSaid.delete(id);
    let n = 0;
    for (const employee of this.core.employees.filter((e) => !e.archived)) {
      const s = this.core.runningSessionOf(employee.id);
      if (!s || this.left(employee, s, now)) continue;
      if (!(await this.boxEmpty(s))) {
        const at = s.usage!.context!.at;
        if (this.boxSaid.get(s.id) !== at) this.core.log('info', `summary at rest: left alone, ${employee.name}'s input box is not empty or cannot be read`);
        this.boxSaid.set(s.id, at);
        continue;
      }
      // (Looking took a moment: something may have come meanwhile.)
      const still = this.core.runningSessionOf(employee.id);
      if (still?.id !== s.id || this.left(this.core.employees.require(employee.id), still, now)) continue;
      this.asked.set(s.id, now);
      this.askedFor.set(s.id, s.usage!.context!.at);
      try {
        await this.core.agents.rpc(s.hostId, { method: 'session.paste', params: { sessionId: s.id, text: '/compact', submit: true } }, 15000);
        n++;
      } catch (e) {
        // It may have been typed all the same: held back until the summary comes or is given up.
        this.core.log('warn', `summary at rest: ${employee.name}'s session did not take it: ${(e as Error).message}`);
      }
    }
    return n;
  }
}
