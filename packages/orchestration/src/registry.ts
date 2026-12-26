import path from 'node:path';
import type {
  Task,
  AccountInfo,
  AccountLogin,
  ChatGPTAccountRow,
  CodexAccountLogin,
  CodexLogin,
  AccountUsage,
  MemberRoomPrefs,
  AgentSession,
  AgentSessionReport,
  Appearance,
  Employee,
  Host,
  HostInfo,
  HostResources,
  LaunchSpec,
  SessionUsage,
  TerminalScreen,
  ActivityState,
} from '@orchestrator/contracts';
import type { LentAccount, ServiceProvider } from '@orchestrator/contracts';
import { standsStill, AUTONOMY_LEVELS, cleanPersonality, EFFORT_CHOICES, FOR_OWNERS, HOOKS_VERSION, hostLacks, isAutonomyLevel, memberSeatOf, modelFamily, modelIdOf, modelLabel, modelNeeds, ROLE_CATALOGUE, matchRole, newId, nowIso, roleByKey, directsOthers, LEAD_ROLE, LEAD_MODEL, LEAD_EFFORT, sanitizeMemberRoom, slugify, truncate, type EffortLevel, stripEnd, MEMBER_ROOM_LIMITS, memberSeatId } from '@orchestrator/contracts';
import { generateToken } from '@orchestrator/database';
import { ACCOUNT_COPY_CONFIRM, accountCopyConfirmKeys, accountCopyKeys, dialogOnScreen, inputBox, menuKeys, OTHER_ACCOUNT, permissionPrompt, plainScreen, trustPromptKeys } from './comms.ts';
import { EngineError, within } from './core.ts';
import { pulseScreen, pulseStart } from './pulse.ts';
import type { Engine } from './engine.ts';
import { DEFAULT_HIGH_RISK_PATTERNS, OWNER_ONLY_PATTERNS, asksHighRisk, permissionsFor, systemPromptFor } from './prompts.ts';

const SKINS = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a9745a'];
const HAIRS = ['#2b1d0e', '#4a2f1b', '#0f0f0f', '#b5651d', '#d9b380', '#6b6b6b', '#7a3b1d'];
const SHIRTS = ['#4f8cff', '#ff8c5a', '#5ad67d', '#c58cff', '#f5c542', '#ff5d73', '#3fd0c9', '#9aa7b8', '#e6d3a3', '#7fd1ff'];
const PANTS = ['#2d3748', '#1f2937', '#3b3f5c', '#4a4238', '#27364a'];
const HAIR_STYLES: Appearance['hairStyle'][] = ['short', 'long', 'bun', 'curly', 'short', 'bald'];
const ACCESSORIES: Appearance['accessory'][] = ['none', 'glasses', 'headphones', 'none', 'cap', 'none'];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A stable default look derived from the employee's name; fully editable afterwards. */
export function defaultAppearance(name: string, roleColor?: string): Appearance {
  const h = hashString(name);
  return {
    skin: SKINS[h % SKINS.length]!,
    hair: HAIRS[(h >>> 3) % HAIRS.length]!,
    hairStyle: HAIR_STYLES[(h >>> 6) % HAIR_STYLES.length]!,
    shirt: roleColor ?? SHIRTS[(h >>> 9) % SHIRTS.length]!,
    pants: PANTS[(h >>> 12) % PANTS.length]!,
    accessory: ACCESSORIES[(h >>> 15) % ACCESSORIES.length]!,
    build: 0.94 + ((h >>> 18) % 13) / 100,
  };
}

// ───────────────────────────── Hosts ─────────────────────────────

/** How long a host must stay above the limit before it counts as exhausted (ORCH_RESOURCE_PRESSURE_MS, for tests). */
const resourcePressureMs = (): number => Number(process.env.ORCH_RESOURCE_PRESSURE_MS) || 30_000;

/** How often, at most, a session's terminal output is summarised as an event. */
const TERMINAL_OUTPUT_EVERY_MS = 60_000;

/** The pod a desk belongs to: desks are named `<pod>-a` … `<pod>-d`. */
const podOf = (deskId: string): string => deskId.replace(/-[a-z]$/, '');

/** The folder of a Claude account as an employee's record keeps it: null for the machine's default login; refused when it is not a path. */
/** A ChatGPT account folder as the office names it: `~/.codex-<name>`, or null for the machine's own Codex login. */
function codexDirOf(raw: unknown): string | null {
  const dir = stripEnd(String(raw ?? '').trim(), '/');
  if (!dir) return null;
  if (!/^~\/\.codex-[A-Za-z0-9_-]{1,40}$/.test(dir)) throw new EngineError('a ChatGPT account folder is ~/.codex-<name>, like ~/.codex-2');
  return dir;
}

function accountDirOf(raw: unknown): string | null {
  const dir = stripEnd(String(raw ?? '').trim(), '/');
  if (dir && (!/^(~\/|\/)[A-Za-z0-9._ \/@+-]+$/.test(dir) || dir.includes('..'))) throw new EngineError('the Claude account folder must be a path like ~/.claude-work');
  return dir || null;
}

/** What somebody who names a level that is not one is told. */
const notALevel = (value: unknown): string => `"${truncate(String(value), 40)}" is not a level: it is one of ${AUTONOMY_LEVELS.join(', ')}`;

/** A session that ends in the middle of a task is started again by the office at most this many times in this window. */
const RESTARTS_PER_WINDOW = 2;
const RESTART_WINDOW_MS = 30 * 60_000;
/** A session cut off by a restart of its machine is gone on with by itself only when it had been heard from this lately. */
const GO_ON_WITHIN_MS = 6 * 60 * 60_000;
/** A session lost with its machine before that was noted counts as asleep only when it had been heard from this lately. */
const LOST_LATELY_MS = 3 * 24 * 3_600_000;

export class HostRegistry {
  private eng: Engine;
  private lastResourcePersist = new Map<string, number>();

  constructor(eng: Engine) {
    this.eng = eng;
  }

  private get core() {
    return this.eng.core;
  }

  /** One-time token an operator pastes into `orchestrator-agent login`. Stored only as a hash. */
  createEnrollmentToken(label: string, ttlMs = 60 * 60_000, actor = 'owner'): { token: string; expiresAt: string } {
    const token = generateToken('orch_enroll');
    this.core.store.addCredential('enrollment', token, { label, ttlMs });
    this.core.audit(actor, 'host.enrollment_token_created', label, { ttlMs });
    return { token, expiresAt: new Date(Date.now() + ttlMs).toISOString() };
  }

  /**
   * A one-time enrollment for a member's own computer. The host that enrolls with it is theirs: what runs on it is
   * personal, and it is the only kind of host that may connect from outside (through the door).
   */
  createMemberEnrollment(member: { id: string; name: string }, ttlMs = 10 * 60_000): { token: string; expiresAt: string } {
    return this.createEnrollmentToken(`member:${member.id}:${member.name}`, ttlMs, `member:${member.name}`);
  }

  /**
   * A one-time enrollment for a server a member brings into the office themselves. The host that enrolls with it is
   * theirs like their own computer — personal, and allowed to connect from outside — and stays theirs to share.
   */
  createMemberServerEnrollment(member: { id: string; name: string }, serverName: string, ttlMs = 10 * 60_000): { token: string; expiresAt: string } {
    const name = serverName.replace(/[\x00-\x1f:]+/g, ' ').trim().slice(0, 40) || 'server';
    return this.createEnrollmentToken(`member-server:${member.id}:${member.name}:${name}`, ttlMs, `member:${member.name}`);
  }

  /** The servers a member brought into the office, private and shared alike. */
  serversOf(memberId: string): Host[] {
    return this.core.hosts.filter((h) => h.ownerId === memberId && h.status !== 'revoked');
  }

  /**
   * A member shares a server of theirs with the office, or takes it back. Shared, it is a machine like the office's
   * own: everything on it is the office's, colleagues work on it, and it stands with the other machines. Private, it
   * is the member's alone again — with what is on it.
   */
  shareMemberServer(hostId: string, shared: boolean, actor: string): Host {
    const host = this.core.hosts.require(hostId);
    if (!host.ownerId || host.status === 'revoked') throw new EngineError('that is not a server a member brought into the office', 404);
    if (shared === !host.memberId) return host;
    if (!shared) {
      // What is in progress here for a project on another machine would be cut off from the office's side of it once
      // the server is the member's alone again (and may be in a closed room).
      const busy = this.core.tasks.find((t) => t.status === 'IN_PROGRESS' && this.core.employees.get(t.assigneeId ?? '')?.hostId === host.id && this.core.projects.get(t.projectId)?.hostId !== host.id);
      if (busy) throw new EngineError(`${busy.key} is in progress on this server for a project that lives on another machine. Take the server back when that is finished.`, 409);
    }
    host.memberId = shared ? null : host.ownerId;
    host.memberName = shared ? null : (host.ownerName ?? null);
    host.room = shared ? null : this.memberRoom(host.ownerId);
    this.core.put('host', host);
    this.core.audit(actor, shared ? 'host.shared' : 'host.unshared', host.id, { name: host.name, owner: host.ownerId });
    this.core.event({ type: shared ? 'host.shared' : 'host.unshared', source: 'server', summary: shared ? `${host.ownerName ?? 'A member'} shared the server "${host.name}" with the office` : `${host.ownerName ?? 'A member'} took the server "${host.name}" back`, hostId: host.id, data: { ownerId: host.ownerId } });
    return host;
  }

  /** Has this member closed their room? Then what is on their computers is theirs alone. */
  isClosed(memberId: string | null | undefined): boolean {
    return !!memberId && this.memberRoom(memberId)?.locked === true;
  }

  /** Every member whose room is closed. */
  closedMembers(): string[] {
    return Object.entries(this.rooms())
      .filter(([, prefs]) => prefs?.locked === true)
      .map(([id]) => id);
  }

  /** A member arranges their room: remembered for them, and shown on every computer of theirs. */
  setMemberRoom(memberId: string, input: unknown, actor: string): MemberRoomPrefs {
    const prefs = sanitizeMemberRoom(input);
    const all = { ...this.rooms(), [memberId]: prefs };
    this.core.store.kvSet('memberRooms', all);
    this.roomsRead = all;
    for (const h of this.ofMember(memberId)) {
      h.room = prefs;
      this.core.put('host', h);
    }
    this.core.audit(actor, 'member.room_changed', memberId, { ...prefs });
    return prefs;
  }

  /**
   * How many seats a member's room has at least, set by an owner (2026-12-11, the owner: "let me put new seats in
   * others' rooms"): only that number changes, the rest of the room stays as its member made it. Not in a closed room.
   */
  setMemberRoomDesks(memberId: string, desks: number, actor: string): MemberRoomPrefs {
    if (!this.ofMember(memberId).length) throw new EngineError('that member has no computer in the office, so no room');
    const now = this.memberRoom(memberId) ?? {};
    if (now.locked) throw new EngineError('their room is closed: only they arrange it until they open it again');
    return this.setMemberRoom(memberId, { ...now, desks: Math.max(2, Math.min(MEMBER_ROOM_LIMITS.desks, Math.round(Number(desks) || 0))) }, actor);
  }

  memberRoom(memberId: string): MemberRoomPrefs | null {
    return this.rooms()[memberId] ?? null;
  }

  /** Every member's room, read from the store once: whether a room is closed is asked for every message to every window. Only `setMemberRoom` changes it. */
  private roomsRead: Record<string, MemberRoomPrefs> | null = null;
  private rooms(): Record<string, MemberRoomPrefs> {
    return (this.roomsRead ??= this.core.store.kvGet<Record<string, MemberRoomPrefs>>('memberRooms', {}));
  }

  /** The hosts that are a member's own computers. */
  ofMember(memberId: string): Host[] {
    return this.core.hosts.filter((h) => h.memberId === memberId && h.status !== 'revoked');
  }

  /**
   * Every machine a member brought into the office: their own computers, and the servers they linked — also the
   * ones they have since shared with everybody (those are no longer "theirs" to the rest of the office, but they
   * still came in on this member's word and connect from outside on it).
   */
  broughtBy(memberId: string): Host[] {
    return this.core.hosts.filter((h) => (h.memberId === memberId || h.ownerId === memberId) && h.status !== 'revoked');
  }

  /**
   * Is this member still somebody whose machines may connect? Set by the server, which keeps the members; here
   * everybody is, by default (an office with no members has no such machines).
   */
  memberInGoodStanding: (memberId: string) => boolean = () => true;

  /** The member whose own computer this host is, or null for a shared machine. */
  memberOfHost(hostId: string | null | undefined): string | null {
    return hostId ? (this.core.hosts.get(hostId)?.memberId ?? null) : null;
  }

  private uniqueName(wanted: string): string {
    const base = wanted.trim() || 'host';
    let name = base;
    for (let i = 2; this.core.hosts.find((h) => h.name === name && h.status !== 'revoked'); i++) name = `${base}-${i}`;
    return name;
  }

  /** Authenticate a connecting agent: an existing credential, or a fresh enrollment. */
  authenticate(hello: { hostId?: string | null; credential?: string | null; enrollmentToken?: string | null; name?: string | null; info: HostInfo }, local = false, outside = false): { host: Host; credential?: string } | { error: string } {
    // From outside (through the door) only a member's own computer may connect; shared machines are enrolled from the inside.
    const refused = { error: 'only a member\'s own computer can connect to this office from outside' };
    if (hello.credential && hello.hostId) {
      const cred = this.core.store.checkCredential('host', hello.credential);
      const host = this.core.hosts.get(hello.hostId);
      if (!cred || cred.refId !== hello.hostId || !host) return { error: 'unknown or revoked host credential; enroll this machine again' };
      if (host.status === 'revoked') return { error: 'this host has been revoked' };
      // A member's own computer, or a server they brought in (also once they have shared it).
      if (outside && !host.memberId && !host.ownerId) return refused;
      const of = host.memberId ?? host.ownerId;
      if (of && !this.memberInGoodStanding(of)) return { error: 'the member this machine came in with is no longer in this office' };
      return { host };
    }
    if (hello.enrollmentToken) {
      const cred = this.core.store.checkCredential('enrollment', hello.enrollmentToken);
      if (!cred) return { error: 'invalid or expired enrollment token' };
      if (cred.usedAt) return { error: 'this enrollment token was already used' };
      // `member:<id>:<name>` is the member's own computer; `member-server:<id>:<name>:<server>` a server they bring in.
      const server = /^member-server:([^:]+):([^:]*):(.*)$/.exec(cred.label ?? '');
      const member = server ?? /^member:([^:]+):(.*)$/.exec(cred.label ?? '');
      if (outside && !member) return refused;
      // (A token given to a member who has since been removed, or made a visitor, enrols nothing.)
      if (member && !this.memberInGoodStanding(member[1]!)) {
        this.core.store.revokeCredential(hello.enrollmentToken);
        return { error: 'the member this enrollment was made for is no longer in this office' };
      }
      this.core.store.markCredentialUsed(hello.enrollmentToken);
      this.core.store.revokeCredential(hello.enrollmentToken);
      const host: Host = {
        id: newId(),
        name: this.uniqueName(server ? server[3]! : member ? `${member[2]}'s computer` : hello.name || hello.info.hostname.replace(/\.local$/, '')),
        status: 'offline',
        info: hello.info,
        resources: null,
        enrolledAt: nowIso(),
        lastSeenAt: null,
        revokedAt: null,
        // A machine linked over SSH arrives through a tunnel that ends on this computer's loopback; it is still a remote machine.
        local: !member && ((local && !cred.label?.startsWith('ssh:')) || cred.label === 'local'),
        memberId: member?.[1] ?? null,
        memberName: member?.[2] ?? null,
        room: member ? this.memberRoom(member[1]!) : null,
        ...(server ? { ownerId: server[1]!, ownerName: server[2]! } : {}),
      };
      const credential = generateToken('orch_host');
      this.core.store.addCredential('host', credential, { refId: host.id, label: host.name });
      this.core.put('host', host);
      this.core.audit('system', 'host.enrolled', host.id, { name: host.name, hostname: hello.info.hostname });
      this.core.event({ type: 'host.enrolled', source: 'server', summary: `Host "${host.name}" was enrolled`, hostId: host.id, data: { hostname: hello.info.hostname, platform: hello.info.platform } });
      this.takeOver(host);
      return { host, credential };
    }
    return { error: 'no credential presented; run `orchestrator-agent login` first' };
  }

  connected(hostId: string, info: HostInfo): void {
    const host = this.core.hosts.require(hostId);
    host.status = 'online';
    host.info = info;
    host.lastSeenAt = nowIso();
    this.core.put('host', host);
    this.takeOver(host);
    // Returned accounts whose folders were still there: deleted now (`returnAccount`).
    if (host.forget?.length) setTimeout(() => void this.eng.sessions.forgetReturned(hostId).catch(() => undefined), 2000);
    // Lent logins: brought in step with the other machine's at once (a refresh may have happened while it was away).
    setTimeout(() => void this.eng.sessions.syncLent(hostId).catch(() => undefined), 2500);
    this.core.event({ type: 'worker.connected', source: 'host', summary: `Host "${host.name}" connected`, hostId, data: { claude: info.claudeVersion, tmux: info.tmuxVersion } });
    clearTimeout(this.offlineAlarms.get(hostId));
    this.offlineAlarms.delete(hostId);
    this.eng.comms.resolveNotifications((n) => n.kind === 'host_disconnected' && n.hostId === hostId);
    this.olderApp(host);
    // Who is signed in to its Claude accounts: asked now, so that each is known by its name.
    // (A moment after it has been welcomed, and once more if it did not answer: a machine that has just connected is
    // still starting.)
    const ask = (again: boolean): void => {
      const t = setTimeout(() => {
        if (this.core.hosts.get(hostId)?.status !== 'online') return;
        void this.eng.sessions.learnAccounts(hostId).catch((e) => (again ? ask(false) : this.core.log('info', `asking ${host.name} about its Claude accounts: ${(e as Error).message}`)));
      }, again ? 300 : 4000);
      t.unref?.();
    };
    ask(true);
    // Back in reach: whoever stopped on a task while the office could not be reached (it was being updated) is told to
    // go on — one wrote "I'll pick it up once the office is back" and stood eight hours. (A moment later: its sessions
    // have said what they are doing by then.)
    const back = setTimeout(() => this.goOnAfterOutage(hostId), this.core.timings.resumeAfterReconnectMs);
    back.unref?.();
    // A foreman from before it was removed whose session runs here: stopped and archived once the machine has said what it runs.
    if (this.core.employees.find((e) => !e.archived && e.roleKey === 'foreman' && e.hostId === hostId)) {
      const t = setTimeout(() => void this.eng.employees.retireForemen(), 4000);
      t.unref?.();
    }
  }

  /** Those on this machine standing still with a task in progress — not in a turn, not waiting for anybody — are told to go on. */
  private goOnAfterOutage(hostId: string): void {
    if (this.core.hosts.get(hostId)?.status !== 'online') return;
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId && x.status === 'running' && x.inTurn !== true && !x.waitingOn && ['idle', 'waiting_input', 'unknown'].includes(x.activity))) {
      const employee = this.core.employees.get(s.employeeId);
      if (!employee || employee.archived || this.eng.background.busy(s.id)) continue;
      const task = this.eng.tasks.currentTask(employee.id);
      if (!task || task.status !== 'IN_PROGRESS' || task.delivery.status !== 'confirmed') continue;
      if (this.core.questions.find((q) => q.employeeId === employee.id && standsStill(q) && q.channel !== 'system')) continue;
      // (Machines connect again often: told at most once in half an hour.)
      const lately = new Date(Date.now() - 30 * 60_000).toISOString();
      if (this.core.messages.find((m) => m.toEmployeeId === employee.id && m.createdAt > lately && m.body.startsWith('The office is back'))) continue;
      this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: employee.id, kind: 'system', taskId: task.id, wake: true, body: `The office is back: it was out of reach for a moment. Go on with ${task.key} "${truncate(task.title, 100)}" where you left off — look at what is already done first (git status, the ticket).` });
    }
  }

  /**
   * A machine whose app is older than the office's lacks what came since (`hostLacks`): the owners are told once, in
   * words, and the notice goes once it is updated. (On the live office two members' computers ran without the release
   * gate and the central context, and only the server's log said so — some 61 000 times a day.)
   */
  private olderApp(host: Host): void {
    const lacks = hostLacks(host.info);
    const title = `${host.name} runs an older Orchestrator`;
    const mine = (n: { kind: string; hostId?: string | null; title: string }) => n.kind === 'info' && n.hostId === host.id && n.title === title;
    if (!lacks.length) return this.eng.comms.resolveNotifications(mine);
    if (this.core.notifications.filter((n) => mine(n) && !n.resolvedAt).length) return;
    this.eng.comms.notify({
      kind: 'info',
      severity: 'warning',
      title,
      body: `Its app is from before ${lacks.join(', ')} — none of that works there until it is updated${host.memberName ? `: ${host.memberName} opens the new version of the desktop app on that computer` : ': update the program on that machine'}.`,
      hostId: host.id,
      for: [FOR_OWNERS],
    });
  }

  disconnected(hostId: string): void {
    const host = this.core.hosts.get(hostId);
    if (!host) return;
    if (host.status !== 'revoked') host.status = 'offline';
    host.lastSeenAt = nowIso();
    this.core.put('host', host);
    const sessions = this.core.sessions.filter((s) => s.hostId === hostId && (s.status === 'running' || s.status === 'starting'));
    for (const s of sessions) this.eng.sessions.hostWentOffline(s);
    this.eng.sessions.forgetLostLaunches(hostId);
    this.core.company.hostDisconnects++;
    this.core.saveCompany();
    this.core.event({ type: 'worker.disconnected', source: 'server', summary: `Host "${host.name}" disconnected`, hostId, data: { sessions: sessions.length } });
    // A member's own computer goes when they do: that is not a fault to report. (A server they shared is the office's to miss.)
    // Nor is a machine that is back within a minute — the office restarting, a deploy, a connection that dropped and came
    // back: that raised 86 alarms in one week of the live office. One that stays away is.
    if (sessions.length && host.status !== 'revoked' && !host.memberId) {
      clearTimeout(this.offlineAlarms.get(hostId));
      const t = setTimeout(() => {
        this.offlineAlarms.delete(hostId);
        if (this.core.hosts.get(hostId)?.status !== 'offline') return;
        this.eng.comms.notify({
          kind: 'host_disconnected',
          severity: 'critical',
          title: `Host "${host.name}" is offline`,
          body: `It has been away for more than ${Math.round(this.core.timings.hostOfflineGraceMs / 1000)} seconds. ${sessions.length} session${sessions.length === 1 ? '' : 's'} on it cannot be observed right now. They keep running in tmux and will reappear when the host reconnects.`,
          hostId,
        });
      }, this.core.timings.hostOfflineGraceMs);
      t.unref?.();
      this.offlineAlarms.set(hostId, t);
    }
  }
  /** The alarm waiting for each machine that just dropped off (`disconnected`). */
  private readonly offlineAlarms = new Map<string, ReturnType<typeof setTimeout>>();

  resources(hostId: string, r: HostResources): void {
    const host = this.core.hosts.get(hostId);
    if (!host) return;
    host.resources = r;
    host.lastSeenAt = r.ts;
    this.checkPressure(host, r);
    const last = this.lastResourcePersist.get(hostId) ?? 0;
    if (Date.now() - last > 60_000) {
      this.lastResourcePersist.set(hostId, Date.now());
      this.core.put('host', host);
    } else this.core.broadcast('host', host);
  }

  private pressure = new Map<string, { since: number; what: string; warned: boolean }>();

  /** Why this host should not be given more work right now (it has been out of memory or CPU for a while), or null. */
  exhausted(hostId: string | null | undefined): string | null {
    const p = hostId ? this.pressure.get(hostId) : undefined;
    return p?.warned ? p.what : null;
  }

  /**
   * A host that stays above 95% memory or CPU for half a minute is exhausted: the owner is warned,
   * and no new work is started there until it recovers. What is already running is left alone.
   */
  private checkPressure(host: Host, r: HostResources): void {
    const mem = r.memUsedBytes != null && r.memTotalBytes ? r.memUsedBytes / r.memTotalBytes : null;
    const what = mem != null && mem >= 0.95 ? `memory is ${Math.round(mem * 100)}% used` : r.cpuPercent != null && r.cpuPercent >= 95 ? `CPU is at ${Math.round(r.cpuPercent)}%` : null;
    const p = this.pressure.get(host.id);
    if (!what) {
      if (p?.warned) {
        this.core.event({ type: 'host.resource_warning', source: 'host', summary: `Host "${host.name}" has recovered`, hostId: host.id, data: { recovered: true } });
        this.eng.comms.resolveNotifications((n) => n.kind === 'host_resources' && n.hostId === host.id);
        this.pressure.delete(host.id);
        this.eng.tasks.schedule(); // work that was held back can start now
        return;
      }
      this.pressure.delete(host.id);
      return;
    }
    if (!p) return void this.pressure.set(host.id, { since: Date.now(), what, warned: false });
    p.what = what;
    if (p.warned || Date.now() - p.since < resourcePressureMs()) return;
    p.warned = true;
    this.core.event({ type: 'host.resource_warning', source: 'host', summary: `Host "${host.name}" is running out of resources: ${what}`, hostId: host.id, data: { memUsed: mem, cpuPercent: r.cpuPercent, loadAvg1: r.loadAvg1, sessions: r.sessionCount } });
    // The Inbox only when it holds something of the office back: sessions there, or work waiting to start there (a
    // person's own computer, busy with their own things, put 14 lines a week in their Inbox with no employee on it).
    const waiting = !!this.core.tasks.find((t) => t.status === 'READY' && this.core.employees.get(t.assigneeId)?.hostId === host.id);
    if (!r.sessionCount && !waiting) return;
    const running = r.sessionCount ? ` the ${r.sessionCount} session${r.sessionCount === 1 ? ' already running there is' : 's already running there are'} left alone.` : '';
    this.eng.comms.notify({ kind: 'host_resources', severity: 'warning', title: `Host "${host.name}" is running out of resources`, body: `Its ${what}. No new work will be started on it until it recovers;${running || ' work waiting for it waits until then.'}`, hostId: host.id });
  }

  /**
   * A member's own computer enrolled again takes over what stayed on its revoked self (the live office, 2026-12-17: a
   * member made a visitor and an owner again five seconds later had their computer revoked; the app enrolled it again
   * as a new machine, and their twenty employees stayed on the revoked one — no room, standing at the entrance). The
   * same member's computer with the same hostname is the same computer: its employees and the sessions still running
   * there move to the new one. Looked at when it enrolls and whenever it connects (so one enrolled before this existed
   * is put right too). Never a shared machine, another member's, or a computer of theirs with another name.
   */
  takeOver(host: Host): void {
    if (!host.memberId || host.ownerId || host.status === 'revoked') return;
    const hostname = host.info?.hostname;
    if (!hostname) return;
    const olds = this.core.hosts.filter((h) => h.id !== host.id && h.status === 'revoked' && h.memberId === host.memberId && !h.ownerId && h.info?.hostname === hostname);
    for (const old of olds) {
      const employees = this.core.employees.filter((e) => e.hostId === old.id && !e.archived);
      const sessions = this.core.sessions.filter((x) => x.hostId === old.id && x.status !== 'exited');
      // Its ended sessions go with it too, quietly: the same computer still reports them when it connects, and each was
      // refused as another machine's (seen live: 21 refused at every reconnect).
      for (const x of this.core.sessions.filter((y) => y.hostId === old.id && y.status === 'exited')) this.core.put('session', { ...x, hostId: host.id });
      if (!employees.length && !sessions.length) continue;
      for (const e of employees) this.core.put('employee', { ...e, hostId: host.id });
      for (const x of sessions) this.core.put('session', { ...x, hostId: host.id });
      const n = `${employees.length} employee${employees.length === 1 ? '' : 's'}`;
      this.core.audit('system', 'host.taken_over', host.id, { from: old.id, name: host.name, employees: employees.length, sessions: sessions.length });
      this.core.event({ type: 'host.taken_over', source: 'server', summary: `${host.name} was enrolled again and took back its ${n} from the revoked machine`, hostId: host.id, data: { from: old.id, employees: employees.length, sessions: sessions.length } });
    }
  }

  revoke(hostId: string, actor = 'owner'): void {
    const host = this.core.hosts.require(hostId);
    this.core.store.revokeCredentialsFor('host', hostId);
    // What its sessions were given to call the office's tools with ends too: those tokens lie in files on that
    // machine, and would otherwise open the office's tools (the vault among them) for as long as nobody restarts them.
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId)) this.core.store.revokeCredentialsFor('mcp', s.id);
    host.status = 'revoked';
    host.revokedAt = nowIso();
    this.core.put('host', host);
    this.core.audit(actor, 'host.revoked', hostId, { name: host.name });
    this.core.event({ type: 'host.revoked', source: 'owner', summary: `Host "${host.name}" was revoked`, hostId, data: {} });
    this.core.agents.disconnect(hostId, 'this host has been revoked');
  }

  rename(hostId: string, name: string): Host {
    const host = this.core.hosts.require(hostId);
    host.name = this.uniqueName(name);
    return this.core.put('host', host);
  }

  remove(hostId: string): void {
    const host = this.core.hosts.require(hostId);
    if (host.status === 'online') throw new EngineError('revoke the host before removing it');
    if (this.core.employees.find((e) => e.hostId === hostId && !e.archived)) throw new EngineError('employees are still assigned to this host');
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId)) this.core.remove('session', s.id);
    this.core.remove('host', hostId);
  }
}

// ─────────────────────────── Employees ───────────────────────────

/** A model as the owner chose it: an alias or a full model name — never something that could be read as another option of the CLI. */
function cleanModel(model: string | null | undefined): string | null {
  const m = modelIdOf(String(model ?? ''));
  if (!m) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:\[\]@/-]{0,99}$/.test(m)) throw new EngineError('a model is an alias such as "opus" or a model\'s full name');
  return m;
}

/**
 * An effort as chosen. Claude's are the five `claude --effort` takes; a ChatGPT (Codex) employee's is whatever its
 * model takes on that machine (Codex lists them: `CodexModel.efforts` — low … max, ultra, persistent…), so only its
 * shape is checked here: one word, which goes to Codex as a quoted TOML value.
 */
function cleanEffort(effort: string | null | undefined, codex = false): Employee['effort'] {
  const v = String(effort ?? '').trim().toLowerCase();
  if (!v) return null;
  if (codex) {
    if (!/^[a-z][a-z0-9_-]{0,23}$/.test(v)) throw new EngineError('an effort is one word, as the model lists it (low, medium, high…)');
    return v;
  }
  if (!EFFORT_CHOICES.some((c) => c.value === v)) throw new EngineError(`effort is one of: ${EFFORT_CHOICES.map((c) => c.value).join(', ')}`);
  return v as EffortLevel;
}

/** The most characters (for lists: entries) an employee's fields may have. */
const EMPLOYEE_SIZES: Record<string, number> = { name: 80, title: 160, department: 80, roleKey: 80, specialization: 4000, instructions: 50_000, model: 120, effort: 40, workingDir: 1024, claudeConfigDir: 1024, codexHome: 100, skills: 100, allowedTools: 200, disallowedTools: 200, alsoProjectIds: 100 };

export interface EmployeeInput {
  name: string;
  claudeConfigDir?: string | null;
  /** Never moved to another Claude account by the office itself (`Employee.accountPinned`). */
  accountPinned?: boolean;
  codexHome?: string | null;
  /** `Employee.codexShell` (an owner's switch). */
  codexShell?: boolean;
  alsoProjectIds?: string[];
  roleKey?: string | null;
  title?: string;
  department?: string;
  specialization?: string;
  skills?: string[];
  appearance?: Partial<Appearance>;
  style?: Employee['style'];
  /** Alive v2's style, as an owner set it; null: the employee's own again. */
  personality?: Employee['personality'] | null;
  hostId?: string | null;
  model?: string | null;
  effort?: string | null;
  projectId?: string | null;
  workingDir?: string | null;
  instructions?: string;
  allowedTools?: string[];
  disallowedTools?: string[];
  autonomy?: Employee['autonomy'];
  executionMode?: Employee['executionMode'];
  schedule?: Employee['schedule'];
  deskId?: string | null;
  selfDriven?: boolean;
  /** A team lead only: `office` to direct the shared employees too. */
  leadScope?: Employee['leadScope'];
}

export class EmployeeRegistry {
  private eng: Engine;

  constructor(eng: Engine) {
    this.eng = eng;
  }

  private get core() {
    return this.eng.core;
  }

  /**
   * Is this seat in the room of the member whose machine `hostId` is? A room is a member's, not a machine's: whoever
   * works on that member's computer or on a server they keep to themselves sits in the one room, so a seat named
   * after any of those machines will do.
   */
  private sameRoom(seatHostId: string | null | undefined, hostId: string | null | undefined): boolean {
    const member = this.eng.hosts.memberOfHost(hostId);
    return !!member && !!seatHostId && this.eng.hosts.memberOfHost(seatHostId) === member;
  }

  /** Why that desk cannot be this employee's on that machine (a seat of that member's room, or a desk of the office), or null. */
  deskProblem(deskId: string, hostId: string, employeeId: string): string | null {
    const personal = !!this.eng.hosts.memberOfHost(hostId);
    const seat = memberSeatOf(deskId);
    if (personal ? !this.sameRoom(seat?.hostId, hostId) : !this.core.layout.desks.find((d) => d.id === deskId && d.kind !== 'executive')) return personal ? "that seat is not in that member's room" : 'that is not a desk of the office';
    const who = this.core.employees.find((x) => x.id !== employeeId && !x.archived && x.deskId === deskId);
    return who ? `${who.name} sits at that desk` : null;
  }

  /**
   * A desk for an employee on that machine, so that nobody arrives without one: the first free seat of the member's
   * room (named after the machine the room already goes by), or a free desk of the office near their project.
   */
  deskOn(hostId: string, employeeId: string, projectId: string | null): string | null {
    if (!this.eng.hosts.memberOfHost(hostId)) return this.deskFor(projectId, employeeId);
    const seats = this.core.employees.filter((x) => x.id !== employeeId && !x.archived).map((x) => memberSeatOf(x.deskId)).filter((s): s is { hostId: string; n: number } => !!s && this.sameRoom(s.hostId, hostId));
    const anchor = seats[0]?.hostId ?? hostId;
    const taken = new Set(seats.map((s) => s.n));
    for (let n = 1; n <= MEMBER_ROOM_LIMITS.desks; n++) if (!taken.has(n)) return memberSeatId(anchor, n);
    return null;
  }

  freeDesk(preferZone?: string): string | null {
    const taken = new Set(this.core.employees.filter((e) => !e.archived && !!e.deskId).map((e) => e.deskId));
    const desks = this.core.layout.desks.filter((d) => !taken.has(d.id));
    return (preferZone ? desks.find((d) => d.zone === preferZone) : undefined)?.id ?? desks[0]?.id ?? null;
  }

  /**
   * A desk for someone on a project: next to their project colleagues if there is room, otherwise
   * in a part of the floor nobody else has claimed, so each project gathers in its own area.
   */
  deskFor(projectId: string | null | undefined, exceptEmployeeId?: string): string | null {
    if (!projectId) return this.freeDesk();
    const seated = this.core.employees.filter((e) => !e.archived && !!e.deskId && e.id !== exceptEmployeeId);
    const taken = new Set(seated.map((e) => e.deskId));
    const byId = new Map(this.core.layout.desks.map((d) => [d.id, d]));
    const free = this.core.layout.desks.filter((d) => !taken.has(d.id) && d.kind !== 'executive');
    if (!free.length) return null;
    const colleagues = seated.filter((e) => e.projectId === projectId).map((e) => byId.get(e.deskId!)).filter((d): d is NonNullable<typeof d> => !!d);
    // How many people of other projects already sit in each pod.
    const strangers = new Map<string, number>();
    for (const e of seated) {
      const d = byId.get(e.deskId!);
      if (d && e.projectId !== projectId) strangers.set(podOf(d.id), (strangers.get(podOf(d.id)) ?? 0) + 1);
    }
    const cx = colleagues.length ? colleagues.reduce((n, d) => n + d.x, 0) / colleagues.length : 0;
    const cz = colleagues.length ? colleagues.reduce((n, d) => n + d.z, 0) / colleagues.length : 0;
    // With colleagues: as close to them as possible, and rather not in another project's pod.
    // Without: the pod with the fewest other people (an empty one first), in layout order.
    const cost = (d: { id: string; x: number; z: number }): number => (colleagues.length ? Math.hypot(d.x - cx, d.z - cz) : 0) + (strangers.get(podOf(d.id)) ?? 0) * 4;
    return free.map((d, i) => ({ d, c: cost(d), i })).sort((a, b) => a.c - b.c || a.i - b.i)[0]!.d.id;
  }

  /**
   * An employee's home project (where their folder is) is on their own side: a personal employee's on that same
   * computer, a shared employee's not on someone's computer. Projects they are lent to (`alsoProjectIds`) may be anywhere
   * but a closed room: the office is one place (the owner, 2026-12-15), and work elsewhere is done in their own folder.
   */
  private assertSameComputer(hostId: string | null, projectIds: Array<string | null | undefined>): void {
    const mine = this.eng.hosts.memberOfHost(hostId);
    for (const pid of projectIds) {
      const p = pid ? this.core.projects.get(pid) : undefined;
      if (!p) continue;
      const theirs = this.eng.hosts.memberOfHost(p.hostId);
      if ((mine || theirs) && p.hostId !== hostId) throw new EngineError(mine ? `"${p.name}" is not on this computer. An employee on a member's own computer works on projects on that computer.` : `"${p.name}" is on a member's own computer; only employees on that computer can work on it.`);
    }
  }

  /**
   * A team lead is a member's: it sits on that member's own computer (or a server they keep to themselves), and a
   * member has one. Throws when making `self` (or a new employee) a lead would break that.
   */
  private assertCanBeLead(hostId: string | null | undefined, selfId: string | null): void {
    const member = this.eng.hosts.memberOfHost(hostId);
    if (!member) throw new EngineError("a team lead works for one member and sits on that member's own computer or server, not on a shared machine of the office.");
    const other = this.eng.lead.leadOf(member, selfId);
    if (other) throw new EngineError(`${this.core.hosts.get(hostId ?? '')?.memberName ?? 'this member'} already has a team lead (${other.name}). A member has one.`);
  }

  /**
   * A member takes a shared employee among their own, or gives them back (`member` null). It changes where the employee
   * is listed and whose team lead may direct them — not who may see or use them. One member at a time: somebody
   * else's is taken over only by an owner (`force`).
   */
  keep(id: string, member: { id: string; name: string } | null, actor = 'owner', force = false): Employee {
    const e = this.core.employees.require(id);
    if (e.archived) throw new EngineError(`${e.name} no longer works here`);
    if (directsOthers(e.roleKey)) throw new EngineError(`${e.name} is a member's team lead, not somebody to take among one's own.`);
    if (this.eng.hosts.memberOfHost(e.hostId)) throw new EngineError(`${e.name} is on a member's own computer: they are that member's already.`);
    const now = e.keptBy ?? null;
    if (member && now && now.id !== member.id && !force) throw new EngineError(`${e.name} is looked after by ${now.name}. They give them back first, or an owner of the office moves them.`);
    if ((now?.id ?? null) === (member?.id ?? null)) return e;
    if (member) e.keptBy = { id: member.id, name: member.name };
    else delete e.keptBy;
    this.core.put('employee', e);
    this.core.audit(actor, member ? 'employee.kept' : 'employee.given_back', id, { name: e.name, by: member?.name ?? now?.name ?? null });
    this.core.event({ type: 'employee.updated', source: 'owner', summary: member ? `${member.name} looks after ${e.name} now` : `${e.name} is nobody's in particular again`, employeeId: id, data: { fields: ['keptBy'], quiet: true } });
    return e;
  }

  /**
   * Offices from before the foreman was removed (2026-11-27): whoever still has that role is archived, their session
   * stopped the office's normal way first (`stop`). Their records stay. One whose machine is not there to stop it is
   * archived when it is (`HostRegistry.connected` calls this again as its machine reports in).
   */
  async retireForemen(): Promise<void> {
    for (const e of this.core.employees.filter((x) => !x.archived && x.roleKey === 'foreman')) {
      try {
        // A session on a machine that is away still runs there: it is stopped when the machine is back.
        if (this.core.sessions.find((x) => x.employeeId === e.id && x.status === 'host_offline')) continue;
        const running = this.core.runningSessionOf(e.id);
        if (running) {
          if (!this.core.agents.isOnline(running.hostId)) continue;
          await this.eng.sessions.stop(e.id, { actor: 'office', reason: 'the foreman was removed from the office' });
        }
        this.update(e.id, { archived: true }, 'office');
      } catch {
        // Tried again the next time the office starts or a machine reports in.
      }
    }
  }

  create(input: EmployeeInput, actor = 'owner', by: { hiredBy?: string | null } = {}): Employee {
    within(input as unknown as Record<string, unknown>, EMPLOYEE_SIZES);
    const name = input.name?.trim();
    if (!name) throw new EngineError('an employee needs a name');
    if (this.core.employees.find((e) => !e.archived && e.name.toLowerCase() === name.toLowerCase())) throw new EngineError(`an employee named "${name}" already exists`);
    const role = input.roleKey ? (roleByKey(input.roleKey) ?? matchRole(input.roleKey)) : undefined;
    if (input.autonomy != null && !isAutonomyLevel(input.autonomy)) throw new EngineError(notALevel(input.autonomy));
    if (input.hostId && !this.core.hosts.get(input.hostId)) throw new EngineError('unknown host');
    if (input.projectId && !this.core.projects.get(input.projectId)) throw new EngineError('unknown project');
    // On a member's own computer: they sit in that member's room (at a seat of their choice there, or the next free
    // one), never at a desk of the shared office.
    const personal = !!this.eng.hosts.memberOfHost(input.hostId);
    const lead = role?.key === LEAD_ROLE;
    if (lead) this.assertCanBeLead(input.hostId, null);
    if (lead && input.autonomy === 'unrestricted') throw new EngineError('a team lead hands work on and hires; it does not run without permission checks');
    const seat = memberSeatOf(input.deskId);
    if (input.deskId && !personal && !this.core.layout.desks.find((d) => d.id === input.deskId)) throw new EngineError('unknown desk');
    if (input.deskId && personal && !this.sameRoom(seat?.hostId, input.hostId)) throw new EngineError('that seat is not in this member\'s room');
    if (input.deskId && this.core.employees.find((e) => !e.archived && e.deskId === input.deskId)) throw new EngineError('that desk is taken');
    this.assertSameComputer(input.hostId ?? null, [input.projectId]);
    if (input.executionMode === 'codex_managed' && input.selfDriven) {
      throw new EngineError('Codex is available for managed employees and team leads');
    }
    const employee: Employee = {
      id: newId(),
      name,
      title: input.title?.trim() || role?.title || 'Engineer',
      department: input.department?.trim() || role?.department || 'Engineering',
      roleKey: role?.key ?? 'custom',
      specialization: input.specialization ?? role?.specialization ?? '',
      skills: input.skills ?? role?.skills ?? [],
      appearance: { ...defaultAppearance(name, role?.color), ...(input.appearance ?? {}) },
      style: input.style ?? 'concise',
      hostId: input.hostId ?? this.core.hosts.find((h) => h.local && h.status !== 'revoked')?.id ?? null,
      // A lead reads and hands on: unless something else is asked for, the lightest model, working lightly.
      // (Claude's lightest model is no ChatGPT model: a ChatGPT lead starts on Codex's own default.)
      model: cleanModel(input.model) ?? (lead && input.executionMode !== 'codex_managed' ? LEAD_MODEL : null),
      effort: cleanEffort(input.effort, input.executionMode === 'codex_managed') ?? (lead && input.executionMode !== 'codex_managed' ? LEAD_EFFORT : null),
      projectId: input.projectId ?? null,
      workingDir: input.workingDir ?? null,
      instructions: input.instructions ?? '',
      allowedTools: input.allowedTools ?? [],
      disallowedTools: input.disallowedTools ?? role?.disallowedTools ?? [],
      autonomy: input.autonomy ?? 'standard',
      executionMode: input.executionMode ?? 'interactive_cli',
      schedule: input.schedule ?? { available: true },
      alsoProjectIds: [...new Set((input.alsoProjectIds ?? []).map(String))].filter((p) => p !== input.projectId && !!this.core.projects.get(p)),
      deskId: personal ? (seat ? input.deskId! : null) : (input.deskId ?? this.deskFor(input.projectId)),
      xp: 0,
      level: 1,
      badges: [],
      stats: { tasksCompleted: 0, testsPassed: 0, bugsFixed: 0, reviewsCompleted: 0, assists: 0, deliverablesAccepted: 0 },
      createdAt: nowIso(),
      archived: false,
      ...(by.hiredBy ? { hiredBy: by.hiredBy } : {}),
      ...(lead ? { leadScope: input.leadScope === 'office' ? ('office' as const) : ('own' as const) } : {}),
      ...(input.selfDriven ? { selfDriven: true } : {}),
      // Which Claude account of their machine they run on, when the hire names one (else the machine's default login).
      ...(accountDirOf(input.claudeConfigDir) ? { claudeConfigDir: accountDirOf(input.claudeConfigDir) } : {}),
      // Which ChatGPT account, for a ChatGPT employee, when the hire names one (else the machine's own Codex login).
      ...(codexDirOf(input.codexHome) && (this.core.hosts.get(input.hostId ?? '')?.codexAccounts ?? []).includes(codexDirOf(input.codexHome)!) ? { codexHome: codexDirOf(input.codexHome) } : {}),
    };
    this.core.put('employee', employee);
    this.core.audit(actor, 'employee.created', employee.id, { name, role: employee.roleKey });
    this.core.event({ type: 'employee.created', source: actor.startsWith('owner') ? 'owner' : 'server', summary: `${name} joined as ${employee.title}`, employeeId: employee.id, projectId: employee.projectId, data: { role: employee.roleKey } });
    return employee;
  }

  update(id: string, patch: Partial<EmployeeInput> & { archived?: boolean }, actor = 'owner'): Employee {
    within(patch as unknown as Record<string, unknown>, EMPLOYEE_SIZES);
    // Worked out on a copy and stored at the end: a change that is refused half-way leaves the employee as they were.
    const e = structuredClone(this.core.employees.require(id));
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new EngineError('name cannot be empty');
      if (this.core.employees.find((x) => x.id !== id && !x.archived && x.name.toLowerCase() === name.toLowerCase())) throw new EngineError(`an employee named "${name}" already exists`);
      e.name = name;
    }
    if (patch.roleKey !== undefined && patch.roleKey) {
      const role = roleByKey(patch.roleKey);
      e.roleKey = role?.key ?? 'custom';
      if (role && patch.title === undefined) e.title = role.title;
      if (role && patch.department === undefined) e.department = role.department;
      if (role && patch.skills === undefined) e.skills = role.skills;
      if (role && patch.specialization === undefined) e.specialization = role.specialization;
    }
    if (patch.deskId !== undefined && patch.deskId !== e.deskId) {
      // A desk of the shared office, or — for someone on a member's own computer — a seat in that member's room.
      const seat = memberSeatOf(patch.deskId);
      const mine = !!this.eng.hosts.memberOfHost(e.hostId);
      if (patch.deskId && (mine ? !this.sameRoom(seat?.hostId, e.hostId) : !this.core.layout.desks.find((d) => d.id === patch.deskId))) throw new EngineError(mine ? 'that seat is not in this member\'s room' : 'unknown desk');
      const occupant = patch.deskId ? this.core.employees.find((x) => x.id !== id && !x.archived && x.deskId === patch.deskId) : undefined;
      if (occupant) {
        // Changing workstation with someone sitting there: they swap desks.
        occupant.deskId = e.deskId;
        this.core.put('employee', occupant);
      }
      e.deskId = patch.deskId ?? null;
    }
    if (patch.hostId !== undefined && patch.hostId !== e.hostId) {
      if (patch.hostId && !this.core.hosts.get(patch.hostId)) throw new EngineError('unknown host');
      if (this.core.runningSessionOf(id)) throw new EngineError('stop the running session before moving this employee to another machine');
      e.hostId = patch.hostId;
    }
    if (patch.projectId !== undefined) {
      if (patch.projectId && !this.core.projects.get(patch.projectId)) throw new EngineError('unknown project');
      const moved = patch.projectId !== e.projectId;
      e.projectId = patch.projectId;
      // Moved to another project by the owner: sit with the new colleagues, unless a desk was chosen by hand.
      if (moved && patch.projectId && patch.deskId === undefined && e.deskId) {
        const pods = new Set(this.core.employees.filter((x) => !x.archived && x.id !== id && x.projectId === patch.projectId && !!x.deskId).map((x) => podOf(x.deskId!)));
        const taken = new Set(this.core.employees.filter((x) => !x.archived && !!x.deskId).map((x) => x.deskId));
        const seat = pods.has(podOf(e.deskId)) ? undefined : this.core.layout.desks.find((d) => pods.has(podOf(d.id)) && !taken.has(d.id) && d.kind !== 'executive');
        if (seat) e.deskId = seat.id;
      }
    }
    if (patch.model !== undefined) patch = { ...patch, model: cleanModel(patch.model) };
    const nowCodex = (patch.executionMode ?? e.executionMode) === 'codex_managed';
    if (patch.effort !== undefined) e.effort = cleanEffort(patch.effort, nowCodex);
    // Claude's models and efforts mean nothing to ChatGPT and the other way round: switched between them, they start on
    // the other's defaults, unless the same change chose some.
    if (patch.executionMode !== undefined && (patch.executionMode === 'codex_managed') !== (e.executionMode === 'codex_managed')) {
      if (patch.model === undefined) patch = { ...patch, model: null };
      if (patch.effort === undefined) e.effort = null;
    }
    if (patch.autonomy !== undefined && !isAutonomyLevel(patch.autonomy)) throw new EngineError(notALevel(patch.autonomy));
    if ((patch.executionMode ?? e.executionMode) === 'codex_managed' && ((patch.selfDriven ?? e.selfDriven) || this.eng.rent.rentalOf(e.id))) {
      throw new EngineError('Codex requires a managed, non-rented employee or team lead');
    }
    for (const key of ['title', 'department', 'specialization', 'skills', 'style', 'model', 'workingDir', 'instructions', 'allowedTools', 'disallowedTools', 'autonomy', 'executionMode', 'schedule'] as const) {
      if (patch[key] !== undefined) (e as any)[key] = patch[key];
    }
    if (patch.claudeConfigDir !== undefined) {
      const dir = accountDirOf(patch.claudeConfigDir) ?? '';
      const other = (dir || null) !== (e.claudeConfigDir ?? null);
      e.claudeConfigDir = dir || null;
      // Put on an account by hand: where the office had moved them from no longer matters.
      if (other) delete e.accountHome;
      // A folder the office may not have asked about yet: asked now, so that the account has its name at once.
      if (other && dir && e.hostId) void this.eng.sessions.learnAccounts(e.hostId, [dir]).catch(() => undefined);
    }
    if (patch.accountPinned !== undefined) {
      if (patch.accountPinned === true) e.accountPinned = true;
      else delete e.accountPinned;
    }
    if (patch.codexHome !== undefined) e.codexHome = codexDirOf(patch.codexHome);
    if (patch.codexShell !== undefined) {
      if (patch.codexShell === true) e.codexShell = true;
      else delete e.codexShell;
    }
    // A ChatGPT account is a folder of one machine: on another machine without it, they are on that machine's own login.
    if (e.codexHome && !(this.core.hosts.get(e.hostId ?? '')?.codexAccounts ?? []).includes(e.codexHome)) e.codexHome = null;
    if (patch.alsoProjectIds !== undefined) {
      const ids = [...new Set((Array.isArray(patch.alsoProjectIds) ? patch.alsoProjectIds : []).map(String))].filter((p) => p !== e.projectId);
      for (const p of ids) if (!this.core.projects.get(p)) throw new EngineError('unknown project in the additional assignments');
      for (const p of ids) if (!e.alsoProjectIds?.includes(p) && !this.eng.tasks.canSee(e, { projectId: p })) throw new EngineError(`"${this.core.projects.get(p)!.name}" is in a room its member has closed.`);
      e.alsoProjectIds = ids;
    } else if (e.alsoProjectIds?.includes(e.projectId ?? '')) e.alsoProjectIds = e.alsoProjectIds.filter((p) => p !== e.projectId);
    // Permission rules are typed by the owner: keep only short, single-line strings.
    const rules = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter((x) => x && x.length <= 200 && !/[\r\n]/.test(x)))].slice(0, 100) : []);
    if (patch.allowedTools !== undefined) e.allowedTools = rules(patch.allowedTools);
    if (patch.disallowedTools !== undefined) e.disallowedTools = rules(patch.disallowedTools);
    if (patch.appearance) e.appearance = { ...e.appearance, ...patch.appearance };
    if (patch.personality !== undefined) {
      const p = cleanPersonality(patch.personality);
      if (Object.keys(p).length) e.personality = p;
      else delete e.personality;
    }
    if (patch.archived !== undefined) {
      if (patch.archived && this.core.runningSessionOf(id)) throw new EngineError('stop the running session before archiving this employee');
      e.archived = patch.archived;
      if (e.archived) e.deskId = null;
      else if (!e.deskId) e.deskId = this.freeDesk();
    }
    // A lead: its member's, one for each, never Unrestricted; whose employees it directs is the member's to say.
    if (e.roleKey === LEAD_ROLE && !e.archived) {
      const was = this.core.employees.require(id);
      if (was.roleKey !== LEAD_ROLE || patch.hostId !== undefined || (patch.archived === false && was.archived)) this.assertCanBeLead(e.hostId, id);
      if (e.autonomy === 'unrestricted') throw new EngineError('a team lead hands work on and hires; it does not run without permission checks');
      if (patch.leadScope !== undefined || !e.leadScope) e.leadScope = (patch.leadScope ?? e.leadScope) === 'office' ? 'office' : 'own';
    } else if (e.leadScope) delete e.leadScope;
    this.assertSameComputer(e.hostId, [e.projectId]);
    if (this.eng.hosts.memberOfHost(e.hostId) && !this.sameRoom(memberSeatOf(e.deskId)?.hostId, e.hostId)) e.deskId = null;
    else if (!this.eng.hosts.memberOfHost(e.hostId) && memberSeatOf(e.deskId)) e.deskId = this.freeDesk();
    // What a running session was started with and cannot change while it runs: how far it is trusted, which Claude
    // account it uses, which model and effort. A change of any of them starts the session again — at once if it is
    // idle, at the end of its turn if not — so that nobody goes on working "on the old one".
    const was = this.core.employees.require(id);
    const LEVEL: Record<string, string> = { standard: 'Standard', auto: 'Auto', unrestricted: 'Unrestricted' };
    const changed = [
      was.executionMode !== e.executionMode && (e.executionMode === 'codex_managed' || was.executionMode === 'codex_managed') ? 'your runtime was changed' : '',
      e.executionMode !== 'codex_managed' && was.autonomy !== e.autonomy ? `your level is now ${LEVEL[e.autonomy] ?? e.autonomy}` : '',
      e.executionMode !== 'codex_managed' && (was.claudeConfigDir ?? null) !== (e.claudeConfigDir ?? null) ? 'you were put on another Claude account' : '',
      e.executionMode === 'codex_managed' && (was.codexHome ?? null) !== (e.codexHome ?? null) ? 'you were put on another ChatGPT account' : '',
      e.executionMode === 'codex_managed' && !!was.codexShell !== !!e.codexShell ? (e.codexShell ? 'you were given a terminal (run_command)' : 'your terminal was taken away') : '',
      was.executionMode === e.executionMode && ((was.model ?? null) !== (e.model ?? null) || (was.effort ?? null) !== (e.effort ?? null)) ? 'your model or effort was changed' : '',
    ].filter(Boolean);
    this.core.put('employee', e);
    if (changed.length && !e.archived) this.eng.sessions.restartForChange(id, changed.join(', and '));
    // What an employee may do without asking is on the record in full, not just as a field name.
    this.core.audit(actor, 'employee.updated', id, { fields: Object.keys(patch), ...(patch.allowedTools !== undefined ? { allowedTools: e.allowedTools } : {}), ...(patch.disallowedTools !== undefined ? { disallowedTools: e.disallowedTools } : {}) });
    this.core.event({ type: 'employee.updated', source: 'owner', summary: `${e.name}'s profile was updated`, employeeId: id, data: { fields: Object.keys(patch), quiet: true } });
    return e;
  }

  /** Find by name, or create with the given role (used when attaching sessions from the CLI). */
  findOrCreate(name: string, roleRef: string | null | undefined, hostId: string): { employee: Employee; created: boolean } {
    const existing = this.core.employeeByName(name);
    if (existing) return { employee: existing, created: false };
    const role = roleRef ? (roleByKey(roleRef) ?? matchRole(roleRef)) : undefined;
    if (roleRef && !role) throw new EngineError(`unknown role "${roleRef}". Known roles: ${ROLE_CATALOGUE.map((r) => r.key).join(', ')}`);
    return { employee: this.create({ name, roleKey: role?.key ?? null, hostId }, 'system'), created: true };
  }
}

// ─────────────────────────── Sessions ────────────────────────────

/**
 * Has Claude Code given a sign of life since this session was last started? The prompts it shows before it starts
 * working (trust this folder, the bypass warning) come before any; a session that continues an earlier conversation
 * still carries the time of its last sign from the run before, which must not be mistaken for one.
 */
/**
 * Is this screen one of Claude Code's own questions at the start of a session? Before anything has been heard from
 * the session it may be (it used to be that no hook fires before them; a newer Claude Code may run one first).
 * Afterwards only when Claude Code's input box is not on the screen and a list of answers is — a session that is at
 * work shows the box, and words of such a question in its conversation are not the question.
 */
function atStartDialog(s: AgentSession, screen: TerminalScreen): boolean {
  if (!heardFromSinceStart(s)) return true;
  // Later: the box is not there, and a list of answers with "Yes" among them is — the shape of the question itself.
  return !inputBox(screen.lines) && !!trustPromptKeys(screen.lines);
}

function heardFromSinceStart(s: AgentSession): boolean {
  if (!s.lastEventAt) return false;
  return !s.startedAt || Date.parse(s.lastEventAt) >= Date.parse(s.startedAt);
}

/** How long after losing sight of a session what it was doing is still taken as what it is doing. */
const RESUME_KNOWN_MS = 3 * 60_000;
/** States in which a session waits for something from outside and does nothing by itself. */
const BETWEEN_TURNS = new Set<string>(['idle', 'waiting_input', 'waiting_answer', 'blocked', 'task_complete', 'paused', 'waiting_command']);

/**
 * How large a session's terminal is when it starts. Wide (it was 120 by 34 until 2026-11-13): people watch these on
 * wide screens, and Claude Code's own layout — diffs, tables, long paths — has room. Somebody at the keyboard can
 * still fit it to their window.
 */
export const SESSION_COLS = 160;
export const SESSION_ROWS = 44;

/** Claude Code's warning at the first start in bypass mode (its wording, as in the installed program). */
const BYPASS_WARNING = /Bypass Permissions mode/i;
// (The project's CLAUDE.md, or `.claude/rules`, imports a file from outside the folder — seen on the live office,
// 2026-11-20, a project importing a shared AGENTS.md from the home folder: "Allow external CLAUDE.md file imports?".)
const EXTERNAL_IMPORTS = /Allow external CLAUDE\.md file imports/i;
/** The files the question names, as it lists them under "External imports:". */
const importsOf = (lines: string[]): string[] => {
  const out: string[] = [];
  let inList = false;
  for (const line of lines) {
    const t = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[│┃|]/g, ' ').trim();
    if (/^External imports:/i.test(t)) inList = true;
    else if (inList && /^[/~]/.test(t)) out.push(t.slice(0, 400));
    else if (inList && out.length) break;
  }
  return out.slice(0, 20);
};
// (A newer Claude Code asks it of a folder added to the session as well: "Adding a new directory: … Is this a directory
// you created or one you trust?" — seen with the folder of the files said to employees, 2026-11-17.)
const TRUST_PROMPT = /(do you trust the files in this folder|trust this folder|is this a (project|directory) you (created|trust)|accessing workspace)/i;
/** Which of the start's trust questions this is: one session can be asked about its folder and then about an added one. */
const trustKind = (text: string): string => /adding a new directory/i.test(text) ? `dir:${/adding a new directory:\s*(\S+)/i.exec(text)?.[1] ?? ''}` : 'folder';

/**
 * Agents since 2026-11-12 run a session's command from a file, so its length does not matter; an older one still gives
 * it to tmux whole. Only updating that agent helps, so the error says so and where.
 */
export function oldAgentSays(message: string, machine: string): string {
  return /command too long/i.test(message) ? `. The office's agent on ${machine} is too old for this and has to be updated: whoever brought the machine in does it in the desktop app (a server: Menu → My room → My servers → Update the agent; their own computer: update the app)` : '';
}

export class SessionRegistry {
  private eng: Engine;
  private trustAsked = new Set<string>();
  /** How often the office looked again at a question it could not read yet (`promptOnScreen`). */
  private trustLooks = new Map<string, number>();
  private bypassAsked = new Set<string>();

  /**
   * The first time a Claude account is used in bypass mode, Claude Code shows a warning and asks whoever is at the
   * keyboard to accept responsibility for what runs without checks ("Yes, I accept" / "No, exit"). Nobody is at the
   * keyboard: the owner is asked in the office, once — Claude Code remembers the answer for that account. It is the
   * owner's to accept — and since 2026-11-13 the owner has accepted it once for all (`acceptStartPrompts`): on the
   * office's own machines the office answers "Yes, I accept" for an Unrestricted employee itself. Asked as before
   * when that is switched off, on a member's own computer, or when the warning's options cannot be read.
   */
  private bypassWarningOnScreen(sessionId: string, screen: TerminalScreen): void {
    if (this.bypassAsked.has(sessionId)) return;
    const s = this.core.sessions.get(sessionId);
    if (!s || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli' || !atStartDialog(s, screen)) return;
    const text = screen.lines.join('\n').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    if (!BYPASS_WARNING.test(text) || !/Yes, I accept/.test(text)) return;
    this.bypassAsked.add(sessionId);
    const employee = this.core.employees.get(s.employeeId) ?? null;
    const host = this.core.hosts.get(s.hostId);
    // The owner's standing word (Settings → Employees, on unless switched off): for somebody an owner put on
    // Unrestricted, on one of the office's own machines, the office chooses "Yes, I accept" itself — on the record.
    // On a member's own computer the warning is about that member's machine and is never accepted for them.
    if (this.core.settings.acceptStartPrompts !== false && employee?.autonomy === 'unrestricted' && !this.eng.hosts.memberOfHost(s.hostId)) {
      const keys = trustPromptKeys(screen.lines);
      if (keys) {
        void this.core.agents
          .rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys } })
          .then(() => {
            this.checkAnswerTook(s.id, 'bypass_warning');
            if (this.startAnswers.has(`${s.id}|bypass_warning`)) return; // pressed again: said already
            this.core.audit('system', 'bypass.auto_accepted', s.id, { employee: employee.name, host: host?.name ?? s.hostId, account: employee.claudeConfigDir ?? 'default' });
            this.core.event({ type: 'session.started', source: 'server', summary: `${employee.name} is on Unrestricted: Claude Code's warning about running without permission checks was accepted for them on ${host?.name ?? 'that machine'}, as the owner asked (Settings → Employees)`, sessionId: s.id, employeeId: employee.id, hostId: s.hostId, data: { bypassWarning: 'auto' } });
          })
          .catch(() => this.bypassAsked.delete(sessionId));
        return;
      }
    }
    this.askBypass(s, employee);
  }

  private askBypass(s: AgentSession, employee: Employee | null): void {
    const host = this.core.hosts.get(s.hostId);
    this.setActivity(s, 'needs_approval', 'Claude Code asks you to accept running without permission checks');
    this.eng.comms.createQuestion({
      kind: 'trust_prompt',
      channel: 'terminal',
      employee,
      session: s,
      text: `Claude Code asks you to accept responsibility before ${employee?.name ?? 'this session'} can run without permission checks on ${host?.name ?? 'that machine'}.`,
      context: 'Claude Code\'s own warning, shown once per Claude account: "In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands. This mode should only be used in a sandboxed container/VM that has restricted internet access and can easily be restored if damaged. By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode."',
      why: `${employee?.name ?? 'The employee'} is set to Unrestricted. The session waits at this warning; "No" ends it (put the employee on Auto instead).`,
      tool: { name: 'bypass_warning', input: { hostId: s.hostId, account: employee?.claudeConfigDir ?? null } },
      options: [
        { label: 'Yes, I accept', description: 'Choose "Yes, I accept" on the warning', consequence: 'The session starts in bypass mode; Claude Code does not ask again for this account on this machine.' },
        { label: 'Decide in the terminal', description: 'Leave the warning for you to answer at the workstation' },
      ],
    });
  }
  /** Sessions whose screen shows a permission prompt nobody is asking about yet, and the timer that asks once it has stood a moment. */
  private promptTimers = new Map<string, NodeJS.Timeout>();

  /**
   * A permission prompt that stands in a session's terminal with nobody in the office asked about it — because the
   * wait for an answer ran out, or the office was restarted while it waited. The employee sits there until someone
   * answers, so the office asks again: an ordinary approval request, answered from the office with the keys the
   * prompt itself shows. `now`: ask at once (the office knows the hook has just given up); otherwise only after the
   * prompt has stood for a moment, so that a request still on its way through the hook is not asked twice.
   * Returns whether a request is (now) open for it.
   */
  promptOnScreen(sessionId: string, now = false, screen: TerminalScreen | undefined = this.core.gateway.screens.get(sessionId)): boolean {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli') return false;
    const open = this.core.questions.find((q) => q.sessionId === s.id && standsStill(q) && q.kind === 'permission');
    const prompt = screen ? permissionPrompt(screen.lines) : null;
    const clear = () => {
      const t = this.promptTimers.get(s.id);
      if (t) clearTimeout(t);
      this.promptTimers.delete(s.id);
    };
    if (!prompt) {
      clear();
      // Gone from the screen while the office was still asking: somebody answered it at the terminal.
      if (open?.channel === 'terminal') this.eng.comms.supersede(open.id, 'The prompt was answered in the terminal.');
      return false;
    }
    if (open) return true;
    if (!now) {
      if (!this.promptTimers.has(s.id)) {
        const t = setTimeout(() => {
          this.promptTimers.delete(s.id);
          this.promptOnScreen(s.id, true);
        }, this.core.timings.terminalPromptMs ?? 5000);
        t.unref?.();
        this.promptTimers.set(s.id, t);
      }
      return false;
    }
    clear();
    const employee = this.core.employees.get(s.employeeId) ?? null;
    this.setActivity(s, 'needs_approval', 'Waiting at a permission prompt in the terminal');
    this.eng.comms.createQuestion({
      kind: 'permission',
      channel: 'terminal',
      employee,
      session: s,
      text: `${employee?.name ?? 'This session'} is waiting at a permission prompt in the terminal: ${truncate(prompt.what.replace(/\s+/g, ' '), 300) || 'see the terminal'}`,
      context: prompt.what,
      why: 'Claude Code is showing its own prompt in the terminal and the session does nothing until it is answered. Your answer is given there for you (the plain "Yes" or "No" of the prompt).',
      options: [
        { label: 'Allow', description: 'Choose "Yes" on the prompt: this one action runs' },
        { label: 'Deny', description: 'Choose "No" on the prompt: the agent is told and continues without it' },
      ],
    });
    return true;
  }
  private starting = new Map<string, Promise<AgentSession>>();

  constructor(eng: Engine) {
    this.eng = eng;
  }

  private get core() {
    return this.eng.core;
  }

  /** Re-derive state after a server restart: nothing is assumed to be running until a host says so. */
  restore(): void {
    for (const s of this.core.sessions.all()) {
      if (s.status === 'running' || s.status === 'starting') {
        s.status = 'host_offline';
        this.rememberActivity(s);
        s.activity = 'unknown';
        s.activityDetail = 'Waiting for the host to reconnect';
        // (What runs in its background its machine says again when it is back.)
        s.background = null;
        s.control = 'DISCONNECTED';
        s.controllerId = null;
        this.core.sessions.put(s);
      }
    }
  }

  setActivity(session: AgentSession, state: ActivityState, detail: string | null, opts: { silent?: boolean } = {}): void {
    // Between turns with nothing else going on while a command runs in the background: waiting for it (`Background`).
    [state, detail] = this.eng.background.instead(session, state, detail);
    if (session.activity === state && session.activityDetail === detail) return;
    const changed = session.activity !== state;
    session.activity = state;
    session.activityDetail = detail;
    if (changed) session.activitySince = nowIso();
    this.core.put('session', session);
    if (changed && !opts.silent) {
      const emp = this.core.employees.get(session.employeeId);
      this.core.event({
        type: 'session.activity',
        source: 'server',
        summary: `${emp?.name ?? 'Session'} → ${state}`,
        sessionId: session.id,
        employeeId: session.employeeId,
        hostId: session.hostId,
        data: { state, detail, quiet: true },
      });
    }
  }

  /** Kept for the moment sight of the session comes back (see `AgentSession.activityBefore`). */
  private rememberActivity(s: AgentSession): void {
    if (s.activity !== 'unknown' && s.activity !== 'offline') s.activityBefore = { state: s.activity, detail: s.activityDetail ?? null, at: nowIso(), ...(s.background?.length ? { command: true } : {}) };
  }

  hostWentOffline(s: AgentSession): void {
    s.status = 'host_offline';
    this.rememberActivity(s);
    s.activity = 'unknown';
    s.activityDetail = 'Host is offline — the tmux session keeps running';
    s.activitySince = nowIso();
    s.background = null;
    this.eng.background.forget(s.id);
    this.core.put('session', s);
    this.core.gateway.refresh(s.id);
  }

  private fromReport(hostId: string, r: AgentSessionReport, existing?: AgentSession): AgentSession {
    const now = nowIso();
    const base: AgentSession =
      existing ??
      ({
        id: r.sessionId,
        employeeId: null,
        hostId,
        origin: r.origin,
        mode: r.mode,
        tmuxSession: r.tmuxSession,
        tmuxPane: r.tmuxPane,
        cwd: r.cwd,
        repoRoot: r.repoRoot,
        branch: r.branch,
        claudeSessionId: r.claudeSessionId,
        ...(r.codexThreadId ? { codexThreadId: r.codexThreadId } : {}),
        status: 'starting',
        activity: 'unknown',
        activityDetail: null,
        activitySince: now,
        inTurn: null,
        control: 'AGENT_CONTROLLED',
        controllerId: null,
        capabilities: r.capabilities,
        permissionMode: r.permissionMode,
        ...(typeof r.hooksVersion === 'number' ? { hooksVersion: r.hooksVersion } : {}),
        model: r.model,
        cols: r.cols,
        rows: r.rows,
        pid: r.pid,
        usage: null,
        startedAt: r.startedAt,
        endedAt: null,
        lastEventAt: null,
        exitReason: null,
      } satisfies AgentSession);
    return base;
  }

  /** A host reported the state of one of its sessions. */
  onReport(hostId: string, r: AgentSessionReport): AgentSession {
    const existing = this.core.sessions.get(r.sessionId);
    if (existing && existing.hostId !== hostId) throw new EngineError('session belongs to another host');
    // A report about a launch that has since been replaced (stop followed by start) says nothing about the current one.
    if (existing?.launchId && r.launchId && r.launchId !== existing.launchId) return existing;
    // Put to sleep by the office and not started since: the host saying that it has ended is not news.
    if (existing?.asleepSince && !r.alive && existing.status === 'exited') return existing;
    const wasStarting = existing?.status === 'starting';
    const s = this.fromReport(hostId, r, existing);
    const wasRunning = existing && (existing.status === 'running' || existing.status === 'starting');
    const sizeChanged = !!existing && (existing.cols !== r.cols || existing.rows !== r.rows);
    const wasOffline = existing?.status === 'host_offline';
    s.tmuxSession = r.tmuxSession;
    s.tmuxPane = r.tmuxPane;
    s.cwd = r.cwd;
    s.repoRoot = r.repoRoot;
    s.branch = r.branch;
    s.pid = r.pid;
    s.cols = r.cols;
    s.rows = r.rows;
    s.capabilities = r.capabilities;
    s.mode = r.mode;
    s.permissionMode = r.permissionMode ?? s.permissionMode;
    if (typeof r.hooksVersion === 'number') s.hooksVersion = r.hooksVersion;
    s.model = r.model ?? s.model;
    if (r.mode === 'codex_managed') {
      s.codexThreadId = r.codexThreadId ?? s.codexThreadId ?? null;
      s.claudeSessionId = null;
    } else s.claudeSessionId = r.claudeSessionId ?? s.claudeSessionId;
    s.startedAt = r.startedAt;
    const employee = this.core.employees.get(s.employeeId);
    if (r.alive) {
      const wasDead = !existing || existing.status === 'exited' || existing.status === 'lost';
      s.status = 'running';
      s.endedAt = null;
      s.exitReason = null;
      if (wasDead || wasOffline || s.activity === 'offline') {
        // We just (re)gained sight of this session; do not guess what it is doing — except after a short absence
        // (a restart of the office, a blip of the link) of a session that was between turns: nothing types into a
        // session but the office, so it is still where it was. (One that was in a turn says so itself in a moment:
        // its hooks waited for the office, or come from the agent's outbox.)
        const before = s.activityBefore;
        const still = !!before && wasOffline && !wasDead && s.capabilities.hooks && s.inTurn === false && Date.now() - Date.parse(before.at) < RESUME_KNOWN_MS && BETWEEN_TURNS.has(before.state);
        if (still) {
          s.activity = before!.state;
          s.activityDetail = before!.detail;
        } else {
          s.activity = 'unknown';
          s.activityDetail = s.capabilities.hooks ? 'Waiting for the next signal from Claude Code' : 'No hooks on this session — activity cannot be observed, only the terminal';
          s.activitySince = nowIso();
        }
      }
      s.activityBefore = null;
      if (!existing && r.origin === 'attached') {
        this.core.event({ type: 'session.attached', source: 'host', summary: `Existing tmux session "${r.tmuxSession}" was connected`, hostId, sessionId: s.id, employeeId: s.employeeId, data: { tmuxSession: r.tmuxSession, cwd: r.cwd } });
      }
    } else {
      s.status = 'exited';
      s.exitReason = r.exitReason ?? 'process exited';
      s.endedAt = s.endedAt ?? nowIso();
      s.activity = 'offline';
      s.activityDetail = s.exitReason;
      s.background = null;
      this.eng.background.forget(s.id);
      if (wasRunning) this.sessionDied(s, employee, s.exitReason);
      else if (wasOffline) this.goneWhileAway(s, employee, s.exitReason);
    }
    this.core.put('session', s);
    this.core.gateway.refresh(s.id);
    if (sizeChanged || wasOffline) void this.core.gateway.resync(s.id);
    if (r.alive && employee) this.eng.comms.schedulePump(employee.id);
    // Screens that came while the machine had not yet said the start was done were not looked at (the session was
    // "starting") — and a question of Claude Code's start that was drawn then stands still and sends no more (a
    // session in the home folder, 2026-12-10, the machine's word 4 s late: 36 s in front of "Accessing workspace",
    // until the look every 30 s). The last screen of this start is looked at now; one from before it never is.
    if (wasStarting && s.status === 'running') {
      const seen = this.core.gateway.screens.get(s.id);
      if (seen && s.startedAt && Date.parse(seen.ts) >= Date.parse(s.startedAt)) this.onScreen(s.id, seen);
    }
    return s;
  }

  /**
   * Sessions whose machine is back but knows only an earlier start of them, and since when. It happens when two agents
   * ran on one computer and the one that started the session is gone: the terminal is still open there, but the agent
   * that stayed holds a pane that no longer exists, and will never report this start.
   */
  private lostLaunches = new Map<string, number>();

  /** The machine is away: what it said of its sessions counts no more until it says it again. */
  forgetLostLaunches(hostId: string): void {
    for (const id of this.lostLaunches.keys()) if (this.core.sessions.get(id)?.hostId === hostId) this.lostLaunches.delete(id);
  }

  /** This employee's session that its machine has lost track of (see `lostLaunches`): it can only be closed there. */
  private lostLaunch(employeeId: string): AgentSession | undefined {
    return this.core.sessions.find((s) => {
      if (s.employeeId !== employeeId || s.status !== 'host_offline') return false;
      const since = this.lostLaunches.get(s.id);
      return since !== undefined && Date.now() - since >= this.core.timings.lostLaunchMs && this.core.agents.isOnline(s.hostId);
    });
  }

  /** Full sync after a host (re)connects: anything it no longer reports is gone. */
  onSync(hostId: string, reports: AgentSessionReport[]): void {
    const seen = new Set(reports.map((r) => r.sessionId));
    // One line per sync, naming the machines (was one bare line per session, every reconnect — nothing to go on).
    const rejected = new Map<string, string[]>();
    for (const r of reports) {
      try {
        const s = this.onReport(hostId, r);
        // (Counted from the latest sync: while two agents take the connection from each other, nothing is decided. The
        // machine closes a terminal by the name it knows, so that must be the one the session has.)
        const lost = s.status === 'host_offline' && s.origin === 'managed' && !!r.launchId && r.launchId !== s.launchId && r.tmuxSession === s.tmuxSession;
        if (lost) this.lostLaunches.set(s.id, Date.now());
        else this.lostLaunches.delete(s.id);
      } catch (e) {
        const other = this.core.sessions.get(r.sessionId)?.hostId;
        const why = other && other !== hostId ? `they belong to ${this.core.hosts.get(other)?.name ?? other} (${other.slice(0, 8)})` : (e as Error).message;
        rejected.set(why, [...(rejected.get(why) ?? []), r.sessionId.slice(0, 8)]);
      }
    }
    const from = this.core.hosts.get(hostId);
    for (const [why, ids] of rejected) this.core.log('warn', `${ids.length} session report(s) from ${from?.name ?? hostId} (${hostId.slice(0, 8)}) rejected: ${why} — ${ids.join(', ')}`);
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId && !seen.has(x.id) && (x.status === 'running' || x.status === 'starting' || x.status === 'host_offline'))) {
      this.onGone(hostId, s.id, 'the host no longer has this session');
    }
    void this.core.gateway.hostReconnected([...seen]);
    // Whoever on this machine has something waiting and no session is looked at again now that it is back.
    this.eng.comms.hostBack(hostId);
    this.eng.tasks.schedule();
    // (A little later: the machine has just come back, and its sessions have just been seen again.)
    setTimeout(() => this.restartIdleOn(hostId), 1500).unref?.();
    // Approved work that could not be merged while this machine was away is merged now.
    setTimeout(() => this.eng.tasks.mergeWaiting(hostId), 2000).unref?.();
  }

  /**
   * A host says one of its sessions ended. Such a report can be about a previous incarnation
   * (the employee was stopped and started again in the meantime), so it only counts when it is
   * about the launch the office currently knows, and never while a start is in flight —
   * the start's own result says what is running.
   */
  onHostReportedGone(hostId: string, sessionId: string, reason: string, launchId?: string | null): void {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.hostId !== hostId) return;
    if (s.employeeId && this.starting.has(s.employeeId)) return;
    if (launchId && s.launchId && launchId !== s.launchId) return;
    this.onGone(hostId, sessionId, reason);
  }

  /** Sessions that are being stopped on purpose right now, with why (see `stop`). */
  private onPurpose = new Map<string, string>();

  onGone(hostId: string, sessionId: string, reason: string): void {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.hostId !== hostId) return;
    const meant = this.onPurpose.get(sessionId);
    if (meant) reason = meant;
    const wasAway = s.status === 'host_offline';
    const wasRunning = s.status === 'running' || s.status === 'starting' || wasAway;
    // The office put this one to sleep itself: the host confirming that it is gone changes nothing about why.
    if (s.asleepSince && !wasRunning) return;
    this.lostLaunches.delete(sessionId);
    s.status = 'lost';
    s.exitReason = reason;
    s.endedAt = nowIso();
    s.activity = 'offline';
    s.activityDetail = reason;
    s.activitySince = nowIso();
    s.background = null;
    this.eng.background.forget(s.id);
    this.core.put('session', s);
    this.core.gateway.sessionClosed(sessionId, reason);
    const employee = this.core.employees.get(s.employeeId);
    if (wasAway && !meant) this.goneWhileAway(s, employee, reason);
    else if (wasRunning) this.sessionDied(s, employee, reason, !!meant);
  }

  /**
   * A session that ended while the office could not see its machine: the machine was restarted. (Before 2026-12-25
   * nothing happened here: whoever had been in the middle of something stood six hours, and a colleague's word woke
   * nobody, because they counted as gone.) A task in hand is gone on with as after any lost session; who was in a turn
   * or waited for a command of theirs is told to go on, if that was not long ago; everybody else is asleep, and the
   * next word wakes them.
   */
  private goneWhileAway(s: AgentSession, employee: Employee | undefined, reason: string): void {
    const before = s.activityBefore;
    s.activityBefore = null;
    if (!employee || employee.archived || s.origin !== 'managed') return this.sessionDied(s, employee, reason);
    const inTurn = s.inTurn === true;
    s.inTurn = null;
    s.asleepSince = nowIso();
    this.core.put('session', s);
    if (this.eng.tasks.currentTask(employee.id)) return this.sessionDied(s, employee, reason);
    // (A rented employee's turn is their client's: it is not begun again by the office.)
    const recent = !!s.lastEventAt && Date.now() - Date.parse(s.lastEventAt) < GO_ON_WITHIN_MS;
    const goOn = (inTurn || !!before?.command) && recent && !this.eng.rent.isRented(employee.id);
    this.core.event({
      type: 'session.stopped',
      source: 'server',
      summary: `${employee.name}'s session ended while their machine was away (${reason}) — ${goOn ? 'started again to go on' : 'asleep until they are needed'}`,
      hostId: s.hostId,
      sessionId: s.id,
      employeeId: employee.id,
      data: { reason, whileAway: true, goOn },
    });
    this.eng.comms.sessionEnded(s.id);
    this.eng.comms.employeeSessionGone(employee.id);
    if (!goOn) return;
    this.eng.comms.sendMessage({
      from: { kind: 'system', id: null, name: 'the office' },
      toEmployeeId: employee.id,
      kind: 'system',
      wake: true,
      body: `Your machine was restarted and your session ended with it, ${inTurn ? 'in the middle of a turn' : 'while a command of yours ran in the background'}. The office started it again. What you had running (commands, dev servers, temporary files) is gone, and so is a request that waited for approval. Look first at what is already done, then go on with it; if nothing was left to do, say so in one line.`,
    });
  }

  /** A session the office stopped because it sat idle: ended cleanly, nothing lost, nobody alerted. */
  private fellAsleep(s: AgentSession, employee: Employee, reason: string): void {
    const now = nowIso();
    s.status = 'exited';
    s.exitReason = reason;
    s.endedAt = now;
    s.asleepSince = now;
    s.activity = 'offline';
    s.activityDetail = reason;
    s.activitySince = now;
    s.inTurn = null;
    s.background = null;
    this.eng.background.forget(s.id);
    this.resumeProbes.delete(s.id);
    this.core.put('session', s);
    this.core.gateway.sessionClosed(s.id, reason);
    this.eng.comms.sessionEnded(s.id);
    this.eng.comms.employeeSessionGone(employee.id);
    this.core.event({ type: 'session.asleep', source: 'server', summary: `${employee.name} is ${reason}: the session was stopped to free memory and starts again, where it left off, when they are needed`, hostId: s.hostId, sessionId: s.id, employeeId: employee.id, data: { reason } });
  }

  private outputSeen = new Map<string, { since: number; bytes: number; chunks: number }>();

  /**
   * Terminal output passed through for a session. Its content is never stored; at most once a
   * minute per session the office records how much there was, as a `terminal.output` event.
   */
  noteOutput(sessionId: string, bytes: number): void {
    const now = Date.now();
    let o = this.outputSeen.get(sessionId);
    if (!o) this.outputSeen.set(sessionId, (o = { since: now - TERMINAL_OUTPUT_EVERY_MS, bytes: 0, chunks: 0 }));
    o.bytes += bytes;
    o.chunks++;
    if (now - o.since < TERMINAL_OUTPUT_EVERY_MS) return;
    const s = this.core.sessions.get(sessionId);
    if (!s) return void this.outputSeen.delete(sessionId);
    const who = this.core.employees.get(s.employeeId)?.name ?? s.tmuxSession;
    this.core.event({ type: 'terminal.output', source: 'host', summary: `${who}'s terminal printed ${o.bytes} bytes`, hostId: s.hostId, sessionId, employeeId: s.employeeId ?? null, data: { bytes: o.bytes, chunks: o.chunks, sinceMs: now - o.since, quiet: true } });
    this.outputSeen.set(sessionId, { since: now, bytes: 0, chunks: 0 });
  }

  /**
   * Sessions started as a continuation of an earlier conversation, with the last sign of life they had shown before
   * the start. One that ends without any new sign never got going: Claude Code could not continue that conversation.
   */
  private resumeProbes = new Map<string, string | null>();
  /** Sessions that have had a turn since their last start (a prompt reached them, or a tool ran). */
  private turnSince = new Set<string>();

  /** A prompt or a tool call was seen in this session: its conversation is real. */
  noteTurn(sessionId: string): void {
    this.turnSince.add(sessionId);
  }

  /**
   * A session has ended. `onPurpose`: somebody stopped it, or the office did in order to start it again — that is
   * recorded as a stop, not as a loss: nobody is told that the employee "went offline", and it does not count
   * against how reliable the machines are.
   */
  private sessionDied(s: AgentSession, employee: Employee | undefined, reason: string, onPurpose = false): void {
    // The office starts it again by itself in a new conversation (the earlier one could not be continued).
    let fresh = false;
    if (this.resumeProbes.has(s.id)) {
      const before = this.resumeProbes.get(s.id) ?? null;
      this.resumeProbes.delete(s.id);
      // Never got going: no sign of life since the start — or Claude Code said outright that it has no such
      // conversation. (It still reports the end of that attempt through a hook: a sign of life, but not of a
      // conversation — which is why the first test alone let the same failing start be repeated for ever.)
      const refused = /no conversation found/i.test(reason) && !this.turnSince.has(s.id);
      // (Stopped on purpose before it had said anything — two changes of settings in a row — says nothing about the conversation.)
      if ((s.lastEventAt === before && !onPurpose) || refused) {
        // Not tried again with the same conversation: the next start begins a new one, and says so.
        s.lastEventAt = null;
        this.core.put('session', s);
        this.core.event({ type: 'session.stopped', source: 'server', summary: `${employee?.name ?? 'A session'}'s earlier conversation could not be continued (Claude Code ended before it started: ${reason}). The next start begins a new conversation.`, hostId: s.hostId, sessionId: s.id, employeeId: s.employeeId, data: { resumeFailed: true, reason } });
        // Whatever they were woken for is still waiting: one more try, from a clean start.
        if (employee) this.eng.comms.schedulePump(employee.id, 300);
        fresh = !!employee;
      }
    }
    if (!onPurpose) {
      this.core.company.sessionsLost++;
      this.core.saveCompany();
    }
    this.core.event({
      type: onPurpose ? 'session.stopped' : 'session.lost',
      source: onPurpose ? 'server' : 'host',
      summary: `${employee?.name ?? `Session ${s.tmuxSession}`}'s session ${onPurpose ? 'was stopped' : 'stopped'} (${reason})`,
      hostId: s.hostId,
      sessionId: s.id,
      employeeId: s.employeeId,
      data: { reason, origin: s.origin },
    });
    this.eng.comms.sessionEnded(s.id);
    if (employee) this.eng.comms.employeeSessionGone(employee.id);
    if (employee && !onPurpose) {
      const task = this.eng.tasks.currentTask(employee.id);
      // In the middle of a task the office starts the session again itself, with the same conversation, and tells the
      // employee to go on — the live office had a ticket stand "in progress" all night after its session ended. Twice
      // in half an hour at most: a session that keeps ending is looked at by a person.
      const now = Date.now();
      const recent = (this.restartedFor.get(employee.id) ?? []).filter((t) => now - t < RESTART_WINDOW_MS);
      // (A new conversation after a refused one is a different start, not the same one failing again: it is tried.)
      const again = !!task && !employee.archived && (fresh || recent.length < RESTARTS_PER_WINDOW);
      if (again) {
        recent.push(now);
        this.restartedFor.set(employee.id, recent);
        this.eng.comms.sendMessage({
          from: { kind: 'system', id: null, name: 'the office' },
          toEmployeeId: employee.id,
          kind: 'system',
          taskId: task.id,
          wake: true,
          body: `Your session stopped while you were working on ${task.key} "${truncate(task.title, 100)}" (${truncate(reason, 200)}), and the office started it again. Continue ${task.key} where you left off: first look at what is already done (git status, the last commits, the ticket), then go on.`,
        });
      } else this.restartedFor.set(employee.id, recent);
      this.eng.comms.notify({
        kind: 'session_lost',
        severity: task && !again ? 'critical' : 'warning',
        title: `${employee.name} went offline`,
        body: !task
          ? `Their session stopped (${reason}).`
          : again
            ? fresh
              ? `Their session stopped while working on ${task.key} (${reason}). The earlier conversation could not be continued, so the office started it again in a new conversation and told them to go on with ${task.key}.`
              : `Their session stopped while working on ${task.key} (${reason}). The office started it again, with the same conversation, and told them to go on with ${task.key}.`
            : `Their session stopped while working on ${task.key} (${reason}) — it has stopped ${recent.length + 1} times in ${RESTART_WINDOW_MS / 60_000} minutes, so it is not started again by itself. Restart the session to resume the same conversation.`,
        employeeId: employee.id,
        sessionId: s.id,
        taskId: task?.id ?? null,
      });
    }
  }
  /** When the office started each employee's session again after it ended in the middle of a task (`sessionDied`). */
  private readonly restartedFor = new Map<string, number[]>();

  /** Claude accounts and what Claude Code last said about their limits, by `<host>|<config folder>`. */
  private accounts = new Map<string, AccountUsage>();
  /** Which model a refused turn said an employee thinks with, when their own setting does not say ("the account's default"). */
  private refusedFamily = new Map<string, string>();
  private accountsLoaded = false;

  private loadAccounts(): void {
    if (this.accountsLoaded) return;
    this.accountsLoaded = true;
    for (const a of this.core.store.kvGet<AccountUsage[]>('accounts', [])) this.accounts.set(a.key, a);
  }

  /** A session's status line reported its account's rate limits. */
  onLimits(hostId: string, msg: { sessionId: string; configDir: string | null; email: string | null; organization: string | null; fiveHour: AccountUsage['fiveHour']; sevenDay: AccountUsage['sevenDay']; windows?: Record<string, { usedPercent: number; resetsAt: string | null }> }): void {
    const s = this.core.sessions.get(msg.sessionId);
    if (!s || s.hostId !== hostId) return;
    this.loadAccounts();
    const key = `${hostId}|${msg.configDir ?? 'default'}`;
    const had = this.accounts.get(key);
    // A model's own week: what a refused turn taught stands until its time; what Claude Code reports itself
    // (`seven_day_<model>`, where it gives one) is the figure from then on.
    const weeks: NonNullable<AccountUsage['modelWeeks']> = {};
    for (const [family, w] of Object.entries(had?.modelWeeks ?? {})) if (w.from === 'refused' && weekFull(w)) weeks[family] = w;
    for (const [name, w] of Object.entries(msg.windows ?? {})) {
      const m = /^(?:seven_day|weekly|week)_([a-z0-9_]+)$/.exec(name);
      const family = m ? modelFamily(m[1]) || m[1]!.replace(/_/g, '-') : '';
      if (family && w && typeof w.usedPercent === 'number') weeks[family] = { usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null, from: 'reported' };
    }
    this.accounts.set(key, { key, hostId, configDir: msg.configDir, email: msg.email, organization: msg.organization, fiveHour: msg.fiveHour ?? had?.fiveHour ?? null, sevenDay: msg.sevenDay ?? had?.sevenDay ?? null, ...(Object.keys(weeks).length ? { modelWeeks: weeks } : {}), reportedAt: nowIso(), reportedBy: s.employeeId ?? null, employeeIds: [], spentUntil: had?.spentUntil ?? null, provider: had?.provider ?? null, endpoint: had?.endpoint ?? null });
    this.core.store.kvSet('accounts', [...this.accounts.values()]);
    // An account that has just run out — or a model's week on it: its people go to another one, if the machine has one with room.
    for (const [family, w] of Object.entries(weeks)) if (w.from === 'reported' && weekFull(w) && !(had?.modelWeeks?.[family] && weekFull(had.modelWeeks[family]!))) this.switchModels(key, family, w.resetsAt);
    if (exhausted({ fiveHour: msg.fiveHour, sevenDay: msg.sevenDay }) || Object.values(weeks).some(weekFull)) void this.failover();
  }

  /** The service an account talks to: 'anthropic', or another one (Z.AI…) whose models stand behind Claude's names. */
  serviceOf(hostId: string | null | undefined, configDir: string | null | undefined): string {
    this.loadAccounts();
    return this.accounts.get(`${hostId}|${configDir ?? 'default'}`)?.provider ?? 'anthropic';
  }

  /**
   * A model just chosen for somebody on that machine must be one its Claude Code can run: said now, in words, not by
   * a session whose every turn is refused. Claude Code updates itself while the agent runs, so a version that looks
   * too old is asked for again first; a machine that cannot say (offline, an older app) is taken at its last word.
   * An account of another service (Z.AI…) is not asked: what its models are called is between it and its settings.
   */
  async assertModelRuns(model: string | null | undefined, hostId: string | null | undefined, configDir: string | null | undefined): Promise<void> {
    const id = modelIdOf(String(model ?? ''));
    const host = this.core.hosts.get(hostId ?? '');
    if (!id || !host || !modelNeeds(id, host.info?.claudeVersion) || this.serviceOf(host.id, configDir) !== 'anthropic') return;
    const now = await this.core.agents.rpc<Pick<HostInfo, 'claudeVersion' | 'claudeEffortLevels'>>(host.id, { method: 'claude.version', params: {} }, 35_000).catch(() => null);
    const h = this.core.hosts.get(host.id);
    if (now?.claudeVersion && h?.info && h.info.claudeVersion !== now.claudeVersion) this.core.put('host', { ...h, info: { ...h.info, ...now } });
    const has = now?.claudeVersion ?? host.info?.claudeVersion;
    const needs = modelNeeds(id, has);
    if (needs) throw new EngineError(`${modelLabel(id)} needs Claude Code ${needs} or newer, and ${host.name} ${now?.claudeVersion ? 'has' : 'had'} ${has}${now?.claudeVersion ? '' : ' when it last connected'}: run "claude update" there, or choose another model`);
  }

  /**
   * A turn ended because the model itself cannot be used — not known, not on this account's plan, or newer than the
   * machine's Claude Code. Its people are told which model, where, and what Claude Code said; nobody is moved to
   * another model by it.
   */
  onModelRefused(session: AgentSession, said: string): void {
    const e = this.core.employees.get(session.employeeId ?? '');
    if (!e) return;
    const title = `${e.name} cannot work with ${session.model ? modelLabel(session.model) : "their account's default model"}`;
    // Said once: a new prompt to them ends it (hook-receiver), and when that is refused too the same one stands again.
    const same = this.core.notifications.find((n) => n.employeeId === e.id && n.title === title && Date.now() - Date.parse(n.createdAt) < 6 * 3600_000);
    if (same) return void (same.resolvedAt && this.core.put('notification', { ...same, resolvedAt: null }));
    const host = this.core.hosts.get(session.hostId);
    this.eng.comms.notify({ kind: 'blocked', severity: 'warning', employeeId: e.id, sessionId: session.id, hostId: session.hostId, title, body: `Claude Code${host ? ` on ${host.name}` : ''} refused it: "${truncate(said, 300)}". Choose another model in their Settings, or update Claude Code there, or put them on an account that has this model.` });
  }

  /** When each session's last refused turn was taken in (a refusal comes by the hook and again on the screen: once is enough). */
  private refusedAt = new Map<string, number>();
  /** Employees whose last turn was refused, to be told to go on when their session is started again on another model. */
  private refusedTurn = new Set<string>();

  /**
   * A turn ended because Claude refused it for a limit (Claude Code's StopFailure, error "rate_limit"; or its menu
   * "What do you want to do?" on the screen). What the refusal says decides what is done:
   *  - **one model's limit** ("You've hit your Fable limit · resets Nov 19, 1pm (UTC)"): that model counts as used up
   *    on this account until then — not the account. Everybody on this account who thinks with that model goes on,
   *    with the same conversation, with the next model that has room here (`modelFor`: Fable → Opus → Sonnet →
   *    Haiku). Only somebody for whom no model has room here is moved to another account (`failover`). The owner's
   *    order, 2026-11-13: another model first, another organisation only when no other model can.
   *  - **the account's limit**: it counts as used up until the time it names, else its nearest known reset, else an
   *    hour; its people go to another account (`failover`).
   */
  onLimitHit(session: AgentSession, error: string): void {
    if (session.mode === 'codex_managed') return;
    const e = this.core.employees.get(session.employeeId ?? '');
    if (!e || !e.hostId) return;
    const last = this.refusedAt.get(session.id);
    if (last && Date.now() - last < 60_000) return;
    this.refusedAt.set(session.id, Date.now());
    this.refusedTurn.add(e.id);
    this.loadAccounts();
    // The account the refused process runs on — which, right after a move, is not the one its employee is on now.
    const dir = session.claudeConfigDir !== undefined ? session.claudeConfigDir : (e.claudeConfigDir ?? null);
    const key = `${e.hostId}|${dir ?? 'default'}`;
    const a = this.accounts.get(key) ?? { key, hostId: e.hostId, configDir: dir, email: null, organization: null, fiveHour: null, sevenDay: null, reportedAt: null, reportedBy: null, employeeIds: [] };
    const read = limitIn(error) ?? { family: '', resetsAt: null };
    // (A refusal that names no model, of a session that runs one: the account is meant.)
    const family = read.family;
    if (family) {
      const week = a.sevenDay?.resetsAt && Date.parse(a.sevenDay.resetsAt) > Date.now() ? a.sevenDay.resetsAt : null;
      // (Until the time it names; else until the week for all models turns; else for a day, and then it is tried again.)
      const until = read.resetsAt ?? week ?? new Date(Date.now() + 24 * 3600_000).toISOString();
      a.modelWeeks = { ...(a.modelWeeks ?? {}), [family]: { usedPercent: 100, resetsAt: until, from: 'refused' } };
      // Their own model may be "whatever the account uses": the refusal says which that is.
      if (!modelFamily(e.model)) this.refusedFamily.set(e.id, family);
      this.accounts.set(key, a);
      this.core.store.kvSet('accounts', [...this.accounts.values()]);
      this.core.log('info', `${e.name}'s turn was refused for the limit of ${family} (${truncate(error, 160)}); on ${a.email ?? a.configDir ?? 'the default account'} ${family} counts as used up until ${until}`);
      this.switchModels(key, family, until);
      void this.failover();
      return;
    }
    const resets = [a.fiveHour, a.sevenDay].filter((w) => !!w && w.usedPercent >= 90 && !!w.resetsAt && Date.parse(w.resetsAt) > Date.now()).map((w) => w!.resetsAt!).sort();
    a.spentUntil = read.resetsAt ?? resets[0] ?? new Date(Date.now() + 60 * 60_000).toISOString();
    this.accounts.set(key, a);
    this.core.store.kvSet('accounts', [...this.accounts.values()]);
    this.core.log('info', `${e.name}'s turn was refused for the account's limit (${truncate(error, 160)}); ${a.email ?? a.configDir ?? 'the default account'} counts as used up until ${a.spentUntil}`);
    void this.failover();
  }

  /**
   * The model a session of this employee is started with on that account: their own — unless that model's limit is
   * reached there, and then the next weaker one that has room there (`MODEL_FALLBACK`). Their own setting is not
   * changed: when the limit lifts, their next start is on their own model again. `instead`: what was passed over.
   */
  modelFor(e: Pick<Employee, 'id' | 'model'>, hostId: string, configDir: string | null): { model: string | null; instead?: { family: string; until: string | null } } {
    const family = modelFamily(e.model) || this.refusedFamily.get(e.id) || '';
    if (!family) return { model: e.model };
    this.loadAccounts();
    const weeks = this.accounts.get(`${hostId}|${configDir ?? 'default'}`)?.modelWeeks ?? {};
    const full = (f: string) => !!weeks[f] && weekFull(weeks[f]!);
    if (!full(family)) return { model: e.model };
    for (const next of MODEL_FALLBACK[family] ?? []) if (!full(next)) return { model: next, instead: { family, until: weeks[family]!.resetsAt } };
    // No model has room here: they are moved to another account (`failover`), or wait where they are.
    return { model: e.model };
  }

  /**
   * One model's limit is reached on an account: every session there that runs that model is started again on the
   * model it goes on with (`modelFor`) — at once when it is between turns, at the end of its turn otherwise — with
   * the same conversation.
   */
  private switchModels(key: string, family: string, until: string | null): void {
    const [hostId] = key.split('|');
    const when = until ? new Date(until).toUTCString().replace(/:00 GMT$/, ' UTC').replace(/^\w+, /, '') : 'it resets';
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId && x.status === 'running' && x.origin === 'managed' && x.mode !== 'codex_managed')) {
      const e = this.core.employees.get(s.employeeId ?? '');
      if (!e || e.archived) continue;
      const dir = s.claudeConfigDir !== undefined ? s.claudeConfigDir : (e.claudeConfigDir ?? null);
      if (`${hostId}|${dir ?? 'default'}` !== key) continue;
      const runs = modelFamily(s.model) || this.refusedFamily.get(e.id) || '';
      if (runs !== family) continue;
      const next = this.modelFor(e, hostId!, dir).model;
      if (!next || modelFamily(next) === family) continue;
      const Name = (f: string) => f.charAt(0).toUpperCase() + f.slice(1);
      this.core.event({ type: 'employee.updated', source: 'server', summary: `${e.name} goes on with ${Name(modelFamily(next) || next)}: ${Name(family)}'s limit is reached on their Claude account until ${when}`, employeeId: e.id, sessionId: s.id, hostId, data: { modelFallback: { from: family, to: next, until } } });
      this.restartForChange(e.id, `${Name(family)}'s limit is reached on your Claude account until ${when}, so you go on with ${Name(modelFamily(next) || next)}`);
    }
  }

  /**
   * Claude Code's own menu after a refused turn — "What do you want to do? 1. Stop and wait for limit to reset /
   * 2. Wait here, then continue automatically at … / 3. Switch to usage credits" — stands in the terminal and the
   * session waits there for ever. The office reads the refusal from the screen (when the hook has not already told
   * it) and acts on it (`onLimitHit`); a session it starts again on another model or account leaves the menu behind
   * with its process. Otherwise it chooses "Stop and wait", which puts Claude Code back at its prompt: never "usage
   * credits" (that spends money — the owner's to decide), never days of waiting inside a turn.
   */
  private limitMenus = new Map<string, number>();
  private limitMenuOnScreen(sessionId: string, screen: TerminalScreen): void {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli') return;
    const lines = plainScreen(screen.lines);
    const text = lines.join('\n');
    if (!/Stop and wait for (the )?limit to reset/i.test(text) || !/What do you want to do\?/i.test(text)) return;
    const seen = this.limitMenus.get(sessionId);
    if (seen && Date.now() - seen < 20_000) return;
    this.limitMenus.set(sessionId, Date.now());
    // The turn is over: Claude Code waits at its own question.
    s.inTurn = false;
    this.setActivity(s, 'blocked', 'A Claude limit was reached');
    this.core.put('session', s);
    const said = lines.filter((l) => /hit\s+(your|the)\b.*limit|limit.*reset|rate.?limit/i.test(l)).join(' ').trim();
    this.onLimitHit(s, said || 'rate_limit');
    const e = this.core.employees.get(s.employeeId ?? '');
    if (e && (this.restartWhy.has(e.id) || this.restarting.has(e.id))) return void this.restartNow(e.id);
    const keys = menuKeys(screen.lines, (label) => /^Stop and wait/i.test(label));
    if (!keys) return;
    void this.core.agents
      .rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys } })
      .then(() => this.core.audit('system', 'limit_menu.answered', s.id, { employee: e?.name ?? null, chose: 'Stop and wait for limit to reset' }))
      .catch(() => this.limitMenus.delete(sessionId));
  }

  /**
   * Every Claude account the office's employees use, with the last figures Claude Code reported for
   * each. An account nobody has run a session on yet is listed without figures, not left out.
   */
  accountUsage(): AccountUsage[] {
    this.loadAccounts();
    const out = new Map<string, AccountUsage>();
    for (const e of this.core.employees.filter((x) => !x.archived && !!x.hostId && x.executionMode !== 'codex_managed')) {
      const key = `${e.hostId}|${e.claudeConfigDir ?? 'default'}`;
      const known = this.accounts.get(key);
      const row = out.get(key) ?? { ...(known ?? { key, hostId: e.hostId!, configDir: e.claudeConfigDir ?? null, email: null, organization: null, fiveHour: null, sevenDay: null, reportedAt: null, reportedBy: null }), employeeIds: [] };
      row.employeeIds.push(e.id);
      out.set(key, row);
    }
    // A machine nobody has been placed on yet still has its own Claude login: listed too, so its clock hangs on the
    // wall from the start (the office's own machines always; a member's computer while it is connected).
    for (const h of this.core.hosts.filter((x) => x.status !== 'revoked' && (!x.memberId || x.status === 'online'))) {
      const key = `${h.id}|default`;
      if (out.has(key)) continue;
      const known = this.accounts.get(key);
      out.set(key, { ...(known ?? { key, hostId: h.id, configDir: null, email: null, organization: null, fiveHour: null, sevenDay: null, reportedAt: null, reportedBy: null }), employeeIds: [] });
    }
    // The accounts the owner added to a machine, whether or not anybody is on them yet.
    for (const h of this.core.hosts.filter((x) => x.status !== 'revoked')) {
      for (const dir of h.claudeAccounts ?? []) {
        const key = `${h.id}|${dir}`;
        if (out.has(key)) continue;
        const known = this.accounts.get(key);
        out.set(key, { ...(known ?? { key, hostId: h.id, configDir: dir, email: null, organization: null, fiveHour: null, sevenDay: null, reportedAt: null, reportedBy: null }), employeeIds: [] });
      }
    }
    // A window whose reset time has passed is no longer what the figure says.
    const now = Date.now();
    for (const row of out.values()) {
      for (const k of ['fiveHour', 'sevenDay'] as const) if (row[k]?.resetsAt && Date.parse(row[k]!.resetsAt!) < now) row[k] = { usedPercent: 0, resetsAt: null };
      if (row.modelWeeks) {
        const still = Object.fromEntries(Object.entries(row.modelWeeks).filter(([, w]) => !w.resetsAt || Date.parse(w.resetsAt) > now));
        if (Object.keys(still).length) row.modelWeeks = still;
        else delete row.modelWeeks;
      }
      row.exhausted = exhausted(row);
      const login = this.logins.get(row.key);
      row.loggedIn = login ? login.loggedIn : row.email ? true : null;
      if (login?.email && !row.email) row.email = login.email;
    }
    return [...out.values()].sort((a, b) => (b.sevenDay?.usedPercent ?? -1) - (a.sevenDay?.usedPercent ?? -1));
  }

  /** Tell a session's machine to let one exact tool call through, once, in the next ten minutes (the owner allowed it after Claude Code refused it). False: that machine's agent does not know how (an older one). */
  async grantOnce(session: AgentSession, tool: string, input: unknown): Promise<boolean> {
    try {
      await this.core.agents.rpc(session.hostId, { method: 'session.grant', params: { sessionId: session.id, tool, input, ttlMs: 10 * 60_000 } }, 8000);
      this.core.audit('owner', 'approval.granted_once', session.id, { employee: this.core.employees.get(session.employeeId)?.name, tool });
      return true;
    } catch (e) {
      this.core.log('info', `granting a refused call once: ${(e as Error).message}`);
      return false;
    }
  }

  /**
   * The owner's decision of 2026-11-13: there are three levels — Standard, Auto, Unrestricted. Whoever is recorded
   * with anything else (Restricted, Supervised and Autonomous existed until then) is on Standard from now on: the
   * least of the three, so that nobody is given more than a person gave them where that can be avoided. A session
   * that is running goes on as it was started; the level takes effect at its next start. Run at every start: it
   * finds nothing once it has been done.
   */
  adoptThreeLevels(): number {
    const moved = this.core.employees.filter((e) => !isAutonomyLevel(e.autonomy));
    for (const e of moved) {
      e.autonomy = 'standard';
      this.core.put('employee', e);
    }
    if (moved.length) {
      this.core.audit('office', 'autonomy.three_levels', 'employees', { count: moved.length, employees: moved.map((e) => e.name) });
      const here = moved.filter((e) => !e.archived);
      if (here.length) this.core.event({ type: 'employee.updated', source: 'server', summary: `${here.map((e) => e.name).join(', ')} ${here.length === 1 ? 'was' : 'were'} on a level that no longer exists and ${here.length === 1 ? 'is' : 'are'} on Standard now; it takes effect when their session next starts`, data: { count: here.length } });
    }
    return moved.length;
  }

  /**
   * The owner's decision of 2026-11-11: everybody runs Unrestricted (bypass) unless the owner puts them back on Auto.
   * Done once, for employees who were on Auto on the office's own machines — a member's own computer is that member's
   * to decide (the profile has the choice). Afterwards an employee put back on Auto stays there.
   */
  adoptUnrestrictedDefault(): number {
    if (this.core.store.kvGet<number>('autonomy.unrestrictedDefault', 0) >= 1) return 0;
    let n = 0;
    for (const e of this.core.employees.filter((x) => !x.archived && x.autonomy === 'auto')) {
      if (this.eng.hosts.memberOfHost(e.hostId)) continue;
      e.autonomy = 'unrestricted';
      this.core.put('employee', e);
      // Whoever has a session running gets a new one in the new mode (idle ones as soon as their machine is back, the others when their turn ends).
      this.restartWhy.set(e.id, 'your level is now Unrestricted');
      n++;
    }
    this.core.store.kvSet('autonomy.unrestrictedDefault', 1);
    if (n) {
      this.core.audit('office', 'autonomy.unrestricted_default', 'employees', { count: n });
      this.core.event({ type: 'employee.updated', source: 'server', summary: `${n} employee${n === 1 ? '' : 's'} on the office's own machines ${n === 1 ? 'is' : 'are'} on Unrestricted now (the owner's default); each takes effect when their session next starts`, data: { count: n } });
    }
    return n;
  }

  /** What a session listed of the office's tools (`tools/list`, at its start): kept on it. */
  noteTools(sessionId: string, names: string[]): void {
    const s = this.core.sessions.get(sessionId);
    if (!s) return;
    const sorted = [...new Set(names)].sort();
    if (s.tools && s.tools.join(',') === sorted.join(',')) return;
    this.core.put('session', { ...s, tools: sorted });
  }

  /** When a session was last started again for new tools (one at a time), and which were asked about. */
  private toolsRestartAt = -Infinity;
  private toolsAsked = new Map<string, string>();

  /**
   * New tools reach sessions at work (2026-12-17: office_help and watch_video went live and nobody at work had them —
   * Claude Code lists the tools when it connects and keeps that list): a running session that lacks a tool the office
   * now has for it is started again with the same conversation, between turns, one every 30 s — so a new version does
   * not start the whole office at once. Only tools added count (one taken away refuses by itself); a session that never
   * said what it listed (started before this was kept) is left alone.
   */
  newTools(now = Date.now()): void {
    if (now - this.toolsRestartAt < 30_000) return;
    for (const s of this.core.sessions.filter((x) => x.status === 'running' && x.origin === 'managed' && x.mode === 'interactive_cli' && !!x.tools && x.inTurn !== true)) {
      const e = s.employeeId ? this.core.employees.get(s.employeeId) : undefined;
      if (!e || e.archived || this.restartWhy.has(e.id) || this.restarting.has(e.id)) continue;
      const had = new Set(s.tools);
      const added = this.eng.mcp.tools.filter((t) => !had.has(t.name) && (this.eng.mcp.listed?.(t, { employee: e, session: s }) ?? true)).map((t) => t.name);
      if (!added.length) continue;
      const key = `${s.id}:${added.join(',')}`;
      if (this.toolsAsked.get(s.id) === key) continue;
      this.toolsAsked.set(s.id, key);
      this.toolsRestartAt = now;
      this.restartForChange(e.id, `the office has new tools for you (${added.join(', ')})`);
      return;
    }
  }

  /** Employees whose running session has to be started again because what it was started with has changed, and why. */
  private restartWhy = new Map<string, string>();

  /**
   * Something a session is started with has changed for this employee (their level, their Claude account, their
   * model): the session is started again with the same conversation — now if it is between turns, otherwise as soon
   * as its turn ends. Nothing to do when no session runs: the next start has the change anyway.
   */
  restartForChange(employeeId: string, why: string): void {
    const s = this.core.runningSessionOf(employeeId);
    if (!s || s.origin !== 'managed') return;
    const earlier = this.restartWhy.get(employeeId);
    this.restartWhy.set(employeeId, earlier && !earlier.includes(why) ? `${earlier}, and ${why}` : why);
    if (s.inTurn === true) return; // at the end of the turn (see the hook receiver)
    void this.restartNow(employeeId);
  }

  /**
   * The owner switched the hold on high-risk commands for a level (Settings → Employees). Switching it **off** needs
   * nothing here: the office answers what a running session's machine still holds (`HookReceiver`), and the next
   * start has no list. Switching it **on** does: a session that was started without the list has nothing in front
   * of it until it is started again — so it is, between turns, like for any other change of what it runs with.
   */
  highRiskSwitched(): void {
    for (const s of this.core.sessions.filter((x) => x.status === 'running' && x.origin === 'managed' && x.mode !== 'codex_managed')) {
      const e = s.employeeId ? this.core.employees.get(s.employeeId) : undefined;
      if (!e) continue;
      if (s.highRiskHeld === false && asksHighRisk(this.core.settings, e.autonomy)) this.restartForChange(e.id, 'the boss wants to be asked before high-risk commands again');
      // Switched off, and nothing else takes the list away from this session (see `restartDue`): now if it is between turns.
      else if (this.restartDue(s.id) && s.inTurn !== true) void this.restartNow(e.id);
    }
  }

  /** Is this session waiting to be started again for a change (so it is not told to go on meanwhile)? */
  restartDue(sessionId: string): boolean {
    const s = this.core.sessions.get(sessionId);
    if (!s?.employeeId) return false;
    if (this.restartWhy.has(s.employeeId)) return true;
    // Not noted (the office itself was started again since the change), but plain to see: the session runs with or
    // without Claude Code's checks while its employee's level says the opposite.
    const e = this.core.employees.get(s.employeeId);
    if (!e || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli' || !s.permissionMode) return false;
    // Started before what spends money or contacts people was held for the owner (2026-12-17): once, between turns.
    // (Not on a machine whose agent is too old to say which hooks it has: it puts the instructions on tmux's command line,
    // and an employee's grew past what that takes since — seen live: started again for this, one could not start at all.
    // It is held by the high-risk list as it was until its machine's app is updated.)
    if (s.ownerOnlyHeld !== true && !this.unheldBuilder(e, s.hostId) && typeof this.core.hosts.get(s.hostId)?.info?.hooksVersion === 'number') {
      this.restartWhy.set(s.employeeId, 'the boss decides first, from now on, anything that spends money or credits or contacts somebody');
      return true;
    }
    const wantsBypass = e.autonomy === 'unrestricted';
    const hasBypass = s.permissionMode === 'bypassPermissions';
    if (wantsBypass !== hasBypass) {
      this.restartWhy.set(s.employeeId, `your level is now ${wantsBypass ? 'Unrestricted' : e.autonomy === 'auto' ? 'Auto' : e.autonomy}`);
      return true;
    }
    // A session that was started with the high-risk list in front of it, whose employee the owner no longer wants to
    // be asked about (the switches in Settings → Employees). Where nothing else takes the list away — the office
    // answering for it at once, which needs a session in bypass mode on a machine whose agent says what it holds a
    // command for — the session keeps asking until it is started again. So it is: once, between turns.
    // (A session from before the office recorded this is taken as started with the list.)
    if (s.highRiskHeld !== false && !asksHighRisk(this.core.settings, e.autonomy) && !(hasBypass && this.core.hosts.get(s.hostId)?.info?.saysHeldFor === true)) {
      this.restartWhy.set(s.employeeId, 'the boss no longer wants to be asked before high-risk commands');
      return true;
    }
    // A session in bypass mode whose hooks are older than what this office relies on: a command of it that waits for
    // the owner would be run if the machine's agent were restarted meanwhile (see `HOOKS_VERSION`). Its machine's
    // agent says which hooks it has — one that does not say is too old to start it with newer ones, and is left alone.
    // (And only up to what that machine's agent can write: one that is itself behind this office would start the
    // session with the same hooks again, and be asked to restart it for ever. An agent that reports sessions'
    // versions but not its own writes version 2.)
    const canWrite = Math.min(HOOKS_VERSION, this.core.hosts.get(s.hostId)?.info?.hooksVersion ?? 2);
    if (hasBypass && typeof s.hooksVersion === 'number' && s.hooksVersion < canWrite) {
      this.restartWhy.set(s.employeeId, 'the office was updated, and your session has to be started again to work with it');
      return true;
    }
    return false;
  }

  private restarting = new Set<string>();

  async restartNow(employeeId: string): Promise<void> {
    const why = this.restartWhy.get(employeeId);
    const e = this.core.employees.get(employeeId);
    if (!why || !e || this.restarting.has(employeeId)) return;
    const s = this.core.runningSessionOf(employeeId);
    if (!s) return void this.restartWhy.delete(employeeId);
    this.restarting.add(employeeId);
    this.restartWhy.delete(employeeId);
    try {
      this.core.audit('office', 'session.restarted_for_change', s.id, { employee: e.name, why });
      this.core.event({ type: 'session.started', source: 'server', summary: `${e.name}'s session is being started again: ${why.replace(/\byour\b/g, 'their').replace(/\byou were\b/g, 'they were')}`, employeeId, sessionId: s.id, hostId: s.hostId, data: { restartedFor: why } });
      await this.stop(employeeId, { actor: 'office', reason: 'started again for a change of settings' });
      await this.wake(employeeId, 'a change of their settings');
      // Somebody in the middle of a task is told to go on; somebody idle needs no message (it would only cost a turn).
      const task = this.eng.tasks.currentTask(employeeId);
      const refused = this.refusedTurn.delete(employeeId);
      if (!task && refused) this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: employeeId, kind: 'system', taskId: null, body: `Your session was started again because ${why}. Your last turn was refused for that limit: go on with what you were asked before it, from where you were.` });
      if (task) this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: employeeId, kind: 'system', taskId: task.id, body: `Your session was started again because ${why}. Go on with ${task.key} "${truncate(task.title, 80)}" from where you were.` });
    } catch (err) {
      this.core.log('warn', `restarting ${e.name} for a change of settings: ${(err as Error).message}`);
    } finally {
      this.restarting.delete(employeeId);
    }
  }

  /** After a machine has reported its sessions: those of its employees that wait for a new start and are between turns get it now. */
  private restartIdleOn(hostId: string): void {
    // (Asking each running session of this machine also notices one whose mode no longer fits its employee's level.)
    for (const s of this.core.sessions.filter((x) => x.hostId === hostId && x.status === 'running')) this.restartDue(s.id);
    for (const id of [...this.restartWhy.keys()]) {
      const s = this.core.runningSessionOf(id);
      if (s && s.hostId === hostId && s.inTurn !== true) void this.restartNow(id);
    }
  }

  /** Sessions that could not reach the office's own tools (their Claude Code reports the connection gone). */
  private unreachable = new Set<string>();
  /** When each employee's session was last started again for that, most recent last. */
  private reconnects = new Map<string, number[]>();

  /** A tool of the office failed in this session because the office could not be reached from it. */
  onOfficeUnreachable(session: AgentSession): void {
    if (session.status !== 'running' || this.unreachable.has(session.id)) return;
    this.unreachable.add(session.id);
    this.core.log('warn', `${this.core.employees.get(session.employeeId)?.name ?? 'A session'} cannot reach the office's tools from its session; it is started again when the turn ends`);
  }

  cutOff(sessionId: string): boolean {
    return this.unreachable.has(sessionId);
  }

  /**
   * Start again the session of an employee who was cut off from the office's tools: the same conversation, with the
   * connection made anew (the address and token a session uses are given to it at start). At most twice an hour per
   * employee; after that the owner is told, because something on that machine needs a person.
   */
  async reconnect(employeeId: string): Promise<void> {
    const e = this.core.employees.get(employeeId);
    const s = this.core.runningSessionOf(employeeId);
    if (!e || !s || !this.unreachable.has(s.id)) return;
    this.unreachable.delete(s.id);
    const host = this.core.hosts.get(s.hostId);
    const recent = (this.reconnects.get(employeeId) ?? []).filter((t) => Date.now() - t < 60 * 60_000);
    if (recent.length >= 2) {
      if (recent.length === 2) {
        this.reconnects.set(employeeId, [...recent, Date.now()]);
        this.core.event({ type: 'session.cut_off', source: 'server', summary: `${e.name}'s session still cannot reach the office's tools after being started again twice`, employeeId, sessionId: s.id, hostId: s.hostId, data: { gaveUp: true } });
        this.eng.comms.notify({ kind: 'blocked', severity: 'warning', employeeId, hostId: s.hostId, title: `${e.name} cannot reach the office from ${host?.name ?? 'their machine'}`, body: `Their session was started again twice and its Claude Code still reports the office's tools as not connected, so they cannot finish, ask or report anything. Look at ${host?.name ?? 'that machine'}: is the office reachable from it, and (a member's computer) is the desktop app open and up to date?` });
      }
      return;
    }
    this.reconnects.set(employeeId, [...recent, Date.now()]);
    this.core.audit('office', 'session.reconnected', s.id, { employee: e.name });
    this.core.event({ type: 'session.cut_off', source: 'server', summary: `${e.name}'s session lost its connection to the office's tools; it is being started again with the same conversation`, employeeId, sessionId: s.id, hostId: s.hostId, data: { gaveUp: false } });
    try {
      await this.stop(employeeId, { actor: 'office', reason: 'cut off from the office; starting again' });
      await this.wake(employeeId, 'a new connection to the office');
      const task = this.eng.tasks.currentTask(employeeId);
      this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: employeeId, kind: 'system', taskId: task?.id ?? null, body: `Your session had lost its connection to the office (its tools and the vault did not answer), so it was started again. They work now.${task ? ` Go on with ${task.key} "${truncate(task.title, 80)}" from where you were: finish what was waiting for the office, then complete_task.` : ''}` });
    } catch (err) {
      this.core.log('warn', `reconnecting ${e.name}: ${(err as Error).message}`);
    }
  }

  /** What each machine last said about who is logged in to which account folder. */
  private logins = new Map<string, { loggedIn: boolean; email: string | null; login: string; at: number }>();
  private movedAt = new Map<string, number>();
  private failingOver = false;

  /**
   * What a machine has just said about an account is kept: for the list and for choosing (in memory), and — who is
   * signed in and whose models it talks to — with the account's record, so that it is known by its e-mail address
   * and not by its folder after a restart too, before any session on it has reported.
   */
  private noteAccount(hostId: string, a: AccountInfo): void {
    const key = `${hostId}|${a.dir ?? 'default'}`;
    this.logins.set(key, { loggedIn: a.loggedIn, email: a.email, login: a.login, at: Date.now() });
    if (a.error) return;
    this.loadAccounts();
    const row = this.accounts.get(key) ?? { key, hostId, configDir: a.dir ?? null, email: null, organization: null, fiveHour: null, sevenDay: null, reportedAt: null, reportedBy: null, employeeIds: [] };
    const provider = a.provider ?? 'anthropic';
    const next = { ...row, email: a.email ?? (a.loggedIn ? row.email : null), organization: a.organization ?? (a.loggedIn ? row.organization : null), provider, endpoint: a.endpoint ?? null };
    if (next.email === row.email && next.organization === row.organization && next.provider === (row.provider ?? null) && (next.endpoint ?? null) === (row.endpoint ?? null) && this.accounts.has(key)) return;
    this.accounts.set(key, next);
    this.core.store.kvSet('accounts', [...this.accounts.values()]);
    // The folder now talks to another service: whoever runs there with MEN is started again without it (docs/MEN.md).
    if (provider !== 'anthropic')
      for (const e of this.core.employees.filter((x) => !x.archived && x.hostId === hostId)) {
        const s = this.core.runningSessionOf(e.id);
        if (s?.men && (s.claudeConfigDir ?? null) === (a.dir ?? null)) this.restartForChange(e.id, 'your account talks to another service now: MEN is not for it');
      }
  }

  /** Ask a machine about its account folders (`prepare`: make the ones that are missing). Remembered for the list and for choosing. */
  async checkAccounts(hostId: string, dirs: Array<string | null>, prepare = false): Promise<AccountInfo[]> {
    const res = await this.core.agents.rpc<{ accounts: AccountInfo[] }>(hostId, { method: 'claude.accounts', params: { dirs, prepare } }, 10_000);
    for (const a of res.accounts) this.noteAccount(hostId, a);
    return res.accounts;
  }

  /**
   * Who is signed in to each account of a machine, asked when the machine comes into the office: its default login,
   * the accounts on its list and whatever folder an employee there is on. So that every account has its name from
   * the start.
   */
  async learnAccounts(hostId: string, also: string[] = []): Promise<void> {
    const host = this.core.hosts.get(hostId);
    if (!host || !this.core.agents.isOnline(hostId)) return;
    const dirs = new Set<string | null>([null, ...(host.claudeAccounts ?? []), ...also]);
    for (const e of this.core.employees.filter((x) => !x.archived && x.hostId === hostId && !!x.claudeConfigDir)) dirs.add(e.claudeConfigDir!);
    await this.checkAccounts(hostId, [...dirs]);
  }

  /** The folder of an account an owner names (`~/.claude-2`), or the next free one of that kind when they name none. */
  private accountFolder(host: Host, rawDir: string | null | undefined, stem: string | null = '~/.claude'): string {
    let dir = stripEnd(String(rawDir ?? '').trim(), '/');
    // (`stem` null: the folder has to be named.)
    if (!dir && stem) {
      const taken = new Set<string>([...(host.claudeAccounts ?? []), ...this.core.employees.filter((e) => e.hostId === host.id && !!e.claudeConfigDir).map((e) => e.claudeConfigDir!)]);
      // (`~/.claude` itself is the default login: an account of Anthropic's starts at `-2`, another service's at its own name.)
      for (let i = stem === '~/.claude' ? 2 : 1; ; i++) {
        dir = i === 1 ? stem : `${stem}-${i}`;
        if (!taken.has(dir)) break;
      }
    }
    if (!/^~\/[A-Za-z0-9._@+-]+$/.test(dir)) throw new EngineError('an account folder is a folder in the home of the machine\'s user, like ~/.claude-2');
    if (dir === '~/.claude') throw new EngineError('~/.claude is the machine\'s default account; it is there already');
    if (!this.core.agents.isOnline(host.id)) throw new EngineError(`${host.name} is offline`);
    return dir;
  }

  private listAccount(host: Host, dir: string, actor: string, how: Record<string, unknown> = {}): void {
    if ((host.claudeAccounts ?? []).includes(dir)) return;
    host.claudeAccounts = [...(host.claudeAccounts ?? []), dir];
    this.core.put('host', host);
    this.core.audit(actor, 'account.added', host.id, { dir, ...how });
  }

  /**
   * Add a Claude account to a machine: a config folder of its own (`~/.claude-2`). The folder is made there, sharing
   * the conversations of the default account; somebody then signs in to it once — from the office (`accountLogin`),
   * or on that machine (the answer says with which command). From then on employees can be put on it, and are
   * moved to it when theirs runs out.
   */
  async addAccount(hostId: string, rawDir: string, actor = 'owner'): Promise<{ dir: string; loggedIn: boolean; email: string | null; login: string }> {
    const host = this.core.hosts.require(hostId);
    const dir = this.accountFolder(host, rawDir, null);
    const [a] = await this.checkAccounts(hostId, [dir], true);
    if (!a || a.error) throw new EngineError(a?.error ?? `${host.name} did not answer`);
    this.listAccount(host, dir, actor);
    return { dir, loggedIn: a.loggedIn, email: a.email, login: a.login };
  }

  /**
   * Signing in to a Claude account without leaving the office. `start` (with no folder: a new account, in the next
   * free folder) has the machine run Claude Code's own sign-in in a terminal of its own; `screen` says what that
   * terminal shows; `input` types a line (the code the sign-in page gives) or presses a key there; `stop` ends it.
   * The office passes on what the owner types and what the terminal shows, and keeps neither.
   */
  async accountLogin(hostId: string, p: { op: 'start' | 'screen' | 'input' | 'stop'; dir?: string | null; fresh?: boolean; text?: string; key?: string; email?: string }, actor = 'owner'): Promise<AccountLogin> {
    const host = this.core.hosts.require(hostId);
    if (!this.core.agents.isOnline(hostId)) throw new EngineError(`${host.name} is offline`);
    // null: the machine's default login. A new account: `fresh`, in the folder named or the next free one.
    let dir: string | null = p.dir ? stripEnd(String(p.dir).trim(), '/') : null;
    if (p.op === 'start' && (p.fresh || dir)) {
      dir = this.accountFolder(host, dir);
      if (dir && !(host.claudeAccounts ?? []).includes(dir)) this.listAccount(host, dir, actor, { signIn: 'from the office' });
    }
    let res: AccountLogin;
    try {
      res = await this.core.agents.rpc<AccountLogin>(hostId, { method: 'claude.login', params: { op: p.op, dir, ...(p.text !== undefined ? { text: String(p.text).slice(0, 4096) } : {}), ...(p.key ? { key: String(p.key) } : {}), ...(p.email ? { email: String(p.email).slice(0, 200) } : {}) } }, 15_000);
    } catch (e) {
      if (/unknown|unsupported|not implemented/i.test((e as Error).message)) throw new EngineError(`${host.name} runs an older agent that cannot sign in from the office: update it, or sign in on that machine`);
      throw e;
    }
    this.noteAccount(hostId, res.account);
    if (p.op === 'start') this.core.audit(actor, 'account.login_started', hostId, { dir: dir ?? 'default' });
    return res;
  }

  /**
   * Connecting ChatGPT on a machine from the office (docs/CODEX.md): installing Codex there, or its device-code
   * sign-in. Whether the machine can now run ChatGPT employees is taken from the answer at once, not at the
   * machine's next connection.
   */
  async codexLogin(hostId: string, p: { op: 'install' | 'start' | 'screen' | 'input' | 'stop'; key?: string; dir?: string | null; fresh?: boolean }, actor = 'owner'): Promise<CodexLogin> {
    const host = this.core.hosts.require(hostId);
    if (!this.core.agents.isOnline(hostId)) throw new EngineError(`${host.name} is offline`);
    if (!['install', 'start', 'screen', 'input', 'stop'].includes(p.op)) throw new EngineError('unknown step');
    // Which ChatGPT account: the machine's own (null), one of the office's, or — `fresh` — a new one, whose folder the
    // office chooses (`~/.codex-2`, `-3`, …) and puts on the machine's list.
    let dir = codexDirOf(p.dir);
    if (p.op === 'start' && p.fresh && !dir) {
      const taken = new Set<string>([...(host.codexAccounts ?? []), ...this.core.employees.filter((e) => e.hostId === hostId && !!e.codexHome).map((e) => e.codexHome!)]);
      for (let i = 2; ; i++) if (!taken.has((dir = `~/.codex-${i}`))) break;
    }
    if (p.op === 'start' && dir && !(host.codexAccounts ?? []).includes(dir)) {
      host.codexAccounts = [...(host.codexAccounts ?? []), dir];
      this.core.put('host', host);
      this.core.audit(actor, 'codex.account_added', hostId, { dir });
    }
    let res: CodexLogin;
    try {
      res = await this.core.agents.rpc<CodexLogin>(hostId, { method: 'codex.login', params: { op: p.op, dir, ...(p.key ? { key: String(p.key).slice(0, 20) } : {}) } }, 20_000);
    } catch (e) {
      if (/unknown|unsupported|not implemented/i.test((e as Error).message)) throw new EngineError(`${host.name} runs an older agent that cannot connect ChatGPT from the office: update the app there, or sign in to Codex on that machine`);
      throw e;
    }
    if (host.info && JSON.stringify([host.info.runtimes, host.info.codex]) !== JSON.stringify([res.runtimes, res.codex])) {
      host.info = { ...host.info, runtimes: res.runtimes, codex: res.codex };
      this.core.put('host', host);
    }
    if (p.op === 'install') this.core.audit(actor, 'codex.install_started', hostId, {});
    if (p.op === 'start') this.core.audit(actor, 'codex.login_started', hostId, { dir: dir ?? 'default' });
    // (An agent from before several accounts answers without `account`: it is the machine's own.)
    return { ...res, account: res.account ?? { dir: null, signedIn: res.codex.signedIn, via: res.codex.via, email: res.codex.email, plan: res.codex.plan } };
  }

  /**
   * The ChatGPT accounts of the machines (Company → AI Providers → ChatGPT): on each, the machine's own Codex login and
   * the office's folders on its list or that somebody is on — who is signed in (asked of the machine when it is in the
   * office) and who works on each.
   */
  async chatgptAccounts(hostIds: string[]): Promise<ChatGPTAccountRow[]> {
    const rows: ChatGPTAccountRow[] = [];
    await Promise.all(hostIds.map(async (hostId) => {
      const host = this.core.hosts.get(hostId);
      if (!host) return;
      const codex = this.core.employees.filter((e) => !e.archived && e.hostId === hostId && e.executionMode === 'codex_managed');
      const dirs: Array<string | null> = [null, ...new Set([...(host.codexAccounts ?? []), ...codex.map((e) => e.codexHome ?? null).filter((d): d is string => !!d)])];
      let known: CodexAccountLogin[] | null = null;
      if (this.core.agents.isOnline(hostId) && host.info?.codex) {
        try {
          known = (await this.core.agents.rpc<{ accounts: CodexAccountLogin[] }>(hostId, { method: 'codex.accounts', params: { dirs } }, 10_000)).accounts;
        } catch {
          known = null;
        }
      }
      for (const dir of dirs) {
        const k = known?.find((a) => (a.dir ?? null) === dir);
        // (An agent that knows only the machine's own login still says who that is.)
        const own = !k && dir === null && host.info?.codex ? { signedIn: host.info.codex.signedIn, via: host.info.codex.via, email: host.info.codex.email, plan: host.info.codex.plan } : null;
        rows.push({
          hostId,
          dir,
          listed: !!dir && (host.codexAccounts ?? []).includes(dir),
          signedIn: k?.signedIn ?? own?.signedIn ?? false,
          via: k?.via ?? own?.via ?? null,
          email: k?.email ?? own?.email ?? null,
          plan: k?.plan ?? own?.plan ?? null,
          ...(k?.error ? { error: k.error } : {}),
          ...(!k && !own ? { unknown: true } : {}),
          employeeIds: codex.filter((e) => (e.codexHome ?? null) === dir).map((e) => e.id),
        });
      }
    }));
    return rows;
  }

  /** Takes a ChatGPT account the office made off a machine's list — nobody may be on it. Nothing on the machine is deleted. */
  removeChatGPTAccount(hostId: string, rawDir: string, actor = 'owner'): void {
    const host = this.core.hosts.require(hostId);
    const dir = codexDirOf(rawDir);
    if (!dir || !(host.codexAccounts ?? []).includes(dir)) throw new EngineError('that account is not on the list of this machine');
    const on = this.core.employees.filter((e) => !e.archived && e.hostId === hostId && e.executionMode === 'codex_managed' && e.codexHome === dir);
    if (host.lent?.[dir]) throw new EngineError('that account was lent to this machine: Return it instead (its folder is then deleted there)');
    if (on.length) throw new EngineError(`${on.map((e) => e.name).join(', ')} ${on.length === 1 ? 'works' : 'work'} on it: put them on another account first`);
    host.codexAccounts = (host.codexAccounts ?? []).filter((d) => d !== dir);
    this.core.put('host', host);
    this.core.audit(actor, 'codex.account_removed', hostId, { dir });
  }

  /**
   * Lend an account one machine of the office uses to another (docs/ACCOUNTS.md, "Lending an account to another
   * machine"; T-1730): the other machine signs in to it, from the office, in a folder of its own — Claude Code's own
   * sign-in for a Claude account, Codex's device code for a ChatGPT one. It gets a login of its own (its own tokens,
   * refreshed by it alone), so neither side's refresh can sign the other out and nothing secret leaves either machine
   * or passes through the office; the allowance is the account's, shared. From then on the account is one more of that
   * machine's (failover, Move, Settings). An owner's alone (routes without a rule in `access.ts`); on the record and in
   * the owners' Inbox.
   */
  async lendAccount(toHostId: string, p: { service: 'claude' | 'chatgpt'; fromHostId: string; fromDir?: string | null }, actor = 'owner'): Promise<{ dir: string; email: string | null }> {
    const to = this.core.hosts.require(toHostId);
    const from = this.core.hosts.require(p.fromHostId);
    if (to.id === from.id) throw new EngineError('that account is on this machine already');
    if (to.status === 'revoked') throw new EngineError(`${to.name} is no longer in the office`);
    if (!this.core.agents.isOnline(to.id)) throw new EngineError(`${to.name} is offline: the login is copied there, so it has to be in the office`);
    if (!this.core.agents.isOnline(from.id)) throw new EngineError(`${from.name} is offline: the login is copied from there, so it has to be in the office`);
    const chatgpt = p.service === 'chatgpt';
    const fromDir = chatgpt ? codexDirOf(p.fromDir) : p.fromDir ? stripEnd(String(p.fromDir).trim(), '/') : null;
    if (fromDir && !(chatgpt ? from.codexAccounts ?? [] : from.claudeAccounts ?? []).includes(fromDir)) throw new EngineError(`that is not an account of ${from.name}`);
    // Claude Code on a Mac keeps its login in the Keychain, not in a file: there is nothing to copy from it, and a copy
    // put in a file there would not be the one it reads.
    const mac = [from, to].find((x) => x.info?.platform === 'darwin');
    if (!chatgpt && mac) throw new EngineError(`${mac.name} is a Mac, where Claude Code keeps its login in the Keychain: a Claude account cannot be lent from or to it`);
    // The login itself, from the machine it is on: passed straight to the other machine, never kept by the office.
    const old = (e: unknown, who: Host) => (/unknown|unsupported|not implemented/i.test((e as Error).message) ? new EngineError(`${who.name} runs an older agent that cannot lend an account: update the app there`) : e);
    const login = await this.core.agents.rpc<{ files: { login: string; account?: unknown } }>(from.id, { method: 'account.export', params: { service: p.service, dir: fromDir, full: true } }, 15_000).catch((e) => {
      throw old(e, from);
    });
    if (!login?.files) throw new EngineError(`nobody is signed in to that account on ${from.name}`);
    let email: string | null = null;
    if (chatgpt) email = (await this.chatgptAccounts([from.id]).catch(() => [])).find((r) => r.hostId === from.id && (r.dir ?? null) === fromDir)?.email ?? null;
    else {
      this.loadAccounts();
      email = this.accounts.get(`${from.id}|${fromDir ?? 'default'}`)?.email ?? ((login.files.account as { emailAddress?: unknown } | undefined)?.emailAddress as string | undefined) ?? null;
    }
    let dir: string;
    if (chatgpt) {
      const taken = new Set<string>([...(to.codexAccounts ?? []), ...(to.forget ?? []), ...this.core.employees.filter((e) => e.hostId === to.id && !!e.codexHome).map((e) => e.codexHome!)]);
      for (let i = 2; ; i++) if (!taken.has((dir = `~/.codex-${i}`))) break;
    } else dir = this.accountFolder(to, null);
    await this.core.agents.rpc(to.id, { method: 'account.import', params: { service: p.service, dir, files: login.files } }, 15_000).catch((e) => {
      throw old(e, to);
    });
    const host = this.core.hosts.require(to.id);
    if (chatgpt) {
      if (!(host.codexAccounts ?? []).includes(dir)) host.codexAccounts = [...(host.codexAccounts ?? []), dir];
      this.core.audit(actor, 'codex.account_added', to.id, { dir, lentFrom: from.name });
    } else this.listAccount(host, dir, actor, { lentFrom: from.name });
    const lent: LentAccount = { service: p.service, fromHostId: from.id, fromHost: from.name, fromDir, email, by: actor, at: nowIso() };
    host.lent = { ...(host.lent ?? {}), [dir]: lent };
    this.core.put('host', host);
    if (!chatgpt) void this.checkAccounts(to.id, [dir]).catch(() => undefined);
    const what = `${chatgpt ? 'ChatGPT' : 'Claude'} account ${email ?? fromDir ?? 'default'} of ${from.name}`;
    this.core.audit(actor, 'account.lent', to.id, { service: p.service, dir, from: from.name, fromDir: fromDir ?? 'default', email });
    this.eng.comms.notify({ kind: 'security', severity: 'info', title: `The ${what} was lent to ${to.name}`, body: `Its login was copied to ${to.name} (${dir}) and is ready there; the office keeps the two copies in step when either side refreshes it. Return it from Company → AI Providers.`, hostId: to.id });
    return { dir, email };
  }

  /**
   * Of two copies of one login, write the newer over the older. `missing` (the agent says there is none) gets the
   * other's; an error on either side, or an age that cannot be told, copies nothing — never guess, never write over a
   * login that may be the only valid one. `still`: asked again right before writing (the loan may be gone meanwhile).
   */
  private async copyNewer(service: 'claude' | 'chatgpt', a: { hostId: string; dir: string | null }, b: { hostId: string; dir: string | null }, still: () => boolean = () => true, only?: 'a-to-b' | 'b-to-a'): Promise<'same' | 'copied' | 'skipped'> {
    type Seen = { missing: true } | { stamp: number; hash: string };
    const ask = (x: { hostId: string; dir: string | null }) => this.core.agents.rpc<Seen>(x.hostId, { method: 'account.export', params: { service, dir: x.dir } }, 15_000);
    const [sa, sb] = await Promise.all([ask(a), ask(b)]); // (an error on either side throws: nothing is copied)
    const ma = 'missing' in sa;
    const mb = 'missing' in sb;
    if (ma && mb) return 'same';
    if (!ma && !mb && sa.hash === sb.hash) return 'same';
    if ((!ma && !sa.stamp) || (!mb && !sb.stamp)) throw new Error('cannot compare, skipped');
    // (Equal ages with different contents — rare — go to `a`: in the sync that is the lending side.)
    const aNewer = mb || (!ma && sa.stamp >= (sb as { stamp: number }).stamp);
    const [src, dst] = aNewer ? [a, b] : [b, a];
    if ((only === 'a-to-b' && src !== a) || (only === 'b-to-a' && src !== b)) return 'skipped';
    if (!still()) return 'skipped';
    const full = await this.core.agents.rpc<{ files: { login: string; account?: unknown } }>(src.hostId, { method: 'account.export', params: { service, dir: src.dir, full: true } }, 15_000);
    if (!full?.files) throw new Error('the login could not be read');
    await this.core.agents.rpc(dst.hostId, { method: 'account.import', params: { service, dir: dst.dir, files: full.files } }, 15_000);
    this.core.log?.('info', `lent ${service} login: ${this.core.hosts.get(src.hostId)?.name} → ${this.core.hosts.get(dst.hostId)?.name}`);
    return 'copied';
  }

  /**
   * Keep the copies of each lent login in step (every minute, and when a machine comes back). Claude Code and Codex
   * refresh their tokens themselves, and a refresh replaces the refresh token: the copy that was not refreshed would
   * be signed out at its next refresh. So whichever side holds the newer login, the other gets it. Only how new each
   * is and a fingerprint are asked for; the login itself crosses only when they differ, and the office keeps none.
   */
  async syncLent(onlyHostId?: string): Promise<number> {
    let copied = 0;
    // Returned accounts still waiting for their copy back to the lender (it was away, or the copy failed): tried again.
    for (const host of this.core.hosts.all()) if (host.forget?.length && this.core.agents.isOnline(host.id)) await this.forgetReturned(host.id).catch(() => false);
    for (const host of this.core.hosts.all()) {
      for (const [dir, lent] of Object.entries(host.lent ?? {})) {
        if (onlyHostId && host.id !== onlyHostId && lent.fromHostId !== onlyHostId) continue;
        if (!this.core.agents.isOnline(host.id) || !this.core.agents.isOnline(lent.fromHostId)) continue;
        const a = { hostId: lent.fromHostId, dir: lent.fromDir };
        const b = { hostId: host.id, dir };
        try {
          if ((await this.copyNewer(lent.service, a, b, () => !!this.core.hosts.get(host.id)?.lent?.[dir])) === 'copied') copied++;
        } catch (e) {
          this.core.audit('office', 'account.sync_failed', host.id, { dir, error: truncate((e as Error).message, 200) });
        }
      }
    }
    return copied;
  }

  /**
   * Give a lent account back: its people go to the machine's own login (their sessions start again there), it leaves
   * the machine's list, and its folder — the borrower's login — is deleted there, at once or when the machine is next
   * in the office. (The account's own login, on the machine it was lent from, is not touched.)
   */
  async returnAccount(hostId: string, rawDir: string, actor = 'owner'): Promise<{ moved: number; deleted: boolean }> {
    const host = this.core.hosts.require(hostId);
    const dir = stripEnd(String(rawDir ?? '').trim(), '/');
    const lent = host.lent?.[dir];
    if (!lent) throw new EngineError('that account was not lent to this machine');
    const chatgpt = lent.service === 'chatgpt';
    const on = this.core.employees.filter((e) => !e.archived && e.hostId === hostId && (chatgpt ? e.executionMode === 'codex_managed' && e.codexHome === dir : (e.claudeConfigDir ?? null) === dir));
    for (const e of on) this.eng.employees.update(e.id, chatgpt ? { codexHome: null } : { claudeConfigDir: null }, actor);
    const h = this.core.hosts.require(hostId);
    if (chatgpt) h.codexAccounts = (h.codexAccounts ?? []).filter((d) => d !== dir);
    else h.claudeAccounts = (h.claudeAccounts ?? []).filter((d) => d !== dir);
    const { [dir]: _gone, ...rest } = h.lent ?? {};
    h.lent = rest;
    h.forget = [...new Set([...(h.forget ?? []), dir])];
    // One last copy back to the lender before the folder goes, if this side refreshed last (`forgetReturned`).
    h.returning = { ...(h.returning ?? {}), [dir]: lent };
    this.core.put('host', h);
    const deleted = await this.forgetReturned(hostId);
    const what = `${chatgpt ? 'ChatGPT' : 'Claude'} account ${lent.email ?? lent.fromDir ?? 'default'} of ${lent.fromHost}`;
    this.core.audit(actor, 'account.returned', hostId, { service: lent.service, dir, from: lent.fromHost, employees: on.map((e) => e.name), deleted });
    this.eng.comms.notify({ kind: 'security', severity: 'info', title: `The ${what} was returned from ${h.name}`, body: `${on.length ? `${on.map((e) => e.name).join(', ')} went back to ${h.name}'s own login. ` : ''}${deleted ? `Its folder ${dir} was deleted there.` : `Its folder ${dir} is deleted there when ${h.name} is next in the office.`}`, hostId });
    return { moved: on.length, deleted };
  }

  /** One run of `forgetReturned` per machine at a time: Return, the minute's sync and a connection may all start one. */
  private forgetting = new Map<string, Promise<boolean>>();

  /** Delete the folders of returned accounts on a machine that is in the office (`Host.forget`). True when none is left. */
  forgetReturned(hostId: string): Promise<boolean> {
    const run = (this.forgetting.get(hostId) ?? Promise.resolve(true)).catch(() => false).then(() => this.forgetReturnedNow(hostId));
    this.forgetting.set(hostId, run);
    void run.finally(() => {
      if (this.forgetting.get(hostId) === run) this.forgetting.delete(hostId);
    }).catch(() => undefined);
    return run;
  }

  private async forgetReturnedNow(hostId: string): Promise<boolean> {
    const host = this.core.hosts.get(hostId);
    if (!host?.forget?.length) return true;
    if (!this.core.agents.isOnline(hostId)) return false;
    const list = [...host.forget]; // (what this run handles: the stored list may grow while it works)
    const left: string[] = [];
    for (const dir of list) {
      // A refresh made only here must reach the lender first, or the lender would be left with a dead login. Until
      // that copy back is done (the lender in the office, the copy written), the folder stays.
      const lent = host.returning?.[dir];
      if (lent) {
        if (!this.core.agents.isOnline(lent.fromHostId)) {
          // (Counted toward the day like a failure, so a lender away for days is not a silent copy; not audited each minute.)
          this.returnFailed(hostId, dir, `${lent.fromHost} is not in the office`, false);
          left.push(dir);
          continue;
        }
        try {
          await this.copyNewer(lent.service, { hostId: hostId, dir }, { hostId: lent.fromHostId, dir: lent.fromDir }, () => true, 'a-to-b');
        } catch (e) {
          this.returnFailed(hostId, dir, truncate((e as Error).message, 200));
          left.push(dir);
          continue;
        }
      }
      try {
        await this.core.agents.rpc(hostId, { method: 'account.forget', params: { dir } }, 15_000);
      } catch (e) {
        // (An agent from before lending cannot: it is said in the log, and tried again at its next connection.)
        this.core.audit('office', 'account.forget_failed', hostId, { dir, error: truncate((e as Error).message, 200) });
        left.push(dir);
      }
    }
    // Only the folders handled here leave the lists: one returned meanwhile stays on them (read again, not overwritten).
    const h = this.core.hosts.require(hostId);
    const done = list.filter((d) => !left.includes(d));
    h.forget = (h.forget ?? []).filter((d) => !done.includes(d));
    if (h.returning) for (const d of done) delete h.returning[d];
    this.core.put('host', h);
    return !h.forget.length;
  }

  /**
   * The copy back before a Return failed: audited, but only for the first day — after 24 h of failing the owners are
   * told once that the login copy is still on that machine, and the audit stops repeating it. The folder stays and a
   * later success still deletes it. (The time survives a restart: it is kept with the return.)
   */
  private returnFailed(hostId: string, dir: string, reason: string, audit = true): void {
    const h = this.core.hosts.require(hostId);
    const r = h.returning?.[dir];
    if (!r) return;
    const now = Date.now();
    if (!r.failingSince) {
      r.failingSince = new Date(now).toISOString();
      this.core.put('host', h);
    }
    if (r.told) return;
    if (now - Date.parse(r.failingSince) < 24 * 3600_000) {
      if (audit) this.core.audit('office', 'account.sync_failed', hostId, { dir, error: reason, returning: true });
      return;
    }
    r.told = true;
    this.core.put('host', h);
    this.core.audit('office', 'account.return_stuck', hostId, { dir, error: reason });
    this.eng.comms.notify({ kind: 'security', severity: 'warning', title: `The login copy on ${h.name} was not removed`, body: `The account returned from ${h.name} (${dir}) is still there: for a day its login could not be copied back to ${r.fromHost} first (${reason}), and deleting it before that could sign ${r.fromHost} out. The office keeps trying; you can remove the folder on ${h.name} yourself once ${r.fromHost} is signed in again.`, hostId: h.id });
  }

  /** Puts everybody on one ChatGPT account of a machine on another of the same machine (their sessions start again there). */
  moveChatGPTAccount(hostId: string, rawFrom: string | null, rawTo: string | null, actor = 'owner'): number {
    const host = this.core.hosts.require(hostId);
    const from = codexDirOf(rawFrom);
    const to = codexDirOf(rawTo);
    if (from === to) throw new EngineError('that is the same account');
    if (to && !(host.codexAccounts ?? []).includes(to)) throw new EngineError('that account is not on the list of this machine');
    const on = this.core.employees.filter((e) => !e.archived && e.hostId === hostId && e.executionMode === 'codex_managed' && (e.codexHome ?? null) === from);
    for (const e of on) this.eng.employees.update(e.id, { codexHome: to }, actor);
    this.core.audit(actor, 'codex.account_moved', hostId, { from: from ?? 'default', to: to ?? 'default', employees: on.map((e) => e.name) });
    return on.length;
  }

  /**
   * An account of another service that speaks Claude Code's protocol — Z.AI's GLM Coding Plan: a config folder whose
   * own settings name the service and hold its API key. The key goes from the owner to that machine and is written
   * there; the office does not keep it, log it or send it to anybody.
   */
  async addProviderAccount(hostId: string, p: { dir?: string | null; provider: ServiceProvider; token: string; baseUrl?: string; models?: { opus?: string; sonnet?: string; haiku?: string } }, actor = 'owner'): Promise<AccountInfo> {
    const host = this.core.hosts.require(hostId);
    if (!['zai', 'deepseek', 'openai', 'custom'].includes(p.provider)) throw new EngineError('unknown kind of account');
    const token = String(p.token ?? '').trim();
    if (!token) throw new EngineError('the API key is missing');
    if (/\s/.test(token) || token.length > 512) throw new EngineError('that does not look like an API key');
    // Another service's own address (https), or — OpenAI, or any other — a proxy on that machine (http://127.0.0.1:…).
    const address = String(p.baseUrl ?? '').trim();
    if ((p.provider === 'custom' || p.provider === 'openai') && !/^https:\/\/[^\s]+$/.test(address) && !/^http:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d{1,5})?(\/[^\s]*)?$/.test(address)) throw new EngineError('the address of the service must begin with https:// — or be a proxy on that machine, http://127.0.0.1:…');
    const dir = this.accountFolder(host, p.dir, ({ zai: '~/.claude-zai', deepseek: '~/.claude-deepseek', openai: '~/.claude-openai', custom: '~/.claude-other' } as const)[p.provider]);
    let res: { account: AccountInfo };
    try {
      res = await this.core.agents.rpc<{ account: AccountInfo }>(hostId, { method: 'claude.provider', params: { dir, provider: p.provider, token, ...(p.baseUrl ? { baseUrl: String(p.baseUrl) } : {}), ...(p.models ? { models: p.models } : {}) } }, 15_000);
    } catch (e) {
      if (/unknown|unsupported|not implemented/i.test((e as Error).message)) throw new EngineError(`${host.name} runs an older agent that cannot set up such an account: update it first`);
      throw e;
    }
    if (res.account.error) throw new EngineError(res.account.error);
    this.noteAccount(hostId, res.account);
    this.listAccount(host, dir, actor, { provider: p.provider });
    return res.account;
  }

  /** Take an account off a machine's list. Nobody may be on it. Nothing on the machine is deleted. */
  removeAccount(hostId: string, dir: string, actor = 'owner'): void {
    const host = this.core.hosts.require(hostId);
    const on = this.core.employees.filter((e) => !e.archived && e.hostId === hostId && (e.claudeConfigDir ?? null) === dir);
    if (host.lent?.[dir]) throw new EngineError('that account was lent to this machine: Return it instead (its folder is then deleted there)');
    if (on.length) throw new EngineError(`${on.map((e) => e.name).join(', ')} ${on.length === 1 ? 'is' : 'are'} on that account; put them on another first`);
    host.claudeAccounts = (host.claudeAccounts ?? []).filter((d) => d !== dir);
    this.core.put('host', host);
    this.core.audit(actor, 'account.removed', hostId, { dir });
  }

  /**
   * Employees whose Claude account has used up its allowance are put on another account of the same machine that
   * has room and somebody logged in, and their session is started again there — continuing the conversation where
   * the two accounts share their conversations (accounts added through the office do). Nobody is moved twice within
   * ten minutes, and nobody is moved back by this when the first account resets.
   */
  async failover(force?: { key: string; actor: string }): Promise<number> {
    if (this.failingOver) return 0;
    if (!force && this.core.settings.accountFailover === false) return 0;
    this.failingOver = true;
    let moved = 0;
    try {
      const accounts = this.accountUsage();
      // Asked for by an owner ("move them now"): that one account, whatever its figures say.
      // (Also an account on which only one model's week is used up: those who think with that model move, the rest stay.)
      const fullFor = (a: AccountUsage, family: string) => !!family && !!a.modelWeeks?.[family] && weekFull(a.modelWeeks[family]!);
      const spent = accounts.filter((a) => (force ? a.key === force.key : a.exhausted || Object.values(a.modelWeeks ?? {}).some(weekFull)) && a.employeeIds.length > 0);
      for (const from of spent) {
        if (!this.core.agents.isOnline(from.hostId)) continue;
        // The same service only: nobody is taken from Claude to another service's models (or back) by the office itself.
        // And only onto an account with room enough not to run out next (`OwnerSettings.accountFailoverRoom`).
        const others = accounts.filter((a) => a.hostId === from.hostId && a.key !== from.key && !a.exhausted && (a.provider ?? 'anthropic') === (from.provider ?? 'anthropic') && (!!force || this.hasRoom(a)));
        if (!others.length) continue;
        // Who is really logged in, asked now (a folder that was added and never logged in to cannot take anybody).
        const fresh = await this.checkAccounts(from.hostId, others.map((a) => a.configDir)).catch(() => []);
        const ready = others.filter((a) => fresh.find((f) => (f.dir ?? null) === a.configDir)?.loggedIn);
        if (!ready.length) continue;
        const load = new Map(ready.map((a) => [a.key, a.employeeIds.length]));
        // (An account no session has reported figures of yet — or not for two hours: an account nobody is on reports
        // nothing, and its last figures can be days old, seen live on 2026-12-19: 56 % shown, 98 % true — counts as fairly
        // used, 70 %, so that one known to have room is chosen before it, and nobody is sent to it blind while there is.)
        const used = (a: AccountUsage) => (staleFigures(a) ? Math.max(70, a.sevenDay?.usedPercent ?? 0) : Math.max(a.fiveHour?.usedPercent ?? 0, a.sevenDay?.usedPercent ?? 0));
        const lines: string[] = [];
        const until = [from.fiveHour, from.sevenDay].filter((w) => w && w.usedPercent >= 99 && w.resetsAt).map((w) => w!.resetsAt!).sort().pop() ?? (from.spentUntil && Date.parse(from.spentUntil) > Date.now() ? from.spentUntil : undefined);
        for (const id of from.employeeIds) {
          const e = this.core.employees.get(id);
          if (!e || e.archived || (!force && Date.now() - (this.movedAt.get(id) ?? 0) < 10 * 60_000)) continue;
          // Pinned to this account by an owner: they wait for its reset (an owner's own move still takes them).
          if (!force && e.accountPinned) continue;
          // A session somebody started themselves and the office only looks at is theirs: it is not stopped, and no
          // second Claude is started beside it. (The same for an employee the office gives no work of its own accord.)
          const theirs = this.core.runningSessionOf(id);
          if ((theirs && theirs.origin !== 'managed') || e.selfDriven) continue;
          // What they think with: their own setting, what their session runs, or what a refused turn said it was.
          const family = modelFamily(e.model) || modelFamily(theirs?.model) || this.refusedFamily.get(id) || '';
          // Only a model's limit is reached here: they go on with another model on this same account (`modelFor`) —
          // moved only when theirs is reached and no other model has room here either.
          const noModelHere = fullFor(from, family) && !this.modelFor(e, from.hostId, from.configDir).instead;
          if (!force && !from.exhausted && !noModelHere) continue;
          // Onto an account where their model has room, or another one does.
          const fit = ready.filter((a) => !fullFor(a, family) || !!this.modelFor(e, a.hostId, a.configDir).instead);
          if (!fit.length) continue;
          // The account with the most room, counting whom it already has and this round put there — ten points a person —
          // so that they are spread rather than all put on one (T-1572).
          const to = [...fit].sort((a, b) => used(a) + (load.get(a.key) ?? 0) * 10 - (used(b) + (load.get(b.key) ?? 0) * 10))[0]!;
          load.set(to.key, (load.get(to.key) ?? 0) + 1);
          const whenOut = [until, fullFor(from, family) ? from.modelWeeks![family]!.resetsAt : null].filter((x): x is string => !!x).sort().pop();
          this.switchAccount(e, from, to, force ? { actor: force.actor, why: 'an owner moved them' } : { actor: 'office', why: 'ran out', resetsAt: whenOut ?? null });
          lines.push(`${e.name} → ${accountLabel(to)}`);
          moved++;
        }
        // One line to the owners for the account, not one per employee.
        if (lines.length && !force) this.eng.comms.notify({ kind: 'info', severity: 'info', title: `${accountLabel(from)} ran out: ${lines.length} employee${lines.length === 1 ? '' : 's'} moved`, body: `${accountLabel(from)} has used up its allowance${until ? ` until ${until.slice(0, 16).replace('T', ' ')} UTC` : ''}. Moved, each between turns: ${lines.join(', ')}.` });
      }
    } catch (e) {
      this.core.log('warn', `account failover: ${(e as Error).message}`);
    } finally {
      this.failingOver = false;
    }
    if (moved) this.eng.tasks.schedule();
    return moved;
  }

  /** Has this account room to take employees moved off another (`OwnerSettings.accountFailoverRoom`)? */
  hasRoom(a: AccountUsage): boolean {
    const room = this.core.settings.accountFailoverRoom ?? { fiveHour: 80, sevenDay: 90 };
    return !a.exhausted && (a.fiveHour?.usedPercent ?? 0) < room.fiveHour && (a.sevenDay?.usedPercent ?? 0) < room.sevenDay;
  }

  /**
   * Put one employee on another Claude account of their machine: on the record (audit, the feed), and their running
   * session started again there with the same conversation — at once if they are between turns, at the end of the turn
   * if not (`restartForChange`), never in the middle of a tool call.
   */
  private switchAccount(e: Employee, from: AccountUsage, to: AccountUsage, how: { actor: string; why: 'ran out' | 'an owner moved them' | 'back'; resetsAt?: string | null; reason?: string }): void {
    // (The ten minutes are for the office's own moves: an owner's choice does not keep the office from moving them later.)
    if (how.why !== 'an owner moved them') this.movedAt.set(e.id, Date.now());
    if (how.why === 'ran out') {
      if (!e.accountHome) e.accountHome = { dir: from.configDir, at: nowIso() };
    } else delete e.accountHome;
    e.claudeConfigDir = to.configDir;
    this.core.put('employee', e);
    this.core.audit(how.actor, 'account.switched', e.id, { from: from.configDir, to: to.configDir, why: how.why, ...(how.reason ? { reason: how.reason } : {}) });
    const by = how.actor === 'owner' ? 'the boss' : how.actor;
    const summary =
      how.why === 'ran out'
        ? `${e.name} was put on another Claude account (${accountLabel(to)}): ${accountLabel(from)} has used up its allowance${how.resetsAt ? ` until ${how.resetsAt.slice(11, 16)} UTC` : ''}`
        : how.why === 'back'
          ? `${e.name} went back to ${accountLabel(to)} from ${accountLabel(from)}: it has room again`
          : `${e.name} was put on another Claude account (${accountLabel(from)} → ${accountLabel(to)}) by ${by}${how.reason ? `: ${how.reason}` : ''}`;
    this.core.event({ type: 'account.switched', source: how.why === 'an owner moved them' && how.actor === 'owner' ? 'owner' : 'server', summary, employeeId: e.id, hostId: from.hostId, data: { from: from.configDir, to: to.configDir, why: how.why, resetsAt: how.resetsAt ?? null, ...(how.reason ? { reason: how.reason, by: how.actor } : {}) } });
    this.restartForChange(e.id, how.why === 'ran out' ? 'you were put on another Claude account (the one you were on ran out)' : how.reason ? `${by} put you on another Claude account (${accountLabel(to)}): ${how.reason}` : 'you were put on another Claude account');
  }

  /**
   * A Project Manager puts one employee on another Claude account before theirs runs out (the `set_account` tool,
   * docs/ACCOUNTS.md "A project manager moves someone"). Failover's rules: an account of the same machine and the same
   * service (never Claude ↔ Z.AI or another), somebody really logged in to it (asked now), never a pinned employee
   * (that is an owner's choice), never a session somebody runs themselves; failover's move — at once between turns, at
   * the end of the turn if not, never mid tool call — with the reason on the record (audit, event) and told to them.
   */
  async managerMove(employeeId: string, rawDir: string, actor: string, reason: string): Promise<{ from: string; to: string }> {
    const e = this.core.employees.require(employeeId);
    if (e.archived) throw new EngineError(`${e.name} has left the office`);
    if (e.executionMode === 'codex_managed') throw new EngineError(`${e.name} works with ChatGPT (Codex): a Claude account is not theirs to change`);
    if (!e.hostId) throw new EngineError(`${e.name} has no machine`);
    if (e.accountPinned) throw new EngineError(`${e.name} is pinned to their Claude account by an owner (Settings → Claude account): only an owner moves them`);
    const theirs = this.core.runningSessionOf(e.id);
    if ((theirs && theirs.origin !== 'managed') || e.selfDriven) throw new EngineError(`${e.name}'s session is run by a person, not the office: it is not moved`);
    if (!this.core.agents.isOnline(e.hostId)) throw new EngineError(`${e.name}'s machine is not in the office now`);
    const host = this.core.hosts.require(e.hostId);
    const raw = String(rawDir ?? '').trim();
    const dir = !raw || /^(default|default login)$/i.test(raw) ? null : stripEnd(raw, '/');
    const fromDir = e.claudeConfigDir ?? null;
    if (dir === fromDir) throw new EngineError(`${e.name} is on that account already`);
    const accounts = this.accountUsage();
    const known = accounts.find((a) => a.hostId === host.id && (a.configDir ?? null) === dir);
    if (!known && dir !== null && !(host.claudeAccounts ?? []).includes(dir)) throw new EngineError(`${host.name} has no Claude account ${raw}: an account of ${e.name}'s own machine, as get_usage lists it`);
    // Asked now: who is logged in there, and which service each of the two is.
    const fresh = await this.checkAccounts(host.id, [fromDir, dir]).catch((x: Error) => {
      throw new EngineError(`${host.name} could not be asked about its accounts: ${x.message}`);
    });
    const info = (d: string | null) => fresh.find((f) => (f.dir ?? null) === d);
    if (!info(dir)?.loggedIn) throw new EngineError(`nobody is logged in to ${raw} on ${host.name}: nobody can be moved onto it`);
    const service = (d: string | null) => info(d)?.provider ?? accounts.find((a) => a.hostId === host.id && (a.configDir ?? null) === d)?.provider ?? 'anthropic';
    if (service(dir) !== service(fromDir)) throw new EngineError(`${raw} is another service (${service(dir)}) than ${e.name}'s account (${service(fromDir)}): only an owner moves someone between services`);
    const stub = (d: string | null): AccountUsage => ({ key: `${host.id}|${d ?? 'default'}`, hostId: host.id, configDir: d, email: info(d)?.email ?? null, organization: null, fiveHour: null, sevenDay: null, reportedAt: null, reportedBy: null, employeeIds: [] });
    const to = this.accountUsage().find((a) => a.hostId === host.id && (a.configDir ?? null) === dir) ?? stub(dir);
    const from = this.accountUsage().find((a) => a.hostId === host.id && (a.configDir ?? null) === fromDir) ?? stub(fromDir);
    this.switchAccount(e, from, to, { actor, why: 'an owner moved them', reason });
    this.eng.tasks.schedule();
    return { from: accountLabel(from), to: accountLabel(to) };
  }

  /**
   * An owner puts employees on the account they chose (AI Providers → an account → *Move to…*; docs/ACCOUNTS.md): all
   * of one machine's employees named, onto an account of that machine. Pinned or not, whatever the figures say.
   */
  moveTo(hostId: string, toDir: string | null, employeeIds: string[], actor: string): { moved: string[] } {
    const accounts = this.accountUsage();
    const host = this.core.hosts.require(hostId);
    const dir = toDir || null;
    // An account of the machine: one somebody is on or the office knows figures of, the default login, or one on its list.
    const listed = dir === null || (host.claudeAccounts ?? []).includes(dir);
    const to = accounts.find((a) => a.hostId === hostId && (a.configDir ?? null) === dir) ?? (listed ? ({ key: `${hostId}|${dir ?? 'default'}`, hostId, configDir: dir, email: null, organization: null, fiveHour: null, sevenDay: null, reportedAt: null, reportedBy: null, employeeIds: [] } as AccountUsage) : undefined);
    if (!to) throw new EngineError(`${host.name} has no such Claude account`, 404);
    const moved: string[] = [];
    for (const id of [...new Set(employeeIds)]) {
      const e = this.core.employees.require(id);
      if (e.archived) continue;
      if (e.hostId !== hostId) throw new EngineError(`${e.name} works on another machine: an account belongs to one machine`);
      if (e.executionMode === 'codex_managed') throw new EngineError(`${e.name} works with Codex: a Claude account is not theirs to change`);
      if ((e.claudeConfigDir ?? null) === (to.configDir ?? null)) continue;
      const from = accounts.find((a) => a.hostId === hostId && (a.configDir ?? null) === (e.claudeConfigDir ?? null)) ?? ({ ...to, key: `${hostId}|${e.claudeConfigDir ?? 'default'}`, configDir: e.claudeConfigDir ?? null, email: null } as AccountUsage);
      this.switchAccount(e, from, to, { actor, why: 'an owner moved them' });
      moved.push(e.name);
    }
    if (moved.length) this.eng.tasks.schedule();
    return { moved };
  }

  /**
   * Employees the office moved off an account that ran out, once that account has room again: the owners are told once
   * (`accountMoveBack` 'offer', the default), or they go back between turns ('auto'). Not pinned ones (never moved), not
   * an employee put elsewhere by hand since (`accountHome` cleared).
   */
  moveBack(now = Date.now()): number {
    const mode = this.core.settings.accountMoveBack ?? 'offer';
    if (mode === 'off') return 0;
    const accounts = this.accountUsage();
    let n = 0;
    const offers = new Map<string, string[]>();
    for (const e of this.core.employees.filter((x) => !x.archived && !!x.accountHome && !!x.hostId)) {
      const home = accounts.find((a) => a.hostId === e.hostId && (a.configDir ?? null) === (e.accountHome!.dir ?? null));
      const here = accounts.find((a) => a.hostId === e.hostId && (a.configDir ?? null) === (e.claudeConfigDir ?? null));
      if (!home || !here || home.key === here.key) {
        if (home && here && home.key === here.key) (delete e.accountHome, this.core.put('employee', e));
        continue;
      }
      // Room again: not used up, below the room an account must have, and a report since they were moved (the old
      // figures of a used-up account would say otherwise only after a reset).
      if (!this.hasRoom(home) || !this.core.agents.isOnline(e.hostId!) || now - (this.movedAt.get(e.id) ?? 0) < 10 * 60_000) continue;
      if (mode === 'auto') {
        this.switchAccount(e, here, home, { actor: 'office', why: 'back' });
        n++;
      } else if (!this.offeredBack.has(`${e.id}|${e.accountHome!.at}`)) {
        this.offeredBack.add(`${e.id}|${e.accountHome!.at}`);
        offers.set(home.key, [...(offers.get(home.key) ?? []), e.name]);
      }
    }
    for (const [key, names] of offers) {
      const home = accounts.find((a) => a.key === key)!;
      this.eng.comms.notify({ kind: 'info', severity: 'info', title: `${accountLabel(home)} has room again`, body: `${names.join(', ')} ${names.length === 1 ? 'was' : 'were'} moved off it when it ran out. To put them back: Company → AI Providers → ${accountLabel(home)} → Move to… — or let the office do it (Settings → Employees).` });
    }
    if (n) this.eng.tasks.schedule();
    return n;
  }
  private offeredBack = new Set<string>();

  onUsage(hostId: string, sessionId: string, usage: SessionUsage): void {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.hostId !== hostId) return;
    const before = s.usage;
    s.usage = usage;
    this.core.put('session', s);
    this.spentOnTask(s, before, usage);
  }

  /**
   * What this report adds goes to the task it was spent on (`Task.spent`): the one in hand, or the one handed in since
   * the last report — the usage comes when the turn is over, and the turn that hands a task in ends after it left the
   * employee's hands. The first report of a conversation continued from before is not counted: most of it is older.
   */
  private spentOnTask(s: AgentSession, before: SessionUsage | null, usage: SessionUsage): void {
    if (!before && s.resumed) return;
    const keys = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens'] as const;
    const added = keys.map((k) => usage[k] - (before?.[k] ?? 0));
    // Another transcript (a new conversation): the totals start again, and what was added cannot be told.
    if (added.some((n) => !(n >= 0)) || !added.some((n) => n > 0)) return;
    const since = before?.measuredAt ?? s.startedAt;
    /** When it last left the employee's hands. */
    const left = (t: Task) => t.history[t.history.findLastIndex((h) => h.status === 'IN_PROGRESS') + 1]?.ts;
    const task =
      this.eng.tasks.currentTask(s.employeeId) ??
      this.core.tasks
        .filter((t) => t.assigneeId === s.employeeId && !!t.startedAt && (left(t) ?? '') >= since)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (!task) return;
    const spent = { ...(task.spent ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }) };
    keys.forEach((k, i) => (spent[k] += added[i]!));
    this.core.put('task', { ...this.core.tasks.require(task.id), spent });
  }

  /**
   * Monitor frames double as a way to notice Claude Code's workspace-trust
   * prompt, which appears before any hook can fire.
   */
  onScreen(sessionId: string, screen: TerminalScreen): void {
    this.pulseOnScreen(sessionId, screen);
    this.promptOnScreen(sessionId, false, screen);
    this.bypassWarningOnScreen(sessionId, screen);
    this.externalImportsOnScreen(sessionId, screen);
    this.otherAccountOnScreen(sessionId, screen);
    this.resumeChoiceOnScreen(sessionId, screen);
    this.limitMenuOnScreen(sessionId, screen);
    const s = this.core.sessions.get(sessionId);
    // Only the interactive CLI shows a trust prompt; an SDK-managed worker's pane is a transcript.
    // (Also a session that continues an earlier conversation: started in another folder than before — its own
    // subfolder, say — Claude Code asks about that folder too, before anything else happens.)
    if (!s || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli' || !atStartDialog(s, screen)) return;
    const text = screen.lines.join('\n').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    if (!TRUST_PROMPT.test(text)) return;
    const kind = trustKind(text);
    const asked = `${sessionId}|${kind}`;
    if (this.trustAsked.has(asked)) return;
    const employee = this.core.employees.get(s.employeeId) ?? null;
    // The folder it asks about: the session's own, or one added to it (the folder of the files said to employees).
    const folder = kind.startsWith('dir:') && kind.length > 4 ? kind.slice(4) : s.cwd;
    // Whoever put this employee in this folder chose the folder: the office answers "yes" for them, on the record —
    // at every level since 2026-11-13 (the owner: "say yes and trust the folder by itself, instead of getting stuck");
    // with that switched off, only for those on Auto and Unrestricted, as before.
    const mayAnswer = !!employee && (this.core.settings.acceptStartPrompts !== false || employee.autonomy === 'auto' || employee.autonomy === 'unrestricted');
    const keys = mayAnswer ? trustPromptKeys(screen.lines) : null;
    if (employee && keys) {
      this.trustAsked.add(asked);
      this.clearTrustWait(asked);
      void this.core.agents
        .rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys } })
        .then(() => {
          this.core.audit('system', 'trust.auto_accepted', s.id, { employee: employee.name, cwd: folder });
          // The session's own folder: chosen by whoever put them there. The folder added to it for the files given to
          // employees (asked about at every start of some sessions): said so, and kept out of the feed.
          const added = folder !== s.cwd;
          this.core.event({ type: 'session.started', source: 'server', summary: added ? `The folder ${folder}, where files given to ${employee.name} are kept, was trusted for Claude Code without asking you` : `The folder ${folder} was trusted for Claude Code without asking you (${employee.name} was put there)`, sessionId: s.id, employeeId: employee.id, hostId: s.hostId, data: { trust: 'auto', cwd: folder, ...(added ? { quiet: true } : {}) } });
          // Asked already while the question could not be read yet: answered now, nothing is left for anybody.
          for (const q of this.core.questions.filter((x) => x.sessionId === s.id && x.kind === 'trust_prompt' && x.status === 'open' && !x.tool)) this.eng.comms.supersede(q.id, 'The office answered it by itself.');
          this.checkTrustTook(s.id, asked);
        })
        .catch(() => this.trustAsked.delete(asked));
      return;
    }
    if (mayAnswer) {
      // The question is on the screen but its answers cannot be read yet — Claude Code is still drawing it (the
      // screen is taken 150 ms after the first output; seen on the live office, 2026-11-17: the question about the
      // added folder was asked of the owner a second after the start, every time). Look again at the next screens;
      // only if the answers still cannot be read after a moment is a person asked — and even then the office
      // answers by itself once it can read them.
      if (!this.trustWaits.has(asked)) {
        const t = setTimeout(async () => {
          this.trustWaits.delete(asked);
          const now = this.core.sessions.get(s.id);
          if (this.trustAsked.has(asked) || !now || now.status !== 'running') return;
          // A question that stands still sends no more screens: the office looks again itself (a woken session stood
          // 22 minutes in front of the question about the added folder, 2026-11-30, until the owner opened its terminal).
          const tries = (this.trustLooks.get(asked) ?? 0) + 1;
          this.trustLooks.set(asked, tries);
          const fresh = await this.core.agents.rpc(now.hostId, { method: 'term.history', params: { sessionId: now.id, lines: 60 } }).catch(() => null);
          if (fresh && typeof (fresh as { text?: unknown }).text === 'string') this.onScreen(now.id, { ...screen, lines: String((fresh as { text: string }).text).split('\n'), ts: nowIso(), hash: `again-${Date.now()}` });
          if (this.trustAsked.has(asked)) return;
          // Still being drawn: looked at again, a few times, before a person is asked.
          if (this.trustWaits.has(asked) && tries < 4) return;
          if (this.core.questions.find((x) => x.sessionId === s.id && x.kind === 'trust_prompt' && x.status === 'open' && !x.tool)) return;
          this.askTrust(now, employee, folder);
        }, this.core.timings.terminalPromptMs ?? 5000);
        t.unref?.();
        this.trustWaits.set(asked, t);
      }
      return;
    }
    this.trustAsked.add(asked);
    this.askTrust(s, employee, folder);
  }

  /** When each session's pulse was last sent for a change of its time or tokens only. */
  private pulseTicks = new Map<string, number>();

  /**
   * Claude Code's working line and its API retries, read from the screen into the turn's pulse (docs/LIVE.md). What
   * changes in words goes out at once; the time and the tokens alone at most every 5 s. Not kept: sent, not stored.
   */
  private pulseOnScreen(sessionId: string, screen: TerminalScreen): void {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.status !== 'running' || s.mode !== 'interactive_cli' || s.inTurn === false) return;
    if (!s.pulse && s.inTurn !== true) return;
    const { pulse, changed } = pulseScreen(s.pulse ?? pulseStart(s.activitySince), screen.lines, nowIso());
    if (!changed) return;
    s.pulse = pulse;
    const now = Date.now();
    if (changed === 'tick' && now - (this.pulseTicks.get(sessionId) ?? 0) < 5000) return;
    this.pulseTicks.set(sessionId, now);
    this.core.broadcast('session', s);
  }

  /**
   * Claude Code asks before it reads files the project's CLAUDE.md (or `.claude/rules`) imports from outside the
   * folder. Like the folder itself, they are what the folder the employee was put in asks for: whoever put them there
   * chose it, so the office answers "Yes, allow external imports" itself, on the record — under the same rule and the
   * same switch as the question about the folder (`acceptStartPrompts`; with it off, for Auto and Unrestricted). The
   * owner's word, 2026-11-20: "this must go to yes by itself". Otherwise, or when its answers cannot be read, the
   * owner is asked (a `trust_prompt` question, answered with the keys the screen shows).
   */
  private importsAsked = new Set<string>();
  private externalImportsOnScreen(sessionId: string, screen: TerminalScreen): void {
    if (this.importsAsked.has(sessionId)) return;
    const s = this.core.sessions.get(sessionId);
    if (!s || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli' || !atStartDialog(s, screen)) return;
    const text = screen.lines.join('\n').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    if (!EXTERNAL_IMPORTS.test(text) || !/Yes, allow external imports/i.test(text)) return;
    const employee = this.core.employees.get(s.employeeId) ?? null;
    const imports = importsOf(screen.lines);
    const mayAnswer = !!employee && (this.core.settings.acceptStartPrompts !== false || employee.autonomy === 'auto' || employee.autonomy === 'unrestricted');
    const keys = mayAnswer ? trustPromptKeys(screen.lines) : null;
    this.importsAsked.add(sessionId);
    if (employee && keys) {
      void this.core.agents
        .rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys } })
        .then(() => {
          this.checkAnswerTook(s.id, 'external_imports');
          if (this.startAnswers.has(`${s.id}|external_imports`)) return; // pressed again: said already
          this.core.audit('system', 'imports.auto_accepted', s.id, { employee: employee.name, cwd: s.cwd, imports });
          this.core.event({ type: 'session.started', source: 'server', summary: `${employee.name}'s project's CLAUDE.md imports files from outside its folder (${imports.join(', ') || 'named on the screen'}): allowed for Claude Code without asking you`, sessionId: s.id, employeeId: employee.id, hostId: s.hostId, data: { imports: 'auto', files: imports } });
        })
        .catch(() => this.importsAsked.delete(sessionId));
      return;
    }
    this.askImports(s, employee, imports);
  }

  private askImports(s: AgentSession, employee: Employee | null, imports: string[]): void {
    this.setActivity(s, 'needs_approval', 'Claude Code asks whether the project may import files from outside its folder');
    this.eng.comms.createQuestion({
      kind: 'trust_prompt',
      channel: 'terminal',
      employee,
      session: s,
      text: `Claude Code asks whether ${employee?.name ?? 'this session'}'s project may import files from outside its folder: ${imports.join(', ') || 'see the terminal'}.`,
      context: "Claude Code's own question: \"This project's CLAUDE.md or .claude/rules imports files outside the current working directory. Never allow this for third-party repositories.\"",
      why: 'The session waits at this question until it is answered.',
      tool: { name: 'external_imports', input: { cwd: s.cwd, imports } },
      options: [
        { label: 'Yes, allow external imports', description: 'Choose "Yes, allow external imports" on the question' },
        { label: 'Decide in the terminal', description: 'Leave the question for you to answer at the workstation' },
      ],
    });
  }

  /**
   * The same look again for the two questions that are pressed once: the imported files and the bypass warning. An
   * answer pressed before the question took keys was lost, and the session stood in front of it for hours with nothing
   * in the Inbox (2026-12-22). Still there a moment later: answered again, three times at most, then a person is asked.
   */
  private startAnswers = new Map<string, number>();
  private checkAnswerTook(sessionId: string, what: 'external_imports' | 'bypass_warning'): void {
    const t = setTimeout(async () => {
      const now = this.core.sessions.get(sessionId);
      if (!now || now.status !== 'running') return;
      const fresh = await this.core.agents.rpc(now.hostId, { method: 'term.history', params: { sessionId: now.id, lines: 60 } }).catch(() => null);
      const text = fresh && typeof (fresh as { text?: unknown }).text === 'string' ? (fresh as { text: string }).text : null;
      // (Only what is on the screen now, and never once the input box is up: the question was answered after all.)
      const lines = text === null ? [] : text.replace(/\s+$/, '').split('\n').slice(-30);
      const shown = plainScreen(lines).join('\n');
      const stands = what === 'external_imports' ? EXTERNAL_IMPORTS.test(shown) && /Yes, allow external imports/i.test(shown) : BYPASS_WARNING.test(shown) && /Yes, I accept/.test(shown);
      if (!lines.length || inputBox(lines) || !stands || !trustPromptKeys(lines)) return;
      const key = `${sessionId}|${what}`;
      const tries = (this.startAnswers.get(key) ?? 1) + 1;
      this.startAnswers.set(key, tries);
      if (tries > 3) {
        if (this.core.questions.find((x) => x.sessionId === now.id && x.status === 'open' && x.tool?.name === what)) return;
        const employee = this.core.employees.get(now.employeeId) ?? null;
        return what === 'external_imports' ? this.askImports(now, employee, importsOf(lines)) : this.askBypass(now, employee);
      }
      const screen = { cols: SESSION_COLS, rows: SESSION_ROWS, cursor: { x: 0, y: 0, visible: false }, lines, ts: nowIso(), hash: `again-${Date.now()}` };
      if (what === 'external_imports') {
        this.importsAsked.delete(sessionId);
        this.externalImportsOnScreen(sessionId, screen);
      } else {
        this.bypassAsked.delete(sessionId);
        this.bypassWarningOnScreen(sessionId, screen);
      }
    }, Math.max(1000, (this.core.timings.terminalPromptMs ?? 5000) / 2));
    t.unref?.();
  }

  /**
   * The conversation a session continues was started on another Claude account than the one logged in for it now
   * (the employee was moved to another account, or the machine's login changed): Claude Code 2.1.3xx stops at "This
   * session belongs to another account" with "Exit Claude Code" chosen — seen on the server office, 2026-12-09, a
   * project manager standing in front of it. The account it runs on is the one the office (or an owner) put it on, so
   * the office answers "Copy to … and continue" itself, on the record, under the same rule and switch as the other
   * questions of the start (`acceptStartPrompts`; with it off, for Auto and Unrestricted). Otherwise a person is asked.
   * The feed names no account: the e-mail stays on the machine's screen.
   */
  private accountAsked = new Set<string>();
  private accountAnswers = new Map<string, number>();
  private otherAccountOnScreen(sessionId: string, screen: TerminalScreen): void {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli') return;
    const text = plainScreen(screen.lines).join('\n');
    if (ACCOUNT_COPY_CONFIRM.test(text)) return this.accountCopyConfirmOnScreen(s, screen, text);
    if (this.accountAsked.has(sessionId)) return;
    if (!OTHER_ACCOUNT.test(text) || !/Enter to confirm/i.test(text) || inputBox(screen.lines)) return;
    const employee = this.core.employees.get(s.employeeId) ?? null;
    const mayAnswer = !!employee && (this.core.settings.acceptStartPrompts !== false || employee.autonomy === 'auto' || employee.autonomy === 'unrestricted');
    const keys = mayAnswer ? accountCopyKeys(screen.lines) : null;
    if (mayAnswer && !keys) return; // still being drawn: the next screen (or the look again below) reads it
    this.accountAsked.add(sessionId);
    if (employee && keys) {
      void this.core.agents
        .rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys } })
        .then(() => {
          const tries = (this.accountAnswers.get(sessionId) ?? 0) + 1;
          this.accountAnswers.set(sessionId, tries);
          if (tries === 1) {
            this.core.audit('system', 'account_copy.auto_accepted', s.id, { employee: employee.name, host: s.hostId, account: employee.claudeConfigDir ?? 'default' });
            this.core.event({ type: 'session.started', source: 'server', summary: `${employee.name}'s conversation was started on another Claude account: Claude Code was told to copy it — its history included — to the account ${employee.name} runs on now and go on, without asking you`, sessionId: s.id, employeeId: employee.id, hostId: s.hostId, data: { accountCopy: 'auto' } });
          }
          for (const q of this.core.questions.filter((x) => x.sessionId === s.id && x.status === 'open' && x.tool?.name === 'account_copy')) this.eng.comms.supersede(q.id, 'The office answered it by itself.');
          this.checkAccountTook(s.id);
        })
        .catch(() => this.accountAsked.delete(sessionId));
      return;
    }
    this.askAccountCopy(s, employee);
  }

  /**
   * A question of Claude Code's start that stands still sends no more screens, and an office started again has seen
   * none of it (2026-12-09: three sessions stood at "This session belongs to another account" through a deploy).
   * So, every `startLookMs`: a session not heard from since it was started (10 s on), and — once after the office
   * starts — any session whose screen it has not seen, is looked at, and what is there is read as a screen.
   */
  private lookedOnce = new Set<string>();
  private looking = false;
  async lookAtStarts(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      for (const s of this.core.sessions.filter((x) => x.status === 'running' && x.origin === 'managed' && x.mode === 'interactive_cli')) {
        if (!this.core.agents.isOnline(s.hostId)) continue;
        const unseen = !this.core.gateway.screens.has(s.id) && !this.lookedOnce.has(s.id);
        const starting = !heardFromSinceStart(s) && !!s.startedAt && Date.now() - Date.parse(s.startedAt) > 10_000;
        if (!unseen && !starting) continue;
        this.lookedOnce.add(s.id);
        const fresh = await this.core.agents.rpc(s.hostId, { method: 'term.history', params: { sessionId: s.id, lines: SESSION_ROWS } }).catch(() => null);
        const text = fresh && typeof (fresh as { text?: unknown }).text === 'string' ? (fresh as { text: string }).text : null;
        if (!text || this.core.sessions.get(s.id)?.status !== 'running') continue;
        const lines = text.replace(/\s+$/, '').split('\n').slice(-SESSION_ROWS);
        this.onScreen(s.id, { cols: SESSION_COLS, rows: SESSION_ROWS, cursor: { x: 0, y: 0, visible: false }, lines, ts: nowIso(), hash: `look-${Date.now()}` });
      }
    } finally {
      this.looking = false;
    }
  }

  /**
   * Right after "Copy to … and continue" Claude Code asks once more — "Copy this session to <login>?", continuing
   * shares the conversation's history with that account, whose organization's admins may read it — with "Go Back"
   * chosen. It is the same choice, confirmed: "Continue" is pressed where the office chose the copy (the same rule and
   * switch) or where an owner answered "Copy it and continue"; otherwise whoever pressed "Copy to …" in the terminal
   * is there to answer it. On the record (`account_copy.confirmed`).
   */
  private accountConfirmed = new Map<string, number>();
  private accountCopyConfirmOnScreen(s: AgentSession, screen: TerminalScreen, text: string): void {
    if (!/Enter to confirm/i.test(text) || inputBox(screen.lines)) return;
    const last = this.accountConfirmed.get(s.id) ?? 0;
    if (Date.now() - last < 3000) return; // answered a moment ago: give it the time to take the key
    const employee = this.core.employees.get(s.employeeId) ?? null;
    const mayAnswer = !!employee && (this.core.settings.acceptStartPrompts !== false || employee.autonomy === 'auto' || employee.autonomy === 'unrestricted');
    const ownerSaid = !!this.core.questions.find((x) => x.sessionId === s.id && x.tool?.name === 'account_copy' && /^copy/i.test(x.answer ?? ''));
    const keys = mayAnswer || ownerSaid ? accountCopyConfirmKeys(screen.lines) : null;
    if (!employee || !keys) return;
    this.accountConfirmed.set(s.id, Date.now());
    void this.core.agents
      .rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys } })
      .then(() => {
        this.core.audit('system', 'account_copy.confirmed', s.id, { employee: employee.name, host: s.hostId, account: employee.claudeConfigDir ?? 'default', by: ownerSaid ? 'owner' : 'office' });
        this.checkAccountTook(s.id);
      })
      .catch(() => this.accountConfirmed.delete(s.id));
  }

  /**
   * A long conversation continued: Claude Code asks "Resume from summary (instant, recommended)" / "Resume full session
   * as-is" / "Don't ask again", the first chosen (seen on the server, 2026-12-10: a session stood at it — the office no
   * longer types into such a question, and before that its typing had chosen the summary by its Enter). The office
   * answers what Claude Code recommends and what had been happening, under the same rule and switch as the other
   * questions of the start, on the record (`resume_choice.auto_accepted`); never "Don't ask again", a standing setting
   * of Claude Code's that is not the office's to change. Otherwise the owner chooses — the summary or the whole
   * conversation (which uses much more of the account's limits).
   */
  private resumeAnswers = new Map<string, { at: number; tries: number }>();
  private resumeChoiceOnScreen(sessionId: string, screen: TerminalScreen): void {
    const s = this.core.sessions.get(sessionId);
    if (!s || s.status !== 'running' || s.origin !== 'managed' || s.mode !== 'interactive_cli') return;
    const shown = plainScreen(screen.lines);
    while (shown.length && !shown[shown.length - 1]!.trim()) shown.pop();
    if (!/Resume from summary/i.test(shown.slice(-20).join('\n')) || !dialogOnScreen(screen.lines)) return;
    const keys = menuKeys(screen.lines, (l) => /^Resume from summary/i.test(l));
    if (!keys) return;
    const done = this.resumeAnswers.get(sessionId);
    // (Three presses, then a person — asked once: `tries` is 4 from then on.)
    if (done && (Date.now() - done.at < 3000 || done.tries > 3)) return;
    if (this.core.questions.find((x) => x.sessionId === s.id && x.status === 'open' && x.tool?.name === 'resume_choice')) return;
    const employee = this.core.employees.get(s.employeeId) ?? null;
    const mayAnswer = !!employee && (this.core.settings.acceptStartPrompts !== false || employee.autonomy === 'auto' || employee.autonomy === 'unrestricted');
    const said = plainScreen(screen.lines).find((l) => /This session is .+ old/i.test(l))?.trim() ?? null;
    if (!employee || !mayAnswer || (done && done.tries >= 3)) {
      this.resumeAnswers.set(sessionId, { at: Date.now(), tries: 4 });
      this.setActivity(s, 'needs_approval', 'Claude Code asks whether to continue from a summary');
      this.eng.comms.createQuestion({
        kind: 'trust_prompt',
        channel: 'terminal',
        employee,
        session: s,
        text: `${employee?.name ?? 'This session'}'s conversation is long${said ? ` (${said.replace(/^This session is /i, '').replace(/\.$/, '')})` : ''}: Claude Code asks whether to continue from a summary of it or the whole of it.`,
        context: 'Claude Code\'s own question when a long conversation is continued: "Resuming the full session uses a lot of your usage limits. Resuming from a summary uses less."',
        why: 'The session waits at this question until it is answered.',
        tool: { name: 'resume_choice', input: { said } },
        options: [
          { label: 'Resume from summary', description: 'Choose "Resume from summary"', consequence: 'Continues from a summary of the conversation: less of the limits, some detail lost.' },
          { label: 'Resume full session as-is', description: 'Choose "Resume full session as-is"', consequence: 'Continues with the whole conversation: uses a lot more of the limits.' },
          { label: 'Decide in the terminal', description: 'Leave the question for you to answer at the workstation' },
        ],
      });
      return;
    }
    this.resumeAnswers.set(sessionId, { at: Date.now(), tries: (done?.tries ?? 0) + 1 });
    void this.core.agents
      .rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys } })
      .then(() => {
        if ((done?.tries ?? 0) === 0) {
          this.core.audit('system', 'resume_choice.auto_accepted', s.id, { employee: employee.name, said });
          this.core.event({ type: 'session.started', source: 'server', summary: `${employee.name}'s conversation is long${said ? ` (${said.replace(/^This session is /i, '').replace(/\.$/, '')})` : ''}: it was continued from a summary, as Claude Code recommends, without asking you`, sessionId: s.id, employeeId: employee.id, hostId: s.hostId, data: { resumeChoice: 'summary' } });
        }
        // Pressed before the question took keys: looked at again in a moment.
        const t = setTimeout(async () => {
          const now = this.core.sessions.get(s.id);
          if (!now || now.status !== 'running') return;
          const fresh = await this.core.agents.rpc(now.hostId, { method: 'term.history', params: { sessionId: now.id, lines: SESSION_ROWS } }).catch(() => null);
          const text = fresh && typeof (fresh as { text?: unknown }).text === 'string' ? (fresh as { text: string }).text : null;
          if (text) this.resumeChoiceOnScreen(now.id, { cols: SESSION_COLS, rows: SESSION_ROWS, cursor: { x: 0, y: 0, visible: false }, lines: text.replace(/\s+$/, '').split('\n').slice(-SESSION_ROWS), ts: nowIso(), hash: `again-${Date.now()}` });
        }, Math.max(3100, (this.core.timings.terminalPromptMs ?? 5000) / 2));
        t.unref?.();
      })
      .catch(() => this.resumeAnswers.delete(sessionId));
  }

  /** An answer pressed before the question takes keys is lost: looked at again, answered again — three times, then a person. */
  private checkAccountTook(sessionId: string): void {
    const t = setTimeout(async () => {
      const now = this.core.sessions.get(sessionId);
      if (!now || now.status !== 'running') return;
      const fresh = await this.core.agents.rpc(now.hostId, { method: 'term.history', params: { sessionId: now.id, lines: 60 } }).catch(() => null);
      const text = fresh && typeof (fresh as { text?: unknown }).text === 'string' ? (fresh as { text: string }).text : null;
      const lines = text === null ? [] : text.replace(/\s+$/, '').split('\n').slice(-30);
      if (!lines.length || inputBox(lines) || !/Enter to confirm/i.test(plainScreen(lines).join('\n'))) return;
      const screen = { cols: 200, rows: 60, cursor: { x: 0, y: 0, visible: false }, lines, ts: nowIso(), hash: `again-${Date.now()}` };
      // The confirmation that follows the copy: answered from what is on the screen now.
      if (accountCopyConfirmKeys(lines)) {
        this.accountConfirmed.delete(sessionId);
        return this.otherAccountOnScreen(now.id, screen);
      }
      if (!accountCopyKeys(lines)) return;
      if ((this.accountAnswers.get(sessionId) ?? 0) >= 3) {
        if (!this.core.questions.find((x) => x.sessionId === now.id && x.status === 'open' && x.tool?.name === 'account_copy')) this.askAccountCopy(now, this.core.employees.get(now.employeeId) ?? null);
        return;
      }
      this.accountAsked.delete(sessionId);
      this.otherAccountOnScreen(now.id, screen);
    }, Math.max(1000, (this.core.timings.terminalPromptMs ?? 5000) / 2));
    t.unref?.();
  }

  private askAccountCopy(s: AgentSession, employee: Employee | null): void {
    this.setActivity(s, 'needs_approval', 'Claude Code asks what to do with a conversation started on another account');
    this.eng.comms.createQuestion({
      kind: 'trust_prompt',
      channel: 'terminal',
      employee,
      session: s,
      text: `${employee?.name ?? 'This session'}'s conversation was started on another Claude account. Claude Code asks whether to copy it to the account logged in now and continue.`,
      context: 'Claude Code\'s own question at the start: "This session belongs to another account". The other answers exit Claude Code or change the login.',
      why: 'The session waits at this question until it is answered.',
      tool: { name: 'account_copy', input: { hostId: s.hostId, account: employee?.claudeConfigDir ?? null } },
      options: [
        { label: 'Copy it and continue', description: 'Choose "Copy to … and continue", then "Continue"', consequence: "The conversation, its history included, goes on under the account the employee runs on now; that account's organization's admins may be able to read it." },
        { label: 'Decide in the terminal', description: 'Leave the question for you to answer at the workstation' },
      ],
    });
  }

  /**
   * Keys pressed in the first moment of the question are lost: Claude Code draws it before it takes keys (2026-12-01:
   * the office answered a second after the start, the question stayed, and a session stood four hours in front of it
   * with the owner's messages waiting). So the office looks again a moment after it answered; still there, it answers
   * again — three times at most, then a person is asked.
   */
  private trustAnswers = new Map<string, number>();
  private checkTrustTook(sessionId: string, asked: string): void {
    const t = setTimeout(async () => {
      const now = this.core.sessions.get(sessionId);
      if (!now || now.status !== 'running') return;
      const fresh = await this.core.agents.rpc(now.hostId, { method: 'term.history', params: { sessionId: now.id, lines: 60 } }).catch(() => null);
      const text = fresh && typeof (fresh as { text?: unknown }).text === 'string' ? (fresh as { text: string }).text : null;
      // (Only what is on the screen now, and never once the input box is up: the question was answered after all.)
      const lines = text === null ? [] : text.replace(/\s+$/, '').split('\n').slice(-30);
      const shown = lines.join('\n').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
      if (!lines.length || inputBox(lines) || !TRUST_PROMPT.test(shown) || !/Enter to confirm/i.test(shown) || !trustPromptKeys(lines)) return;
      const tries = (this.trustAnswers.get(asked) ?? 1) + 1;
      this.trustAnswers.set(asked, tries);
      this.trustAsked.delete(asked);
      if (tries > 3) {
        const employee = this.core.employees.get(now.employeeId) ?? null;
        this.trustAsked.add(asked);
        if (!this.core.questions.find((x) => x.sessionId === now.id && x.kind === 'trust_prompt' && x.status === 'open' && !x.tool)) this.askTrust(now, employee, now.cwd);
        return;
      }
      this.onScreen(now.id, { cols: 200, rows: 60, cursor: { x: 0, y: 0, visible: false }, lines, ts: nowIso(), hash: `again-${Date.now()}` });
    }, Math.max(1000, (this.core.timings.terminalPromptMs ?? 5000) / 2));
    t.unref?.();
  }

  /** Waits, per session and question, for a trust question's answers to become readable on the screen. */
  private trustWaits = new Map<string, NodeJS.Timeout>();
  private clearTrustWait(asked: string): void {
    const t = this.trustWaits.get(asked);
    if (t) clearTimeout(t);
    this.trustWaits.delete(asked);
  }

  private askTrust(s: AgentSession, employee: Employee | null, folder: string): void {
    this.setActivity(s, 'needs_approval', 'Claude Code is asking whether to trust this folder');
    this.eng.comms.createQuestion({
      kind: 'trust_prompt',
      channel: 'terminal',
      employee,
      session: s,
      text: `Claude Code is asking whether to trust the folder ${folder} before ${employee?.name ?? 'this session'} can start.`,
      context: 'This prompt comes from Claude Code itself and appears once per folder. Trusting lets Claude Code read project settings and run in that directory.',
      why: 'The session cannot start working until it is answered.',
      options: [
        { label: 'Trust this folder', description: 'Choose "Yes" on the prompt', consequence: 'Claude Code starts in this directory.' },
        { label: 'Decide in the terminal', description: 'Leave the prompt for you to answer at the workstation' },
      ],
    });
  }

  // ───────────── launching ─────────────

  private newSessionRecord(employee: Employee, hostId: string, cwd: string): AgentSession {
    const now = nowIso();
    return {
      id: newId(),
      employeeId: employee.id,
      hostId,
      origin: 'managed',
      mode: 'interactive_cli',
      tmuxSession: '',
      tmuxPane: null,
      cwd,
      repoRoot: null,
      branch: null,
      claudeSessionId: newId(),
      status: 'starting',
      activity: 'unknown',
      activityDetail: 'Starting Claude Code',
      activitySince: now,
      inTurn: null,
      control: 'AGENT_CONTROLLED',
      controllerId: null,
      capabilities: { terminal: true, hooks: true, mcp: true, structuredApproval: true, structuredMessaging: true, usage: false },
      permissionMode: null,
      model: this.modelFor(employee, hostId, employee.claudeConfigDir ?? null).model,
      effort: employee.effort ?? null,
      cols: SESSION_COLS,
      rows: SESSION_ROWS,
      pid: null,
      usage: null,
      startedAt: now,
      endedAt: null,
      lastEventAt: null,
      exitReason: null,
    };
  }

  /**
   * Does this employee's session get MEN (`docs/MEN.md`)? Only an interactive Claude Code session, on a machine that has
   * MEN, of the office's own: never on a member's computer (their own employees, their own memory), never a rented
   * employee or a website's (a client or a visitor must not reach what the owner's memory holds), never on another
   * company's service (Z.AI…: it would be sent there) — and not when the owner switched it off (Settings → Employees).
   */
  /**
   * A Builder is held by nothing of the office's — not the high-risk list, not the release gate, not the fence around
   * the office's own files (the owner, 2026-12-17: "he has to have ALL permissions and do everything, not ask me about
   * permissions and allow"; `docs/DECISIONS.md`). The office's own Builder only: on the office's own machine, and not
   * while rented out. What it does is still recorded as everybody's is.
   */
  unheldBuilder(employee: Employee, hostId: string | null = employee.hostId): boolean {
    if (employee.roleKey !== 'builder' || !hostId || this.eng.hosts.memberOfHost(hostId)) return false;
    return !this.eng.rent.isRented(employee.id);
  }

  menFor(employee: Employee, hostId: string, mode: Employee['executionMode'] = 'interactive_cli'): boolean {
    if (mode !== 'interactive_cli' || this.core.settings.employeesMen === false) return false;
    if (!this.core.hosts.get(hostId)?.info?.men || this.eng.hosts.memberOfHost(hostId)) return false;
    // What MEN puts into the conversation goes to whoever answers it: only an account the machine has said is Claude's
    // gets it, never one of another service (Z.AI, DeepSeek…) or one nobody knows yet. A move to another account starts
    // the session again, so this is asked anew.
    this.loadAccounts();
    if (this.accounts.get(`${hostId}|${employee.claudeConfigDir ?? 'default'}`)?.provider !== 'anthropic') return false;
    return !this.eng.rent.isRented(employee.id);
  }

  buildSpec(employee: Employee, session: AgentSession, cwd: string, resume: boolean, mcpToken: string, mode: Employee['executionMode'] = 'interactive_cli'): LaunchSpec {
    const project = this.core.projects.get(employee.projectId);
    const host = this.core.hosts.get(session.hostId);
    // An SDK-managed worker is not run in bypass mode (the SDK asks for a separate, explicit switch for it): it gets Auto.
    const codex = mode === 'codex_managed';
    const unheld = this.unheldBuilder(employee, session.hostId);
    const perms = permissionsFor(employee.autonomy === 'unrestricted' && mode === 'managed_sdk' ? 'auto' : employee.autonomy, project, employee, host?.info?.claudeVersion ?? null);
    return {
      displayName: employee.name,
      cwd,
      mode,
      // Their own model — or, where its limit is reached on their account, the one they go on with (`modelFor`).
      // A ChatGPT employee: the model and effort chosen for them (null: Codex's own default, or the machine's `codexModel`).
      model: codex ? employee.model ?? null : this.modelFor(employee, session.hostId, employee.claudeConfigDir ?? null).model,
      // Only an effort that machine's Claude Code has (its agent says which); otherwise Claude Code's own default.
      effort: codex ? employee.effort ?? null : employee.effort && host?.info?.claudeEffortLevels?.includes(employee.effort) ? employee.effort : null,
      permissionMode: codex ? 'read-only' : perms.permissionMode,
      // A rented employee: the tools the owner did not allow are not there at all (rent.ts; the fence below does the rest).
      permissions: { allow: perms.allow, deny: [...perms.deny, ...this.eng.rent.denyRulesFor(employee)], ask: perms.ask },
      allowedTools: [],
      disallowedTools: [],
      appendSystemPrompt: systemPromptFor(employee, project, this.core.settings.companyName, true, this.eng.improver.playbookBlock(employee, project?.id ?? null, false), this.core.settings.employeesManageBoard !== false, this.eng.memory.available(), !codex && this.eng.attachments.available(), !codex && this.core.settings.employeesBrowser !== false && !!this.core.hosts.get(session.hostId)?.info?.browser, !unheld && asksHighRisk(this.core.settings, employee.autonomy), this.eng.release.branchPush(employee, project)) + (this.eng.release.instructions(employee) ? `\n\n${this.eng.release.instructions(employee)}` : '') + (this.eng.tasks.asBossInstructions(employee) ? `\n\n${this.eng.tasks.asBossInstructions(employee)}` : ''),
      mcp: { url: `${this.core.publicUrl}/mcp`, token: mcpToken },
      browser: !codex && this.core.settings.employeesBrowser !== false && !!this.core.hosts.get(session.hostId)?.info?.browser,
      // MEN, where the machine has it (docs/MEN.md): the office's own employees on the office's machines only.
      men: (session.men = this.menFor(employee, session.hostId, mode)),
      strictMcp: !this.core.settings.workersInheritMcp,
      // The plugins of the account go with the connectors — on the office's machines. On a member's own computer the
      // account is theirs, and so is what they put in it.
      ...(!codex && !this.core.settings.workersInheritMcp && !this.eng.hosts.memberOfHost(session.hostId) ? { noSyncedPlugins: true } : {}),
      // On `auto` the owner can choose to leave even these to Claude Code's auto mode, and on `unrestricted` to
      // have nothing held at all (`asksHighRisk`).
      // (A rented employee whom the owner let never wait for the office is not held by it either — rent.ts.)
      // A Builder on the office's own machine: nothing (`unheldBuilder`).
      // What spends money or credits, or contacts somebody outside, is held for the owner whatever the level (prompts.ts
      // `OWNER_ONLY_PATTERNS`; the owner, 2026-12-17) — for everyone but the office's own Builder.
      highRiskPatterns: [
        ...((session.highRiskHeld = !unheld && asksHighRisk(this.core.settings, employee.autonomy) && !this.eng.rent.autonomous(employee.id)) ? [...DEFAULT_HIGH_RISK_PATTERNS, ...(project?.policy.highRiskPatterns ?? [])] : []),
        ...((session.ownerOnlyHeld = !unheld) ? OWNER_ONLY_PATTERNS : []),
      ],
      ownerOnlyPatterns: unheld ? [] : OWNER_ONLY_PATTERNS,
      claudeSessionId: session.claudeSessionId ?? session.id,
      ...(codex ? { codexThreadId: resume ? session.codexThreadId ?? null : null } : {}),
      resume,
      // A project's other repositories, when they are on the machine this employee works on.
      addDirs: [...new Set([...(project && (!project.hostId || project.hostId === session.hostId) ? (project.extraRepos ?? []).map((x) => x.path) : []), ...this.eng.rent.extraDirsFor(employee)])].filter((p) => p !== cwd),
      // Rented: the folders they may reach and what they may do there, enforced on their machine (rent.ts).
      fence: this.eng.rent.fenceFor(employee, cwd),
      // The release gate: what would reach a protected branch or production is held for the office (release.ts).
      release: this.eng.release.rulesFor(employee),
      // A Builder on the office's own machine may reach the office's own files too (`unheldBuilder`).
      ...(unheld ? { officeOpen: true } : {}),
      // A ChatGPT employee an owner gave a terminal: `run_command`, gated on their machine as Bash is (docs/CODEX.md).
      ...(codex && employee.codexShell ? { codexShell: true } : {}),
      // What every employee always knows: handed to the model by their machine at the start, after a compaction, and as a change (context.ts).
      context: this.eng.context.forLaunch(employee, session, resume),
      env: {
        ORCH_EMPLOYEE: slugify(employee.name),
        // git's own fallback for an author's address: used only where the folder and the machine set none (a commit was
        // refused there, "Author identity unknown" — 13 times by 9 employees in a month); a configured identity wins.
        EMAIL: `${slugify(employee.name)}@orchestrator.local`,
        // Their own Claude login, if they were given one.
        ...(!codex && employee.claudeConfigDir ? { CLAUDE_CONFIG_DIR: employee.claudeConfigDir } : {}),
        // Their ChatGPT account (a Codex home of the office on their machine), if they were put on one.
        ...(codex && employee.codexHome ? { ORCH_CODEX_HOME: employee.codexHome } : {}),
        // How large the conversation gets before Claude Code summarises it: every step reads the whole of it again (docs/EFFICIENCY.md).
        ...(!codex && this.core.settings.compactWindow > 0 ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(this.core.settings.compactWindow) } : {}),
        // Let ask_boss hold a tool call open while the owner decides, and a wait for a colleague while they work.
        CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: String(Math.max(600_000, Math.max(this.core.timings.askBossWaitMs, this.core.timings.colleagueWaitMs) * 2)),
        MCP_TOOL_TIMEOUT: String(Math.max(900_000, Math.max(this.core.timings.askBossWaitMs, this.core.timings.colleagueWaitMs) * 3)),
      },
      cols: SESSION_COLS,
      rows: SESSION_ROWS,
    };
  }

  /**
   * Start (or restart) the real Claude Code process for an employee. Restarting
   * an exited session resumes the same Claude conversation in the same tmux
   * session; a different working directory starts a fresh one.
   */
  start(employeeId: string, opts: { cwd?: string | null; resume?: boolean; continueLast?: boolean; actor?: string } = {}): Promise<AgentSession> {
    const inFlight = this.starting.get(employeeId);
    // Two things that need the same employee at once share one start. One that needs a particular folder (the
    // folder of a task) looks again once that start is through: the session is moved there if it came up elsewhere.
    if (inFlight) return opts.cwd ? inFlight.then(() => undefined, () => undefined).then(() => this.start(employeeId, opts)) : inFlight;
    const p = this.doStart(employeeId, opts).finally(() => this.starting.delete(employeeId));
    this.starting.set(employeeId, p);
    return p;
  }

  private async doStart(employeeId: string, opts: { cwd?: string | null; resume?: boolean; continueLast?: boolean; actor?: string }): Promise<AgentSession> {
    const employee = this.core.employees.require(employeeId);
    if (employee.archived) throw new EngineError(`${employee.name} is archived`);
    // Their folder and conversation are on their way to another machine (`move.ts`): nothing is started meanwhile.
    if (this.eng.moves.isMoving(employee)) throw new EngineError(`${employee.name} is being moved to another machine: their session starts there when that is done`, 409);
    const hostId = employee.hostId;
    if (!hostId) throw new EngineError(`${employee.name} is not assigned to a machine`);
    const host = this.core.hosts.require(hostId);
    if (!this.core.agents.isOnline(hostId)) throw new EngineError(`host "${host.name}" is offline`);
    // Their machine dropped off and is coming back: the session it had is very likely still running there, unseen. One
    // started now would run beside it — two Claude Code processes on one conversation's folder (2026-11-20: six of one
    // employee on a member's laptop that slept and woke, each started by a client's message meanwhile).
    // One the machine has lost track of never comes back by itself: what is left of it is closed first.
    const lost = this.lostLaunch(employee.id);
    if (lost) await this.stopSession(lost, { actor: opts.actor ?? 'system', reason: 'its machine had lost track of it; started again' });
    const unseen = this.core.sessions.find((x) => x.employeeId === employee.id && x.status === 'host_offline');
    if (unseen) throw new EngineError(`${employee.name}'s session is still running on ${this.core.hosts.get(unseen.hostId)?.name ?? 'their machine'}, which is reconnecting`, 409);
    const project = this.core.projects.get(employee.projectId);
    const cwd = opts.cwd ?? employee.workingDir ?? project?.repoPath ?? null;
    if (!cwd) throw new EngineError(`${employee.name} has no working directory: assign a project with a repository, or set a working directory`);

    const codex = employee.executionMode === 'codex_managed';
    if (codex) {
      const why = this.cannotStartCodex(employee, host);
      if (why) throw new EngineError(why);
    }
    const current = this.core.runningSessionOf(employeeId);
    if (current) {
      if (path.resolve(current.cwd) === path.resolve(cwd) && (current.mode === 'codex_managed') === codex) return current;
      if (current.origin !== 'managed') throw new EngineError(`${employee.name} is attached to an existing session in ${current.cwd}; detach it before starting a managed one elsewhere`);
      await this.stop(employeeId, { actor: opts.actor ?? 'system', reason: 'moving to another working directory' });
    }
    const previous = this.core.sessions
      .filter((s) => s.employeeId === employeeId && s.origin === 'managed' && s.hostId === hostId && (s.mode === 'codex_managed') === codex && (s.status === 'exited' || s.status === 'lost') && path.resolve(s.cwd) === path.resolve(cwd))
      .sort((a, b) => (b.startedAt > a.startedAt ? 1 : -1))[0];
    const resume = opts.resume !== false && !!previous && !!(codex ? previous.codexThreadId : previous.claudeSessionId) && !!previous.lastEventAt;
    // A previous attempt that never got as far as a first event (it exited right away) is retried in the
    // same record and the same tmux session, with a fresh Claude session id — not piled up as new ones.
    const retry = !resume && !!previous && !previous.lastEventAt;
    if (retry && !codex) previous!.claudeSessionId = this.newSessionRecord(employee, hostId, cwd).claudeSessionId;
    const session = resume || retry ? previous! : this.newSessionRecord(employee, hostId, cwd);
    // Capability detection with an explicit fallback: a host without the Agent SDK only provides
    // the interactive CLI runtime, so the employee runs as one — and the office says so.
    const mode: Employee['executionMode'] = codex ? 'codex_managed' : employee.executionMode === 'managed_sdk' && host.info?.runtimes?.includes('managed_sdk') ? 'managed_sdk' : 'interactive_cli';
    if (employee.executionMode === 'managed_sdk' && mode !== 'managed_sdk') {
      this.core.event({ type: 'session.started', source: 'server', summary: `${employee.name} is configured for the SDK-managed runtime, which host "${host.name}" does not provide; starting as an interactive Claude Code worker instead`, employeeId, hostId, data: { requested: 'managed_sdk', actual: 'interactive_cli', fallback: true } });
      this.eng.comms.notify({ kind: 'info', severity: 'warning', title: `${employee.name}: runtime fallback`, body: `The SDK-managed runtime is not available on "${host.name}" (install it there with \`orchestrator-agent sdk install\` and restart the agent). ${employee.name} was started as an interactive Claude Code worker (full terminal takeover; approvals and messages go through hooks and the terminal).`, employeeId, hostId });
    }
    session.status = 'starting';
    session.activity = 'unknown';
    session.mode = mode;
    if (codex) session.claudeSessionId = null;
    session.activityDetail = codex ? (resume ? 'Resuming Codex thread' : 'Starting Codex') : mode === 'managed_sdk' ? (resume ? 'Resuming the SDK-managed worker' : 'Starting the SDK-managed worker') : resume ? 'Resuming Claude Code session' : 'Starting Claude Code';
    session.activitySince = nowIso();
    session.inTurn = null;
    session.claudeConfigDir = codex ? null : employee.claudeConfigDir ?? null;
    session.endedAt = null;
    session.exitReason = null;
    session.lastEventAt = resume ? session.lastEventAt : null;
    session.asleepSince = null;
    session.resumed = resume;
    this.turnSince.delete(session.id);
    for (const k of [...this.trustAsked]) if (k.startsWith(`${session.id}|`)) this.trustAsked.delete(k);
    for (const k of [...this.trustLooks.keys()]) if (k.startsWith(`${session.id}|`)) this.trustLooks.delete(k);
    for (const k of [...this.trustAnswers.keys()]) if (k.startsWith(`${session.id}|`)) this.trustAnswers.delete(k);
    for (const k of [...this.trustWaits.keys()]) if (k.startsWith(`${session.id}|`)) this.clearTrustWait(k);
    this.bypassAsked.delete(session.id);
    this.importsAsked.delete(session.id);
    for (const what of ['external_imports', 'bypass_warning']) this.startAnswers.delete(`${session.id}|${what}`);
    this.accountAsked.delete(session.id);
    this.accountAnswers.delete(session.id);
    this.accountConfirmed.delete(session.id);
    this.resumeAnswers.delete(session.id);
    if (resume) this.resumeProbes.set(session.id, session.lastEventAt);
    else this.resumeProbes.delete(session.id);

    // A fresh bearer token per launch; older tokens for this session stop working.
    this.core.store.revokeCredentialsFor('mcp', session.id);
    const mcpToken = generateToken('orch_mcp');
    this.core.store.addCredential('mcp', mcpToken, { refId: session.id, label: employee.name });
    const spec = this.buildSpec(employee, session, cwd, resume, mcpToken, mode);
    // Asked to pick up the conversation Claude Code already has in this folder (one begun outside the office).
    if (opts.continueLast && !resume && mode === 'interactive_cli') spec.continueLast = true;
    session.launchId = spec.launchId = newId();
    // What this launch runs on (the profile may have changed since the session was last started).
    session.model = spec.model;
    session.effort = spec.effort ?? null;
    this.core.put('session', session);
    try {
      const report = await this.core.agents.rpc<AgentSessionReport>(hostId, { method: 'session.create', params: { sessionId: session.id, spec } }, 45000);
      const s = this.onReport(hostId, report);
      // They are back: earlier "went offline" notices about this employee are no longer something to act on.
      this.eng.comms.resolveNotifications((n) => n.kind === 'session_lost' && n.employeeId === employee.id);
      this.core.company.sessionsStarted++;
      this.core.saveCompany();
      this.core.audit(opts.actor ?? 'owner', resume ? 'session.resumed' : 'session.started', s.id, { employee: employee.name, cwd, host: host.name, permissionMode: spec.permissionMode, runtime: mode });
      return s;
    } catch (e) {
      session.status = 'exited';
      session.activity = 'offline';
      session.exitReason = (e as Error).message;
      session.activityDetail = session.exitReason;
      session.endedAt = nowIso();
      this.core.put('session', session);
      throw new EngineError(`could not start ${employee.name}'s session on ${host.name}: ${(e as Error).message}${oldAgentSays((e as Error).message, host.name)}`, 502);
    }
  }

  async stop(employeeId: string, opts: { actor?: string; reason?: string; asleep?: boolean } = {}): Promise<void> {
    const s = this.core.runningSessionOf(employeeId) ?? this.lostLaunch(employeeId);
    if (!s) return;
    return this.stopSession(s, opts);
  }

  /** Stop this one session (an employee can be held with more than one running: see `Sleeper`, `Moves`). */
  async stopSession(s: AgentSession, opts: { actor?: string; reason?: string; asleep?: boolean } = {}): Promise<void> {
    const employee = this.core.employees.require(s.employeeId!);
    if (!this.core.agents.isOnline(s.hostId)) throw new EngineError('the host is offline; the session cannot be stopped from here');
    if (opts.asleep && s.origin !== 'managed') throw new EngineError('only a session the office started can be put to sleep');
    this.core.audit(opts.actor ?? 'owner', opts.asleep ? 'session.asleep' : s.origin === 'managed' ? 'session.stopped' : 'session.detached', s.id, { employee: employee.name, reason: opts.reason ?? null });
    if (s.origin === 'managed') {
      // Stopped on purpose — by a person, or by the office to start it again. Noted before the machine is asked, as
      // the machine's own report that the session is gone may come first, with its own words for why.
      const why = opts.reason ?? 'stopped by the owner';
      if (!opts.asleep) this.onPurpose.set(s.id, why);
      try {
        await this.core.agents.rpc(s.hostId, { method: 'session.kill', params: { sessionId: s.id } });
        if (opts.asleep) this.fellAsleep(s, employee, opts.reason ?? 'asleep');
        else this.onGone(s.hostId, s.id, why);
      } finally {
        this.onPurpose.delete(s.id);
      }
    } else {
      // Sessions we did not start are only ever detached, never killed.
      await this.core.agents.rpc(s.hostId, { method: 'session.detach', params: { sessionId: s.id } });
      this.onGone(s.hostId, s.id, 'detached from the office (the tmux session is still running)');
    }
  }

  /** Asleep: their last session was stopped by the office for sitting idle, or ended with a restart of its machine (`goneWhileAway`), and nothing has started them since. */
  asleep(employeeId: string | null | undefined): boolean {
    const s = this.core.sessionOf(employeeId);
    if (!s || s.status === 'running' || s.status === 'starting') return false;
    if (s.asleepSince) return true;
    // Found gone when the machine reported again, before `goneWhileAway` noted it. Not from long ago: what has piled up
    // for somebody away for weeks is not begun by itself when their computer comes back.
    return s.origin === 'managed' && s.exitReason === 'tmux session no longer exists' && !!s.lastEventAt && Date.now() - Date.parse(s.lastEventAt) < LOST_LATELY_MS;
  }

  /** Why this employee's session cannot be started right now, in words; null when it can. */
  cannotStart(employee: Employee | undefined): string | null {
    if (!employee || employee.archived) return 'they are no longer employed here';
    if (!employee.hostId) return `${employee.name} is not assigned to a machine`;
    if (this.eng.moves.isMoving(employee)) return `${employee.name} is being moved to another machine`;
    const host = this.core.hosts.get(employee.hostId);
    if (!host || !this.core.agents.isOnline(employee.hostId)) return `${host?.name ?? 'their machine'} is offline`;
    if (employee.executionMode === 'codex_managed') {
      const why = this.cannotStartCodex(employee, host);
      if (why) return why;
    }
    // A session that was running when its machine dropped off is still running there: it is reported again in a
    // moment, and a second one must not be started beside it meanwhile.
    if (!this.lostLaunch(employee.id) && this.core.sessions.find((x) => x.employeeId === employee.id && x.status === 'host_offline')) return `${employee.name}'s session is still running on ${host.name}, which is reconnecting`;
    const pressure = this.eng.hosts.exhausted(employee.hostId);
    if (pressure) return `${host.name} is out of resources (${pressure})`;
    if (!employee.workingDir && !this.core.projects.get(employee.projectId)?.repoPath && !this.wakeCwd(employee)) return `${employee.name} has no folder to work in`;
    return null;
  }

  private cannotStartCodex(employee: Employee, host: Host): string | null {
    if (employee.selfDriven || this.eng.rent.rentalOf(employee.id)) {
      return 'Codex requires a managed, non-rented employee or team lead';
    }
    if (!host.info?.runtimes?.includes('codex_managed')) return `Codex is unavailable on "${host.name}". Install Codex there and restart the host agent.`;
    return null;
  }

  /** At their desk, or asleep and able to be woken: someone who can be given something right now. */
  present(employeeId: string): boolean {
    if (this.core.runningSessionOf(employeeId)) return true;
    return this.asleep(employeeId) && !this.cannotStart(this.core.employees.get(employeeId));
  }

  /**
   * Where a woken employee continues: the folder of the task they have in hand, else the folder they last worked in
   * if it is still theirs (their own folder, their project's, or the folder of a task of theirs in that project).
   * Null: wherever a fresh start would put them.
   */
  private wakeCwd(employee: Employee): string | null {
    const inHand = this.eng.tasks.currentTask(employee.id);
    if (inHand?.worktree) return inHand.worktree;
    const last = this.core.sessions
      .filter((x) => x.employeeId === employee.id && x.origin === 'managed' && x.hostId === employee.hostId && (x.status === 'exited' || x.status === 'lost'))
      .sort((a, b) => ((b.endedAt ?? b.startedAt) > (a.endedAt ?? a.startedAt) ? 1 : -1))[0];
    if (!last) return null;
    const at = path.resolve(last.cwd);
    const project = this.core.projects.get(employee.projectId);
    const own = [employee.workingDir, project?.repoPath].filter((x): x is string => !!x).map((x) => path.resolve(x));
    if (own.includes(at)) return last.cwd;
    return this.core.tasks.find((t) => t.assigneeId === employee.id && t.projectId === employee.projectId && !!t.worktree && path.resolve(t.worktree) === at) ? last.cwd : null;
  }

  /**
   * Start the session of someone who is needed and has none: where they last worked, continuing the conversation
   * they had there. `why` is what they are needed for, for the record ("a message from the boss").
   */
  async wake(employeeId: string, why: string): Promise<AgentSession> {
    const employee = this.core.employees.require(employeeId);
    const running = this.core.runningSessionOf(employeeId);
    if (running) return running;
    const no = this.cannotStart(employee);
    if (no) throw new EngineError(no, 409);
    const wasAsleep = this.asleep(employeeId);
    const s = await this.start(employeeId, { cwd: this.wakeCwd(employee), actor: 'office' });
    this.core.event({
      type: 'session.woken',
      source: 'server',
      summary: `${employee.name} ${wasAsleep ? 'was woken' : 'was started'} for ${why} — ${s.resumed ? 'continuing where they left off' : 'in a new conversation (there was none to continue)'}`,
      hostId: s.hostId,
      sessionId: s.id,
      employeeId,
      data: { why, resumed: !!s.resumed, wasAsleep, cwd: s.cwd },
    });
    return s;
  }

  /**
   * Turn an attached, terminal-only session into a full employee session: Claude Code in that
   * pane is asked to exit (its own /exit command — nothing is killed), and the employee is then
   * started by the office in the same folder, continuing the same conversation, with hooks and tools.
   * If it does not exit (it is in the middle of something), nothing else is changed.
   */
  async adopt(sessionId: string, actor = 'owner'): Promise<AgentSession> {
    const s = this.core.sessions.require(sessionId);
    if (s.origin !== 'attached') throw new EngineError('only a session that was attached from outside can be taken over this way');
    if (s.status !== 'running') throw new EngineError('that session is not running');
    const employee = this.core.employees.get(s.employeeId);
    if (!employee) throw new EngineError('bind the session to an employee first');
    if (!this.core.agents.isOnline(s.hostId)) throw new EngineError('the machine is offline');
    const cwd = s.cwd;
    this.core.audit(actor, 'session.adopted', s.id, { employee: employee.name, tmuxSession: s.tmuxSession, cwd });
    await this.core.agents.rpc(s.hostId, { method: 'session.keys', params: { sessionId: s.id, keys: ['Escape'] } }).catch(() => undefined);
    await this.core.agents.rpc(s.hostId, { method: 'session.paste', params: { sessionId: s.id, text: '/exit', submit: true } });
    // The host notices the process ending and reports the session gone.
    for (let i = 0; i < 80 && this.core.sessions.get(sessionId)?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 250));
    if (this.core.sessions.get(sessionId)?.status === 'running') throw new EngineError('Claude Code in that session did not exit (it may be in the middle of something). Nothing else was changed; try again when it is idle, or exit it yourself.', 409);
    if (!employee.workingDir && !employee.projectId) {
      employee.workingDir = cwd;
      this.core.put('employee', employee);
    }
    return this.start(employee.id, { cwd, continueLast: true, resume: false, actor });
  }

  /** Bind a session to an employee (attached sessions arrive unbound). */
  bind(sessionId: string, employeeId: string, actor = 'owner'): AgentSession {
    const s = this.core.sessions.require(sessionId);
    const employee = this.core.employees.require(employeeId);
    if (s.mode === 'codex_managed' || employee.executionMode === 'codex_managed') throw new EngineError('Codex employees use sessions started by the office');
    const other = this.core.runningSessionOf(employeeId);
    if (other && other.id !== sessionId) throw new EngineError(`${employee.name} already has a running session; stop or detach it first`);
    s.employeeId = employee.id;
    if (employee.hostId !== s.hostId) {
      employee.hostId = s.hostId;
    }
    if (!employee.workingDir && !employee.projectId) employee.workingDir = s.cwd;
    this.core.put('employee', employee);
    this.core.put('session', s);
    this.core.audit(actor, 'session.bound', sessionId, { employee: employee.name });
    this.core.event({ type: 'session.attached', source: 'server', summary: `${employee.name} is now represented by tmux session "${s.tmuxSession}"`, sessionId, employeeId, hostId: s.hostId, data: { origin: s.origin } });
    return s;
  }

  /** Attach an already-running tmux session on a host, from the office UI. */
  async attach(hostId: string, tmuxSession: string, tmuxPane: string | null, employeeId: string | null, actor = 'owner'): Promise<AgentSession> {
    if (!this.core.agents.isOnline(hostId)) throw new EngineError('that host is offline');
    const sessionId = newId();
    const report = await this.core.agents.rpc<AgentSessionReport>(hostId, { method: 'session.attach', params: { sessionId, tmuxSession, tmuxPane } });
    const s = this.onReport(hostId, report);
    this.core.audit(actor, 'session.attached', s.id, { tmuxSession, host: hostId });
    return employeeId ? this.bind(s.id, employeeId, actor) : s;
  }

  /** Interrupt the current turn (Escape) and hold the employee until resumed. */
  async pause(employeeId: string, actor = 'owner'): Promise<void> {
    const s = this.core.runningSessionOf(employeeId);
    if (!s) throw new EngineError('no running session to pause');
    const sent = await this.core.agents.rpc<{ via?: string }>(s.hostId, { method: 'session.interrupt', params: { sessionId: s.id } });
    this.core.gateway.setPaused(s.id, true);
    // The interrupt ended the turn; no Stop hook is guaranteed after one.
    s.inTurn = s.capabilities.hooks ? false : null;
    s.pulse = null;
    this.setActivity(s, 'paused', 'Interrupted by the owner');
    const emp = this.core.employees.get(employeeId);
    this.core.audit(actor, 'session.interrupted', s.id, { employee: emp?.name });
    this.core.event({ type: 'terminal.interrupt', source: 'owner', summary: `Boss interrupted ${emp?.name ?? 'the session'} (${sent?.via === 'codex' ? 'through Codex' : sent?.via === 'sdk' ? 'through the Agent SDK' : 'Escape sent to the terminal'})`, sessionId: s.id, employeeId, hostId: s.hostId, data: { via: sent?.via ?? 'terminal' } });
  }

  /** The Claude Code conversations of an employee's folder on its machine, newest first (docs/plans/BUILDERS.md, phase 4). */
  async conversations(employeeId: string): Promise<Array<{ id: string; at: string; bytes: number; title: string | null; current: boolean }>> {
    const { employee, cwd } = this.homeOf(employeeId);
    const r = await this.core.agents.rpc<{ conversations: Array<{ id: string; at: string; bytes: number; title: string | null }> }>(employee.hostId!, { method: 'claude.conversations', params: { cwd, configDir: employee.claudeConfigDir ?? null } });
    const mine = this.core.sessions.filter((s) => s.employeeId === employeeId).sort((a, b) => (b.startedAt > a.startedAt ? 1 : -1))[0]?.claudeSessionId ?? null;
    return r.conversations.map((c) => ({ ...c, current: c.id === mine }));
  }

  /**
   * Make a Claude Code conversation of their folder theirs: their next start resumes it (`claude --resume <id>`) — a chat
   * somebody had with Claude Code becomes this employee's (docs/plans/BUILDERS.md, phase 4). Not while they run.
   */
  async adoptConversation(employeeId: string, conversationId: string, actor = 'owner'): Promise<AgentSession> {
    const { employee, cwd } = this.homeOf(employeeId);
    if (employee.executionMode === 'codex_managed') throw new EngineError(`${employee.name} works with ChatGPT (Codex): a Claude Code conversation cannot be theirs`);
    if (this.core.runningSessionOf(employeeId)) throw new EngineError(`${employee.name} is running: stop their session first, then they go on with that conversation`, 409);
    const there = await this.core.agents.rpc<{ there: boolean }>(employee.hostId!, { method: 'claude.conversations', params: { cwd, configDir: employee.claudeConfigDir ?? null, id: conversationId } });
    if (!there.there) throw new EngineError('there is no such conversation in their folder', 404);
    const now = nowIso();
    const s: AgentSession = { ...this.newSessionRecord(employee, employee.hostId!, cwd), claudeSessionId: conversationId, status: 'exited', activity: 'offline', activityDetail: 'A conversation to go on with', endedAt: now, lastEventAt: now, exitReason: 'adopted' } as AgentSession;
    this.core.put('session', s);
    this.core.audit(actor, 'session.adopted_conversation', s.id, { employee: employee.name, conversation: conversationId });
    return s;
  }

  private homeOf(employeeId: string): { employee: Employee; cwd: string } {
    const employee = this.core.employees.require(employeeId);
    if (!employee.hostId) throw new EngineError(`${employee.name} is not assigned to a machine`);
    if (!this.core.agents.isOnline(employee.hostId)) throw new EngineError('their machine is not connected');
    const cwd = employee.workingDir ?? this.core.projects.get(employee.projectId)?.repoPath ?? null;
    if (!cwd) throw new EngineError(`${employee.name} has no working directory`);
    return { employee, cwd };
  }

  /** Stop the turn under way (Escape), as in Claude Code itself: the employee is not held, a new message goes on. */
  async interrupt(employeeId: string, actor = 'owner'): Promise<void> {
    const s = this.core.runningSessionOf(employeeId);
    if (!s) throw new EngineError('no running session to interrupt');
    const sent = await this.core.agents.rpc<{ via?: string }>(s.hostId, { method: 'session.interrupt', params: { sessionId: s.id } });
    const emp = this.core.employees.get(employeeId);
    this.core.audit(actor, 'session.interrupted', s.id, { employee: emp?.name, held: false });
    this.core.event({ type: 'terminal.interrupt', source: 'owner', summary: `${emp?.name ?? 'The session'} was interrupted (${sent?.via === 'codex' ? 'through Codex' : sent?.via === 'sdk' ? 'through the Agent SDK' : 'Escape sent to the terminal'})`, sessionId: s.id, employeeId, hostId: s.hostId, data: { via: sent?.via ?? 'terminal' } });
  }

  async resume(employeeId: string, actor = 'owner'): Promise<void> {
    const s = this.core.runningSessionOf(employeeId);
    if (!s) throw new EngineError('no running session to resume');
    this.core.gateway.setPaused(s.id, false);
    const emp = this.core.employees.get(employeeId);
    this.core.audit(actor, 'session.resumed_by_owner', s.id, { employee: emp?.name });
    const task = this.eng.tasks.currentTask(employeeId);
    // The next hook sets the real state; until then the employee is between turns.
    if (s.capabilities.hooks) s.inTurn = false;
    this.setActivity(s, 'idle', null);
    if (task) {
      this.eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'the boss' }, toEmployeeId: employeeId, body: `Please resume your work on ${task.key} "${task.title}" from where you were interrupted.`, kind: 'system', taskId: task.id });
    }
    this.eng.comms.schedulePump(employeeId, 100);
    this.eng.tasks.schedule();
  }

  /**
   * The session a tools token belongs to — while that session is one that can be calling: it is running (or its
   * machine is away for a moment), and its machine is still part of the office. A token copied out of a session's
   * files opens nothing once the session has ended or its machine was taken out.
   */
  sessionByMcpToken(token: string | null | undefined): AgentSession | undefined {
    const cred = this.core.store.checkCredential('mcp', token);
    const s = cred?.refId ? this.core.sessions.get(cred.refId) : undefined;
    if (!s || (s.status !== 'running' && s.status !== 'starting' && s.status !== 'host_offline')) return undefined;
    const host = this.core.hosts.get(s.hostId);
    if (!host || host.status === 'revoked') return undefined;
    return s;
  }
}

/** Used up for now: one of the two windows is at its limit and has not reset yet. */
/** A model's week is used up: at its limit, and its time has not come (one that names no time is believed while it stands). */
export const weekFull = (w: { usedPercent: number; resetsAt: string | null }): boolean => w.usedPercent >= 99 && (!w.resetsAt || Date.parse(w.resetsAt) > Date.now());

/** The time a refusal names for when the limit lifts, if it names one the office can read: an ISO time, or seconds since 1970 after "reset". */
export function resetNamedIn(text: string, now = Date.now()): string | null {
  const iso = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)\b/.exec(text)?.[1];
  let at = iso ? Date.parse(iso) : Number(/reset[a-z_ ]*[^0-9]{0,12}(\d{10})\b/i.exec(text)?.[1] ?? NaN) * 1000;
  // As Claude Code says it on the screen: "resets Nov 19, 1pm (UTC)", "resets 5:30am (Europe/Belgrade)".
  if (!Number.isFinite(at)) at = resetWordsAt(text, now) ?? NaN;
  return Number.isFinite(at) && at > now && at < now + 14 * 86_400_000 ? new Date(at).toISOString() : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "resets Nov 19, 1pm (UTC)" → that moment; a time alone is the next such time. The zone in brackets is honoured; none means UTC. */
function resetWordsAt(text: string, now: number): number | null {
  const m = /resets?\s+(?:on\s+)?(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:\(([^)]+)\))?/i.exec(text);
  if (!m) return null;
  const month = m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (m[1] && month < 0) return null;
  let hour = Number(m[3]);
  const minute = Number(m[4] ?? 0);
  const half = m[5]?.toLowerCase();
  if (!half && !m[4]) return null; // a bare number is not a time
  if (half === 'pm' && hour < 12) hour += 12;
  if (half === 'am' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const zone = (m[6] ?? 'UTC').trim();
  const offset = (instant: number): number | null => {
    if (/^(utc|gmt|z)$/i.test(zone)) return 0;
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
      return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute)) - Math.floor(instant / 60_000) * 60_000;
    } catch {
      return null; // a zone this machine does not know
    }
  };
  const today = new Date(now);
  const at = (year: number, mon: number, day: number): number | null => {
    const guess = Date.UTC(year, mon, day, hour, minute);
    const off = offset(guess);
    return off === null ? null : guess - off;
  };
  if (month >= 0) {
    const day = Number(m[2]);
    let t = at(today.getUTCFullYear(), month, day);
    // "Jan 2" said in late December is next year's.
    if (t !== null && t < now - 2 * 86_400_000) t = at(today.getUTCFullYear() + 1, month, day);
    return t;
  }
  let t = at(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (t !== null && t <= now) t = at(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1);
  return t;
}

/**
 * What a refusal for a limit says, read from its words: whose limit (one model's — "You've hit your Fable limit" —
 * or the account's, family '') and until when. Null when the words are not about a limit at all.
 */
export function limitIn(text: string, now = Date.now()): { family: string; resetsAt: string | null } | null {
  const said = String(text ?? '');
  if (!/limit|rate.?limit|billing/i.test(said)) return null;
  const named = /hit\s+(?:your|the)\s+([A-Za-z][\w.-]*)\s+limit/i.exec(said)?.[1] ?? /([A-Za-z][\w.-]*)\s+(?:weekly\s+)?limit\s+(?:reached|hit)/i.exec(said)?.[1] ?? /(?:weekly\s+)?limit\s+for\s+([A-Za-z][\w.-]*)/i.exec(said)?.[1] ?? '';
  const family = modelFamily(named) || (/week/i.test(said) ? modelFamily(said) : '');
  return { family, resetsAt: resetNamedIn(said, now) };
}

/** The models to go on with, in order, when one model's limit is reached: the next weaker that has room. */
export const MODEL_FALLBACK: Record<string, string[]> = { mythos: ['opus', 'sonnet', 'haiku'], fable: ['opus', 'sonnet', 'haiku'], opus: ['sonnet', 'haiku'], sonnet: ['haiku'], haiku: [] };

export function exhausted(a: Pick<AccountUsage, 'fiveHour' | 'sevenDay'> & { spentUntil?: string | null; reportedAt?: string | null }): boolean {
  // A figure that names no reset time is believed for as long as its window is (five hours, a week) from when it was
  // reported — not for ever: once everybody has been moved off an account, nobody reports a newer figure for it.
  const full = (w: AccountUsage['fiveHour'], windowMs: number) =>
    !!w && w.usedPercent >= 99 && (w.resetsAt ? Date.parse(w.resetsAt) > Date.now() : !a.reportedAt || Date.parse(a.reportedAt) + windowMs > Date.now());
  return full(a.fiveHour, 5 * 3600_000) || full(a.sevenDay, 7 * 86_400_000) || (!!a.spentUntil && Date.parse(a.spentUntil) > Date.now());
}


/** An account as people know it: who is signed in, else its folder, else the machine's default login. */
function accountLabel(a: Pick<AccountUsage, 'email' | 'configDir'>): string {
  return a.email ?? a.configDir ?? 'the default account';
}

/** Are an account's figures unknown, or too old to go by (two hours: nobody on it has reported since)? */
function staleFigures(a: Pick<AccountUsage, 'fiveHour' | 'sevenDay' | 'reportedAt'>, now = Date.now()): boolean {
  return (!a.fiveHour && !a.sevenDay) || !a.reportedAt || now - Date.parse(a.reportedAt) > 2 * 3600_000;
}
