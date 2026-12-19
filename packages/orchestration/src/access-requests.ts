/**
 * What employees may see of the office's Claude accounts, and the door — people asking to be let in — for a
 * Project Manager the boss lets act as them (T-1496, `docs/ACCESS.md` "The door bell", `docs/ACCOUNTS.md`).
 *
 * The door itself (who knocks, letting them in) lives in the server, beside the members it makes: it hands the
 * engine `OfficeDoor`. Without it (a test, an office with no door) there is nobody at the door.
 */
import { FOR_OWNERS, type Employee } from '@orchestrator/contracts';
import { EngineError } from './core.ts';
import type { Engine } from './engine.ts';

/** Someone at the door, as the people inside see them. */
export interface DoorKnock {
  id: string;
  name: string;
  /** A browser can only ever be let in to look (a visitor); the desktop app as a colleague too. */
  via: 'browser' | 'app';
  /** Four digits the person at the door sees too. */
  code: string;
  at: string;
}

/** The server's door, as the engine uses it. `actor` goes on the record as who decided. */
export interface OfficeDoor {
  list(): DoorKnock[];
  admit(id: string, role: 'visitor' | 'colleague', actor: string): DoorKnock & { as: 'visitor' | 'colleague' };
  refuse(id: string, actor: string): DoorKnock;
}

/** One Claude account, as an employee is told it: figures, who is on it — no token, key or session. */
export interface UsageLine {
  account: string;
  machine: string;
  configDir: string | null;
  email: string | null;
  organization: string | null;
  provider: string | null;
  fiveHour: { usedPercent: number; resetsAt: string | null } | null;
  sevenDay: { usedPercent: number; resetsAt: string | null } | null;
  modelWeeks: Record<string, { usedPercent: number; resetsAt: string | null }>;
  usedUp: boolean;
  usedUpUntil: string | null;
  reportedAt: string | null;
  employees: string[];
}

export class AccessRequests {
  door: OfficeDoor | null = null;

  private readonly eng: Engine;

  constructor(eng: Engine) {
    this.eng = eng;
  }

  /**
   * Every account's usage. Who is logged in on a member's own computer is that member's (and the owners') to know:
   * for an employee who is not on that member's side it is left out, as the owner API leaves it out for them.
   * A closed room's accounts are left out altogether.
   */
  usage(employee: Employee): UsageLine[] {
    const side = this.eng.hosts.memberOfHost(employee.hostId);
    const window = (w: { usedPercent: number; resetsAt: string | null } | null | undefined) => (w ? { usedPercent: Math.round(w.usedPercent), resetsAt: w.resetsAt ?? null } : null);
    const out: UsageLine[] = [];
    for (const a of this.eng.sessions.accountUsage()) {
      const host = this.eng.core.hosts.get(a.hostId);
      const member = this.eng.hosts.memberOfHost(a.hostId);
      if (member && member !== side && this.eng.hosts.isClosed(member)) continue;
      const theirs = !member || member === side;
      out.push({
        account: a.key,
        machine: host?.name ?? a.hostId,
        configDir: a.configDir,
        email: theirs ? a.email : null,
        organization: theirs ? a.organization : null,
        provider: a.provider ?? null,
        fiveHour: window(a.fiveHour),
        sevenDay: window(a.sevenDay),
        modelWeeks: Object.fromEntries(Object.entries(a.modelWeeks ?? {}).map(([k, w]) => [k, window(w)!])),
        usedUp: !!a.exhausted,
        usedUpUntil: a.spentUntil ?? null,
        reportedAt: a.reportedAt,
        employees: a.employeeIds.map((id) => this.eng.core.employees.get(id)?.name ?? id),
      });
    }
    return out;
  }

  /** A Project Manager the boss lets act as them, not rented out: the door is theirs to answer, as it is the boss's. */
  mayAnswerDoor(e: Employee): boolean {
    return e.roleKey === 'pm' && !e.archived && this.eng.tasks.managersAsBoss() && !this.eng.rent.isRented(e.id);
  }

  private need(e: Employee): OfficeDoor {
    if (!this.mayAnswerDoor(e)) throw new EngineError('Only a Project Manager the boss lets act as them answers the door.');
    if (!this.door) throw new EngineError('This office has no door open to people from outside: nobody can knock.');
    return this.door;
  }

  list(e: Employee): DoorKnock[] {
    return this.need(e).list();
  }

  /**
   * Let somebody in, or not, in the boss's place. As a visitor (to look around) or a colleague (to work) — never an
   * owner: that stays the boss's. On the record as decided by the manager, and the owners are told.
   */
  decide(e: Employee, id: string, decision: string, role?: string): string {
    const door = this.need(e);
    const actor = `employee:${e.name}`;
    if (decision === 'deny') {
      const k = door.refuse(id, actor);
      this.eng.core.audit(actor, 'knock.refused', k.id, { name: k.name, via: k.via, inBossPlace: true });
      this.eng.comms.notify({ kind: 'info', severity: 'info', title: `${e.name} did not let ${k.name} in`, body: `${k.name} asked at the door (${k.via === 'browser' ? 'a browser' : 'the app'}, code ${k.code}); ${e.name} refused, in your place.`, for: [FOR_OWNERS] });
      return `${k.name} was not let in. It is on the record as decided by you, in the boss's place.`;
    }
    if (decision !== 'allow') throw new EngineError('decision is "allow" or "deny".');
    const asked = String(role ?? 'visitor').trim().toLowerCase() || 'visitor';
    if (asked === 'owner') throw new EngineError('Only the boss makes somebody an owner. Let them in as a colleague or a visitor, or leave it to the boss.');
    if (asked !== 'visitor' && asked !== 'colleague') throw new EngineError('role is "visitor" (to look around) or "colleague" (to work).');
    const k = door.admit(id, asked, actor);
    this.eng.core.audit(actor, 'knock.admitted', k.id, { name: k.name, via: k.via, as: k.as, inBossPlace: true });
    this.eng.comms.notify({ kind: 'info', severity: 'info', title: `${e.name} let ${k.name} in as a ${k.as}`, body: `${k.name} asked at the door (${k.via === 'browser' ? 'a browser' : 'the app'}, code ${k.code}); ${e.name} let them in as a ${k.as}, in your place. Access shows them; you can change their role or revoke them there.`, for: [FOR_OWNERS] });
    return `${k.name} is let in as a ${k.as}${k.as !== asked ? ' (who comes with a browser can only look around)' : ''}. It is on the record as decided by you, in the boss's place; the owners are told.`;
  }
}
