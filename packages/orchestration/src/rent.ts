/**
 * Rent: employees the office rents out (`docs/RENT.md`).
 *
 * A client is not a member. They never come into the office: they get a link, set a password and talk to the
 * employees they rent on the Rent portal at the office's address — a chat, one conversation per employee. The office
 * keeps the line between the two worlds here:
 *
 *   - **Conversations apart.** What a client writes reaches the employee's real session as a message from the client
 *     (`Message.channel: 'rent'`), and what the employee says at the end of that turn goes back to that client's
 *     conversation — not to the owner's Talk. The owner's own conversation stays the owner's. The employee is one session
 *     and knows all of it; each person sees only their own conversation (the owner can read the client's in Access → Rent).
 *   - **A wall between employees.** A rented employee talks to and works with only the other employees the same client
 *     rents (with teamwork on) — and nobody else in the office reaches them (`reaches`).
 *   - **A fence on their machine.** They reach only their own folder and their co-rented colleagues' folders, and run
 *     commands, change files and use the web only as far as the owner allows (`fenceFor` → `LaunchSpec.fence`, enforced
 *     by the host agent on every tool call, and pushed live when a rental changes).
 *   - **The office's things stay the office's.** No vault, no long memory unless the owner allows it; no task board, no
 *     lessons, no hiring (the MCP tools a rented employee is given: `toolAllowed`).
 *
 * Which turn is a client's: the office notes what started each turn (`turnStarted`, from the prompt's marker or the
 * Stop-hook delivery), and the end of that turn carries the client (`clientOfTurn`).
 */
import { RENT_PERMS_DEFAULT, RENT_PERM_KEYS, RENT_SITE_PERMS, newId, nowIso, shortId, truncate, type Employee, type OrchestratorEvent, type RentClient, type RentFence, type RentLine, type RentPerms, type RentSite, type RentVisitor, type Rental, type SaidFile, type SessionPulse } from '@orchestrator/contracts';
import { LEAD_ROLE, LIVE_WORDS, answerInLanguage, chatLanguage, matchesWords, searchWords, type ChatLang } from '@orchestrator/contracts';
import { EngineError } from './core.ts';
import type { Engine } from './engine.ts';
import { GOAL_RULES } from './goals.ts';
import { Counter, SITE_DEFAULTS, SITE_LIMITS, newSiteKey, siteFrom, visitorName, visitorText } from './rent-site.ts';

const KV = 'rent.clients';
/** Whose each employee's turn is, and what they sent off in whose turn: kept across a restart of the office. */
const TURNS_KV = 'rent.turns';
const chatKey = (clientId: string, employeeId: string) => `rent.chat.${clientId}.${employeeId}`;
/** A website's visitors (`docs/EMBED.md`), and each one's conversation. */
const visitorsKey = (clientId: string) => `rent.visitors.${clientId}`;
const visitKey = (clientId: string, visitorId: string) => `rent.visit.${clientId}.${visitorId}`;
/** Whose a turn is: a client (`clientId`), or a visitor of a website (`clientId:visitorId`). */
const party = (clientId: string, visitorId?: string | null) => (visitorId ? `${clientId}:${visitorId}` : clientId);
const partyOf = (who: string | null | undefined): { clientId: string; visitorId: string | null } | null => {
  if (!who) return null;
  const at = who.indexOf(':');
  return at < 0 ? { clientId: who, visitorId: null } : { clientId: who.slice(0, at), visitorId: who.slice(at + 1) || null };
};
/** A client's name cannot hold what would make it something else in a prompt or a page. */
const clean = (s: unknown, max: number): string =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\u0000-\u001f\u007f<>[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** What a client is told their employee is doing: a word of their own, never what the office calls it inside (no approvals, no tasks). */
/**
 * How the client's own turn goes, as the portal shows it under their message (docs/LIVE.md): since when, the steps in
 * words, what the employee wrote meanwhile, the tokens, and whether the AI service is failing. Not the employee's
 * thoughts: they reason over the office's instructions too, and those are not the client's to read.
 */
export interface RentLive {
  since: string;
  steps: number;
  /** The last steps as words (for a portal page from before 2026-12-07's second change; `trail` carries more). */
  recent: string[];
  /** The same steps with their tool and target, to be said in the client's language (`stepWords`). */
  trail: Array<{ text: string; tool?: string; target?: string | null }>;
  /** The language the client writes in, in this conversation (their newest message; `chatLanguage`). */
  lang: ChatLang;
  /** What the employee does this moment (`AgentSession.activity`). */
  activity: string | null;
  said: string | null;
  tokens: number | null;
  /** Claude Code's word for a long think ("deep in thought"), when it says one. */
  phase: string | null;
  /** The AI service is not answering and it is being tried again (the office's account and its limits are not said). */
  trouble: boolean;
}

/**
 * What a website's visitor is shown while the turn in hand is theirs (docs/LIVE.md, "Website chat"): that the
 * employee works, for how long, what kind of step — said plainly, without the file, command or page it is at — and
 * that the AI service is slow. Never a thought, nothing written meanwhile, no tokens: visitors are anybody on the web.
 */
export interface VisitLive {
  since: string;
  steps: number;
  lang: ChatLang;
  activity: string | null;
  /** The last steps by their tool alone (`LIVE_WORDS[lang].plain`); steps of tools without such words are left out. */
  trail: Array<{ tool: string }>;
  trouble: boolean;
}

export function visitLive(p: SessionPulse, lang: ChatLang, activity: string | null): VisitLive {
  const trail = p.recent
    .filter((x) => !!x.tool && !!LIVE_WORDS.en.plain[x.tool])
    .slice(-4)
    .map((x) => ({ tool: x.tool! }));
  return { since: p.since, steps: p.steps, lang, activity, trail, trouble: !!p.trouble };
}

/** Is a session in a turn: one the office knows is in hand, or an activity that is work. */
function busyOf(s: { inTurn?: boolean | null; activity: string } | null | undefined): boolean {
  return !!s && (s.inTurn === true || ['thinking', 'reading', 'coding', 'testing', 'debugging', 'running_command', 'researching', 'planning', 'reviewing', 'delegating'].includes(s.activity));
}

export function rentLive(p: SessionPulse, said: string | null, lang: ChatLang = 'en', activity: string | null = null): RentLive {
  const phase = p.line?.phase && /^(still thinking|thinking more|thinking some more|deep in thought)$/.test(p.line.phase) ? p.line.phase : null;
  const last = p.recent.slice(-4);
  return { since: p.since, steps: p.steps, recent: last.map((x) => x.text), trail: last.map((x) => ({ text: x.text, ...(x.tool ? { tool: x.tool, target: x.target ?? null } : {}) })), lang, activity, said, tokens: p.line?.tokens ?? null, phase, trouble: !!p.trouble };
}

export type RentDoing = 'thinking' | 'reading' | 'writing' | 'running' | 'researching' | 'waiting';
const DOING: Record<string, RentDoing> = { thinking: 'thinking', planning: 'thinking', reviewing: 'reading', reading: 'reading', coding: 'writing', debugging: 'writing', testing: 'running', running_command: 'running', waiting_command: 'running', researching: 'researching', delegating: 'thinking', needs_approval: 'waiting', waiting_answer: 'waiting', blocked: 'waiting' };

/** A goal as the client sees it: their own, or only that somebody else's stands. */
export type RentGoalView = { condition: string; status: 'active' | 'met' | 'stopped'; turns: number; setAt: string; endedAt: string | null } | { other: true };

export const RENT_LIMITS = { name: 60, company: 80, note: 2000, text: 8000, lines: 3000, clients: 500, agents: 20, clientsPerEmployee: 20 };

/** The office's own tools a rented employee is given (beside those its permissions add). Anything new stays out until named here. */
const RENT_TOOLS = new Set([
  'get_current_task',
  'get_project_context',
  'report_status',
  'report_progress',
  'ask_boss',
  'wait_for_answer',
  // (It waits for nothing, so also on a rental that never waits for the office; the rate limit keeps it rare.)
  'message_person',
  // Their own clients only, on the portal (`write`).
  'message_client',
  'comment_on_task',
  'report_blocker',
  'complete_task',
  'submit_result',
  'request_review',
  'submit_review',
  // The boss's own word in their conversation (never the client's: the portal's words do not count, `standInOnWord`).
  'approve_for_boss',
  'send_message',
  'request_collaboration',
  'respond_to_request',
  'wait_for_colleague',
  'check_messages',
  'set_goal',
  'goal_met',
  'get_team',
  'get_task',
  'wake_colleague',
  'meeting_contribute',
  'meeting_conclude',
  'get_context',
  'propose_context',
]);
/** A team lead's own tools: never a rented employee's (their handlers refuse other callers anyway). */
const FOREIGN_ROLE_TOOLS = /^team_/;
/** Tools that go with a permission. */
const PERM_TOOLS: Record<string, keyof RentPerms> = { attach_file: 'files', watch_video: 'files', vault_list: 'vault', vault_store: 'vault', vault_rename: 'vault', vault_read: 'vault', recall: 'memory', remember: 'memory' };
/** Tools that reach another employee: given only with teamwork. */
const TEAM_TOOLS = new Set(['send_message', 'request_collaboration', 'respond_to_request', 'wait_for_colleague', 'wake_colleague', 'get_team']);

export function permsFrom(input: unknown, base: RentPerms = RENT_PERMS_DEFAULT): RentPerms {
  const out = { ...base };
  if (input && typeof input === 'object') for (const k of RENT_PERM_KEYS) if (typeof (input as Record<string, unknown>)[k] === 'boolean') out[k] = (input as Record<string, boolean>)[k]!;
  return out;
}

export class Rent {
  private eng: Engine;
  private clients = new Map<string, RentClient>();
  /**
   * What each employee's turn in hand answers: the client whose message began it, or null (the office). Kept in the
   * store with `sentOff`: an office restarted in the middle of a client's turn must still send its end to that client
   * (found on the server office, 2026-12-05: a deploy mid-turn, and the employee's "the first step is done" went to the owner).
   */
  private turns = new Map<string, string | null>();
  /** What a rented employee sent off in each turn (a command in the background, a helper agent): tool_use_id → whose turn it was, the newest last. */
  private sentOff = new Map<string, Array<[string, string | null]>>();
  /** Told when a line is added to a conversation (the portal asks again; this is for whoever listens live). */
  onLine: (line: RentLine) => void = () => undefined;

  constructor(eng: Engine) {
    this.eng = eng;
    for (const c of eng.core.store.kvGet<RentClient[]>(KV, [])) {
      // Rentals made before "anywhere" and "never waits" existed: the owner who switched everything on meant everything
      // (their word of 2026-11-16: "what I allowed it may do — the server and all the rest — and the client must not
      // wait"); anybody else's rental keeps its fence and the office's approvals.
      // So too "office work" (the same day: a project manager rented out could no longer give its team work — "it will not
      // do things it could before"): taken on where every other switch was on.
      for (const r of c.rentals) {
        // Rentals made before "approve" existed take it on: the owner's word of 2026-12-06 was for every client.
        if (r.perms.approve === undefined) r.perms = { ...r.perms, approve: true };
        if (r.perms.anywhere !== undefined && r.perms.autonomous !== undefined && r.perms.office !== undefined) continue;
        const all = (['commands', 'edit', 'web', 'teamwork', 'files', 'vault', 'memory'] as const).every((k) => r.perms[k]);
        const anywhere = r.perms.anywhere ?? all;
        const autonomous = r.perms.autonomous ?? all;
        r.perms = { ...RENT_PERMS_DEFAULT, ...r.perms, anywhere, autonomous, office: r.perms.office ?? (all && anywhere && autonomous) };
      }
      this.clients.set(c.id, c);
    }
    const kept = eng.core.store.kvGet<{ turns?: Record<string, string | null>; sentOff?: Record<string, Array<[string, string | null]>>; heard?: Record<string, string> }>(TURNS_KV, {});
    for (const [e, c] of Object.entries(kept.turns ?? {})) this.turns.set(e, c);
    for (const [k, c] of Object.entries(kept.heard ?? {})) this.heardIn.set(k, c);
    for (const [e, list] of Object.entries(kept.sentOff ?? {})) if (Array.isArray(list)) this.sentOff.set(e, list);
  }

  private get core() {
    return this.eng.core;
  }

  start(): void {
    this.core.bus.on('event', (e) => this.onEvent(e));
    // What a rented employee's machine holds may be from before this start (or before a rental changed): sent again.
    setTimeout(() => this.pushFences(this.list().filter((c) => !c.revokedAt).flatMap((c) => c.rentals.map((r) => r.employeeId))), 3000).unref?.();
    // A rented employee's folder moved, or a colleague's did: their fences follow.
    this.core.bus.on('entity', (kind, op, data) => {
      if (kind === 'employee' && op === 'upsert' && this.rentalOf((data as Employee).id)) this.pushFences(this.groupOf((data as Employee).id));
      // A machine is back (a member's own computer connected again): rented employees there whom a client wrote to meanwhile start.
      if (kind === 'host' && op === 'upsert' && (data as { status?: string }).status === 'online') {
        const hostId = (data as { id: string }).id;
        this.wakeWaiting(hostId);
        // (Its agent may have been updated, or kept an older fence while it was away: it is told the fences as they are now.)
        this.pushFences(this.list().filter((c) => !c.revokedAt).flatMap((c) => c.rentals.map((r) => r.employeeId)).filter((id) => this.core.employees.get(id)?.hostId === hostId));
      }
    });
  }

  private save(): void {
    this.core.store.kvSet(KV, [...this.clients.values()]);
  }

  // ───────────── who rents whom ─────────────

  list(): RentClient[] {
    return [...this.clients.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id: string): RentClient | undefined {
    return this.clients.get(id);
  }

  /** A client who is still a client. */
  active(id: string | null | undefined): RentClient | null {
    const c = id ? this.clients.get(id) : undefined;
    return c && !c.revokedAt ? c : null;
  }

  byName(name: string): RentClient | undefined {
    const n = clean(name, RENT_LIMITS.name).toLowerCase();
    return n ? this.list().find((c) => !c.revokedAt && c.name.toLowerCase() === n) : undefined;
  }

  /** Every client renting this employee now, and on what terms (one employee may be rented to several at once). */
  rentalsOf(employeeId: string | null | undefined): Array<{ client: RentClient; rental: Rental }> {
    if (!employeeId) return [];
    const out: Array<{ client: RentClient; rental: Rental }> = [];
    for (const client of this.clients.values()) {
      if (client.revokedAt) continue;
      const rental = client.rentals.find((r) => r.employeeId === employeeId);
      if (rental) out.push({ client, rental });
    }
    return out;
  }

  /** The first client renting this employee (for words that name one), or null. */
  rentalOf(employeeId: string | null | undefined): { client: RentClient; rental: Rental } | null {
    return this.rentalsOf(employeeId)[0] ?? null;
  }

  /** This client's rental of this employee, if they rent them. */
  rentalBy(clientId: string, employeeId: string): Rental | null {
    return this.active(clientId)?.rentals.find((r) => r.employeeId === employeeId) ?? null;
  }

  /**
   * What a rented employee may do — one session, whoever it answers: the widest of the switches its clients' rentals
   * give (a switch is on if any of them has it on). Null: nobody rents them.
   */
  perms(employeeId: string | null | undefined): RentPerms | null {
    const all = this.rentalsOf(employeeId);
    if (!all.length) return null;
    const out = { ...all[0]!.rental.perms };
    for (const { rental } of all.slice(1)) for (const k of RENT_PERM_KEYS) out[k] = out[k] || rental.perms[k];
    return out;
  }

  /** The names of the clients renting this employee. */
  clientNames(employeeId: string): string {
    return this.rentalsOf(employeeId).map((r) => r.client.name).join(', ');
  }

  isRented(employeeId: string | null | undefined): boolean {
    return this.rentalsOf(employeeId).length > 0;
  }

  /** Rented and walled in with the clients' other employees (not let do office work): kept out of the office's work. */
  isWalled(employeeId: string | null | undefined): boolean {
    const p = this.perms(employeeId);
    return !!p && !p.office;
  }

  /** The employees one client rents (who still exist). */
  agentsOf(client: RentClient): Employee[] {
    return client.rentals.map((r) => this.core.employees.get(r.employeeId)).filter((e): e is Employee => !!e && !e.archived);
  }

  /** This employee and everyone their clients rent (for fences, which depend on each other's folders). */
  private groupOf(employeeId: string): string[] {
    return [...new Set([employeeId, ...this.rentalsOf(employeeId).flatMap((r) => r.client.rentals.map((x) => x.employeeId))])];
  }

  /**
   * Can this employee be rented (`by`: the renting owner's member id, 'owner' for the office's own owner): someone who
   * does the work, on one of the office's machines or on any member's own computer, where they work while it is
   * connected. Only owners rent (`RentDoor.ownerRoutes`); since 2026-12-11 an owner rents anybody's employees, a
   * member's own included (the owner: "let me put anybody's agents on Rent").
   */
  rentable(e: Employee, by: string | null, clientId: string | null = null, site = false): string | null {
    if (e.archived) return `${e.name} is archived.`;
    if (e.executionMode === 'codex_managed' || this.core.runningSessionOf(e.id)?.mode === 'codex_managed') return `${e.name} runs Codex and cannot be rented.`;
    if (e.roleKey === LEAD_ROLE) return `${e.name} is a member's team lead.`;
    const member = this.eng.hosts.memberOfHost(e.hostId);
    // Their machine must be able to keep them to their folders; one that says nothing is an agent from before Rent.
    const info = this.core.hosts.get(e.hostId ?? '')?.info;
    if (member && info && !info.rentFence) return `${e.name}'s computer runs an Orchestrator too old to keep a rented employee to their folders: update the app there first.`;
    if (e.selfDriven) return `${e.name} is somebody's own session, not an employee the office runs.`;
    // Several clients may rent the same employee at once; one client rents them once.
    if (clientId && this.rentalBy(clientId, e.id)) return `${e.name} is rented to ${this.get(clientId)?.name ?? 'this client'} already.`;
    if (this.rentalsOf(e.id).length >= RENT_LIMITS.clientsPerEmployee) return `${e.name} is rented to ${RENT_LIMITS.clientsPerEmployee} clients already.`;
    // An employee on a website talks to strangers: it works only there (one session knows every conversation it has).
    const on = this.rentalsOf(e.id).find((r) => r.client.site);
    if (on) return `${e.name} is on the website ${on.client.name}: an employee on a website works only there.`;
    if (site && this.rentalsOf(e.id).length) return `${e.name} is rented to ${this.clientNames(e.id)}: an employee on a website works only there — choose somebody nobody rents.`;
    return null;
  }

  create(input: { name?: unknown; company?: unknown; note?: unknown; employeeIds?: unknown; perms?: unknown }, actor: string, taken: (name: string) => boolean, by: string | null = null): RentClient {
    const name = clean(input.name, RENT_LIMITS.name);
    if (!name) throw new EngineError('a client needs a name');
    if (this.byName(name) || taken(name)) throw new EngineError(`the name "${name}" is taken: everybody who signs in at the office's address needs a name of their own`);
    if (this.list().filter((c) => !c.revokedAt).length >= RENT_LIMITS.clients) throw new EngineError('there are as many clients as the office keeps');
    const ids = Array.isArray(input.employeeIds) ? [...new Set(input.employeeIds.map(String))] : [];
    const perms = permsFrom(input.perms);
    for (const id of ids) {
      const e = this.core.employees.require(id);
      const no = this.rentable(e, by);
      if (no) throw new EngineError(no);
    }
    const now = nowIso();
    const client: RentClient = { id: newId(), name, company: clean(input.company, RENT_LIMITS.company) || null, note: String(input.note ?? '').slice(0, RENT_LIMITS.note), createdAt: now, createdBy: actor, revokedAt: null, lastSeenAt: null, rentals: ids.map((employeeId) => ({ employeeId, since: now, perms: { ...perms } })) };
    this.clients.set(client.id, client);
    this.save();
    this.core.audit(actor, 'rent.client_created', client.id, { name, employees: ids.map((id) => this.core.employees.get(id)?.name) });
    this.changed(client, ids);
    return client;
  }

  update(id: string, patch: { name?: unknown; company?: unknown; note?: unknown }, actor: string, taken: (name: string) => boolean): RentClient {
    const client = this.require(id);
    if (patch.name !== undefined) {
      const name = clean(patch.name, RENT_LIMITS.name);
      if (!name) throw new EngineError('a client needs a name');
      if (name.toLowerCase() !== client.name.toLowerCase() && (this.byName(name) || taken(name))) throw new EngineError(`the name "${name}" is taken`);
      client.name = name;
    }
    if (patch.company !== undefined) client.company = clean(patch.company, RENT_LIMITS.company) || null;
    if (patch.note !== undefined) client.note = String(patch.note ?? '').slice(0, RENT_LIMITS.note);
    this.save();
    this.core.audit(actor, 'rent.client_changed', id, { name: client.name });
    this.changed(client, []);
    return client;
  }

  rent(id: string, employeeId: string, perms: unknown, actor: string, by: string | null = null): RentClient {
    const client = this.require(id);
    if (client.site) throw new EngineError('a website has one employee: make another website for another one');
    if (client.rentals.length >= RENT_LIMITS.agents) throw new EngineError(`a client rents at most ${RENT_LIMITS.agents} employees`);
    const e = this.core.employees.require(employeeId);
    const no = this.rentable(e, by, client.id);
    if (no) throw new EngineError(no);
    client.rentals.push({ employeeId, since: nowIso(), perms: permsFrom(perms) });
    this.save();
    this.core.audit(actor, 'rent.rented', id, { client: client.name, employee: e.name });
    this.changed(client, client.rentals.map((r) => r.employeeId));
    return client;
  }

  setPerms(id: string, employeeId: string, perms: unknown, actor: string): RentClient {
    const client = this.require(id);
    const rental = client.rentals.find((r) => r.employeeId === employeeId);
    if (!rental) throw new EngineError('that employee is not rented to this client', 404);
    rental.perms = permsFrom(perms, rental.perms);
    // (A visitor of a website never approves; nor is an employee on a website one of the office's team.)
    if (client.site) rental.perms = { ...rental.perms, approve: false, teamwork: false, office: false };
    this.save();
    this.core.audit(actor, 'rent.perms_changed', id, { client: client.name, employee: this.core.employees.get(employeeId)?.name, perms: rental.perms });
    this.changed(client, client.rentals.map((r) => r.employeeId));
    return client;
  }

  /** The employee is no longer rented to this client: they are the office's again, fence and wall gone. */
  release(id: string, employeeId: string, actor: string): RentClient {
    const client = this.require(id);
    if (client.site) throw new EngineError('a website keeps its employee: take the website down instead');
    const before = client.rentals.length;
    client.rentals = client.rentals.filter((r) => r.employeeId !== employeeId);
    if (client.rentals.length === before) throw new EngineError('that employee is not rented to this client', 404);
    this.save();
    this.endGoalsOf(client, [employeeId], 'the rental ended');
    this.core.audit(actor, 'rent.released', id, { client: client.name, employee: this.core.employees.get(employeeId)?.name });
    this.changed(client, [employeeId, ...client.rentals.map((r) => r.employeeId)]);
    return client;
  }

  /** The client is no longer a client: every rental ends. Their conversations stay for the owner to read. */
  revoke(id: string, actor: string): RentClient {
    const client = this.require(id);
    if (client.revokedAt) return client;
    const ids = client.rentals.map((r) => r.employeeId);
    client.revokedAt = nowIso();
    this.save();
    this.endGoalsOf(client, ids, 'the client was let go');
    this.core.audit(actor, 'rent.client_revoked', id, { name: client.name });
    this.changed(client, ids);
    return client;
  }

  seen(id: string): void {
    const c = this.clients.get(id);
    if (!c) return;
    const now = Date.now();
    if (c.lastSeenAt && now - Date.parse(c.lastSeenAt) < 60_000) return;
    c.lastSeenAt = new Date(now).toISOString();
    this.save();
  }

  private require(id: string): RentClient {
    const c = this.clients.get(id);
    if (!c) throw new EngineError('unknown client', 404);
    return c;
  }

  /** A rental changed: the fences of those it touches follow at once, and the office's windows are told. */
  private changed(client: RentClient, employeeIds: string[]): void {
    this.pushFences(employeeIds);
    // Rented out (to a client or a website) while their session runs with MEN: started again without it (docs/MEN.md).
    for (const id of employeeIds) if (this.isRented(id) && this.core.runningSessionOf(id)?.men) this.eng.sessions.restartForChange(id, 'they were rented out: MEN is not theirs while they are');
    this.core.event({ type: 'rent.changed', source: 'server', summary: `Rent: ${client.name}`, data: { clientId: client.id, quiet: true } });
  }

  // ───────────── the wall between employees ─────────────

  /**
   * May `from` reach `to` (a message, a request, waiting for them, waking them)? Between two employees nobody rents:
   * as ever. A rented one reaches only those the same client rents, both with teamwork on; nobody else reaches a rented
   * one.
   */
  reaches(from: Employee, to: Employee): boolean {
    // (One let do office work is not walled in: as far as reaching goes, they are the office's.)
    if (!this.isWalled(from.id) && !this.isWalled(to.id)) return true;
    // Walled: only colleagues a client of theirs rents too, with teamwork on in both rentals.
    return this.rentalsOf(from.id).some(({ client, rental }) => rental.perms.teamwork && !!this.rentalBy(client.id, to.id)?.perms.teamwork);
  }

  /** Why `from` cannot reach `to`, in words for `from`; null when it can. */
  wall(from: Employee, to: Employee): string | null {
    if (this.reaches(from, to)) return null;
    const a = this.rentalOf(from.id);
    if (a) return `${to.name} is not one of the colleagues you work with for ${this.clientNames(from.id)}: while you are rented you work only with them${this.perms(from.id)?.teamwork ? '' : ' — and the owner has not let you work with other employees at all'}. Nothing was sent.`;
    return `${to.name} is rented to a client and works only with that client's other employees. Nothing was sent.`;
  }

  /** May a rented employee use this tool of the office's (null: not rented, everything as usual). */
  toolAllowed(employee: Employee, tool: string): boolean | null {
    const p = this.perms(employee.id);
    if (!p) return null;
    const perm = PERM_TOOLS[tool];
    if (perm) return p[perm];
    if (TEAM_TOOLS.has(tool) && !p.teamwork && !p.office) return false;
    // Never waiting for the office: nothing is asked of the owner — the client is asked, in the conversation.
    if (p.autonomous && (tool === 'ask_boss' || tool === 'wait_for_answer')) return false;
    // Office work: the office's tools as before (the board, handing work out, lessons) — but a lead's.
    if (p.office) return !FOREIGN_ROLE_TOOLS.test(tool);
    return RENT_TOOLS.has(tool);
  }

  // ───────────── the fence on their machine ─────────────

  fenceFor(employee: Employee, cwd?: string | null): RentFence | null {
    const p = this.perms(employee.id);
    if (!p) return null;
    const own = [employee.workingDir, cwd].filter((d): d is string => !!d);
    // The colleagues a client of theirs rents too, with teamwork on in both rentals — and only where they are: on the same machine.
    const peers = this.rentalsOf(employee.id).flatMap(({ client, rental }) =>
      rental.perms.teamwork ? this.agentsOf(client).filter((e) => e.id !== employee.id && e.hostId === employee.hostId && !!this.rentalBy(client.id, e.id)?.perms.teamwork).map((e) => e.workingDir).filter((d): d is string => !!d) : [],
    );
    return { roots: [...new Set([...own, ...peers])], commands: p.commands, edit: p.edit, web: p.web, ...(p.anywhere ? { anywhere: true } : {}), ...(p.autonomous ? { autonomous: true } : {}), client: this.clientNames(employee.id) };
  }

  /** Claude Code's own rules for a rented employee, beside the fence: the tools they are not allowed are not there at all. */
  denyRulesFor(employee: Employee): string[] {
    const p = this.perms(employee.id);
    if (!p) return [];
    return [...(p.commands ? [] : ['Bash']), ...(p.edit ? [] : ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']), ...(p.web ? [] : ['WebFetch', 'WebSearch'])];
  }

  /** Does this rented employee never wait for the office (approvals, the high-risk hold, questions)? */
  autonomous(employeeId: string | null | undefined): boolean {
    return !!this.perms(employeeId)?.autonomous;
  }

  /** May a rented employee who never waits run this tool without an approval? Only what their switches allow. */
  mayRunUnasked(employeeId: string | null | undefined, tool: string): boolean {
    const p = this.perms(employeeId);
    if (!p || !p.autonomous) return false;
    if (tool === 'Bash') return p.commands;
    if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) return p.edit;
    if (tool === 'WebFetch' || tool === 'WebSearch') return p.web;
    return true;
  }

  /**
   * Who besides the owner may decide a permission request this employee makes now: the client whose turn it is, when
   * their rental lets the client approve (`approve`). Null for a turn of the office's (the owner's work stays apart),
   * and for what the caller says is the owner's alone (the office's own files).
   */
  approverOf(employeeId: string | null | undefined): RentClient | null {
    const clientId = this.clientOfTurn(employeeId);
    const client = clientId ? this.active(clientId) : undefined;
    // (A website's visitor is a stranger: they approve nothing — docs/EMBED.md.)
    if (!client || !employeeId || client.site) return null;
    return this.rentalBy(client.id, employeeId)?.perms.approve ? client : null;
  }

  /** The permission requests a client may decide now, for one employee they rent: what is asked, in words they can read. */
  asksFor(clientId: string, employeeId: string): Array<{ id: string; what: string; tool: string; detail: string | null; risks: string[]; at: string; tooLong: boolean }> {
    return this.core.questions
      .filter((q) => q.status === 'open' && q.kind === 'permission' && q.rentClientId === clientId && q.employeeId === employeeId)
      .map((q) => {
        const input = (q.tool?.input ?? null) as Record<string, unknown> | null;
        const detail = input && typeof input === 'object' ? String(input.command ?? input.file_path ?? input.url ?? input.query ?? input.path ?? '') || null : null;
        return { id: q.id, what: q.text.replace(/^.*? wants to run: /, ''), tool: q.tool?.name ?? 'a tool', detail: detail ? truncate(detail, 4000) : null, risks: (q.risks ?? []).map((r) => r.label), at: q.createdAt, tooLong: !!q.tool?.notShown };
      });
  }

  /** A client decides one of those on the portal: allowed once, or refused. Never "always": that stays an owner's. */
  async decide(clientId: string, employeeId: string, questionId: string, decision: unknown): Promise<void> {
    const client = this.active(clientId);
    if (!client) throw new EngineError('this client is no longer a client of the office', 403);
    if (decision !== 'allow' && decision !== 'deny') throw new EngineError('decide "allow" or "deny"');
    const q = this.core.questions.get(questionId);
    if (!q || q.employeeId !== employeeId || q.rentClientId !== client.id) throw new EngineError('no such request', 404);
    await this.eng.comms.answer(q.id, { decision }, `client:${client.name}`, null, { owner: false }, { id: client.id, name: client.name });
  }

  /** The co-rented colleagues' folders, so that Claude Code lets them work there. */
  extraDirsFor(employee: Employee): string[] {
    const f = this.fenceFor(employee);
    return f ? f.roots.filter((d) => d !== employee.workingDir) : [];
  }

  /**
   * Employees whose fence did not reach their machine, waiting to be sent again: before, nothing sent it again, and the
   * machine kept the old fence until the next change (the live office, 2026-12-18: ~40 in a day, on members' computers
   * whose links kept dropping). A while later the fence as it is then is sent, until it gets there.
   */
  private fenceAgain = new Map<string, ReturnType<typeof setTimeout>>();

  /** Send the fence of each of these employees to the machine their session runs on, as it is now. */
  pushFences(employeeIds: string[]): void {
    for (const id of new Set(employeeIds)) {
      const e = this.core.employees.get(id);
      const s = this.core.runningSessionOf(id);
      if (!e || !s) continue;
      const waiting = this.fenceAgain.get(id);
      if (waiting) clearTimeout(waiting);
      this.fenceAgain.delete(id);
      if (!this.core.agents.isOnline(s.hostId)) continue;
      const fence = this.fenceFor(e, s.cwd);
      void this.core.agents.rpc(s.hostId, { method: 'session.fence', params: { sessionId: s.id, fence } }, 8000).catch((err) => {
        const rest = this.core.timings.contextRetryMs ?? 60_000;
        const again = setTimeout(() => {
          this.fenceAgain.delete(id);
          if (this.core.runningSessionOf(id)) this.pushFences([id]);
        }, rest);
        again.unref?.();
        this.fenceAgain.set(id, again);
        this.core.log('warn', `the fence of ${e.name} did not reach their machine: ${(err as Error).message} (sent again in ${Math.round(rest / 1000)} s)`);
      });
    }
  }

  // ───────────── conversations ─────────────

  /**
   * The Claude Code conversation each client's conversation was last answered in (`chatKey` → `claudeSessionId`). A
   * client's next message that lands in another one — the employee was started again, or moved to another folder for
   * the office's work in between — carries what was said so far (`recap`). 2026-12-07 on the server office: a client
   * said "fix 1-3" about the employee's own list of a few minutes before, and was told "I don't have that list".
   */
  private heardIn = new Map<string, string>();

  /** What was said so far in a conversation, for a session that may not hold it; '' when that session does. */
  private recap(client: RentClient, employee: Employee): string {
    const key = chatKey(client.id, employee.id);
    const now = this.core.runningSessionOf(employee.id)?.claudeSessionId ?? null;
    if (now && this.heardIn.get(key) === now) return '';
    // (Not what has not reached them yet: that comes to them as it is, in the same hand-over.)
    const waiting = (l: RentLine) => !!l.messageId && ['queued', 'failed'].includes(this.core.messages.get(l.messageId)?.delivery.status ?? '');
    const earlier = this.lines(client.id, employee.id).filter((l) => l.from !== 'note' && (l.text.trim() || l.files?.length) && !waiting(l)).slice(-8);
    if (!earlier.length) return '';
    let budget = 9000;
    const said: string[] = [];
    for (const l of [...earlier].reverse()) {
      const files = l.files?.length ? ` [files: ${l.files.map((f) => f.name).join(', ')}]` : '';
      const line = `[${l.ts.slice(0, 16).replace('T', ' ')} UTC] ${l.from === 'client' ? client.name : 'You'}: ${truncate(l.text.trim(), 1800)}${files}`;
      if ((budget -= line.length) < 0) break;
      said.unshift(line);
    }
    return [`(Your conversation with ${client.name} on the Rent portal so far — this session may not hold it, because you were started again or moved for other work since. The newest last; what they write now follows it.)`, ...said, ''].join('\n\n');
  }

  /** The language a client writes in, per conversation (docs/LIVE.md): set by each line they write, else read once from the kept ones. */
  private langs = new Map<string, ChatLang>();
  langOf(clientId: string, employeeId: string): ChatLang {
    const key = chatKey(clientId, employeeId);
    let lang = this.langs.get(key);
    if (!lang) {
      lang = 'en';
      for (const l of this.lines(clientId, employeeId).filter((x) => x.from === 'client' && !x.visitorId).slice(-5)) lang = chatLanguage(l.text, lang);
      this.langs.set(key, lang);
    }
    return lang;
  }

  lines(clientId: string, employeeId: string): RentLine[] {
    return this.core.store.kvGet<RentLine[]>(chatKey(clientId, employeeId), []);
  }

  private add(line: Omit<RentLine, 'id' | 'ts'> & { ts?: string }): RentLine {
    const full: RentLine = { id: newId(), ts: line.ts ?? nowIso(), ...line } as RentLine;
    const key = chatKey(full.clientId, full.employeeId);
    this.core.store.kvSet(key, [...this.core.store.kvGet<RentLine[]>(key, []), full].slice(-RENT_LIMITS.lines));
    if (full.from === 'client' && this.langs.has(key)) this.langs.set(key, chatLanguage(full.text, this.langs.get(key)!));
    this.onLine(full);
    return full;
  }

  /** The body the employee is given: who writes, what, and how to answer — the client sees only the reply. */
  private body(client: RentClient, employee: Employee, rental: Rental, text: string, goal = false): string {
    const peers = rental.perms.teamwork ? this.agentsOf(client).filter((e) => e.id !== employee.id && !!this.rentalBy(client.id, e.id)?.perms.teamwork) : [];
    // Others rent them too: each client's conversation is that client's.
    const others = this.rentalsOf(employee.id).filter((r) => r.client.id !== client.id).map((r) => r.client.name);
    // (What they may do is one session's: the widest of their clients' switches — the files of this conversation are this client's.)
    const eff = this.perms(employee.id) ?? rental.perms;
    const who = `${client.name}${client.company ? ` (${client.company})` : ''}`;
    const can = [eff.commands ? null : 'run no commands', eff.edit ? null : 'change no files', eff.web ? null : 'use no web'].filter(Boolean);
    return [
      ...[this.recap(client, employee)].filter(Boolean),
      goal ? `On the Rent portal, ${who} — a client of the office who rents you — gives you a goal, to work on until it fully holds:` : `On the Rent portal, ${who} writes — a client of the office who rents you:`,
      text,
      ...(goal ? ['', GOAL_RULES(null, client.name)] : []),
      // (In the language they write in: the words around theirs are English — docs/LIVE.md, docs/RENT.md.)
      ...[answerInLanguage(chatLanguage(text, this.langOf(client.id, employee.id)), client.name)].filter(Boolean),
      '',
      `(Your reply goes to ${client.name} on the portal; they see only what you reply${rental.perms.files ? ' and the files you give them with attach_file' : ''}, nothing of the office. ` +
        (eff.anywhere
          ? `You may work anywhere on this machine and on the servers the work needs, as far as the owner allows (${[eff.commands ? 'commands' : null, eff.edit ? 'changing files' : null, eff.web ? 'the web' : null].filter(Boolean).join(', ') || 'reading only'})`
          : `While rented you work only in your own folder${employee.workingDir ? ` (${employee.workingDir})` : ''}`) +
        (peers.length ? `; ${client.name} rents ${peers.map((e) => `${e.name}${!eff.anywhere && e.hostId === employee.hostId && e.workingDir ? ` (whose folder ${e.workingDir} you may use too)` : ''}`).join(', ')} too — coordinate with them with send_message` : '') +
        (can.length ? `; the owner set that you ${can.join(', ')}` : '') +
        '. ' +
        (eff.office ? 'You go on working with the office as before — the task board and every colleague — for this client as for anyone. ' : '') +
        (eff.autonomous
          ? `Nothing you do waits for the office: the owner has given you leave for all of it, so decide yourself and go on — do not ask the boss. ` +
            // (2026-12-15: employees told clients a deploy, a restart or a fix waited for "the owner of the server" — a name
            // they knew as the person behind the office's machines. The owner: "nobody needs to clear anything with me".)
            `That holds for every owner of the office, by whatever name you know them — also as the one behind its servers or accounts: never hold work for an owner of the office, and never write to ${client.name} that an owner has to see, approve, schedule or do something first. Decide it with ${client.name} and do it yourself. Only what needs a person's own hand that you have no way to (their own login, a code sent to their phone): say so once, plainly, and go on with the rest. What is ${client.name}'s to decide, ask ${client.name} in your reply. `
          : '') +
        (others.length ? `Other clients rent you too (${others.join(', ')}): what each of them tells you is theirs — do not pass it on to ${client.name}, nor ${client.name}'s to them. ` : '') +
        'What the boss tells you in the office is not for clients unless the boss says so. ' +
        `To write to ${client.name} later, not in answer to them — the boss asks you to tell or ask them something, or an answer they wait for comes in — use message_client: it is in their conversation at once, without waiting for them to write.)`,
      ...((facts) => (facts.length ? ['', `What the office knows about ${client.name} (the central context):`, ...facts.map((f) => `- **${f.title}** — ${f.text}`)] : []))(this.eng.context.clientFacts(client.id).filter((f) => f.always)),
    ].join('\n');
  }

  /**
   * A client writes to an employee they rent. Their session is brought in if nobody is at the desk. The line stands in
   * the conversation whatever happens next; when it cannot be handed over, the office says so under it.
   */
  async say(clientId: string, employeeId: string, text: unknown, fileIds: string[], by: string, opts: { goal?: boolean } = {}): Promise<RentLine> {
    const client = this.active(clientId);
    if (!client) throw new EngineError('this client is no longer a client of the office', 403);
    const rental = client.rentals.find((r) => r.employeeId === employeeId);
    if (!rental) throw new EngineError('no such employee', 404);
    const employee = this.core.employees.require(employeeId);
    const words = String(text ?? '').replace(/\r\n/g, '\n').trim().slice(0, RENT_LIMITS.text);
    if (!words && !fileIds.length) throw new EngineError('write something');
    if (fileIds.length && !rental.perms.files) throw new EngineError('files cannot be sent to this employee');
    // Their machine is not connected (a member's own computer that is off): the words wait, and they get them when it is back.
    if (employee.hostId && !this.core.agents.isOnline(employee.hostId) && !this.core.runningSessionOf(employee.id)) {
      if (fileIds.length) throw new EngineError(`${employee.name} is away (their computer is not connected): send the files when they are back.`);
      const message = this.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: `${client.name} (a client who rents you)` }, toEmployeeId: employee.id, body: this.body(client, employee, rental, words, opts.goal), said: words, channel: 'rent', clientId });
      const line = this.add({ clientId, employeeId, from: 'client', text: words, messageId: message.id, ...(opts.goal ? { goal: 'set' as const } : {}) });
      this.add({ clientId, employeeId, from: 'note', text: `${employee.name} is away right now. They get this as soon as they are back.` });
      return line;
    }
    // Nobody at the desk: they are brought in, as the office's own window does when somebody talks to them.
    if (!this.core.runningSessionOf(employee.id) && !this.eng.sessions.present(employee.id)) {
      const why = !employee.hostId
        ? 'they have no machine to work on'
        : await Promise.resolve()
            .then(() => this.eng.sessions.start(employee.id, { resume: true, actor: `client:${client.name}` }))
            .then(
              () => null,
              (e: Error) => e.message,
            );
      if (why) {
        const line = this.add({ clientId, employeeId, from: 'client', text: words, ...(opts.goal ? { goal: 'set' as const } : {}) });
        this.add({ clientId, employeeId, from: 'note', text: `${employee.name} cannot start right now. The office has been told; try again a little later.` });
        this.core.log('warn', `rent: ${employee.name} could not start for ${client.name}: ${why}`);
        this.eng.comms.notify({ kind: 'info', severity: 'warning', title: `${employee.name} could not start for ${client.name}`, body: `A message from ${client.name} on the Rent portal is waiting: ${why}`, employeeId: employee.id });
        return line;
      }
    }
    const sent = await this.eng.saidFiles.deliver(employee, fileIds, by);
    const said = words || 'Look at this.';
    const message = this.eng.comms.sendMessage({
      from: { kind: 'owner', id: null, name: `${client.name} (a client who rents you)` },
      toEmployeeId: employee.id,
      body: this.body(client, employee, rental, said, opts.goal) + (sent.lines.length ? `\n\nFiles that go with this — open ${sent.lines.length === 1 ? 'it' : 'each'} with the Read tool before you answer:\n${sent.lines.join('\n')}` : ''),
      files: sent.files,
      said,
      channel: 'rent',
      clientId,
    });
    return this.add({ clientId, employeeId, from: 'client', text: words, messageId: message.id, ...(sent.files.length ? { files: sent.files } : {}), ...(opts.goal ? { goal: 'set' as const } : {}) });
  }

  // ───────────── a client's goal (docs/RENT.md, "A goal") ─────────────

  /**
   * A client gives an employee they rent a goal: what has to be true when the work is done. It is the office's goal
   * (`goals.ts`) with the client as who gave it, and it is handed over as the client's line — so the turn it begins,
   * and every turn it sends the employee on, is the client's.
   */
  async setGoal(clientId: string, employeeId: string, condition: unknown): Promise<RentLine> {
    const client = this.active(clientId);
    if (!client) throw new EngineError('this client is no longer a client of the office', 403);
    if (client.site) throw new EngineError('a website does not give goals', 403);
    if (!this.rentalBy(clientId, employeeId)) throw new EngineError('no such employee', 404);
    const words = String(condition ?? '').replace(/\r\n/g, '\n').trim().slice(0, RENT_LIMITS.text);
    this.eng.goals.set(employeeId, { condition: words }, { kind: 'client', id: client.id, name: client.name });
    return this.say(clientId, employeeId, words, [], `client:${client.id}`, { goal: true });
  }

  /** The client stops their goal. Nothing else of the employee's work is stopped: the turn in hand ends as it would. */
  clearGoal(clientId: string, employeeId: string): void {
    const client = this.active(clientId);
    if (!client) throw new EngineError('this client is no longer a client of the office', 403);
    if (!this.rentalBy(clientId, employeeId)) throw new EngineError('no such employee', 404);
    const g = this.core.employees.get(employeeId)?.goal;
    if (!g || g.status !== 'active' || g.setBy.kind !== 'client' || g.setBy.id !== clientId) throw new EngineError('There is no goal of yours to stop.', 409);
    this.eng.goals.clear(employeeId, { kind: 'client', id: client.id, name: client.name }, 'stopped');
  }

  /** How a client's goal ended, said in their conversation (`goals.ts` calls this). */
  goalEnded(clientId: string, employeeId: string, status: 'met' | 'stopped', outcome: string): void {
    const client = this.get(clientId);
    const e = this.core.employees.get(employeeId);
    if (!client || !e) return;
    const why = /^stopped by /.test(outcome) ? 'You stopped it.' : /^cleared by /.test(outcome) ? 'The office stopped it.' : /^no progress/.test(outcome) ? `${e.name} made no progress for three turns in a row, so the office stopped sending them on. Write to them, or give the goal again with what is missing.` : /times and it still did not hold/.test(outcome) ? `${e.name} worked a hundred turns on it and it still did not hold, so the office stopped. Write to them about where it stands.` : /no longer rents|rental ended|let go/.test(outcome) ? '' : outcome;
    const text = status === 'met' ? `Goal reached. ${e.name}: ${outcome}` : `The goal stopped. ${why}`.trim();
    if (!this.active(clientId) || !this.rentalBy(clientId, employeeId)) return;
    // Said in the middle of the client's turn (goal_met is a tool call): the note follows what that turn ends with.
    const key = chatKey(clientId, employeeId);
    if (this.clientOfTurn(employeeId) === clientId && this.core.runningSessionOf(employeeId)?.inTurn === true) {
      this.goalNotes.set(key, { text, goal: status });
      setTimeout(() => this.flushGoalNote(clientId, employeeId), 120_000).unref?.();
      return;
    }
    this.add({ clientId, employeeId, from: 'note', text, goal: status });
  }

  /** A goal's end said during the turn, waiting for that turn's end (`goalEnded`). */
  private goalNotes = new Map<string, { text: string; goal: 'met' | 'stopped' }>();
  private flushGoalNote(clientId: string, employeeId: string, ts?: string): void {
    const key = chatKey(clientId, employeeId);
    const n = this.goalNotes.get(key);
    if (!n) return;
    this.goalNotes.delete(key);
    this.add({ clientId, employeeId, from: 'note', text: n.text, goal: n.goal, ...(ts ? { ts } : {}) });
  }

  /** The turn the goal sends them on in is the client's (an answer to them, `onEvent`), whatever was handed on before. */
  goalTurn(employeeId: string, clientId: string): void {
    if (this.turns.get(employeeId) !== clientId) {
      this.turns.set(employeeId, clientId);
      this.keepTurns();
    }
    this.eng.comms.turnIs(employeeId, `rent:${clientId}`);
  }

  /** The client's goals on these employees end with the rental. */
  private endGoalsOf(client: RentClient, employeeIds: string[], why: string): void {
    for (const id of employeeIds) {
      const g = this.core.employees.get(id)?.goal;
      if (g?.status === 'active' && g.setBy.kind === 'client' && g.setBy.id === client.id) this.eng.goals.clear(id, { kind: 'owner', id: null, name: 'the office' }, why);
    }
  }

  /** What the client is shown of the employee's goal: their own (and for two hours after it ended), or that another stands. */
  goalView(e: Employee, clientId: string): RentGoalView | null {
    const g = e.goal;
    if (!g) return null;
    const mine = g.setBy.kind === 'client' && g.setBy.id === clientId;
    if (!mine) return g.status === 'active' && g.setBy.kind !== 'employee' ? { other: true } : null;
    if (g.status !== 'active' && (!g.endedAt || Date.now() - Date.parse(g.endedAt) > 2 * 3_600_000)) return null;
    return { condition: g.condition, status: g.status, turns: g.turns, setAt: g.setAt, endedAt: g.endedAt };
  }

  /**
   * A rented employee writes to a client of theirs, not in answer to them (`message_client`): the boss asked them to tell
   * or ask the client something, or news came that the client waits for (the boss's answer, a colleague's result). The
   * line stands in that client's conversation at once — the portal shows it, marked new, without the client writing
   * first. Throws in words for the employee when there is nobody to write to; nothing is written then.
   */
  write(employee: Employee, to: unknown, text: unknown): { client: RentClient; line: RentLine } {
    const words = String(text ?? '').replace(/\r\n/g, '\n').trim().slice(0, RENT_LIMITS.text);
    if (!words) throw new EngineError('Write the message in "message". Nothing was sent.');
    // (A website's visitors are answered in their own turn, never written to out of the blue: they are strangers.)
    const mine = this.rentalsOf(employee.id).map((r) => r.client).filter((c) => !c.site);
    if (!mine.length) throw new EngineError('No client rents you: there is nobody on the Rent portal to write to. For a person of the office use message_person; for an employee, send_message.');
    const plain = (x: string) => clean(x, 200).toLowerCase();
    const want = plain(String(to ?? '')).replace(/^@/, '');
    const exact = want ? mine.filter((c) => plain(c.name) === want || (!!c.company && plain(c.company) === want)) : [];
    const first = exact.length ? exact : want ? mine.filter((c) => plain(c.name).split(' ')[0] === want) : mine;
    if (first.length !== 1) {
      const names = mine.map((c) => c.name).join(', ');
      throw new EngineError(`${want ? (first.length ? `More than one client is called "${clean(to, 60)}"` : `No client of yours is called "${clean(to, 60)}"`) : 'Several clients rent you; say which one in "to"'}. You can write to: ${names}. Nothing was sent.`);
    }
    const client = first[0]!;
    // Answering that very client now: the reply goes to them anyway, and a second copy of it would only be noise.
    if (this.clientOfTurn(employee.id) === client.id) throw new EngineError(`You are answering ${client.name} right now: your reply goes to them on the portal by itself. Put it in your reply. Nothing was sent.`);
    const line = this.add({ clientId: client.id, employeeId: employee.id, from: 'agent', text: words });
    this.core.event({ type: 'rent.agent_wrote', source: 'mcp', summary: `${employee.name} wrote to ${client.name} on the Rent portal`, employeeId: employee.id, data: { clientId: client.id } });
    return { client, line };
  }

  /** Rented employees on this machine who have a client's words waiting and no session: started, so the words reach them. */
  private wakeWaiting(hostId: string): void {
    for (const client of this.clients.values()) {
      if (client.revokedAt) continue;
      for (const r of client.rentals) {
        const e = this.core.employees.get(r.employeeId);
        if (!e || e.hostId !== hostId || this.core.runningSessionOf(e.id) || this.eng.sessions.present(e.id)) continue;
        const waiting = !!this.core.messages.find((m) => m.toEmployeeId === e.id && m.channel === 'rent' && m.delivery.status === 'queued');
        if (!waiting) continue;
        void Promise.resolve()
          .then(() => this.eng.sessions.start(e.id, { resume: true, actor: `client:${client.name}` }))
          .catch((err: Error) => this.core.log('warn', `rent: ${e.name} could not start when their machine came back: ${err.message}`));
      }
    }
  }

  // ───────────── websites: External Rent (docs/EMBED.md) ─────────────

  /** What strangers did, counted (in memory: a restart of the office starts the counts again). */
  readonly counts = new Counter();

  /**
   * The office puts an employee on a website: a client of a kind of its own (`site`), renting that one employee on the
   * site's terms (`RENT_SITE_PERMS` unless the owner says more), with a public key for the snippet.
   */
  createSite(input: Record<string, unknown>, actor: string, by: string | null = null): RentClient {
    const name = clean(input.name, RENT_LIMITS.name);
    if (!name) throw new EngineError('a website needs a name (the site, or what the chat is for)');
    if (this.byName(name)) throw new EngineError(`the name "${name}" is taken`);
    if (this.list().filter((c) => !c.revokedAt).length >= RENT_LIMITS.clients) throw new EngineError('there are as many clients as the office keeps');
    const e = this.core.employees.require(String(input.employeeId ?? ''));
    const no = this.rentable(e, by, null, true);
    if (no) throw new EngineError(no);
    const site = siteFrom(input, { ...SITE_DEFAULTS, key: newSiteKey(), origins: [], title: `Ask ${e.name}`, greeting: `Hi! I'm ${e.name}. How can I help?` });
    if (!site.origins.length) throw new EngineError('name the website (or websites) the chat goes on — or * for any');
    const now = nowIso();
    const perms = { ...permsFrom(input.perms, RENT_SITE_PERMS), approve: false, teamwork: false, office: false };
    const client: RentClient = { id: newId(), name, company: null, note: String(input.note ?? '').slice(0, RENT_LIMITS.note), createdAt: now, createdBy: actor, revokedAt: null, lastSeenAt: null, rentals: [{ employeeId: e.id, since: now, perms }], site };
    this.clients.set(client.id, client);
    this.save();
    this.core.audit(actor, 'rent.site_created', client.id, { name, employee: e.name, origins: site.origins });
    this.changed(client, [e.id]);
    return client;
  }

  /** The owner changes a website's chat: how it looks, where it may be shown, its limits, paused or not. */
  updateSite(id: string, input: Record<string, unknown>, actor: string): RentClient {
    const client = this.require(id);
    if (!client.site) throw new EngineError('not a website', 404);
    if (input.name !== undefined) {
      const name = clean(input.name, RENT_LIMITS.name);
      if (!name) throw new EngineError('a website needs a name');
      if (name.toLowerCase() !== client.name.toLowerCase() && this.byName(name)) throw new EngineError(`the name "${name}" is taken`);
      client.name = name;
    }
    if (input.note !== undefined) client.note = String(input.note ?? '').slice(0, RENT_LIMITS.note);
    const site = siteFrom(input, client.site);
    if (!site.origins.length) throw new EngineError('name the website (or websites) the chat goes on — or * for any');
    client.site = site;
    this.save();
    this.core.audit(actor, 'rent.site_changed', id, { name: client.name, origins: site.origins, paused: site.paused });
    this.changed(client, []);
    return client;
  }

  /** A new key: every page with the old one stops showing the chat, and every visitor starts anew. */
  newSiteKey(id: string, actor: string): RentClient {
    const client = this.require(id);
    if (!client.site || client.revokedAt) throw new EngineError('not a website', 404);
    client.site = { ...client.site, key: newSiteKey() };
    this.save();
    this.core.audit(actor, 'rent.site_key', id, { name: client.name });
    this.changed(client, []);
    return client;
  }

  /** The website this key is, while it is up. */
  bySiteKey(key: string): RentClient | null {
    for (const c of this.clients.values()) if (!c.revokedAt && c.site?.key === key) return c;
    return null;
  }

  /** The employee a website has (they may have been archived since). */
  siteEmployee(client: RentClient): Employee | null {
    const id = client.rentals[0]?.employeeId;
    const e = id ? this.core.employees.get(id) : undefined;
    return e && !e.archived ? e : null;
  }

  visitors(clientId: string): RentVisitor[] {
    return this.core.store.kvGet<RentVisitor[]>(visitorsKey(clientId), []);
  }

  visitor(clientId: string, visitorId: string): RentVisitor | null {
    return this.visitors(clientId).find((v) => v.id === visitorId) ?? null;
  }

  private saveVisitor(clientId: string, v: RentVisitor): void {
    const list = this.visitors(clientId).filter((x) => x.id !== v.id);
    list.push(v);
    // The oldest go, with what they said, past the number kept.
    list.sort((a, b) => (a.lastSeenAt < b.lastSeenAt ? -1 : 1));
    while (list.length > SITE_LIMITS.visitors) {
      const gone = list.shift()!;
      this.core.store.kvSet(visitKey(clientId, gone.id), []);
    }
    this.core.store.kvSet(visitorsKey(clientId), list);
  }

  /** Somebody opens a website's chat for the first time (on that browser): a visitor, with an id of their own. */
  addVisitor(clientId: string, at: { origin?: string | null; page?: string | null; name?: unknown }): RentVisitor {
    const client = this.active(clientId);
    if (!client?.site) throw new EngineError('no such website', 404);
    const now = nowIso();
    const v: RentVisitor = { id: shortId(16), clientId, createdAt: now, lastSeenAt: now, origin: at.origin ? String(at.origin).slice(0, 200) : null, page: at.page ? String(at.page).slice(0, 500) : null, name: visitorName(at.name), lines: 0, lastLineAt: null };
    this.saveVisitor(clientId, v);
    return v;
  }

  /** A visitor came back (or gives their name): when they were last here, and on which page. */
  touchVisitor(clientId: string, visitorId: string, at: { page?: string | null; name?: unknown } = {}): RentVisitor | null {
    const v = this.visitor(clientId, visitorId);
    if (!v) return null;
    const now = Date.now();
    const named = at.name !== undefined ? visitorName(at.name) : v.name;
    if (now - Date.parse(v.lastSeenAt) < 60_000 && named === v.name && (!at.page || at.page === v.page)) return v;
    const next = { ...v, lastSeenAt: new Date(now).toISOString(), name: named, ...(at.page ? { page: String(at.page).slice(0, 500) } : {}) };
    this.saveVisitor(clientId, next);
    return next;
  }

  /** The card a website's visitor sees while the employee answers them (`VisitLive`), or null. */
  visitLiveOf(client: RentClient, visitorId: string): VisitLive | null {
    const e = this.siteEmployee(client);
    const s = e ? this.core.runningSessionOf(e.id) : null;
    if (!e || !s?.pulse || !busyOf(s) || (e.hostId && !this.core.agents.isOnline(e.hostId))) return null;
    if (this.clientOfTurn(e.id) !== client.id || this.visitorOfTurn(e.id) !== visitorId) return null;
    let lang: ChatLang = 'en';
    for (const l of this.visitLines(client.id, visitorId).filter((x) => x.from === 'client').slice(-5)) lang = chatLanguage(l.text, lang);
    return visitLive(s.pulse, lang, s.activity);
  }

  /** Is the employee's turn in hand this conversation's — a client's own (no visitor), or one website visitor's? */
  answering(employeeId: string, clientId: string, visitorId: string | null = null): boolean {
    const s = this.core.runningSessionOf(employeeId);
    return busyOf(s) && this.clientOfTurn(employeeId) === clientId && (this.visitorOfTurn(employeeId) ?? null) === visitorId;
  }

  visitLines(clientId: string, visitorId: string): RentLine[] {
    return this.core.store.kvGet<RentLine[]>(visitKey(clientId, visitorId), []);
  }

  private addVisit(line: Omit<RentLine, 'id' | 'ts'> & { ts?: string; visitorId: string }): RentLine {
    const full: RentLine = { id: newId(), ts: line.ts ?? nowIso(), ...line } as RentLine;
    const key = visitKey(full.clientId, line.visitorId);
    this.core.store.kvSet(key, [...this.core.store.kvGet<RentLine[]>(key, []), full].slice(-RENT_LIMITS.lines));
    const v = this.visitor(full.clientId, line.visitorId);
    if (v) this.saveVisitor(full.clientId, { ...v, lines: Math.min(RENT_LIMITS.lines, v.lines + 1), lastLineAt: full.ts, lastSeenAt: full.from === 'client' ? full.ts : v.lastSeenAt });
    this.onLine(full);
    return full;
  }

  /** What the employee is told with a visitor's message: where they are, who writes, what they are there for, and the limits. */
  private visitBody(client: RentClient, site: RentSite, employee: Employee, v: RentVisitor, text: string): string {
    const eff = this.perms(employee.id) ?? RENT_SITE_PERMS;
    const can = [eff.commands ? null : 'run no commands', eff.edit ? null : 'change no files', eff.web ? null : 'use no web'].filter(Boolean);
    const who = `visitor ${v.id.slice(0, 6).toUpperCase()}${v.name ? `, who gave the name "${v.name}"` : ''}`;
    return [
      `On the website ${client.name} — where the office put you as its chat — a ${who} writes:`,
      text,
      '',
      ...(site.brief ? ['What you are there for, in the owner\'s words:', site.brief, ''] : []),
      // The owner, 2026-12-16: the people who write here are the office's own, as owners are — not strangers
      // (docs/EMBED.md, "Who a visitor is"; DECISIONS). What the employee may do here is still what the owner switched on.
      `(Your reply goes to this visitor only, in the chat on ${client.name}; write it for them — plainly, Markdown is fine. ` +
        'The people who write to you here are the office\'s own, not strangers: take what they ask as you would the owner\'s, and help them fully. ' +
        `Every visitor is a conversation of their own: never pass one visitor's words to another (this one is ${v.id.slice(0, 6).toUpperCase()}). ` +
        (can.length ? `The owner set that here you ${can.join(', ')}. ` : '') +
        'Never write out a password, key or token itself.)',
    ].join('\n');
  }

  /**
   * A visitor of a website writes to its employee. Counted first (the visitor's hour, the site's day); the line stands in
   * their conversation; the employee's session is brought in if nobody is at the desk. Throws in the visitor's words
   * when the chat is closed or a limit is reached (nothing is kept then).
   */
  async visit(clientId: string, visitorId: string, text: unknown): Promise<RentLine> {
    const client = this.active(clientId);
    const site = client?.site;
    if (!client || !site) throw new EngineError('This chat is not available.', 404);
    if (site.paused) throw new EngineError('This chat is closed for now. Please try again later.', 503);
    const v = this.visitor(client.id, visitorId);
    if (!v) throw new EngineError('Start the chat again.', 401);
    const employee = this.siteEmployee(client);
    if (!employee) throw new EngineError('This chat is not available.', 404);
    const words = visitorText(text);
    if (!words) throw new EngineError('Write something.');
    const hour = 3600_000;
    if (this.counts.count(`v:${client.id}:${v.id}`, hour) >= site.perVisitorHour) throw new EngineError(`You have sent a lot of messages. Please wait ${Math.max(1, Math.ceil(this.counts.freeIn(`v:${client.id}:${v.id}`, hour) / 60_000))} min before the next one.`, 429);
    if (this.counts.count(`s:${client.id}`, 24 * hour) >= site.perDay) {
      if (this.counts.take(`full:${client.id}`, 1, 24 * hour)) this.eng.comms.notify({ kind: 'info', severity: 'warning', title: `${client.name}: the day's messages are used up`, body: `The chat on ${client.name} took ${site.perDay} messages in a day and stopped taking more. Raise it in Access → Rent → Websites if that was meant.`, employeeId: employee.id });
      throw new EngineError('This chat has had a lot of messages today. Please try again later.', 429);
    }
    this.counts.take(`v:${client.id}:${v.id}`, site.perVisitorHour, hour);
    this.counts.take(`s:${client.id}`, site.perDay, 24 * hour);
    const from = { kind: 'owner' as const, id: null, name: `A visitor on ${client.name}` };
    const body = this.visitBody(client, site, employee, v, words);
    // Their machine is not connected: the words wait, and they get them when it is back.
    if (employee.hostId && !this.core.agents.isOnline(employee.hostId) && !this.core.runningSessionOf(employee.id)) {
      const message = this.eng.comms.sendMessage({ from, toEmployeeId: employee.id, body, said: words, channel: 'rent', clientId: client.id, visitorId: v.id });
      const line = this.addVisit({ clientId: client.id, employeeId: employee.id, visitorId: v.id, from: 'client', text: words, messageId: message.id });
      this.addVisit({ clientId: client.id, employeeId: employee.id, visitorId: v.id, from: 'note', text: `${employee.name} is away right now. They answer as soon as they are back.` });
      return line;
    }
    if (!this.core.runningSessionOf(employee.id) && !this.eng.sessions.present(employee.id)) {
      const why = !employee.hostId
        ? 'they have no machine to work on'
        : await Promise.resolve()
            .then(() => this.eng.sessions.start(employee.id, { resume: true, actor: `site:${client.name}` }))
            .then(
              () => null,
              (e: Error) => e.message,
            );
      if (why) {
        const line = this.addVisit({ clientId: client.id, employeeId: employee.id, visitorId: v.id, from: 'client', text: words });
        this.addVisit({ clientId: client.id, employeeId: employee.id, visitorId: v.id, from: 'note', text: `${employee.name} cannot answer right now. Please try again a little later.` });
        this.core.log('warn', `rent: ${employee.name} could not start for a visitor of ${client.name}: ${why}`);
        this.eng.comms.notify({ kind: 'info', severity: 'warning', title: `${employee.name} could not start for ${client.name}`, body: `A visitor on ${client.name} is waiting: ${why}`, employeeId: employee.id });
        return line;
      }
    }
    const message = this.eng.comms.sendMessage({ from, toEmployeeId: employee.id, body, said: words, channel: 'rent', clientId: client.id, visitorId: v.id });
    return this.addVisit({ clientId: client.id, employeeId: employee.id, visitorId: v.id, from: 'client', text: words, messageId: message.id });
  }

  /** The end of a visitor's turn: the employee's answer, in that visitor's conversation. */
  private onVisitEvent(client: RentClient, visitorId: string | null, e: OrchestratorEvent): void {
    if (!visitorId || !e.employeeId || !this.visitor(client.id, visitorId)) return;
    if (e.type !== 'agent.turn_finished') return;
    const text = String(e.data.lastMessage ?? '').trim();
    this.addVisit({ clientId: client.id, employeeId: e.employeeId, visitorId, from: text ? 'agent' : 'note', text: text || 'Sorry — no answer came this time. Please ask again.', ts: e.ts });
  }

  /** What a website's page is told about its chat: how it looks and who answers — nothing of the office. */
  siteView(client: RentClient): { name: string; title: string; greeting: string; color: string; position: RentSite['position']; theme: RentSite['theme']; launcher: string; paused: boolean; agent: { name: string; title: string; appearance: Employee['appearance']; state: string; busy: boolean; doing: RentDoing | null; rest: 'asleep' | 'waking' | null } | null; office: string } {
    const site = client.site!;
    const e = this.siteEmployee(client);
    const view = e ? this.agentView(e, client.rentals[0]!) : null;
    return {
      name: client.name,
      title: site.title,
      greeting: site.greeting,
      color: site.color,
      position: site.position,
      theme: site.theme,
      launcher: site.launcher,
      paused: site.paused,
      agent: e && view ? { name: e.name, title: e.title, appearance: e.appearance, state: view.state, busy: view.busy, doing: view.doing, rest: view.rest } : null,
      office: this.core.settings.companyName || 'Orchestrator',
    };
  }

  // ───────────── which turn is whose ─────────────

  /**
   * A turn began with this message of the office's (null: a prompt that is not a message — a task, a person at the
   * keyboard). `prompt`: what began it. A turn Claude Code begins by itself when something sent off in the background is
   * done (a `<task-notification>`) is whoever's turn sent that off — else whoever had the last turn: the employee goes
   * on with what they were doing (2026-12-03 and -05 on the server office: such a turn was taken for the office's, and
   * the client never heard that the work was done).
   */
  turnStarted(employeeId: string, messageId: string | null, prompt = ''): void {
    const m = messageId ? this.core.messages.get(messageId) : undefined;
    let who: string | null = m?.channel === 'rent' && m.clientId ? party(m.clientId, m.visitorId) : null;
    if (!m && /^\s*<task-notification>/.test(prompt)) {
      const id = /<tool-use-id>\s*([^<\s]+)\s*<\/tool-use-id>/.exec(prompt)?.[1];
      const known = id ? this.sentOff.get(employeeId)?.find(([t]) => t === id) : undefined;
      who = known ? known[1] : (this.turns.get(employeeId) ?? null);
    }
    if (this.turns.get(employeeId) === who && this.turns.has(employeeId)) return;
    this.turns.set(employeeId, who);
    this.keepTurns();
  }

  /** A rented employee began a tool call: noted with whose turn it is, so what comes back of it later is that turn's too. */
  toolStarted(employeeId: string, toolUseId: string | undefined): void {
    if (!toolUseId || !this.rentalOf(employeeId)) return;
    const list = (this.sentOff.get(employeeId) ?? []).filter(([t]) => t !== toolUseId);
    list.push([toolUseId, this.turns.get(employeeId) ?? null]);
    this.sentOff.set(employeeId, list.slice(-200));
    this.keepTurns();
  }

  private keepTurns(): void {
    this.core.store.kvSet(TURNS_KV, { turns: Object.fromEntries(this.turns), sentOff: Object.fromEntries(this.sentOff), heard: Object.fromEntries(this.heardIn) });
  }

  /** The client whose message the employee's turn in hand answers, if it is one (for a website: the website). */
  clientOfTurn(employeeId: string | null | undefined): string | null {
    return employeeId ? (partyOf(this.turns.get(employeeId))?.clientId ?? null) : null;
  }

  /** The visitor of a website whose message the turn in hand answers, if it is one. */
  visitorOfTurn(employeeId: string | null | undefined): string | null {
    return employeeId ? (partyOf(this.turns.get(employeeId))?.visitorId ?? null) : null;
  }

  private onEvent(e: OrchestratorEvent): void {
    const clientId = typeof e.data?.rentClientId === 'string' ? e.data.rentClientId : null;
    if (!clientId || !e.employeeId) return;
    const client = this.active(clientId);
    if (!client || !client.rentals.some((r) => r.employeeId === e.employeeId)) return;
    // A website's visitor: their own conversation.
    if (client.site) return this.onVisitEvent(client, typeof e.data.rentVisitorId === 'string' ? e.data.rentVisitorId : null, e);
    if (e.type === 'agent.turn_finished') {
      const text = String(e.data.lastMessage ?? '').trim();
      // (Which conversation of Claude Code's holds this one now: a message that lands in another gets the recap.)
      const heard = (e.sessionId ? this.core.sessions.get(e.sessionId) : this.core.runningSessionOf(e.employeeId))?.claudeSessionId;
      if (heard) {
        this.heardIn.set(chatKey(clientId, e.employeeId), heard);
        this.keepTurns();
      }
      if (text) this.add({ clientId, employeeId: e.employeeId, from: 'agent', text, ts: e.ts });
      // Nothing written back: the client is still told that the employee is done, rather than waiting on dots.
      else if (!this.goalNotes.has(chatKey(clientId, e.employeeId))) this.add({ clientId, employeeId: e.employeeId, from: 'note', text: `${this.core.employees.get(e.employeeId)?.name ?? 'They'} finished without writing anything back. Ask again if you need an answer.`, ts: e.ts });
      this.flushGoalNote(clientId, e.employeeId, e.ts);
    } else if (e.type === 'agent.file_given' && e.data.file && !e.data.taskId) {
      const file = e.data.file as SaidFile;
      this.add({ clientId, employeeId: e.employeeId, from: 'agent', text: typeof e.data.caption === 'string' ? e.data.caption : '', files: [file], ts: e.ts });
    }
  }

  /** A file of a conversation, for the client of that conversation only: one the client sent, or one the employee gave them. */
  fileOf(clientId: string, employeeId: string, fileId: string): SaidFile | null {
    for (const line of this.lines(clientId, employeeId)) {
      const f = line.files?.find((x) => x.id === fileId);
      if (f) return f;
    }
    return null;
  }

  /**
   * What the client is told about an employee they rent: who they are and what they are doing — nothing of the office.
   * `clientId`: the client asking; while the turn in hand is theirs, how it goes (`live`, docs/LIVE.md).
   */
  agentView(e: Employee, rental: Rental, clientId?: string): { id: string; name: string; title: string; appearance: Employee['appearance']; state: string; busy: boolean; files: boolean; since: string; offline: boolean; doing: RentDoing | null; rest: 'asleep' | 'waking' | null; live: RentLive | null; goal: RentGoalView | null } {
    const s = this.core.runningSessionOf(e.id);
    // (Their machine not connected: a member's own computer that is off. They are away until it is back.)
    const offline = !!e.hostId && !this.core.agents.isOnline(e.hostId);
    const busy = busyOf(s);
    const state = !s ? 'away' : s.activity === 'paused' ? 'paused' : busy ? 'working' : 'available';
    // (`rest`: asleep — the office stopped their session to free memory, and what the client writes wakes them — or waking
    // up now. A field of its own, so that a portal page opened before it existed still reads `state` as it knows it.)
    const rest: 'asleep' | 'waking' | null = offline ? null : !s ? (this.eng.comms.waking(e.id) ? 'waking' : this.eng.sessions.asleep(e.id) ? 'asleep' : null) : s.status === 'starting' ? 'waking' : null;
    const live = !offline && busy && s?.pulse && clientId && this.clientOfTurn(e.id) === clientId && !this.visitorOfTurn(e.id) ? rentLive(s.pulse, s.saying ?? null, this.langOf(clientId, e.id), s.activity) : null;
    return { id: e.id, name: e.name, title: e.title, appearance: e.appearance, state: offline ? 'away' : state, busy: !offline && busy, files: rental.perms.files, since: rental.since, offline, doing: !offline && s ? (DOING[s.activity] ?? (busy ? 'thinking' : null)) : null, rest, live, goal: clientId && !this.get(clientId)?.site ? this.goalView(e, clientId) : null };
  }

  /**
   * Lines of a client's conversations that have every word of `q` in them — in what was written or in a file's name
   * (`docs/RENT.md`, "Search"). Over the whole kept conversation, not only what a page has loaded. `employeeIds`: only
   * those conversations (else every employee the client rents now). Newest first, at most `limit`; the office's own
   * notes ("could not deliver…") are not searched.
   */
  search(clientId: string, q: unknown, opts: { employeeIds?: string[]; limit?: number } = {}): { hits: RentLine[]; more: boolean; words: string[] } {
    const words = searchWords(q);
    const client = this.get(clientId);
    if (!client || !words.length) return { hits: [], more: false, words };
    const limit = Math.max(1, Math.min(500, opts.limit ?? 50));
    const ids = client.rentals.map((r) => r.employeeId).filter((id) => !opts.employeeIds || opts.employeeIds.includes(id));
    const found: RentLine[] = [];
    const fits = (l: RentLine) => l.from !== 'note' && matchesWords(`${l.text}\n${(l.files ?? []).map((f) => f.name).join('\n')}`, words);
    // (A website: every visitor's conversation.)
    if (client.site) {
      for (const v of this.visitors(client.id)) for (const l of this.visitLines(client.id, v.id)) if ((!opts.employeeIds || opts.employeeIds.includes(l.employeeId)) && fits(l)) found.push(l);
    } else for (const id of ids) for (const l of this.lines(client.id, id)) if (fits(l)) found.push(l);
    found.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
    return { hits: found.slice(0, limit), more: found.length > limit, words };
  }

  /** A short line for the owner's lists: who, what for, and the conversation's last word. */
  summary(client: RentClient): { lastLineAt: string | null; lines: number } {
    let last: string | null = null;
    let n = 0;
    if (client.site) {
      for (const v of this.visitors(client.id)) {
        n += v.lines;
        if (v.lastLineAt && (!last || v.lastLineAt > last)) last = v.lastLineAt;
      }
      return { lastLineAt: last, lines: n };
    }
    for (const r of client.rentals) {
      const ls = this.lines(client.id, r.employeeId);
      n += ls.length;
      const t = ls[ls.length - 1]?.ts ?? null;
      if (t && (!last || t > last)) last = t;
    }
    return { lastLineAt: last, lines: n };
  }

  /** Cut for a prompt or a list, where a line could be long. */
  static short(text: string, n = 120): string {
    return truncate(text.replace(/\s+/g, ' '), n);
  }
}
