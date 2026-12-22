import { ACTIVITY_LABEL, formatDuration, memberSeatOf, roleByKey, standsStill, type Host } from '@orchestrator/contracts';
import { deskPods, withMemberRooms, type WalkerView, type MemberOffice, type BoardView, type BuildersBoardView, type CeoView, type HostView, type UsageClockView, type PersonView, type WalkRequest, type WallView, type WhiteboardView, type ZoneView } from '@orchestrator/office-3d/room';
import { activityOf, currentTaskOf, sessionOfEmployee, type OfficeState, machineOffline } from './store.ts';
import { chatOf } from './office-chat.ts';
import { movePercent } from './move.ts';
import { workOutcomeOf } from './work-outcome.ts';

/**
 * Real orchestration state → the view models the 3D scene renders.
 * This is the only bridge between the two: the scene never sees sessions or tasks.
 */

const ACTIVE_MEETING = new Set(['proposals', 'responses', 'synthesis']);

/** From this level on an employee's desk is shown as a specialized workstation. Looks only: it unlocks no capability. */
export const SPECIALIZED_DESK_LEVEL = 5;

/** Activities in which someone is working without typing: thinking it through or reading. */
const AWAY_FROM_KEYBOARD = new Set(['thinking', 'reading', 'researching', 'planning']);

/** The office as the scene draws it, and who of the members' own employees is in it. */
export interface OfficeWithRooms extends MemberOffice {
  /** Personal employees who are not in the office: their member is not connected (or no room could be attached). */
  away: Set<string>;
}

export { memberRoomHosts } from './member-room-hosts.ts';
import { memberRoomHosts } from './member-room-hosts.ts';

/** The Builders' room's place among the rooms (not a machine: no host has this id). */
export const BUILDERS_ROOM = 'builders-room';
// (A building site's yellow; no furniture of a member's room: the site has its own — scaffolding, cones, beams, the blueprint.)
const BUILDERS_PREFS = { title: 'BUILDERS', color: '#f2b705', desks: 6, extraDepth: 2, furniture: [] as Array<'plant'> };

let lastOffice: { layout: OfficeState['layout']; key: string; value: OfficeWithRooms } | null = null;

/**
 * The stored layout plus a room for every member whose own computer is connected, with their personal employees
 * seated in it. Nothing here is stored: it follows from which personal hosts are online. The same object comes
 * back for as long as the answer is the same (hosts report in every few seconds), so the scene is not rebuilt.
 */
export function officeWithRooms(s: OfficeState, unlocked: string[]): OfficeWithRooms | null {
  if (!s.layout) return null;
  // Remembered colleagues (docs/MEMORIAL.md): their rooms stay, dark and locked, with the memorial at the door.
  const kept = new Set(s.memorials.flatMap((m) => (m.memberId ? [m.memberId] : [])));
  const personal = Object.values(s.hosts)
    .filter((h) => !!h.memberId && (h.status !== 'revoked' || kept.has(h.memberId)))
    .sort((a, b) => a.enrolledAt.localeCompare(b.enrolledAt) || a.id.localeCompare(b.id));
  const staff = Object.values(s.employees)
    .filter((e) => !e.archived && !!e.hostId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  // Every member's room stands in the office whether they are in or not: lit and open while their computer is
  // connected, grey and locked while it is not. (A computer of theirs that is away and has nobody on it gets no room
  // when they have another: an old enrollment would otherwise leave an empty room behind.)
  const hasStaff = (id: string) => staff.some((e) => e.hostId === id);
  const { shown, servers, anchor } = memberRoomHosts(personal, hasStaff, kept);
  /** Everyone who sits in the room of this machine: who works on it, and, in the member's main room, who works on their servers. */
  const inRoom = (h: (typeof personal)[number]) => staff.filter((e) => e.hostId === h.id || (anchor.get(h.memberId!) === h.id && servers.some((x) => x.id === e.hostId && x.memberId === h.memberId)));
  /** Dark and locked when nothing of theirs that sits here is in the office: the computer, and for the main room the servers too. */
  const here = (h: (typeof personal)[number]) => h.status === 'online' || (anchor.get(h.memberId!) === h.id && servers.some((x) => x.memberId === h.memberId && x.status === 'online'));
  // A room its member closed is shut to everyone else's character; in the member's own window it stays open.
  // The Builders' room (docs/plans/BUILDERS.md): where the office is developed. Like the CEO's office it is always there,
  // in a place of its own beside it (the owner, 2026-12-17); only owners go in — everyone else sees a shut door.
  const builders = staff.filter((e) => e.roleKey === 'builder');
  const buildersRoom = [{ hostId: BUILDERS_ROOM, memberId: BUILDERS_ROOM, memberName: 'Builders', builders: true, prefs: BUILDERS_PREFS, locked: false, memorial: false, closed: s.me?.role !== 'owner', servers: [], seats: {}, employeeIds: builders.map((e) => e.id) }];
  const online = shown.map((h) => ({ hostId: h.id, memberId: h.memberId!, memberName: h.memberName ?? h.name, prefs: h.room ?? null, locked: !here(h) || kept.has(h.memberId!), memorial: kept.has(h.memberId!), closed: h.room?.locked === true && s.me?.id !== h.memberId, servers: anchor.get(h.memberId!) === h.id ? servers.filter((x) => x.memberId === h.memberId).map((x) => ({ id: x.id })) : [], seats: Object.fromEntries(inRoom(h).filter((e) => memberSeatOf(e.deskId)?.hostId === h.id).map((e) => [e.id, memberSeatOf(e.deskId)!.n])), employeeIds: inRoom(h).map((e) => e.id) }));
  const theirs = staff.filter((e) => personal.some((h) => h.id === e.hostId)).map((e) => e.id);
  const rooms = [...online, ...buildersRoom];
  const key = JSON.stringify([rooms, theirs, [...unlocked].sort()]);
  if (lastOffice && lastOffice.layout === s.layout && lastOffice.key === key) return lastOffice.value;
  const office = withMemberRooms(s.layout, rooms, new Set(unlocked));
  const value: OfficeWithRooms = { ...office, away: new Set(theirs.filter((id) => !office.deskOf.has(id))) };
  lastOffice = { layout: s.layout, key, value };
  return value;
}

export function personViews(s: OfficeState, office?: OfficeWithRooms | null): PersonView[] {
  const meetingSeats = new Map<string, number>();
  for (const m of Object.values(s.meetings)) {
    if (!ACTIVE_MEETING.has(m.status)) continue;
    m.participantIds.filter((id) => !m.absent.includes(id)).forEach((id, i) => meetingSeats.set(id, i));
  }
  const out: PersonView[] = [];
  for (const e of Object.values(s.employees)) {
    if (e.archived) continue;
    // A member's team lead does not sit either: it walks between its own team's desks (see `leadViews`).
    if (e.roleKey === 'lead') continue;
    // A member's own employees are in the office only while that member is: in their room, at a desk there.
    if (office?.away.has(e.id)) continue;
    const session = sessionOfEmployee(s.sessions, e.id);
    const live = !!session && (session.status === 'running' || session.status === 'starting');
    const activity = activityOf(session);
    const task = currentTaskOf(s.tasks, e.id);
    const questions = Object.values(s.questions).filter((q) => q.employeeId === e.id && standsStill(q));
    const blockedTask = Object.values(s.tasks).some((t) => t.assigneeId === e.id && t.status === 'BLOCKED' && !t.waitingFor);
    let attention: PersonView['attention'] = null;
    if (questions.some((q) => q.kind === 'permission' || q.kind === 'trust_prompt') || activity === 'needs_approval') attention = 'approval';
    else if (questions.length || activity === 'waiting_answer') attention = 'question';
    else if (activity === 'blocked' || blockedTask) attention = 'blocked';
    else if (activity === 'task_complete') attention = 'done';
    const project = s.projects[task?.projectId ?? e.projectId ?? ''];
    const filtered = (s.filter.projectId && e.projectId !== s.filter.projectId) || (s.filter.hostId && e.hostId !== s.filter.hostId) || (s.filter.employeeId && e.id !== s.filter.employeeId);
    out.push({
      id: e.id,
      name: e.name,
      title: e.title,
      appearance: e.appearance,
      deskId: office?.deskOf.get(e.id) ?? e.deskId,
      activity,
      // (Their machine is not connected: whatever was last heard is not said as if it held — S14, docs/UI-REDESIGN.md.)
      // (A Builder never sleeps — the figure draws on — so with no session the label says that plainly, not "sleeping".)
      label: machineOffline(s.hosts, e) ? 'MACHINE OFFLINE' : meetingSeats.has(e.id) && live ? 'IN MEETING' : activity === 'offline' && e.roleKey === 'builder' ? 'SESSION STOPPED' : (ACTIVITY_LABEL[activity] ?? activity.toUpperCase()),
      detail: session?.activityDetail ?? null,
      attention,
      sessionId: session?.id ?? null,
      live,
      projectColor: project?.color ?? null,
      level: e.level,
      meetingSeat: live ? (meetingSeats.get(e.id) ?? null) : null,
      // Resting: idle, or — real Claude Code — at its prompt with the turn over, waiting on nobody (they walk about too).
      idleSince: live && (activity === 'idle' || (activity === 'waiting_input' && !session!.waitingOn)) ? Date.parse(session!.activitySince) || null : null,
      waitingSince: live && attention && (attention === 'question' || attention === 'approval') ? Date.parse(session!.activitySince) || null : null,
      dimmed: !!filtered,
      taskKey: task?.key ?? null,
      progress: task?.progress.percent ?? null,
      controlled: !!session && s.control[session.id]?.you === true,
      projectId: e.projectId ?? null,
      roleColor: roleByKey(e.roleKey)?.color ?? null,
      roleKey: e.roleKey,
      personality: e.personality ?? null,
      helpers: live ? (session?.helpers ?? []).map((h) => ({ id: h.id, type: h.type, description: h.description })) : [],
      work: live ? workOutcomeOf(Object.values(s.tasks).filter((t) => t.assigneeId === e.id), Date.now()) : null,
      // (A Builder's desk is a workstation from the start: three screens — docs/plans/BUILDERS.md.)
      workstation: e.level >= SPECIALIZED_DESK_LEVEL || e.roleKey === 'builder' ? 'specialized' : 'standard',
      // Planning work, live, and not at the keyboard right now: they stand at the project board until they type again or the task ends.
      atBoard: live && task?.kind === 'planning' && AWAY_FROM_KEYBOARD.has(activity) && !meetingSeats.has(e.id),
      background: live && session?.background?.length ? { count: session.background.length, what: session.background[0]!.what } : null,
      waitsForOwner: Object.values(s.questions).some((q) => q.employeeId === e.id && q.status === 'open' && !!q.goneOn),
      goal: e.goal?.status === 'active' ? e.goal.condition : null,
      moving: e.moving ? { percent: movePercent(e.moving) ?? 0, phase: e.moving.phase } : null,
      ...chatOf(s.chat, e.id, s.clientId),
      // Come over to me (docs/OFFICE-CHAT.md, "Coming to you"): it faces me.
      ...(e.callingOn && s.me?.id && e.callingOn.personId === s.me.id ? { facesYou: true } : {}),
      swingAt: s.employeeSwings[e.id],
      // What it decided itself (mind.ts): where it went, a gesture.
      doing: live && e.doing && e.doing.kind !== 'person' ? { kind: e.doing.kind, targetId: e.doing.targetId, act: e.doing.act } : null,
      alive: live && e.alive ? { id: e.alive.id, revision: e.alive.revision, action: e.alive.action, targetId: e.alive.targetId, holder: e.alive.holder, leaseId: e.alive.leaseId } : null,
      gestureAt: e.gesture ? { name: e.gesture.name, at: Date.parse(e.gesture.at) || 0 } : null,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** How long a lead stands at each desk it went to, so every visit is seen even when several come at once. */
const VISIT_DWELL_MS = 8000;
/** A lead stays at the last desk it went to for this long, then goes back to walking among its team. */
const VISIT_STAY_MS = 40_000;

/**
 * What a member's team lead does becomes visits (`lead.visit`): its character walks to the desk of each employee it
 * really looked at, gave work to or told something, in that order. Visits that come in quick succession are shown
 * one after the other, not only the last of them.
 */
export function leadWalks(events: Array<{ id: string; type: string; ts: string; employeeId: string | null; data: Record<string, unknown> }>, now: number): WalkRequest[] {
  const visits = new Map<string, Array<{ id: string; toId: string; at: number }>>();
  const horizon = now - 3 * 60_000;
  for (let i = events.length - 1; i >= 0 && i > events.length - 600; i--) {
    const e = events[i]!;
    const at = Date.parse(e.ts);
    if (at < horizon) break;
    if (e.type !== 'lead.visit') continue;
    const from = e.data.fromEmployeeId;
    const to = e.data.toEmployeeId;
    if (typeof from !== 'string' || typeof to !== 'string' || from === to) continue;
    const list = visits.get(from) ?? [];
    list.unshift({ id: e.id, toId: to, at }); // oldest first
    visits.set(from, list);
  }
  const out: WalkRequest[] = [];
  for (const [fromId, list] of visits) {
    let start = 0;
    let current: { id: string; toId: string } | null = null;
    for (const [n, v] of list.entries()) {
      // Each desk gets its turn: a visit starts when the look happened, or when the previous desk has had its time.
      start = n ? Math.max(v.at, start + VISIT_DWELL_MS) : v.at;
      if (start > now) break;
      current = v;
      // The last desk: for a while.
      if (n === list.length - 1 && now >= start + VISIT_STAY_MS) current = null;
    }
    if (current) out.push({ id: current.id, fromId, toId: current.toId });
  }
  return out;
}

/**
 * Who cannot go on until this employee has answered or finished, one plain line each. Read from the waiting
 * sessions' own records (`AgentSession.waitingOn`), which the office keeps true.
 */
export function waitingForLines(s: Pick<OfficeState, 'sessions' | 'employees' | 'tasks'>, employeeId: string): string[] {
  const out: string[] = [];
  for (const x of Object.values(s.sessions)) {
    const w = x.waitingOn;
    if (!w || w.employeeId !== employeeId || (x.status !== 'running' && x.status !== 'starting')) continue;
    const who = s.employees[x.employeeId ?? '']?.name;
    if (!who) continue;
    out.push(w.requestId ? `${who} is waiting for an answer from them` : `${who} is waiting for them to finish ${s.tasks[w.taskId ?? '']?.key ?? 'a task'}`);
  }
  return out;
}

const VISIT_VERB: Record<string, string> = { look: 'checking', answer: 'answering', assign: 'giving work to', tell: 'talking to' };

/**
 * Members' team leads as the scene draws them: on their feet, each among its own team only:
 * its member's own employees, and the shared employees that member looks after. Read from recorded state and events.
 * A lead whose member's computer is away is away with it.
 */
export function leadViews(s: OfficeState, office: OfficeWithRooms | null | undefined, now: number): WalkerView[] {
  const walks = leadWalks(s.events, now);
  const out: WalkerView[] = [];
  for (const e of Object.values(s.employees)) {
    if (e.archived || e.roleKey !== 'lead' || office?.away.has(e.id)) continue;
    const host = s.hosts[e.hostId ?? ''];
    const member = host?.memberId;
    if (!member) continue;
    const team = Object.values(s.employees)
      .filter((x) => !x.archived && x.id !== e.id && x.roleKey !== 'lead' && (s.hosts[x.hostId ?? '']?.memberId === member || x.keptBy?.id === member))
      .map((x) => x.id);
    const session = sessionOfEmployee(s.sessions, e.id);
    const visit = walks.find((w) => w.fromId === e.id);
    const action = visit ? String(s.events.find((x) => x.id === visit.id)?.data.action ?? 'look') : '';
    const filtered = (s.filter.projectId && e.projectId !== s.filter.projectId) || (s.filter.hostId && e.hostId !== s.filter.hostId) || (s.filter.employeeId && e.id !== s.filter.employeeId);
    out.push({
      id: e.id,
      name: e.name,
      appearance: e.appearance,
      level: e.level,
      live: !!session && (session.status === 'running' || session.status === 'starting'),
      patrolling: true,
      visitingId: visit?.toId ?? null,
      space: `${host.memberName ?? 'a member'}'s team`.toUpperCase(),
      doing: visit ? `${VISIT_VERB[action] ?? 'with'} ${s.employees[visit.toId]?.name ?? 'someone'}` : team.length ? 'looking after the team' : 'nobody to look after yet',
      dimmed: !!filtered,
      title: 'TEAM LEAD',
      stopsOf: team,
      homeDeskId: office?.deskOf.get(e.id) ?? e.deskId ?? null,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Recent collaboration events become short walks between desks. The event is real; the walk only shows it.
 * (A lead's visits are its own: see `leadViews`.)
 */
export function walkRequests(s: OfficeState, now: number): WalkRequest[] {
  const out: WalkRequest[] = [];
  for (let i = s.events.length - 1; i >= 0 && i > s.events.length - 80; i--) {
    const e = s.events[i]!;
    if (now - Date.parse(e.ts) > 9000) break;
    if (e.type !== 'agent.collaboration_requested' && e.type !== 'task.review_requested') continue;
    const from = e.data.fromEmployeeId as string | undefined;
    const to = e.data.toEmployeeId as string | undefined;
    if (from && to && from !== to && !out.some((w) => w.fromId === from)) out.push({ id: e.id, fromId: from, toId: to });
  }
  return out;
}

export function hostViews(s: OfficeState): HostView[] {
  return Object.values(s.hosts)
    // Every machine. A server a member keeps to themselves is marked: it stands in their room as a small rack, not
    // among the office's machines; once they share it, it stands in the server room with the rest, with their name on it.
    .filter((h) => h.status !== 'revoked')
    .sort((a, b) => a.enrolledAt.localeCompare(b.enrolledAt))
    .map((h) => ({
      id: h.id,
      private: !!(h.ownerId && h.memberId),
      name: h.ownerId && h.ownerName && !h.memberId ? `${h.name} · ${h.ownerName}` : h.name,
      status: h.status,
      cpu: h.status === 'online' ? (h.resources?.cpuPercent ?? null) : null,
      mem: h.status === 'online' && h.resources?.memUsedBytes != null && h.resources.memTotalBytes ? (h.resources.memUsedBytes / h.resources.memTotalBytes) * 100 : null,
      sessions: Object.values(s.sessions).filter((x) => x.hostId === h.id && x.status === 'running').length,
    }));
}

const BOARD_COLUMNS = ['BACKLOG', 'READY', 'IN_PROGRESS', 'REVIEW', 'BLOCKED', 'DONE'];

export function boardView(s: OfficeState): BoardView {
  const projects = Object.values(s.projects).filter((p) => p.status !== 'archived');
  const pid = s.filter.projectId ?? (projects.length === 1 ? projects[0]!.id : null);
  const tasks = Object.values(s.tasks).filter((t) => (!pid || t.projectId === pid) && t.kind !== 'review');
  return {
    title: pid ? `${s.projects[pid]?.name ?? 'Project'} — task board` : projects.length ? 'All projects — task board' : 'No projects yet — create one to start',
    columns: BOARD_COLUMNS.map((status) => ({
      status,
      items: tasks
        .filter((t) => t.status === status)
        .sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1))
        .map((t) => ({ key: t.key, title: t.title, who: s.employees[t.assigneeId ?? '']?.name ?? (t.roleHint ? `unassigned · ${t.roleHint}` : 'unassigned'), color: s.projects[t.projectId]?.color ?? '#888' })),
    })),
  };
}

export function wallView(s: OfficeState, people: PersonView[]): WallView {
  const live = people.filter((p) => p.live && p.sessionId);
  // People who need the owner first, then the busiest.
  live.sort((a, b) => Number(!!b.attention) - Number(!!a.attention) || Number(b.activity !== 'idle') - Number(a.activity !== 'idle'));
  const hosts = Object.values(s.hosts).filter((h) => h.status !== 'revoked');
  const tasks = Object.values(s.tasks);
  return {
    tiles: live.slice(0, 6).map((p) => ({ sessionId: p.sessionId!, name: p.name, label: p.label })),
    stats: [
      `${live.length} live session${live.length === 1 ? '' : 's'} on ${hosts.filter((h) => h.status === 'online').length}/${hosts.length} hosts`,
      `${tasks.filter((t) => t.status === 'IN_PROGRESS').length} in progress · ${tasks.filter((t) => t.status === 'REVIEW').length} in review`,
      ...(tasks.some((t) => t.status === 'BLOCKED') ? [`! ${tasks.filter((t) => t.status === 'BLOCKED').length} blocked`] : []),
      ...(Object.values(s.questions).some((q) => q.status === 'open') ? [`? ${Object.values(s.questions).filter((q) => q.status === 'open').length} waiting on you`] : []),
      ...hosts.filter((h) => h.status !== 'online').map((h) => `! host ${h.name} offline`),
    ],
  };
}

/** "23%" and when it starts again, for one rate-limit window; null when Claude Code has not reported it. */
export function limitText(w: { usedPercent: number; resetsAt: string | null } | null, now = Date.now()): string | null {
  if (!w) return null;
  const left = w.resetsAt ? Date.parse(w.resetsAt) - now : NaN;
  const when = !Number.isFinite(left) || left <= 0 ? '' : left < 3600e3 ? ` · resets in ${Math.max(1, Math.round(left / 60e3))} min` : left < 48 * 3600e3 ? ` · resets in ${Math.round(left / 3600e3)} h` : ` · resets in ${Math.round(left / 86400e3)} d`;
  return `${Math.round(w.usedPercent)}% used${when}`;
}

/** What to call an account: who is logged in, else where it lives. */
export function accountName(a: { email: string | null; configDir: string | null }, hostName: string | undefined): string {
  return a.email ?? `${a.configDir ?? 'default login'} on ${hostName ?? 'a machine'}`;
}

/** One account as a wall clock: the big hand is the week, the small dial the 5-hour window. */
function clockOf(s: OfficeState, a: OfficeState['accounts'][number]): UsageClockView {
  const left = (w: { usedPercent: number; resetsAt: string | null } | null, label: string): string => {
    if (!w) return `${label}: not reported`;
    const text = limitText(w) ?? '';
    const resets = text.includes('·') ? ` · ${text.split('·')[1]!.trim()}` : '';
    return `${label}: ${Math.max(0, 100 - Math.round(w.usedPercent))}% left${resets}`;
  };
  const host = s.hosts[a.hostId];
  // Who is logged in is not told to everyone; a member's account is then simply theirs.
  const name = a.email ?? (host?.memberId ? `${host.memberName ?? 'Member'}'s Claude${a.configDir ? ` (${a.configDir})` : ''}` : accountName(a, host?.name));
  return {
    key: a.key,
    name,
    week: a.sevenDay ? a.sevenDay.usedPercent : null,
    five: a.fiveHour ? a.fiveHour.usedPercent : null,
    lines: a.reportedAt ? [left(a.sevenDay, 'Week'), left(a.fiveHour, '5 hours')] : ['Not reported yet', 'shows when a session starts'],
  };
}

const NO_CLOCKS: Record<string, UsageClockView[]> = {};
let lastClocks: { key: string; value: Record<string, UsageClockView[]> } | null = null;

/** The usage clocks in members' rooms: for each member computer, the Claude accounts used on it. The same object while nothing changed. */
export function memberClocks(s: OfficeState): Record<string, UsageClockView[]> {
  const out: Record<string, UsageClockView[]> = {};
  for (const a of s.accounts) {
    if (!s.hosts[a.hostId]?.memberId) continue;
    (out[a.hostId] ??= []).push(clockOf(s, a));
  }
  if (!Object.keys(out).length) return NO_CLOCKS;
  const key = JSON.stringify(out);
  if (lastClocks?.key === key) return lastClocks.value;
  lastClocks = { key, value: out };
  return out;
}

/** The Builders' room's work board, for owners only (`BuildersBoardView`). */
export function buildersBoardView(s: OfficeState, people: PersonView[]): BuildersBoardView | null {
  if (s.me?.role !== 'owner') return null;
  const b = people.find((p) => p.roleKey === 'builder');
  if (!b) return null;
  const task = currentTaskOf(s.tasks, b.id);
  return {
    builder: b.name,
    doing: b.label,
    detail: b.detail,
    live: b.live,
    task: task ? { key: task.key, title: task.title, percent: task.progress.percent ?? null } : null,
    crew: (b.helpers ?? []).map((h) => h.description || h.type || 'Helper'),
  };
}

export function ceoView(s: OfficeState): CeoView {
  const c = s.company;
  const open = Object.values(s.questions).filter((q) => q.status === 'open').length;
  const blocked = Object.values(s.tasks).filter((t) => t.status === 'BLOCKED').length;
  const projects = Object.values(s.projects).filter((p) => p.status === 'active');
  const lines = [
    `${projects.length} active project${projects.length === 1 ? '' : 's'} · ${Object.values(s.employees).filter((e) => !e.archived).length} employees`,
    `${c?.tasksCompleted ?? 0} tasks verified done · ${c?.testsPassed ?? 0} verifications passed`,
    `${c?.mergesSucceeded ?? 0} merges · ${c?.reviewsCompleted ?? 0} reviews`,
  ];
  if (open) lines.push(`? ${open} decision${open === 1 ? '' : 's'} waiting on you`);
  if (blocked) lines.push(`! ${blocked} task${blocked === 1 ? '' : 's'} blocked`);
  for (const p of projects.slice(0, 3)) {
    const ts = Object.values(s.tasks).filter((t) => t.projectId === p.id && t.kind !== 'review');
    lines.push(`${p.name}: ${ts.filter((t) => t.status === 'DONE').length}/${ts.length} done`);
  }
  // How much Claude is left on the office's own accounts (the machines everyone shares): one clock each, on this
  // room's wall. A member's own account hangs in their own room (`memberClocks`).
  const accounts = s.accounts.filter((a) => !s.hosts[a.hostId]?.memberId).map((a) => clockOf(s, a));
  return { company: s.settings?.companyName ?? 'My Company', tagline: 'Your code. Your company. Your world.', lines, accounts };
}

/** Markdown line → what someone would write on a whiteboard (no heading marks, bullets or emphasis). */
function plainLine(line: string): string {
  return line
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)]|>)\s+/, '')
    .replace(/[*_`]{1,3}([^*_`]+)[*_`]{1,3}/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();
}

const ROUND: Record<string, { n: number; label: string; round: string }> = {
  proposals: { n: 1, label: 'proposals', round: 'proposal' },
  responses: { n: 2, label: 'responses', round: 'response' },
  synthesis: { n: 3, label: 'synthesis', round: 'synthesis' },
};

/** The meeting-room whiteboard: the meeting that is running now, or else the last recorded decision. */
export function whiteboardView(s: OfficeState): WhiteboardView {
  const meetings = Object.values(s.meetings);
  const running = meetings.filter((m) => ACTIVE_MEETING.has(m.status) || m.status === 'scheduled').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (running) {
    const r = ROUND[running.status];
    const name = (id: string) => s.employees[id]?.name ?? 'someone';
    const lines = running.participantIds.map((id) => {
      if (running.absent.includes(id)) return `${name(id)} — absent`;
      if (!r) return name(id);
      return running.contributions.some((c) => c.employeeId === id && c.round === r.round) ? `✓ ${name(id)} — ${r.round} in` : `… ${name(id)}`;
    });
    if (r?.round === 'synthesis') lines.unshift(`Facilitator: ${name(running.facilitatorId)}`);
    return { state: 'running', meetingId: running.id, title: running.topic, status: r ? `Round ${r.n} of 3 — ${r.label}` : 'Scheduled — not started yet', lines };
  }
  const last = meetings.filter((m) => m.status === 'concluded').sort((a, b) => (b.concludedAt ?? b.createdAt).localeCompare(a.concludedAt ?? a.createdAt))[0];
  if (last) {
    // The decision itself first: the document's "Decision" section onward when it has one, else everything
    // but the title and the header lines (date, participants, facilitator). Section headings are kept as "HEADING:".
    const topic = last.topic.trim().toLowerCase();
    const raw = (last.decisionDoc ?? '').split('\n');
    const from = raw.findIndex((l) => /^\s{0,3}#{1,6}\s*decision\b/i.test(l));
    const lines = (from >= 0 ? raw.slice(from) : raw)
      .map((l) => (/^\s{0,3}#{1,6}\s+/.test(l) ? `${plainLine(l).replace(/:$/, '').toUpperCase()}:` : plainLine(l)))
      .filter((l) => l && l !== ':' && !/^[-=_*\s|]+$/.test(l) && l.replace(/:$/, '').toLowerCase() !== topic && !/^(date|participants|facilitator):/i.test(l));
    return {
      state: 'concluded',
      meetingId: last.id,
      title: last.topic,
      status: `Decided ${new Date(last.concludedAt ?? last.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · ${last.participantIds.length} participants`,
      lines: lines.length ? lines.slice(0, 8) : ['No decision document was recorded.'],
    };
  }
  return { state: 'empty', meetingId: null, title: 'No meeting yet', status: '', lines: ['Start one here: the topic, each round and the decision will be written on this board.'] };
}

/**
 * Project zones: a desk pod whose seated people all, or mostly, belong to one project is that
 * project's workspace. Mixed and empty pods are nobody's. The counts are that project's real tasks.
 */
export function zoneViews(s: OfficeState, office?: OfficeWithRooms | null): ZoneView[] {
  if (!s.layout) return [];
  const seated = new Map<string, string | null>();
  for (const e of Object.values(s.employees)) {
    const deskId = office?.deskOf.get(e.id) ?? (office?.away.has(e.id) ? null : e.deskId);
    if (!e.archived && deskId) seated.set(deskId, e.projectId ?? null);
  }
  const out: ZoneView[] = [];
  for (const pod of deskPods((office?.layout ?? s.layout).desks)) {
    const people = pod.deskIds.filter((id) => seated.has(id)).map((id) => seated.get(id)!);
    if (!people.length) continue;
    const tally = new Map<string, number>();
    for (const pid of people) if (pid) tally.set(pid, (tally.get(pid) ?? 0) + 1);
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    // "Mostly": more than half of the people sitting there.
    if (!top || top[1] * 2 <= people.length) continue;
    const project = s.projects[top[0]];
    if (!project || project.status === 'archived') continue;
    const tasks = Object.values(s.tasks).filter((t) => t.projectId === project.id && t.kind !== 'review');
    out.push({
      id: pod.id,
      deskIds: pod.deskIds,
      projectId: project.id,
      name: project.name,
      color: project.color,
      inProgress: tasks.filter((t) => t.status === 'IN_PROGRESS').length,
      blocked: tasks.filter((t) => t.status === 'BLOCKED').length,
      done: tasks.filter((t) => t.status === 'DONE').length,
    });
  }
  return out;
}

export function sinceLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  return formatDuration(Date.now() - Date.parse(iso));
}

