import { createHash } from 'node:crypto';
import path from 'node:path';
import { nowIso, truncate, type NamedFiles, type Question, type RawHookEvent, type Task } from '@orchffice/contracts';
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
  /** The files it names, as its machine found them now. Absent: the machine does not say (an older agent, an SDK or Codex worker). */
  files?: NamedFiles;
}

/** The names of the files that are not what they were (all of them compared: one more or one fewer counts). */
export function changedFiles(was: NamedFiles['files'], now: NamedFiles['files']): string[] {
  const [a, b] = [was, now].map((l) => new Map(l.map((f) => [f.path, f.sha])));
  return [...new Set([...a!.keys(), ...b!.keys()])].filter((p) => a!.get(p) !== b!.get(p) || a!.has(p) !== b!.has(p)).map((p) => path.basename(p));
}

const list = (names: string[]) => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`;

const HOUR_OVER = 'the hour a yes holds went by';

const PATIENCE = 'Do not look for another way to do it: no other command, tool, script or colleague for the same thing. Each is held just the same.';

/**
 * One call, as a mark to compare by: the same tool, given the same, in the same folder of the same machine. What only
 * describes a command (its description, how long to wait for it) is left out: it changes nothing about what runs. For
 * another tool those may be what people receive (an invitation's text), so there everything counts.
 */
export function callMark(c: HeldCall): string {
  const input = c.input && typeof c.input === 'object' ? Object.entries(c.input as Record<string, unknown>).filter(([k]) => c.tool !== 'Bash' || (k !== 'description' && k !== 'timeout')).sort(([a], [b]) => (a < b ? -1 : 1)) : c.input;
  return createHash('sha256').update(JSON.stringify([c.tool, input ?? null, c.cwd ?? null, c.hostId])).digest('hex');
}

/**
 * Requests only an owner may decide that are not decided in time (docs/HELD-REQUESTS.md, "Not decided in 15 minutes").
 * The held call is let go — refused, with "not decided yet" — so that the session goes on with what does not need it,
 * and the request stays open. A yes that comes later holds for exactly that call, once, for an hour from the click; it
 * is kept on the request itself, and the next such call is let through here. Who decides is not touched by any of this
 * (`Comms.answer`, `ownerOnly`), and every other call is held as before. The files the call names have to be what they
 * were when it was asked: its machine marks them both times (`orch_files`). A machine or a kind of worker that does not
 * is left out of all this: its calls wait for the owner as they always did.
 */
export class OwnerLater {
  private eng: Engine;
  private timer: NodeJS.Timeout | null = null;
  /** Requests whose files are being looked at right now. */
  private looking = new Set<string>();
  /** Held calls just let through on a late yes, by the machine's request: it still compares the files once more. */
  private letThrough = new Map<string, string>();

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
      if (q.allowedUntil && !q.usedAt && q.status === 'delivered' && Date.parse(q.allowedUntil) <= now) this.notRun(q, HOUR_OVER, false, true);
      if (q.status === 'open' && q.files?.files.length) void this.lookAtFiles(q);
      if (q.status === 'open' && !q.goneOn && q.files && now - Date.parse(q.createdAt) >= this.waitMs) this.letGo(q);
    }
  }

  /** Whether the files a waiting request names are still what they were — for the owner to see before they decide. */
  private async lookAtFiles(q: Question): Promise<void> {
    const hostId = q.goneOn?.hostId ?? this.core.sessions.get(q.sessionId)?.hostId;
    if (!hostId || this.looking.has(q.id) || !this.core.agents.isOnline(hostId)) return;
    this.looking.add(q.id);
    try {
      const was = q.files!.files;
      // (The command, so that the machine can say of a system log whether this one only shows it. Not one that is cut.)
      const command = q.tool?.name === 'Bash' && !q.tool.notShown ? (q.tool.input as { command?: unknown } | null)?.command : undefined;
      const res = (await this.core.agents.rpc(hostId, { method: 'files.now', params: { paths: was.map((f) => f.path), ...(typeof command === 'string' ? { command, cwd: q.goneOn?.cwd ?? undefined } : {}) } }, 20_000)) as { files?: NamedFiles['files']; logs?: string[]; unsure?: string[] };
      const now = this.core.questions.get(q.id);
      if (!Array.isArray(res?.files) || now?.status !== 'open') return;
      // Logs of the system, which its machine no longer compares: the request says so from now on, before it is decided.
      if (Array.isArray(res.logs) && now.files?.files.some((f) => res.logs!.includes(f.path))) {
        const files = { files: now.files.files.filter((f) => !res.logs!.includes(f.path)), unsure: [...new Set([...(res.unsure ?? []), ...now.files.unsure])].slice(0, 10) };
        this.core.put('question', { ...now, files, filesChanged: (now.filesChanged ?? []).filter((n) => files.files.some((f) => path.basename(f.path) === n)) });
        return;
      }
      const said = new Set(res.files.map((f) => f.path));
      const changed = changedFiles(was.filter((f) => said.has(f.path)), res.files);
      if (JSON.stringify(changed) !== JSON.stringify(now.filesChanged ?? [])) this.core.put('question', { ...now, filesChanged: changed });
    } catch {
      // Not known now; looked at again. What decides is the look the machine takes when the call is made.
    } finally {
      this.looking.delete(q.id);
    }
  }

  /** The held call is answered "not decided yet"; the request goes on waiting, without the session. */
  private letGo(q: Question): void {
    const held = this.eng.comms.heldCall(q.id);
    // (Not held at the moment: its machine is out of reach, or is only just coming back. Looked at again.)
    if (!held) return;
    if (!this.eng.comms.releaseHeld(q.id, { allow: false, reason: this.notYet(q, held.cwd ?? null) })) return;
    q.goneOn = { at: nowIso(), cwd: held.cwd ?? null, hostId: held.hostId, mark: callMark({ tool: q.tool?.name ?? '', input: held.toolInput, cwd: held.cwd, hostId: held.hostId }) };
    this.core.put('question', q);
    const session = this.core.sessions.get(q.sessionId);
    if (session?.activity === 'needs_approval') this.eng.sessions.setActivity(session, 'thinking', null);
    this.core.audit('office', 'owner_only.went_on', q.employeeId ?? q.id, { employee: this.core.employees.get(q.employeeId)?.name, question: q.id });
  }

  private notYet(q: Question, cwd: string | null): string {
    const { noted, unsure } = this.filesOf(q);
    return [
      q.managerId && !this.eng.comms.ownersAlone(q)
        ? 'Not decided yet: this waits for a Project Manager, and none has answered. It was not run. The request stays open; do not send it again.'
        : 'Not decided yet: only an owner of the office decides this, and none has answered. It was not run. The request stays open in their Inbox; do not send it again.',
      `Go on with work that does not need this step and that does not come after it. If there is none, end your turn and wait. ${PATIENCE}`,
      ...(noted ? [`The office noted what is in the files it names (${noted}): a yes holds only while they stay as they are.`] : []),
      ...(unsure ? [`It cannot check ${unsure}. If the call depends on that, write the sha256 of those files on your ticket now (comment_on_task), so that you can tell later whether they are still what you asked for.`] : []),
      `You are told when it is decided. A yes then holds for exactly this call${cwd ? `, in ${cwd}` : ''}, once.`,
    ].join('\n');
  }

  /** The files a request names, and what its machine could not look at, in words. */
  private filesOf(q: Question): { noted: string; unsure: string } {
    return { noted: list((q.files?.files ?? []).filter((f) => f.sha !== null).map((f) => path.basename(f.path))), unsure: (q.files?.unsure ?? []).join('; ') };
  }

  /**
   * A call held for an owner comes in: what is already known about it. Null: nothing, it is put to an owner.
   * `sent` tells whether the answer could be given to the machine — a yes is spent only then. A text: it is put to an
   * owner anew, and this is why (a file it names has changed since the earlier request, which is over).
   */
  known(employeeId: string | null | undefined, call: HeldCall, eventId: string, send: (a: HeldAnswer) => boolean, requestId?: string): boolean | string {
    if (!employeeId || !call.files) return false;
    let anew: string | false = false;
    const changed = (q: Question) => (q.files ? changedFiles(q.files.files, call.files!.files) : ['a file it names']);
    const mark = callMark(call);
    const same = this.core.questions.filter((q) => !!q.ownerOnly && q.employeeId === employeeId && (q.goneOn?.mark ?? this.markOfHeld(q)) === mark);
    for (const q of same) {
      if (q.decision !== 'allow' || !q.allowedUntil) continue;
      // (The machine sends the same held call again when its answer was lost on the way: the same answer.)
      const again = !!q.usedAt && q.usedBy === eventId;
      // (Over, and not looked at by the clock yet.)
      if (!q.usedAt && q.status === 'delivered' && Date.parse(q.allowedUntil) <= Date.now() && !this.over(q)) {
        this.notRun(q, HOUR_OVER, true, true);
        anew = 'An owner allowed this before, and it was not run within the hour.';
        continue;
      }
      if (!again && (q.usedAt || q.status !== 'delivered' || Date.parse(q.allowedUntil) <= Date.now() || this.over(q))) continue;
      const other = changed(q);
      if (other.length) {
        // (Used already: that permission is spent, and this is a call of its own.)
        if (again) continue;
        this.notRun(q, `${list(other)} changed after it was asked`, true, true);
        this.core.audit('office', 'owner_only.changed_since', employeeId, { employee: this.core.employees.get(employeeId)?.name, question: q.id, files: other });
        anew = `An owner allowed this before, and it was not run: ${list(other)} changed after it was asked.`;
        continue;
      }
      if (!send({ allow: true, reason: `Allowed once by ${this.whoAllowed(q)}.` })) return true;
      if (requestId) this.letThrough.set(requestId, q.id);
      if (again) return true;
      q.usedAt = nowIso();
      q.usedBy = eventId;
      this.eng.comms.settleLater(q, 'confirmed', 'The allowed call ran, once.');
      this.core.audit('office', 'owner_only.allowed_later', employeeId, { employee: this.core.employees.get(employeeId)?.name, question: q.id });
      return true;
    }
    const waits = same.find((q) => q.status === 'open' && !this.over(q));
    if (!waits) return anew;
    const other = changed(waits);
    if (other.length) {
      const why = `Asked before and not decided; ${list(other)} changed since.`;
      if (waits.goneOn) this.eng.comms.supersede(waits.id, `${list(other)} changed since it was asked. It is asked about again.`);
      return why;
    }
    send({ allow: false, reason: `Not decided yet: exactly this call already waits for ${waits.managerId && !this.eng.comms.ownersAlone(waits) ? 'a Project Manager' : 'an owner'} (since ${waits.createdAt.slice(0, 16).replace('T', ' ')} UTC); it was not asked again, and not run. Go on with work that does not need it, or end your turn and wait: you are told when it is decided. ${PATIENCE}` });
    return true;
  }

  /** A machine sends a held call again because its answer was lost: answered as it was, where there is something to say. */
  sentAgain(hostId: string, requestId: string, raw: RawHookEvent): boolean {
    const p = raw.payload;
    const kind = p?.hook_event_name === 'PreToolUse' && p.orch_policy === 'high_risk_held' && (p.orch_held_for === 'pattern' || p.orch_held_for === 'release') ? 'pretool' : p?.hook_event_name === 'PermissionRequest' ? 'permission' : null;
    const session = this.core.sessions.get(raw.sessionId);
    if (!kind || !session || session.hostId !== hostId || (raw.launchId && raw.launchId !== session.launchId)) return false;
    return this.known(session.employeeId, { tool: p.tool_name ?? 'tool', input: p.tool_input, cwd: p.cwd, hostId, files: p.orch_files }, raw.id, (a) => this.core.agents.respondHook(hostId, requestId, heldOutput(kind, a)), requestId) === true;
  }

  /** What a machine says became of a call it was told to let through on a late yes. True: it was one. */
  settled(requestId: string, changed: string | undefined): boolean {
    const q = this.core.questions.get(this.letThrough.get(requestId));
    this.letThrough.delete(requestId);
    // (The employee got the machine's own words with the refusal.)
    if (q && changed) this.notRun(q, changed, false);
    return !!q;
  }

  /**
   * An owner said yes, and the call was not run. Until 2026-12-23 the request was only closed, in small words, under
   * "Allowed": the owner took it for done. Whoever allowed it is told once, where they did (the employee's bot, or the
   * office's Inbox and their phone); `tell`: the employee too, who has heard nothing of it yet.
   */
  notRun(q: Question, why: string, again: boolean, tell = false): void {
    if (q.notRun) return;
    q.notRun = { why, again };
    const name = this.core.employees.get(q.employeeId)?.name ?? 'The employee';
    const next = again ? 'It is asked about again, in a new request.' : `It is asked about again only if ${name} tries it again.`;
    this.eng.comms.settleLater(q, 'superseded', `Not run: ${why}. ${next}`);
    this.core.audit('office', 'owner_only.not_run', q.employeeId ?? q.id, { employee: name, question: q.id, why });
    const what = this.what(q, 300);
    // (A Project Manager allowed it: they are told, not the owners.)
    const manager = q.answeredBy?.kind === 'manager' && q.answeredBy.id ? this.core.employees.get(q.answeredBy.id) : undefined;
    const inOffice = () =>
      this.eng.comms.notify({ kind: 'permission', severity: 'warning', title: `NOT run: what ${name} was allowed`, body: `${why === HOUR_OVER ? why[0]!.toUpperCase() + why.slice(1) : why}. ${next}\n\n${what}`, employeeId: q.employeeId, sessionId: q.sessionId, taskId: q.taskId, projectId: q.projectId, questionId: q.id, notRun: true, ...(q.decidedFrom ? { for: [q.decidedFrom.person] } : {}) });
    if (manager) this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: manager.id, kind: 'system', taskId: q.taskId, body: `You allowed this, but it was NOT run: ${why}. ${next}\n\n${what}` });
    else if (q.decidedFrom?.via === 'telegram' && q.employeeId) {
      void this.eng.comms.tellOnTelegram(q.decidedFrom.person, q.employeeId, `❗ You allowed this, but it was NOT run: ${why}. ${next}\n\n${what}`).then((ok) => ok || inOffice(), inOffice);
    } else inOffice();
    if (!tell || !q.employeeId) return;
    const asked = `${q.createdAt.slice(0, 16).replace('T', ' ')} UTC`;
    this.say(
      q,
      `The call you asked for at ${asked}, which ${this.whoAllowed(q)} allowed, was NOT run then: ${why}. That yes is over, so do not count the step as done.\n\n${what}\n\n` +
        (again
          ? 'Exactly this call, as it is now, is asked about again in a new request: do not send it once more. What you hear about the new request is what counts. If the change was not meant, say so on the ticket.'
          : 'If the step is still needed, run the same call again: it is asked about again. If it is not, say so on the ticket.'),
      !again,
    );
  }

  /** What was asked for, shown to know which it is, not to copy: credentials are hidden in it. */
  private what(q: Question, chars: number): string {
    const command = (q.tool?.input as { command?: unknown } | null)?.command;
    return truncate(hideSecrets(typeof command === 'string' ? command : q.text), chars);
  }

  /** The mark of a call that is held right now; undefined when none is. */
  private markOfHeld(q: Question): string | undefined {
    const held = q.status === 'open' ? this.eng.comms.heldCall(q.id) : undefined;
    return held && callMark({ tool: q.tool?.name ?? '', input: held.toolInput, cwd: held.cwd, hostId: held.hostId });
  }

  /** What a machine is told that sends a call again which was already let go (the answer did not reach it). */
  toldAgain(q: Question): string {
    return this.notYet(q, q.goneOn?.cwd ?? null);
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
    const what = this.what(q, 1500);
    const asked = `${q.createdAt.slice(0, 16).replace('T', ' ')} UTC`;
    const note = q.answer ? `\n\nTheir note: ${q.answer}` : '';
    const { unsure } = this.filesOf(q);
    if (q.decision === 'allow') {
      q.allowedUntil = new Date(Date.parse(q.answeredAt!) + (this.core.timings.ownerYesMs ?? 3600_000)).toISOString();
      this.eng.comms.settleLater(q, 'delivered', `Allowed for exactly this call, once, until ${q.allowedUntil.slice(11, 16)} UTC. ${employee.name} is told.`);
      this.say(
        q,
        `${this.whoAllowed(q, true)} now allows what you asked for at ${asked}: exactly that call, once, until ${q.allowedUntil.slice(11, 16)} UTC${q.goneOn?.cwd ? `, run in ${q.goneOn.cwd}` : ''}. Anything different is held again.\n\n${what}\n\n` +
          `Time has passed, so before you run it:\n- Check that the step is still right and still wanted.\n${unsure ? `- The office could not check ${unsure}. If the call depends on that, compare the sha256 of those files with what you wrote on the ticket, and say on the ticket that you did. If one differs, or you did not write it down, do not run it: say so there.` : '- Leave the files it names as they are: changed, it is asked about again.'}${note}`,
        true,
      );
    } else {
      this.eng.comms.settleLater(q, 'confirmed', `Refused; ${employee.name} is told.`);
      this.say(q, `${this.whoAllowed(q, true)} refused what you asked for at ${asked}. It stays refused:\n\n${what}\n\nDo not look for another way to do it. If the ticket cannot be finished without it, say so there.${note}`, false);
    }
  }

  /** In words, who decided it: an owner, or the Project Manager an owner passed the script on to. */
  private whoAllowed(q: Question, first = false): string {
    return q.answeredBy?.kind === 'manager' ? `${q.answeredBy.name} (Project Manager)` : first ? 'An owner' : 'an owner of the office';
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
