import { createHash } from 'node:crypto';
import { nowIso, truncate, type Question, type RawHookEvent, type Task } from '@orchestrator/contracts';
import { heldOutput } from './comms.ts';
import type { Engine } from './engine.ts';
import { hideSecrets } from './vault-detect.ts';

/** What the machine is told about a held call: may it run, and why (not). */
export interface HeldAnswer {
  allow: boolean;
  reason: string;
}

/** A call as it was made: the tool with all it was given, where, on which machine. */
interface HeldCall {
  tool: string;
  input: unknown;
  cwd: string | null | undefined;
  hostId: string;
}

const PATIENCE = 'Do not look for another way to do it: no other command, tool, script or colleague for the same thing. Each is held just the same.';

/**
 * One call, as a mark to compare by: the same tool, given the same, in the same folder of the same machine. What only
 * describes the call (its description, how long to wait for it) is left out: it changes nothing about what runs.
 */
export function callMark(c: HeldCall): string {
  const input = c.input && typeof c.input === 'object' ? Object.entries(c.input as Record<string, unknown>).filter(([k]) => k !== 'description' && k !== 'timeout').sort(([a], [b]) => (a < b ? -1 : 1)) : c.input;
  return createHash('sha256').update(JSON.stringify([c.tool, input ?? null, c.cwd ?? null, c.hostId])).digest('hex');
}

/**
 * Requests only an owner may decide that are not decided in time (docs/HELD-REQUESTS.md, "Not decided in 15 minutes").
 * The held call is let go — refused, with "not decided yet" — so that the session goes on with what does not need it,
 * and the request stays open. A yes that comes later holds for exactly that call, once, for an hour from the click; it
 * is kept on the request itself, and the next such call is let through here. Who decides is not touched by any of this
 * (`Comms.answer`, `ownerOnly`), and every other call is held as before.
 */
export class OwnerLater {
  private eng: Engine;
  private timer: NodeJS.Timeout | null = null;

  constructor(eng: Engine) {
    this.eng = eng;
    // A ticket that is closed takes with it what was asked for it. (One deleted with its project: engine.ts, `answer`.)
    eng.core.bus.on('entity', (kind: string, op: string, data: unknown) => {
      if (kind !== 'task') return;
      const task = data as Task;
      if (op === 'remove' || task?.status === 'DONE') this.lapseOf((q) => q.taskId === task?.id);
    });
  }

  private get core() {
    return this.eng.core;
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), Math.min(30_000, this.waitMs));
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private get waitMs(): number {
    return this.core.timings.ownerWaitMs ?? 15 * 60_000;
  }

  /** Lets go of the calls that have waited long enough, and closes what is over. */
  tick(now = Date.now()): void {
    this.lapseOf((q) => !!q.taskId && this.over(q));
    for (const q of this.core.questions.filter((x) => !!x.ownerOnly)) {
      if (q.allowedUntil && !q.usedAt && q.status === 'delivered' && Date.parse(q.allowedUntil) <= now) this.eng.comms.supersede(q.id, 'Allowed, but not run within the hour; it is asked about again if it is tried.');
      if (q.status === 'open' && !q.goneOn && now - Date.parse(q.createdAt) >= this.waitMs) this.letGo(q);
    }
  }

  /** The held call is answered "not decided yet"; the request goes on waiting, without the session. */
  private letGo(q: Question): void {
    const held = this.eng.comms.heldCall(q.id);
    // (Not held at the moment: its machine is out of reach, or is only just coming back. Looked at again.)
    if (!held) return;
    if (!this.eng.comms.releaseHeld(q.id, { allow: false, reason: this.notYet(held.cwd ?? null) })) return;
    q.goneOn = { at: nowIso(), cwd: held.cwd ?? null, hostId: held.hostId, mark: callMark({ tool: q.tool?.name ?? '', input: held.toolInput, cwd: held.cwd, hostId: held.hostId }) };
    this.core.put('question', q);
    const session = this.core.sessions.get(q.sessionId);
    if (session?.activity === 'needs_approval') this.eng.sessions.setActivity(session, 'thinking', null);
    this.core.audit('office', 'owner_only.went_on', q.employeeId ?? q.id, { employee: this.core.employees.get(q.employeeId)?.name, question: q.id });
  }

  private notYet(cwd: string | null): string {
    return [
      'Not decided yet: only an owner of the office decides this, and none has answered. It was not run. The request stays open in their Inbox; do not send it again.',
      `Go on with work that does not need this step and that does not come after it. If there is none, end your turn and wait. ${PATIENCE}`,
      `If the call reads a script or any other file, write the sha256 of each on your ticket now (comment_on_task), so that you can tell later whether it is still what you asked for.`,
      `You are told when an owner decides. A yes then holds for exactly this call${cwd ? `, in ${cwd}` : ''}, once.`,
    ].join('\n');
  }

  /**
   * A call held for an owner comes in: what is already known about it. Null: nothing, it is put to an owner.
   * `sent` tells whether the answer could be given to the machine — a yes is spent only then.
   */
  known(employeeId: string | null | undefined, call: HeldCall, eventId: string, send: (a: HeldAnswer) => boolean): boolean {
    if (!employeeId) return false;
    const mark = callMark(call);
    const same = this.core.questions.filter((q) => !!q.ownerOnly && q.employeeId === employeeId && (q.goneOn?.mark ?? this.markOfHeld(q)) === mark);
    for (const q of same) {
      if (q.decision !== 'allow' || !q.allowedUntil) continue;
      // (The machine sends the same held call again when its answer was lost on the way: the same answer.)
      const again = !!q.usedAt && q.usedBy === eventId;
      if (!again && (q.usedAt || q.status !== 'delivered' || Date.parse(q.allowedUntil) <= Date.now() || this.over(q))) continue;
      if (!send({ allow: true, reason: 'Allowed once by an owner of the office.' })) return true;
      if (again) return true;
      q.usedAt = nowIso();
      q.usedBy = eventId;
      this.eng.comms.settleLater(q, 'confirmed', 'The allowed call ran, once.');
      this.core.audit('office', 'owner_only.allowed_later', employeeId, { employee: this.core.employees.get(employeeId)?.name, question: q.id });
      return true;
    }
    const waits = same.find((q) => q.status === 'open' && !this.over(q));
    if (!waits) return false;
    send({ allow: false, reason: `Not decided yet: exactly this call already waits for an owner (since ${waits.createdAt.slice(0, 16).replace('T', ' ')} UTC); it was not asked again, and not run. Go on with work that does not need it, or end your turn and wait: you are told when it is decided. ${PATIENCE}` });
    return true;
  }

  /** A machine sends a held call again because its answer was lost: answered as it was, where there is something to say. */
  sentAgain(hostId: string, requestId: string, raw: RawHookEvent): boolean {
    const p = raw.payload;
    const kind = p?.hook_event_name === 'PreToolUse' && p.orch_policy === 'high_risk_held' && p.orch_held_for === 'pattern' ? 'pretool' : p?.hook_event_name === 'PermissionRequest' ? 'permission' : null;
    const session = this.core.sessions.get(raw.sessionId);
    if (!kind || !session || session.hostId !== hostId || (raw.launchId && raw.launchId !== session.launchId)) return false;
    return this.known(session.employeeId, { tool: p.tool_name ?? 'tool', input: p.tool_input, cwd: p.cwd, hostId }, raw.id, (a) => this.core.agents.respondHook(hostId, requestId, heldOutput(kind, a)));
  }

  /** The mark of a call that is held right now; undefined when none is. */
  private markOfHeld(q: Question): string | undefined {
    const held = q.status === 'open' ? this.eng.comms.heldCall(q.id) : undefined;
    return held && callMark({ tool: q.tool?.name ?? '', input: held.toolInput, cwd: held.cwd, hostId: held.hostId });
  }

  /** What a machine is told that sends a call again which was already let go (the answer did not reach it). */
  toldAgain(q: Question): string {
    return this.notYet(q.goneOn?.cwd ?? null);
  }

  /** Before an owner's answer is taken: a request whose ticket was closed meanwhile is over. */
  stillWanted(q: Question): boolean {
    if (!q.ownerOnly || !this.over(q)) return true;
    this.lapse(q);
    return false;
  }

  /** An owner answered a request whose session has gone on: the employee is told, and a yes is kept for that call. */
  answered(q: Question): void {
    const employee = this.core.employees.get(q.employeeId);
    if (!employee) return this.eng.comms.settleLater(q, 'failed', 'The employee is no longer in the office.');
    const command = (q.tool?.input as { command?: unknown } | null)?.command;
    // (Shown to know which it is, not to copy: credentials are hidden in it.)
    const what = truncate(hideSecrets(typeof command === 'string' ? command : q.text), 1500);
    const asked = `${q.createdAt.slice(0, 16).replace('T', ' ')} UTC`;
    const note = q.answer ? `\n\nThe owner's note: ${q.answer}` : '';
    if (q.decision === 'allow') {
      q.allowedUntil = new Date(Date.parse(q.answeredAt!) + (this.core.timings.ownerYesMs ?? 3600_000)).toISOString();
      this.eng.comms.settleLater(q, 'delivered', `Allowed for exactly this call, once, until ${q.allowedUntil.slice(11, 16)} UTC. ${employee.name} is told.`);
      this.say(
        q,
        `An owner now allows what you asked for at ${asked}: exactly that call, once, until ${q.allowedUntil.slice(11, 16)} UTC${q.goneOn?.cwd ? `, run in ${q.goneOn.cwd}` : ''}. Anything different is held again.\n\n${what}\n\n` +
          `Time has passed, so before you run it:\n- Check that the step is still right and still wanted.\n- If it reads a script or any other file, compare its sha256 with what you wrote on the ticket, and say on the ticket that you did. If it differs, or you did not write it down, do not run it: say so there and ask again.${note}`,
        true,
      );
    } else {
      this.eng.comms.settleLater(q, 'confirmed', `Refused; ${employee.name} is told.`);
      this.say(q, `An owner refused what you asked for at ${asked}. It stays refused:\n\n${what}\n\nDo not look for another way to do it. If the ticket cannot be finished without it, say so there.${note}`, false);
    }
  }

  private say(q: Question, body: string, wake: boolean): void {
    this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: q.employeeId!, kind: 'system', taskId: q.taskId, wake, body });
  }

  /** Its ticket is closed (done, cancelled) or gone. */
  private over(q: Question): boolean {
    if (!q.taskId) return false;
    const task = this.core.tasks.get(q.taskId);
    return !task || task.status === 'DONE';
  }

  private lapseOf(which: (q: Question) => boolean): void {
    for (const q of this.core.questions.filter((x) => !!x.ownerOnly && (x.status === 'open' || (x.status === 'delivered' && !!x.allowedUntil && !x.usedAt)) && which(x))) this.lapse(q);
  }

  private lapse(q: Question): void {
    const task = this.core.tasks.get(q.taskId);
    const why = `${task ? `${task.key} was ${task.cancelled ? 'cancelled' : 'closed'}` : 'Its ticket was deleted'}, so this is no longer asked.`;
    this.eng.comms.releaseHeld(q.id, { allow: false, reason: `Not run: ${why}` });
    this.eng.comms.supersede(q.id, why);
  }
}
