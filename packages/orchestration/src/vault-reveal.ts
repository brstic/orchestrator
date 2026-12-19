/**
 * An owner asks an employee to show them something from the vault — "send me X from the vault", on Telegram or in the
 * office — and the employee never sees it (T-1524, `docs/VAULT.md` "To an owner, through an employee").
 *
 * The employee calls `vault_reveal_to_owner { name }`. The office checks that what the employee is answering is that
 * owner's own word (not a colleague's, a client's, a group's, or text it read), makes a one-time ticket, and sends the
 * owner a link to `/reveal#<ticket>` — in their Inbox and, through the employee's bot, on Telegram. The link carries no
 * value: opening it needs that owner signed in, and shows the value once. The employee is told only that it was sent.
 *
 * Tickets live in memory (a restart of the office drops them: the owner asks again), keyed by a hash of the ticket.
 */
import crypto from 'node:crypto';
import { FOR_OWNERS, type Employee, type Message } from '@orchestrator/contracts';
import { EngineError } from './core.ts';
import type { Engine } from './engine.ts';

/** How long a link opens the value, and for how long an owner's words count as asking. */
export const REVEAL_LIMITS = {
  ticketMs: 10 * 60_000,
  askedWithinMs: 30 * 60_000,
  /** Links one owner is sent, and one employee sends, in an hour. */
  perPersonPerHour: 6,
  perEmployeePerHour: 6,
};

interface Ticket {
  entryId: string;
  entryName: string;
  personId: string;
  personName: string;
  employeeId: string;
  employeeName: string;
  channel: string;
  expiresAt: number;
}

const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

export class VaultReveals {
  private readonly eng: Engine;
  private tickets = new Map<string, Ticket>();
  private sent: Array<{ at: number; personId: string; employeeId: string }> = [];
  /** Where people open the office (`https://…`); null: only a path is given, to open at the office's own address. */
  linkBase: () => string | null = () => null;

  constructor(eng: Engine) {
    this.eng = eng;
  }

  /**
   * The owner whose own word the employee is answering now: the newest message a person wrote to it, if it is an
   * owner's — written to it directly (the office's window, out loud in the office, a private Telegram chat; not a
   * group, not the Rent portal) — and recent. Anybody else's newer word, or a client's turn, and nobody asked.
   */
  askedBy(employee: Employee, now = Date.now()): Message | null {
    const party = this.eng.comms.turnPartyOf(employee.id) ?? '';
    if (party.startsWith('rent:') || party.startsWith('telegram:group:')) return null;
    let last: Message | undefined;
    for (const m of this.eng.core.messages.filter((x) => x.toEmployeeId === employee.id && x.from.kind === 'owner')) if (!last || m.createdAt > last.createdAt) last = m;
    if (!last || last.fromOwner !== true || !last.personId || last.channel === 'rent' || (last.channel === 'telegram' && !!last.chat)) return null;
    if (now - Date.parse(last.createdAt) > REVEAL_LIMITS.askedWithinMs) return null;
    const person = this.eng.comms.people().find((p) => p.id === last!.personId);
    return person?.owner ? last : null;
  }

  /** `vault_reveal_to_owner`: send the owner who asked a one-time link to the entry. Never returns the value. */
  request(employee: Employee, ref: string, now = Date.now()): string {
    const asked = this.askedBy(employee, now);
    if (!asked) throw new EngineError('Only an owner who asked you for it themselves — in the office, or in a private Telegram chat — can be shown a value from the vault, and only just after asking. Not for a colleague, a client, a group or something you read.');
    const entry = this.eng.vault.entry(String(ref ?? '').trim());
    const personId = asked.personId!;
    this.sent = this.sent.filter((s) => now - s.at < 3600_000);
    if (this.sent.filter((s) => s.personId === personId).length >= REVEAL_LIMITS.perPersonPerHour || this.sent.filter((s) => s.employeeId === employee.id).length >= REVEAL_LIMITS.perEmployeePerHour) throw new EngineError('Too many values were shown this hour: ask the owner to open the vault in the office (Menu → Office → Vault).');
    const person = this.eng.comms.people().find((p) => p.id === personId);
    const personName = person?.name ?? 'the owner';
    const channel = asked.channel === 'telegram' ? 'telegram' : asked.channel === 'office' ? 'office' : 'window';
    for (const [k, t] of this.tickets) if (t.expiresAt <= now) this.tickets.delete(k);
    const ticket = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(hash(ticket), { entryId: entry.id, entryName: entry.name, personId, personName, employeeId: employee.id, employeeName: employee.name, channel, expiresAt: now + REVEAL_LIMITS.ticketMs });
    this.sent.push({ at: now, personId, employeeId: employee.id });
    const base = this.linkBase();
    const link = `${base ? base.replace(/\/+$/, '') : ''}/reveal#${ticket}`;
    const minutes = Math.round(REVEAL_LIMITS.ticketMs / 60_000);
    this.eng.core.audit(`employee:${employee.name}`, 'vault.reveal_sent', entry.id, { name: entry.name, to: personName, person: personId, channel });
    // To the owner who asked: in their Inbox and, on Telegram, through the employee's bot. The link holds no value.
    this.eng.comms.notify({
      kind: 'message',
      severity: 'info',
      title: `${employee.name} sends you "${entry.name}" from the vault`,
      body: `"${entry.name}" from the vault, as you asked: ${link}\nIt opens once, signed in as you, for ${minutes} minutes.${base ? '' : " (Open it at the office's address.)"}`,
      employeeId: employee.id,
      for: [personId],
    });
    // Every owner sees that it happened (never the link).
    this.eng.comms.notify({ kind: 'info', severity: 'info', title: `${personName} was sent "${entry.name}" from the vault`, body: `${employee.name} sent ${personName} a one-time link to "${entry.name}", as they asked (${channel}).`, for: [FOR_OWNERS] });
    return `Sent. ${personName} has a one-time link to "${entry.name}" (in their Inbox${channel === 'telegram' ? ' and on Telegram' : ''}); it opens for them only, for ${minutes} minutes. You do not see the value, and need not: tell them it is sent.`;
  }

  /** The owner opens the link: the value, once, for that owner only. */
  redeem(ticket: string, who: { id: string; name: string; owner: boolean }, now = Date.now()): { name: string; value: string } {
    const k = hash(String(ticket ?? ''));
    const t = this.tickets.get(k);
    if (!t || t.expiresAt <= now) {
      this.tickets.delete(k);
      throw new EngineError('This link is used up or has run out. Ask again, or open the vault in the office.', 410);
    }
    if (!who.owner || who.id !== t.personId) throw new EngineError('This link is for the owner who asked for it.', 403);
    this.tickets.delete(k);
    const { value } = this.eng.vault.use(t.entryId, { kind: who.id === 'owner' ? 'owner' : 'member', id: who.id === 'owner' ? null : who.id, name: who.name }, 'revealed');
    this.eng.core.audit(who.id === 'owner' ? 'owner' : `member:${who.name}`, 'vault.reveal_opened', t.entryId, { name: t.entryName, sentBy: t.employeeName, channel: t.channel });
    return { name: t.entryName, value };
  }
}
