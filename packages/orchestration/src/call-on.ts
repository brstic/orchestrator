import { standsStill, type Employee } from '@orchestrator/contracts';
import type { Engine } from './engine.ts';

/**
 * An employee goes over to a person in the office and tells them something out loud (docs/OFFICE-CHAT.md, "Coming
 * to you"). The owner, 2026-12-13: "they can send messages straight to owners — to the Inbox, or come over to them and
 * say it in the chat… if the owner does not answer, they crack the whip at him… a tool to check which owners are in the
 * office right now".
 *
 * - `message_person` with `how: "in_person"` (the person must be in the office now), and on its own: an employee
 *   whose question or request for permission has waited a while for an owner who is in the office goes to them.
 * - The employee carries `callingOn` (on its record, so every window draws the same: it walks to that person and
 *   faces them). A few seconds later it says the thing in the office chat.
 * - The person answers by speaking near it (it hears it as any chat line), writing to it, or answering the question.
 * - No answer: every `CALL_WAIT_MS` it cracks the whip at them (a gag, as people do at employees), at most
 *   `CALL_WHIPS` times; then it gives up — a message goes to their Inbox, so nothing is lost — and goes back.
 * - The person leaves the office meanwhile: the same, at once.
 *
 * Settings → Employees, "Employees come to you" (`OwnerSettings.comeToYou`; absent = on) switches all of it off.
 */

/** How long a person has to answer before the next crack of the whip. */
export const CALL_WAIT_MS = 2 * 60_000;
/** Cracks of the whip before the employee gives up and leaves it in the person's Inbox. */
export const CALL_WHIPS = 3;
/** Time to walk over before saying it (the picture has them hurry). */
export const CALL_SAY_AFTER_MS = 5000;
/** A question or request waits this long for an owner in the office before its employee goes over. */
export const QUESTION_COME_AFTER_MS = 90_000;

export type CallingOn = NonNullable<Employee['callingOn']>;

export class CallOn {
  /** Whether this person (member id, or "owner") is in the office now: given by the server. */
  here: (personId: string) => boolean = () => false;
  /** Crack the whip at this person from this employee, in every window: given by the server. */
  whip: ((employeeId: string, personId: string) => boolean) | null = null;
  private readonly eng: Engine;
  /** Questions whose employee already went over: once each. */
  private came = new Set<string>();

  constructor(eng: Engine) {
    this.eng = eng;
    const t = setInterval(() => this.tick(), 10_000);
    t.unref?.();
  }

  /** Whether the office lets employees come over to people (Settings → Employees). Absent: yes. */
  get on(): boolean {
    return this.eng.core.settings.comeToYou !== false;
  }

  /** The owners in the office now, the root owner first. */
  ownersHere(): Array<{ id: string; name: string }> {
    return this.eng.comms
      .people()
      .filter((p) => p.owner && this.here(p.id))
      .sort((a, b) => (a.id === 'owner' ? -1 : b.id === 'owner' ? 1 : 0));
  }

  /**
   * Send `employee` over to `person` to say `text`. False (nothing done): switched off, the person is not in the office,
   * or the employee is already on its way to somebody.
   */
  start(employee: Employee, person: { id: string; name: string }, text: string, questionId: string | null = null, now = Date.now()): boolean {
    if (!this.on || employee.archived || employee.callingOn || !this.here(person.id)) return false;
    const callingOn: CallingOn = { personId: person.id, name: person.name, text: text.slice(0, 600), since: new Date(now).toISOString(), whips: 0, ...(questionId ? { questionId } : {}) };
    this.eng.core.put('employee', { ...employee, callingOn });
    this.eng.core.event({ type: 'agent.message_to_person', source: 'mcp', summary: `${employee.name} goes over to ${person.name}`, employeeId: employee.id, data: { to: person.name, inPerson: true } });
    const since = callingOn.since;
    const t = setTimeout(() => {
      const e = this.eng.core.employees.get(employee.id);
      if (e?.callingOn?.since !== since) return;
      const first = person.name.split(' ')[0]!;
      const line = text.toLowerCase().startsWith(first.toLowerCase()) ? text : `${first}, ${text}`;
      this.eng.officeChat.say(e, line);
    }, CALL_SAY_AFTER_MS);
    t.unref?.();
    return true;
  }

  /** This person spoke to the employee (out loud near it): the call is answered. */
  answeredBy(personId: string, employeeId: string): void {
    const e = this.eng.core.employees.get(employeeId);
    if (e?.callingOn?.personId === personId) this.finish(e, 'answered');
  }

  /** Where each call stands: answered, given up, or time for the whip; and whose question waits for an owner who is here. */
  tick(now = Date.now()): void {
    for (const e of this.eng.core.employees.filter((x) => !!x.callingOn)) {
      const c = e.callingOn;
      if (!c) continue;
      const since = Date.parse(c.since);
      if (e.archived) {
        this.finish(e, 'answered');
        continue;
      }
      const q = c.questionId ? this.eng.core.questions.get(c.questionId) : undefined;
      if (c.questionId && (!q || q.status !== 'open')) {
        this.finish(e, 'answered');
        continue;
      }
      // Written to it meanwhile (Talk, Telegram): an answer too.
      if (this.eng.core.messages.filter((m) => m.toEmployeeId === e.id && m.from.kind === 'owner' && Date.parse(m.createdAt) > since).length) {
        this.finish(e, 'answered');
        continue;
      }
      if (!this.on || !this.here(c.personId)) {
        this.finish(e, 'gone');
        continue;
      }
      if (now < since + CALL_SAY_AFTER_MS + (c.whips + 1) * CALL_WAIT_MS) continue;
      if (c.whips >= CALL_WHIPS) {
        this.finish(e, 'gone');
        continue;
      }
      this.whip?.(e.id, c.personId);
      this.eng.core.put('employee', { ...e, callingOn: { ...c, whips: c.whips + 1 } });
    }
    if (!this.on) return;
    // Questions that wait for the boss while an owner is in the office: their employee goes over (once a question).
    for (const q of this.eng.core.questions.filter((x) => standsStill(x) && !x.managerId && (x.kind === 'question' || x.kind === 'decision' || x.kind === 'permission'))) {
      if (this.came.has(q.id) || now - Date.parse(q.createdAt) < QUESTION_COME_AFTER_MS) continue;
      const e = this.eng.core.employees.get(q.employeeId);
      if (!e || e.archived || e.callingOn || !this.eng.core.runningSessionOf(e.id)) continue;
      const member = this.eng.hosts.memberOfHost(e.hostId);
      // To whom it was given (the people who work with this employee), else the member whose computer it is, else an owner.
      const person = q.for?.length ? this.eng.comms.people().find((p) => q.for!.includes(p.id) && this.here(p.id)) : member ? this.eng.comms.people().find((p) => p.id === member && this.here(p.id)) : this.ownersHere()[0];
      if (!person) continue;
      this.came.add(q.id);
      const what = q.kind === 'permission' ? 'I need your OK to go on — it is in your Inbox.' : `I have a question for you: ${q.text.replace(/\s+/g, ' ').slice(0, 200)}`;
      this.start(e, person, what, q.id, now);
    }
  }

  /** The call is over: answered, or given up (then what it came to say is left in the person's Inbox). */
  private finish(e: Employee, how: 'answered' | 'gone'): void {
    const c = e.callingOn;
    if (!c) return;
    this.eng.core.put('employee', { ...e, callingOn: null });
    if (how !== 'gone' || c.questionId) return;
    this.eng.comms.notify({
      kind: 'message',
      severity: 'info',
      title: `${e.name} came by to tell you: ${c.text.split('\n')[0]!.slice(0, 100)}`,
      body: c.text,
      employeeId: e.id,
      taskId: null,
      projectId: e.projectId,
      for: [c.personId],
    });
  }
}
