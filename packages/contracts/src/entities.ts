import type { ChatLang } from './live-words.ts';
import type { Personality } from './alive.ts';
/**
 * Core domain entities.
 *
 * The distinction between Employee (persistent virtual identity), AgentSession
 * (a real running Claude Code process inside tmux), Host (the machine running
 * it) and Task (the work) is deliberate and load-bearing: an employee outlives
 * any one session.
 */

export type ID = string;
export type ISODate = string;

// ───────────────────────────── Hosts ─────────────────────────────

export type HostStatus = 'online' | 'offline' | 'revoked';

export interface HostInfo {
  /** The newest hook commands this machine's agent writes for a session (`HOOKS_VERSION` of its build); absent from older agents. */
  hooksVersion?: number;
  /** This machine's agent says what it holds a command for (`orch_held_for`), so the office can answer for the high-risk list by itself where the owner switched the hold off. Absent from older agents. */
  saysHeldFor?: boolean;
  /** This machine's agent fences a rented employee to their folders (`LaunchSpec.fence`, `session.fence`; docs/RENT.md). Absent from older agents. */
  rentFence?: boolean;
  /** This machine's agent holds a release for the office to decide (`LaunchSpec.release`, `session.release`; docs/RELEASE-GATE.md). Absent from older agents. */
  releaseGate?: boolean;
  hostname: string;
  platform: string;
  arch: string;
  agentVersion: string;
  tmuxVersion: string | null;
  claudeVersion: string | null;
  /** The effort levels this machine's Claude Code accepts (`claude --effort …`), read from its own help text. Empty: it has no such option. Absent: an agent from before this was reported. */
  claudeEffortLevels?: string[];
  /**
   * A browser the employees on this machine can drive (Playwright's MCP server, headless): its version, and which
   * browser it runs. Absent or null: none is installed here.
   */
  browser?: { mcp: string; engine: string } | null;
  /**
   * MEN, the persistent memory for Claude Code (`docs/MEN.md`), installed on this machine: its version. The office gives
   * it to the sessions that may have it (`LaunchSpec.men`). Absent or null: not installed here.
   */
  men?: { version: string } | null;
  cpus: number;
  totalMemBytes: number;
  user: string;
  /** This machine's agent can move an employee's folder and conversation to or from another machine (`docs/MOVE.md`). */
  moves?: boolean;
  /** Worker runtimes this host can actually provide (capability detection). */
  runtimes?: ExecutionMode[];
  /** ChatGPT through the Codex CLI on this machine: installed, and who is signed in (docs/CODEX.md). Absent from older agents. */
  codex?: CodexAccount;
}

/**
 * ChatGPT on a machine: the Codex CLI and its login, as the machine's agent sees them. Who is signed in comes from the
 * claims of Codex's own ID token (email, plan); no token leaves the machine.
 */
export interface CodexAccount {
  installed: boolean;
  version: string | null;
  /** Installed by the office into the agent's own folder (`<agent home>/codex`), not found on the machine. */
  own: boolean;
  /** The agent can install (or update) Codex itself: npm is on that machine. */
  canInstall: boolean;
  signedIn: boolean;
  /** How: with a ChatGPT account, or with an OpenAI API key. */
  via: 'chatgpt' | 'api-key' | null;
  email: string | null;
  /** The ChatGPT plan the login is on (plus, pro, team…), as the token says. */
  plan: string | null;
  /** The models this Codex offers, as its own `model/list` says (absent: an older agent, or Codex did not answer). */
  models?: CodexModel[];
}

/** A model a machine's Codex offers, and the efforts it takes (`model/list` of `codex app-server`). */
export interface CodexModel {
  id: string;
  name: string;
  description: string;
  /** The efforts this model takes, from least to most, each with Codex's own one-line description. */
  efforts: Array<{ value: string; description: string }>;
  defaultEffort: string | null;
  /** Codex's own default model. */
  isDefault: boolean;
}

/** Who is signed in to one ChatGPT account (a Codex home) of a machine. */
export interface CodexAccountLogin {
  /** `~/.codex-…`, or null: the machine's own Codex login. */
  dir: string | null;
  signedIn: boolean;
  via: 'chatgpt' | 'api-key' | null;
  email: string | null;
  plan: string | null;
  error?: string;
}

/** A ChatGPT account of a machine as the AI Providers tab shows it: who is signed in, and who works on it. */
export interface ChatGPTAccountRow extends CodexAccountLogin {
  hostId: string;
  /** On the office's list for this machine (it can be taken off it); false for the machine's own login. */
  listed: boolean;
  employeeIds: string[];
  /** Not asked: the machine is offline (or its app is too old to say). */
  unknown?: boolean;
}

/** Connecting ChatGPT on a machine from the office: installing Codex, or its device-code sign-in, as its terminal shows them. */
/** An account lent to a machine (`Host.lent`): whose it is, and who lent it when. Never a credential. */
export interface LentAccount {
  service: 'claude' | 'chatgpt';
  fromHostId: string;
  fromHost: string;
  /** The account's folder on the machine it is lent from (null: that machine's own login). */
  fromDir: string | null;
  /** Who is signed in to it there, as the office knew it when it was lent. */
  email: string | null;
  by: string;
  at: ISODate;
}

export interface CodexLogin {
  /** What is (or was last) running: the install, the sign-in, or nothing. */
  what: 'install' | 'sign-in' | null;
  running: boolean;
  lines: string[];
  codex: CodexAccount;
  /** The account the sign-in is for (null: the machine's own Codex login). Absent from the first agents. */
  account?: CodexAccountLogin;
  runtimes: ExecutionMode[];
}

/**
 * What a machine's agent says it can do, newest last, and what an owner loses where it does not: an agent from an older
 * app leaves these out of its `HostInfo` (`hostLacks`). The version number does not tell — every build says 0.1.0.
 */
export const HOST_FEATURES: ReadonlyArray<{ key: 'saysHeldFor' | 'rentFence' | 'moves' | 'releaseGate'; what: string }> = [
  { key: 'saysHeldFor', what: 'the high-risk switches for Auto and Unrestricted' },
  { key: 'rentFence', what: "a rented employee's fence" },
  { key: 'moves', what: 'moving employees to and from it' },
  { key: 'releaseGate', what: 'the release gate (and the central context)' },
];

/** What this machine's agent cannot do that this office can (empty: it is up to date, or nothing is known yet). */
export function hostLacks(info: HostInfo | null | undefined): string[] {
  if (!info) return [];
  return HOST_FEATURES.filter((f) => info[f.key] !== true).map((f) => f.what);
}

/** Every number here is measured on the host. Absent means "not available". */
export interface HostResources {
  ts: ISODate;
  cpuPercent: number | null;
  loadAvg1: number | null;
  memUsedBytes: number | null;
  memTotalBytes: number | null;
  sessionCount: number;
  processes: Array<{ sessionId: ID; pid: number | null; alive: boolean; command: string | null }>;
}

export interface Host {
  id: ID;
  name: string;
  status: HostStatus;
  info: HostInfo | null;
  resources: HostResources | null;
  enrolledAt: ISODate;
  lastSeenAt: ISODate | null;
  revokedAt: ISODate | null;
  /** True for the machine the server itself runs on (local-only mode). */
  local: boolean;
  /**
   * More Claude accounts on this machine, besides its default login: the Claude config folders the owner added
   * (`~/.claude-2`, …). Each is a separate login with an allowance of its own; employees are spread over them and
   * moved off one that has run out.
   */
  claudeAccounts?: string[];
  /** The ChatGPT accounts the office made on this machine: Codex homes `~/.codex-…` (the machine's own login is always there besides). */
  codexAccounts?: string[];
  /**
   * Accounts lent to this machine (docs/ACCOUNTS.md, "Lending an account to another machine"), by folder: an owner had
   * the machine sign in, in a folder of its own, to an account another machine of the office uses — its own login, its
   * own tokens, the same allowance. "Return" moves its people back to the machine's own login and deletes the folder.
   */
  lent?: Record<string, LentAccount>;
  /** Folders of returned accounts still to be deleted on this machine, when it is next in the office. */
  forget?: string[];
  /** Returned accounts whose folder waits for one last copy back to the lender before it is deleted (a refresh made only there must not be lost). */
  returning?: Record<string, LentAccount & { failingSince?: string; told?: boolean }>;
  /**
   * A personal host: the computer of a member of the office, connected while they are in it. Everything on it
   * (employees, sessions, folders) is that member's, not shared. Null or absent: a shared machine.
   */
  memberId?: ID | null;
  /** That member's name, for the sign on their room. */
  memberName?: string | null;
  /** How the member wants their room: its size, colour, name and furniture. Null: as it comes. */
  room?: MemberRoomPrefs | null;
  /**
   * A server a member brought into the office themselves (over SSH, with their own keys): whose it is. It stays
   * theirs to share, take back or remove whatever `memberId` says: while it is private `memberId` is the same member;
   * once they share it `memberId` is null — the server is then a shared machine like the office's own — and this
   * is what remembers the owner. Absent on a member's own computer and on the office's machines.
   */
  ownerId?: ID | null;
  ownerName?: string | null;
}

/** A member's own choices for their room in the office. Everything is optional; the room is never smaller than its employees need. */
export interface MemberRoomPrefs {
  /** What the sign says instead of "<NAME>'S ROOM". */
  title?: string | null;
  /** Carpet and accent colour, `#rrggbb`. */
  color?: string | null;
  /** At least this many desks (in pairs), even when fewer employees live there. */
  desks?: number | null;
  /** Metres of open floor behind the desks: room to walk, and where the furniture stands. */
  extraDepth?: number | null;
  /** What stands in the room. */
  furniture?: MemberRoomFurniture[] | null;
  /**
   * The member closed their room: what is on their own computers and servers is theirs alone — nobody else, the
   * owners of the office included, looks into it or directs it, and nobody else walks in. Others
   * still see that the employees are there and what state they are in.
   */
  locked?: boolean | null;
}
/** The id of a seat in a member's room: `m:<host id>:<n>`, n from 1. (The room itself is drawn by each client; see office-3d/member-rooms.) */
export const memberSeatId = (hostId: ID, n: number): string => `m:${hostId}:${n}`;
/** Which seat of which member computer a desk id names, or null when it is a desk of the shared office. */
export function memberSeatOf(deskId: string | null | undefined): { hostId: ID; n: number } | null {
  const m = /^m:([^:]+):(\d{1,2})$/.exec(deskId ?? '');
  const n = m ? Number(m[2]) : 0;
  return m && n >= 1 && n <= 20 ? { hostId: m[1]!, n } : null;
}
export type MemberRoomFurniture = 'plant' | 'bookshelf' | 'sofa' | 'floor_lamp';
export const MEMBER_ROOM_FURNITURE: MemberRoomFurniture[] = ['plant', 'bookshelf', 'sofa', 'floor_lamp'];
export const MEMBER_ROOM_LIMITS = { desks: 20, extraDepth: 12 } as const;

/** Keep what is a valid choice and drop the rest (what a member sends is drawn in everyone's office). */
export function sanitizeMemberRoom(input: unknown): MemberRoomPrefs {
  const p = (input ?? {}) as Record<string, unknown>;
  const out: MemberRoomPrefs = {};
  const title = typeof p.title === 'string' ? p.title.replace(/[\u0000-\u001f\s]+/g, ' ').trim().slice(0, 28).trim() : '';
  if (title) out.title = title;
  if (typeof p.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.color)) out.color = p.color.toLowerCase();
  const desks = Number(p.desks);
  if (Number.isFinite(desks) && desks >= 2) out.desks = Math.min(MEMBER_ROOM_LIMITS.desks, Math.ceil(desks / 2) * 2);
  const extra = Number(p.extraDepth);
  if (Number.isFinite(extra) && extra > 0) out.extraDepth = Math.min(MEMBER_ROOM_LIMITS.extraDepth, Math.round(extra * 2) / 2);
  if (Array.isArray(p.furniture)) out.furniture = MEMBER_ROOM_FURNITURE.filter((k) => (p.furniture as unknown[]).includes(k));
  if (p.locked === true) out.locked = true;
  return out;
}

// ─────────────────────────── Employees ───────────────────────────

/**
 * How much an employee may do without asking. Three levels, and no others (the owner's decision of 2026-11-13;
 * see DECISIONS.md, "Three levels"):
 *
 *   `standard`      edits and routine commands by themselves; everything else is asked.
 *   `auto`          Claude Code's own auto mode (its safety classifier) decides what may run, so the owner is asked
 *                   for decisions and direction only.
 *   `unrestricted`  Claude Code's bypass-permissions mode — nothing is checked or asked by Claude Code itself; what
 *                   still holds is the project's deny rules and the office's own gate for high-risk commands. The
 *                   owner's default since 2026-11-11 (their decision; see DECISIONS.md). Interactive sessions only.
 */
export type AutonomyLevel = 'standard' | 'auto' | 'unrestricted';
/** The levels, from the least to the most an employee does unasked. */
export const AUTONOMY_LEVELS: readonly AutonomyLevel[] = ['standard', 'auto', 'unrestricted'];
export const isAutonomyLevel = (value: unknown): value is AutonomyLevel => AUTONOMY_LEVELS.includes(value as AutonomyLevel);

export type CommunicationStyle =
  | 'concise'
  | 'analytical'
  | 'cautious'
  | 'experimental'
  | 'detail-oriented'
  | 'architecture-focused'
  | 'highly-independent'
  | 'review-focused';

/** An employee's move to another machine as it goes (`docs/MOVE.md`). */
export interface EmployeeMoving {
  id: string;
  fromHostId: ID;
  toHostId: ID;
  /** packing → sending → unpacking; `failed` keeps the reason in `error` (the employee stayed where they were). */
  phase: 'packing' | 'sending' | 'unpacking' | 'failed';
  sent: number;
  total: number;
  startedAt: ISODate;
  by: string;
  error: string | null;
  /** What is being done right now, for the profile (`docs/MOVE.md`, "Seeing it go"); absent from a move begun before. */
  stage?: MoveStage | null;
}

/**
 * The step a move is at, as a machine reports it while it packs or unpacks and the office while it carries: what is
 * being done in words, the file at hand, and how far that step is (`done` of `of`, in bytes or files; `of` 0: not known).
 */
export interface MoveStage {
  /** Which step: `stop` their session, `list` what goes along, `pack` it, `check` a file, `conversation`, `carry` it over, `unpack`, `git` (a repository packed or taken in). */
  kind: 'stop' | 'list' | 'pack' | 'check' | 'conversation' | 'carry' | 'unpack' | 'git';
  step: string;
  file?: string | null;
  done: number;
  of: number;
  unit: 'bytes' | 'files';
  /** When this step began (for its speed and what is left). */
  since: ISODate;
}

export type ExecutionMode = 'interactive_cli' | 'managed_sdk' | 'codex_managed';

export type HairStyle = 'short' | 'long' | 'bun' | 'bald' | 'curly' | 'buzz' | 'ponytail' | 'afro' | 'mohawk';
export type Outfit = 'polo' | 'shirt' | 'tee' | 'sweater' | 'suit';
export type FacialHair = 'none' | 'stubble' | 'mustache' | 'goatee' | 'beard';

/**
 * How a figure looks — an employee's (chosen in their profile, or made up when they are hired) or a person's own
 * character (the character creator: `docs/CHARACTER.md`). The first seven are always there; the rest are chosen in
 * the creator, and where one is absent the office decides it from the look as it always did (the outfit, the face,
 * the eyes, the shoes…), so a look saved before they existed is drawn exactly as it was.
 */
export interface Appearance {
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  shirt: string;
  pants: string;
  /** What is worn on the head or the face. With `glasses` true, glasses as well (e.g. a cap and glasses). */
  accessory: 'none' | 'glasses' | 'headphones' | 'cap';
  build: number; // 0.9 – 1.1 body scale
  outfit?: Outfit;
  glasses?: boolean;
  facialHair?: FacialHair;
  /** One of the faces (0 soft oval, 1 round, 2 longer with a firm jaw). */
  face?: number;
  /** One of the brows (0 … 4). */
  brows?: number;
  /** Eye colour. */
  eyes?: string;
  /** How broad the body is, 0.94 – 1.08 (`build` is how big all of it is). */
  girth?: number;
  shoes?: string;
  /** The tie, with a suit. */
  tie?: string;
}

/** A look to fill in what an incoming look leaves out (the office's own figures are each made up in full). */
export const DEFAULT_LOOK: Appearance = { skin: '#e0ac69', hair: '#241c17', hairStyle: 'short', shirt: '#2b3c66', pants: '#2b3c66', accessory: 'none', build: 1 };

export const HAIR_STYLES: readonly HairStyle[] = ['short', 'buzz', 'long', 'ponytail', 'bun', 'curly', 'afro', 'mohawk', 'bald'];
export const OUTFITS: readonly Outfit[] = ['polo', 'shirt', 'tee', 'sweater', 'suit'];
export const FACIAL_HAIR: readonly FacialHair[] = ['none', 'stubble', 'mustache', 'goatee', 'beard'];
export const FACE_SHAPES = 3;
export const BROW_SHAPES = 5;

const HEX = /^#[0-9a-f]{6}$/i;
const colourOr = (v: unknown, or: string): string => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : or);
const oneOf = <T extends string>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or);
const within = (v: unknown, lo: number, hi: number, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);

/**
 * A look as it may be kept: every field of the right kind and within its range, anything else dropped. What is
 * missing or wrong falls back to `base`. Used wherever a look comes in from outside (a person's own character).
 */
export function cleanAppearance(input: unknown, base: Appearance): Appearance {
  const a = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: Appearance = {
    skin: colourOr(a.skin, base.skin),
    hair: colourOr(a.hair, base.hair),
    hairStyle: oneOf(a.hairStyle, HAIR_STYLES, base.hairStyle),
    shirt: colourOr(a.shirt, base.shirt),
    pants: colourOr(a.pants, base.pants),
    accessory: oneOf(a.accessory, ['none', 'glasses', 'headphones', 'cap'] as const, base.accessory),
    build: Math.round(within(a.build, 0.9, 1.1, base.build) * 100) / 100,
  };
  if (a.outfit !== undefined) out.outfit = oneOf(a.outfit, OUTFITS, 'polo');
  if (a.glasses !== undefined) out.glasses = a.glasses === true;
  if (a.facialHair !== undefined) out.facialHair = oneOf(a.facialHair, FACIAL_HAIR, 'none');
  if (a.face !== undefined) out.face = Math.round(within(a.face, 0, FACE_SHAPES - 1, 0));
  if (a.brows !== undefined) out.brows = Math.round(within(a.brows, 0, BROW_SHAPES - 1, 0));
  if (a.eyes !== undefined) out.eyes = colourOr(a.eyes, '#5a3a22');
  if (a.girth !== undefined) out.girth = Math.round(within(a.girth, 0.94, 1.08, 1) * 100) / 100;
  if (a.shoes !== undefined) out.shoes = colourOr(a.shoes, '#1b1c20');
  if (a.tie !== undefined) out.tie = colourOr(a.tie, '#8f2738');
  return out;
}

export interface WorkSchedule {
  /** When false the scheduler never auto-starts work for this employee. */
  available: boolean;
  /** Optional local-time window, e.g. "09:00"–"18:00". Empty = always. */
  from?: string;
  to?: string;
}

export interface EmployeeStats {
  tasksCompleted: number;
  testsPassed: number;
  bugsFixed: number;
  reviewsCompleted: number;
  assists: number;
  deliverablesAccepted: number;
}

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface Employee {
  id: ID;
  name: string;
  title: string;
  department: string;
  /** Key into the role catalogue, or "custom". */
  roleKey: string;
  specialization: string;
  skills: string[];
  /** An owner's choice of this employee's style (Alive v2, docs/ALIVE-V2.md "Personality"); a value left out is its own. */
  personality?: Partial<Personality>;
  appearance: Appearance;
  style: CommunicationStyle;
  hostId: ID | null;
  /** The model their sessions run on: an alias Claude Code keeps current (`fable`, `opus`, `sonnet`, `haiku`) or a model's full name. Null: whatever the account's Claude Code uses by default. */
  model: string | null;
  /** How hard the model works on each turn (`claude --effort`). Null or absent: Claude Code's own default. */
  /** For a ChatGPT (Codex) employee: one of the efforts its model takes on that machine (`CodexModel.efforts`). */
  effort?: EffortLevel | (string & {}) | null;
  projectId: ID | null;
  /**
   * The Claude config folder (CLAUDE_CONFIG_DIR) their sessions use on their machine: a different folder is a
   * different Claude login. Null = the machine's default account.
   */
  claudeConfigDir?: string | null;
  /**
   * Pinned to their Claude account: the office never moves them to another one by itself (when it runs out, they wait
   * for the reset). An owner still can. docs/ACCOUNTS.md.
   */
  accountPinned?: boolean;
  /**
   * The account the office moved them off when it ran out (`SessionRegistry.failover`), and when: once it has reset, an
   * owner is offered to move them back, or the office does (`OwnerSettings.accountMoveBack`). Cleared when they go back
   * or are put on an account by hand.
   */
  accountHome?: { dir: string | null; at: ISODate } | null;
  /** Their ChatGPT account, for a ChatGPT (Codex) employee: a Codex home `~/.codex-…` of the office on their machine; null/absent: the machine's own login. */
  codexHome?: string | null;
  /**
   * A ChatGPT (Codex) employee may run commands in the folder it works in (`run_command`, docs/CODEX.md, "A terminal"):
   * every command passes the office's gate as a Claude employee's Bash does. Off/absent: workspace file tools only. An owner's switch.
   */
  codexShell?: boolean;
  /** Other projects this employee may also be given tasks from (their main project stays `projectId`). */
  alsoProjectIds?: ID[];
  workingDir: string | null;
  instructions: string;
  allowedTools: string[];
  disallowedTools: string[];
  /**
   * High-risk reasons an owner said are always allowed for this employee ("Always allow" on a held request): a held
   * command that is high-risk only for these is let through by the office at once, and written down
   * (docs/HELD-REQUESTS.md, "Always allow"). Never the office's own files, never the release gate.
   */
  alwaysAllowed?: Array<{ pattern: string; label: string; by: string; at: ISODate }>;
  /**
   * Scripts of this employee that are held as Money or contact and that an owner lets Project Managers decide
   * (docs/HELD-REQUESTS.md, "One script passed on"). Set and taken back by an owner only.
   */
  passedScripts?: PassedScript[];
  autonomy: AutonomyLevel;
  executionMode: ExecutionMode;
  schedule: WorkSchedule;
  deskId: string | null;
  /** Virtual progression. Never implies the underlying model is more capable. */
  xp: number;
  level: number;
  badges: string[];
  stats: EmployeeStats;
  createdAt: ISODate;
  archived: boolean;
  /** Hired by a member's team lead (that lead's id): what the lead's limit counts. Absent: hired by a person. */
  hiredBy?: ID | null;
  /**
   * A shared employee a member looks after: it stays shared — on the office's machine, for everyone who works here to
   * see and use — and is listed among that member's own (My work, Mine, their team lead's team). One member at a time.
   * Says nothing about access. Absent on a member's own computer, where everything is that member's already.
   */
  keptBy?: { id: ID; name: string } | null;
  /** A team lead only: whose employees it directs — its member's own (`own`, the default), or the office's shared ones too (`office`). */
  leadScope?: 'own' | 'office';
  /**
   * A person's own session: someone sat down at a desk and opened Claude Code for themselves. They type into it;
   * the office gives it no work of its own accord and does not nudge it.
   */
  selfDriven?: boolean;
  /** capture: projects whose "what this team has learned" digest this employee was already given (once, with their first task there). */
  captureOnboarded?: ID[];
  /** capture: what their finished work shows, counted from task records and hook events. `skills` above is what was declared at hiring. */
  captureSkills?: MeasuredSkill[];
  /** What they keep working toward until it holds (`EmployeeGoal`), or the last one, met or stopped. Absent: never had one. */
  goal?: EmployeeGoal | null;
  /** Being moved to another machine, with their folder and conversation (`docs/MOVE.md`); kept with `error` when it failed. */
  moving?: EmployeeMoving | null;
  /**
   * On its way to a person of the office, to tell them something out loud (docs/OFFICE-CHAT.md, "Coming to you"):
   * every window draws it walking over and facing them. `personId`: the member's id ("owner" for the root owner).
   * `whips`: how many times it cracked the whip at them for not answering. `questionId`: it came about that question.
   */
  callingOn?: { personId: string; name: string; text: string; since: ISODate; whips: number; questionId?: string } | null;
  /**
   * Where the employee decided to go on its own free time (`go` tool, mind.ts; docs/ALIVE.md): the break room, a
   * colleague's desk, a person, or back to its desk. Over after a few minutes; null/absent: the picture places it.
   */
  doing?: { kind: 'break' | 'visit' | 'person' | 'desk'; targetId?: string; targetName?: string; /** In the break room: what it went there to do (`BREAK_ACTIVITIES`). */ act?: BreakActivity; since: ISODate } | null;
  /** A gesture it decided to make (`gesture` tool): every window plays it once on its character. */
  gesture?: { name: string; at: ISODate } | null;
  /** Alive v2 (docs/ALIVE-V2.md): a visit the office is carrying it through — every window draws the same from it. */
  alive?: AliveCue | null;
}

/**
 * What every window draws of an Alive v2 visit (docs/ALIVE-V2.md): `walk` to the colleague's desk (the window that
 * `holder` names says when it is there, with `leaseId`, for this `revision`), `speak` there, or `return` — put off on
 * the way, it turns back. The outcome is the office's; a window never starts or ends a visit by itself.
 */
export interface AliveCue {
  id: string;
  revision: number;
  action: 'walk' | 'speak' | 'return';
  targetId: string;
  /** The window (its `clientId`) that reports the arrival; null: none (no window reports). */
  holder: string | null;
  leaseId: string | null;
  since: ISODate;
}

/** What an employee can do in the break room, by the names the `go` tool takes and the picture plays. */
export const BREAK_ACTIVITIES = ['coffee', 'tv', 'fridge', 'sink', 'darts', 'water', 'plant', 'phone', 'read'] as const;
export type BreakActivity = (typeof BREAK_ACTIVITIES)[number];

/**
 * A goal (like Claude Code's `/goal`): a condition the employee keeps working toward, turn after turn, until it holds.
 * When their turn ends while it does not, the office sends them on (through the Stop hook); they say when it holds
 * (`goal_met`), and where a person gave a command to check it by, that command decides.
 */
export interface EmployeeGoal {
  /** What has to be true, in words: "every test in packages/api passes and the branch is pushed". */
  condition: string;
  /** A shell command, run in their folder, that succeeds once the condition holds. Only a person gives one. */
  check: string | null;
  /** Who set it: a person of the office by name, a client of the Rent portal (`id`: the client), or the employee themselves. */
  setBy: { kind: 'owner' | 'client' | 'employee'; id: ID | null; name: string };
  setAt: ISODate;
  status: 'active' | 'met' | 'stopped';
  /** How many times the office sent them on toward it. */
  turns: number;
  /** Turns in a row that ended without anything done (no tool used); at three the goal stops. */
  idle: number;
  endedAt: ISODate | null;
  /** Met: how they showed it holds. Stopped: why it stopped (cleared, no progress, the turn limit). */
  outcome: string | null;
  /**
   * Claude Code's own `/goal` in their session (a person's goal, an interactive session — the owner, 2026-12-17):
   * `to_type` waits for the session's prompt, `typed` is there, `to_clear` waits to type `/goal clear`, `cleared` done.
   * Absent: the office's goal only (their own goal, a client's, an SDK-managed or Codex worker).
   */
  inSession?: 'to_type' | 'typed' | 'to_clear' | 'cleared' | null;
  /** The session it was typed into: `/goal clear` goes there only (a new session does not have it). */
  inSessionId?: ID | null;
  /** The message that tells them of it: not delivered any more once the goal has ended. */
  toldBy?: ID | null;
}

// ─────────────────────────── Sessions ────────────────────────────

/**
 * What the employee is really doing, derived only from real signals (hooks,
 * MCP reports, process state). `unknown` is used whenever we cannot tell —
 * e.g. an attached session with no hooks installed.
 */
export type ActivityState =
  | 'offline'
  | 'unknown'
  | 'idle'
  | 'thinking'
  | 'reading'
  | 'coding'
  | 'testing'
  | 'debugging'
  | 'running_command'
  | 'researching'
  | 'planning'
  | 'reviewing'
  | 'delegating'
  | 'waiting_answer'
  | 'needs_approval'
  | 'blocked'
  | 'waiting_input'
  | 'task_complete'
  | 'meeting'
  | 'paused'
  /** Between turns, while a command it started goes on running in the background (`AgentSession.background`). */
  | 'waiting_command';

/**
 * The states in which an employee is doing something — as opposed to being away, between turns, or waiting for
 * somebody (an answer, an approval, a colleague). What "time worked" is counted from (`WorkLog`).
 */
export const WORKING_STATES: readonly ActivityState[] = ['thinking', 'reading', 'coding', 'testing', 'debugging', 'running_command', 'researching', 'planning', 'reviewing', 'delegating', 'meeting'];
export const isWorking = (state: ActivityState | null | undefined): boolean => !!state && WORKING_STATES.includes(state);

export type ControlState =
  | 'AGENT_CONTROLLED'
  | 'HUMAN_OBSERVING'
  | 'HUMAN_CONTROLLED'
  | 'PAUSED'
  | 'DISCONNECTED';

export type SessionStatus = 'starting' | 'running' | 'exited' | 'lost' | 'host_offline';

export type SessionOrigin = 'managed' | 'attached';

/** Capability detection: what this particular session genuinely supports. */
export interface SessionCapabilities {
  /** Live terminal stream + input through tmux. */
  terminal: boolean;
  /** Claude Code lifecycle hooks reach Orchffice. */
  hooks: boolean;
  /** The Orchffice MCP server is configured for this session. */
  mcp: boolean;
  /** Permission requests can be answered structurally (hook / SDK callback). */
  structuredApproval: boolean;
  /** Messages can be delivered without typing into the terminal. */
  structuredMessaging: boolean;
  /** Token usage can be measured (transcript available). */
  usage: boolean;
}

export interface SessionUsage {
  /** Summed from the Claude Code transcript on the host — measured, not estimated. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  turns: number;
  measuredAt: ISODate;
  /**
   * Running cost reported by the Claude Agent SDK for SDK-managed workers. The SDK itself calls
   * it an estimate, not a billing statement. Absent for interactive CLI workers, which expose no cost.
   */
  costUsdEstimate?: number | null;
  /**
   * What the conversation holds now, in tokens, when its last step was, and until when the provider keeps it in its
   * cache (`docs/EFFICIENCY.md`, "A summary at rest"). null: just summarised, or nothing yet. Absent where its
   * machine's agent is older.
   */
  context?: { tokens: number; at: ISODate; cachedUntil: ISODate } | null;
}

/** One step of a turn: a tool the agent began, in words ("Edit src/auth.ts", "Run the test suite"). */
export interface PulseStep {
  text: string;
  at: ISODate;
  /** The tool and what it was at (a file, a command, a pattern), for saying it in another language. Absent on older steps. */
  tool?: string;
  target?: string | null;
}

/**
 * The turn in progress, as it goes (`AgentSession.pulse`, `docs/LIVE.md`). Hooks give the steps and the thoughts;
 * the working line Claude Code draws in its terminal ("✻ Cogitating… (1m 12s · ↓ 3.4k tokens · still thinking)")
 * gives the time, the tokens and whether it is still producing — the only sign of life while it thinks for minutes
 * without running anything.
 */
export interface SessionPulse {
  /** When the turn began (its prompt). */
  since: ISODate;
  /** How many tools it has begun in this turn (the office's own bookkeeping not counted). */
  steps: number;
  /** The newest steps, oldest first (at most 6). */
  recent: PulseStep[];
  /** The end of its newest thought (Claude Code's thinking, from the transcript), and when it was read. */
  thought: string | null;
  thoughtAt: ISODate | null;
  /** Claude Code's working line, read from the screen; null when it is not drawn (another runtime, or between steps). */
  line: { verb: string; seconds: number | null; tokens: number | null; phase: string | null; at: ISODate } | null;
  /** When the token count last went up: it is still producing. */
  movedAt: ISODate | null;
  /** The API is failing and Claude Code is trying again ("Overloaded · retrying in 12s · attempt 3/10"); null when not. */
  trouble: string | null;
}

/** A subagent an employee has running (Claude Code's Agent tool): drawn as a small helper beside it (docs/plans/BUILDERS.md). */
export interface SessionHelper {
  id: string;
  /** Claude Code's agent type ("Explore", "general-purpose"…), when it said. */
  type: string | null;
  /** What it was sent to do (the Agent tool's description). */
  description: string | null;
  since: ISODate;
}

export interface AgentSession {
  id: ID;
  /** The launch currently in force for a managed session; reports from the host about another launch are stale. */
  launchId?: string | null;
  /** Its subagents running now, oldest first (at most 8; `helpers.ts`). */
  helpers?: SessionHelper[];
  employeeId: ID | null;
  hostId: ID;
  origin: SessionOrigin;
  mode: ExecutionMode;
  tmuxSession: string;
  tmuxPane: string | null;
  cwd: string;
  repoRoot: string | null;
  branch: string | null;
  claudeSessionId: string | null;
  codexThreadId?: string | null;
  status: SessionStatus;
  activity: ActivityState;
  /** Short human-readable detail, e.g. "Edit src/auth.ts". Sourced from hooks. */
  activityDetail: string | null;
  activitySince: ISODate;
  /**
   * What the agent last wrote in words in the turn in progress — the sentence above the tool it runs, as its
   * terminal shows it. null between turns and before it has said anything. Absent where its machine's agent is older.
   */
  saying?: string | null;
  /**
   * What the turn in progress has done so far, for those who wait on it (`docs/LIVE.md`): when it began, its steps,
   * the newest thought, and what Claude Code's working line says (time, tokens, an API retry). null between turns.
   * Not kept: it is rebuilt from hooks and the screen.
   */
  pulse?: SessionPulse | null;
  /**
   * Whether Claude is in the middle of a turn, derived from hooks
   * (UserPromptSubmit … Stop). false = between turns, safe to hand it a prompt;
   * null = unknown (no hooks). Separate from `activity`, which is for display.
   */
  inTurn: boolean | null;
  control: ControlState;
  controllerId: string | null;
  capabilities: SessionCapabilities;
  permissionMode: string | null;
  /**
   * What the session was doing when the office lost sight of it (its machine went away, or the office was started
   * again), and when. If sight comes back within a few minutes and the session was between turns, that is still
   * what it is doing — instead of "unknown" on every desk after every restart. `command`: a command of its own ran in
   * the background.
   */
  activityBefore?: { state: ActivityState; detail: string | null; at: ISODate; command?: boolean } | null;
  /** The Claude account folder this session's process was started with (null: the machine's default login). Absent on older records. */
  claudeConfigDir?: string | null;
  /** Which version of the hook commands the session runs with, as its machine's agent reports it (see `HOOKS_VERSION`). */
  hooksVersion?: number;
  /** Was this session started with the office's high-risk list in front of it? (false: its machine holds nothing of it.) Absent on older records. */
  highRiskHeld?: boolean;
  /** Started with the list of what only the owner decides (money, credits, contacting people) in front of it. */
  ownerOnlyHeld?: boolean;
  /** The office's tools this session listed when it started (Claude Code keeps that list until it reconnects). */
  tools?: string[];
  /** Was this session offered MEN at its start (`LaunchSpec.men`)? A session that has it is started again when its employee is rented out. */
  men?: boolean;
  model: string | null;
  /** The effort this session was started with (null: Claude Code's default). */
  effort?: string | null;
  cols: number;
  rows: number;
  pid: number | null;
  usage: SessionUsage | null;
  startedAt: ISODate;
  endedAt: ISODate | null;
  lastEventAt: ISODate | null;
  /** The version of the central context this session was last given (`docs/CONTEXT.md`); absent: none yet. */
  contextRev?: string | null;
  exitReason: string | null;
  /**
   * Set when the office itself stopped this session because it sat idle (see `OwnerSettings.sleepAfterMinutes`), or it ended with a restart of its machine:
   * the conversation is kept and anything that needs the employee starts it again. Cleared when it is started.
   */
  asleepSince?: ISODate | null;
  /** Whether the launch now in force continued an earlier conversation (false: it began a new one). */
  resumed?: boolean;
  /** What this session is waiting for from a colleague, if anything (see `SessionWait`). */
  waitingOn?: SessionWait | null;
  /**
   * Commands this session started that are still running in the background — Claude Code's `run_in_background`, a
   * command moved there after its time ran out, or one the person at the terminal sent there. Seen by its machine
   * (the shell Claude Code started for the command is still alive); the one the session is running in front of it
   * now is not among them. Null or absent: none (or a machine whose agent does not say).
   */
  background?: BackgroundCommand[] | null;
}

/** One command running in a session's background. */
export interface BackgroundCommand {
  /** What it is, in Claude Code's own words for it where it gave some ("Run the full test suite"), else the command. */
  what: string;
  /** Since when it has been running. */
  since: ISODate;
}

/**
 * An employee asked a colleague for something and said they need it before they can go on (`request_collaboration`
 * or `request_help` with `wait`), or is waiting for a task to be finished (`wait_for_colleague`). Kept on the
 * waiting session's record, so it is in everyone's state and survives a restart of the office.
 */
export interface SessionWait {
  /** The colleague whose answer or work is awaited; null when nobody has it right now (a task that waits for the owner's review). */
  employeeId: ID | null;
  /** The request whose answer is awaited (`CollabRequest.id`), or null. */
  requestId: ID | null;
  /** The task whose end is awaited, or null. */
  taskId: ID | null;
  since: ISODate;
  /**
   * true: a tool call of the session is being held open for it right now. false: that call returned "not yet"
   * (or the office restarted); the wait stands, and the outcome reaches the session as a message.
   */
  held: boolean;
}

// ─────────────────────────── Projects ────────────────────────────

export type ProjectStatus = 'active' | 'paused' | 'archived';

export interface ProjectPolicy {
  /** Extra Claude Code permission allow rules, e.g. "Bash(npm test:*)". */
  allow: string[];
  deny: string[];
  /** Regexes for shell commands that always require the owner's approval. */
  highRiskPatterns: string[];
  /** When true, READY tasks with a matching free employee start automatically. */
  autoAssign: boolean;
  /** Tasks need an approved review before they count as DONE. */
  requireReview: boolean;
  /** Merge verified work into the integration branch automatically. */
  autoMerge: boolean;
  /**
   * true: one employee at a time changes a folder that several work in (the next task for it waits its turn).
   * Default (absent/false): they work in it at the same time; each task counts only its own uncommitted files.
   */
  oneAtATime?: boolean;
  /** After each merge, run the verification command on the integration branch itself (default: on). */
  integrationTests?: boolean;
  /**
   * With no verification command: the office checks that the files a task changed still parse (`php -l`,
   * `node --check`, …) when it is handed in, and refuses it while one does not (default: on; false switches it off).
   */
  syntaxCheck?: boolean;
  /** With no verification command: the office sets one by itself when the project's own check script passes (`adoptCheck`; default: on). */
  adoptCheck?: boolean;
  /**
   * Who reviews this project's finished work, when nobody chose for the task. Absent or null: as the office does
   * (`OwnerSettings.reviewDefault`). Set, it stands in for the office's setting for this project alone (`reviewUsualOf`).
   */
  review?: ReviewBy | null;
  /**
   * Seconds for which what one employee writes to another of this project (a message, a comment on a ticket) is
   * kept before it is typed to a recipient who sits idle, so that several arrive in one turn of their session
   * instead of one turn each. Absent or null: `GATHER_SEC_USUAL`; 0: at once. Never applied to a person's words, a task, an
   * answer, a routine, or a request somebody waits on (`gatherSecOf`).
   */
  gatherSec?: number | null;
}

/** What is known about a shared project's integration branch: its last test run and its last promotion to the base branch. */
export interface IntegrationRecord {
  lastTest: { ts: ISODate; sha: string | null; passed: boolean | null; command: string; outputTail: string; durationMs: number | null; after: string } | null;
  lastPromotion: { ts: ISODate; sha: string; commits: number; by: string } | null;
}

export interface Project {
  id: ID;
  name: string;
  description: string;
  goals: string;
  requirements: string;
  docs: string;
  hostId: ID | null;
  repoPath: string | null;
  baseBranch: string;
  integrationBranch: string;
  /**
   * worktrees — every employee gets an isolated git worktree and branch; work is merged into the
   *             integration branch (for projects several employees share).
   * in_place  — the employee works directly in the folder, on whatever branch is checked out
   *             (the "cubicle": one employee owns the project in the folder they live in).
   */
  workspace: 'worktrees' | 'in_place';
  /** For an in-place project: the employee who lives in this folder. */
  ownerEmployeeId: ID | null;
  /** Command executed on the host to verify completed work, e.g. "npm test". */
  verifyCommand: string | null;
  verifyTimeoutSec: number;
  /** A copy made when an employee was moved to another machine out of this project (`docs/MOVE.md`): moved back, their branches go back into it. */
  copiedFrom?: { projectId: ID; hostId: ID } | null;
  /** Further repositories of this project on the same machine: sessions get them as additional working directories. */
  extraRepos?: Array<{ name: string; path: string }>;
  /** Projects this one builds on (shown to the owner and given to employees as context). */
  dependsOn?: ID[];
  /** Integration-branch test runs and promotions (shared projects only). */
  integration?: IntegrationRecord;
  color: string;
  status: ProjectStatus;
  policy: ProjectPolicy;
  milestones: Array<{ id: ID; title: string; done: boolean; doneAt: ISODate | null }>;
  /** Set once every released task of the project has been verified DONE. */
  deliveredAt: ISODate | null;
  createdAt: ISODate;
  /** Routing preferences accepted from the record (learning/detect.ts): for a kind of task, the employee to prefer when free. */
  detectRouting?: Partial<Record<TaskKind, ID>>;
}

// ───────────────────────────── Tasks ─────────────────────────────

export type TaskStatus = 'BACKLOG' | 'READY' | 'IN_PROGRESS' | 'REVIEW' | 'DONE' | 'BLOCKED';
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TaskKind = 'feature' | 'bug' | 'test' | 'review' | 'research' | 'planning' | 'security' | 'docs' | 'ops' | 'refactor' | 'chore';

export type EvidenceProvenance = 'measured' | 'reported' | 'unavailable';

export interface VerificationResult {
  ts: ISODate;
  command: string | null;
  exitCode: number | null;
  passed: boolean | null;
  outputTail: string;
  durationMs: number | null;
  provenance: EvidenceProvenance;
  /**
   * Files this task changed that are part of what it is checked by: tests, the test runner's settings, the script the
   * verification command runs. A check that passes after the task edited the check proves less; such work is reviewed.
   */
  touchedChecks?: string[];
  /**
   * What was run: the project's (or the task's) own verification command, or — where there is none — the office's
   * syntax check of the files the task changed (`syntax-check.ts`). A syntax check says what was changed still
   * parses, not that the work is right. Absent: a command (older records).
   */
  kind?: 'command' | 'syntax';
}

export interface TaskEvidence {
  /** The agent's own completion report (provenance: reported). */
  summary: string | null;
  reportedTests: string | null;
  /** Measured on the host by Orchffice, independent of the agent's claims. */
  commits: Array<{ sha: string; subject: string; author: string; ts: string }>;
  /** The commit the task's branch stood at when the work was handed in and checked: what is reviewed, and what is merged — not whatever the branch points at later. */
  headSha?: string | null;
  filesChanged: string[];
  diffStat: string | null;
  verification: VerificationResult | null;
  review: { reviewerId: ID | null; verdict: 'approved' | 'changes_requested'; comments: string; ts: ISODate; by: 'employee' | 'owner'; checked?: string | null } | null;
  /** `reviewBy: 'both'`: the colleague's approval that sent the work on to the boss. Cleared when the work is handed in again. */
  peerReview?: { reviewerId: ID; comments: string; ts: ISODate; checked?: string | null } | null;
  /** A colleague asked for changes after the task had been sent back `REVIEW_SEND_BACKS` times: it was not sent back again, and waits for the boss with what they asked for. */
  contested?: { reviewerId: ID; comments: string; ts: ISODate } | null;
  merge: { ts: ISODate; ok: boolean; sha: string | null; into: string; detail: string } | null;
}

/** A file on a task: something a person attached for the employee to work from, or evidence an employee left. The bytes are in the office's data folder. */
export interface TaskAttachment {
  id: ID;
  /** The file's name, safe to stand in a folder and unique within its task. */
  name: string;
  mime: string;
  size: number;
  /** `input`: attached by a person for whoever does the task. `evidence`: left by the employee to show the work. */
  kind: 'input' | 'evidence';
  caption: string | null;
  addedBy: { kind: 'owner' | 'member' | 'employee'; id: ID | null; name: string };
  addedAt: ISODate;
  sha256: string | null;
  /** Where a copy stands on each machine it was sent to (host id → path there), for the employee to open. */
  paths?: Record<ID, string>;
}

/**
 * Who has to approve a finished task before it is done: `both` — a colleague first, then the boss (the default);
 * `boss`; `peer` — a colleague, the boss only when there is nobody to review; `none`. See `docs/TASKS.md`.
 */
export type ReviewBy = 'both' | 'boss' | 'peer' | 'none';
export const REVIEW_BY: ReviewBy[] = ['both', 'boss', 'peer', 'none'];
/**
 * How many times a colleague may send the same task back. The next time a colleague asks for changes, the task is
 * not sent back again: it waits for the boss, who approves it as it is or sends it back themself.
 */
export const REVIEW_SEND_BACKS = 2;
/** The longest a project may gather its employees' messages for, and what it gathers for when nothing is set. */
export const GATHER_SEC_MAX = 600;
export const GATHER_SEC_USUAL = 30;
export function gatherSecOf(project: { policy?: { gatherSec?: unknown } | null } | null | undefined): number {
  const set = project?.policy?.gatherSec;
  if (set === undefined || set === null) return GATHER_SEC_USUAL;
  const n = Number(set);
  return Number.isFinite(n) && n > 0 ? Math.min(GATHER_SEC_MAX, Math.floor(n)) : 0;
}
/** What a task is reviewed by when nobody chose: the office's setting, else a colleague and then the boss. */
export function reviewDefaultOf(settings: { reviewDefault?: unknown } | null | undefined): ReviewBy {
  return REVIEW_BY.includes(settings?.reviewDefault as ReviewBy) ? (settings!.reviewDefault as ReviewBy) : 'both';
}
/** The same for a task of one project: the project's own way where it has one (`ProjectPolicy.review`), else the office's. */
export function reviewUsualOf(settings: { reviewDefault?: unknown } | null | undefined, project: { policy?: { review?: unknown } | null } | null | undefined): ReviewBy {
  const own = project?.policy?.review;
  return REVIEW_BY.includes(own as ReviewBy) ? (own as ReviewBy) : reviewDefaultOf(settings);
}
/** Who reviews this task (tasks from before `reviewBy` existed: a colleague when there is one, as it was). */
/** Its work was done: closed, and not closed by being cancelled (a cancelled task is DONE too, see `Task.cancelled`). */
export const isFinished = (task: { status: TaskStatus; cancelled?: unknown }): boolean => task.status === 'DONE' && !task.cancelled;

/** A task's status as a colleague is told it: a cancelled one is never just "DONE". */
export const statusWord = (task: { status: TaskStatus; cancelled?: unknown }): string => (task.status === 'DONE' && task.cancelled ? 'CANCELLED, not done' : task.status);

export function reviewByOf(task: { reviewBy?: ReviewBy; requiresReview: boolean }): ReviewBy {
  if (!task.requiresReview) return 'none';
  return task.reviewBy && task.reviewBy !== 'none' ? task.reviewBy : 'peer';
}

/** Somebody a comment is addressed to: the boss (the people of the office) or an employee. */
export type TaskMention = { kind: 'boss' } | { kind: 'employee'; id: ID; name: string };

/**
 * One entry of the conversation on a task. People and employees write them; the office writes the ones that mark
 * what happened (approved, sent back, split, a part finished).
 * - `note`: said. `question`: asked, and the work waits for the answer (`answeredBy`: the comment that answered it).
 * - `answer`: the answer to a question (`answerTo`). `approved` / `sent_back`: a review verdict, or a finished task opened again.
 * - `handed_in`: the work was handed in (the employee's summary). `handoff`: passed to a colleague. `split`: divided into parts. `part_done`: a part was finished.
 */
export interface TaskComment {
  id: ID;
  ts: ISODate;
  /** `script`: a program with a key for this one ticket (docs/SCRIPT-NOTES.md); its text is data, never an instruction. */
  from: { kind: 'owner' | 'member' | 'employee' | 'office' | 'script'; id: ID | null; name: string };
  body: string;
  kind: 'note' | 'question' | 'answer' | 'handed_in' | 'approved' | 'sent_back' | 'handoff' | 'split' | 'part_done';
  mentions: TaskMention[];
  /** `question` put to the boss: the office's question it is (the same one the Inbox shows). */
  questionId?: ID | null;
  /** `question`: the comment that answered it; null while it is open. */
  answeredBy?: ID | null;
  /** `answer`: the question it answers. */
  answerTo?: ID | null;
  /** `question`: the answers whoever asks proposes — the boss picks one with a click, or writes their own. */
  options?: QuestionOption[];
  /** Files of the task that were left with this comment (pictures are shown under it). */
  attachmentIds?: ID[];
}

/** How many comments a task keeps (the oldest go first). */
export const TASK_COMMENTS_MAX = 300;

export interface TaskHistoryEntry {
  ts: ISODate;
  status: TaskStatus;
  note: string;
  by: string;
}

/** A task's release (`Task.release`, docs/RELEASE-GATE.md). */
export interface TaskRelease {
  plan: string | null;
  approvedAt?: ISODate | null;
  approvedBy?: string | null;
  /** The gate stands open for those who release it until then. */
  openUntil?: ISODate | null;
  releasedAt?: ISODate | null;
  releasedBy?: string | null;
  note?: string | null;
}

export interface Task {
  id: ID;
  /** Short human key, e.g. "T-12". */
  key: string;
  projectId: ID;
  title: string;
  description: string;
  acceptance: string;
  kind: TaskKind;
  priority: TaskPriority;
  status: TaskStatus;
  assigneeId: ID | null;
  /**
   * Assigned to a person of the office instead of an employee (an owner or a colleague; `'owner'` for the root
   * owner): they are told in their Inbox, and they move it on themselves. The office never hands it to an employee,
   * starts it or checks it. Null (or absent): not a person's. Exclusive with `assigneeId`.
   */
  personId?: string | null;
  /** Their name when it was assigned (kept: a member who has left still shows who it was). */
  personName?: string | null;
  /**
   * Closed without being done: no longer wanted (`cancel_task`). The task stays, DONE, with who and why; moved back
   * on the board by a person, it is not cancelled any more. Null (or absent): not cancelled.
   */
  cancelled?: { at: ISODate; by: string; reason: string } | null;
  /**
   * Where the work goes once approved, and how far it got (docs/RELEASE-GATE.md): the plan the author handed in with
   * it (`complete_task` `release_plan`), when an owner approved it and so opened the gate (until when), and the
   * author's word that it is out (`report_released`).
   */
  release?: TaskRelease | null;
  /** Preferred role when unassigned (used by the scheduler). */
  roleHint: string | null;
  dependsOn: ID[];
  branch: string | null;
  worktree: string | null;
  /** Who it was last handed over to and begun by: not the assignee while it waits for a new one. Absent on tasks begun before 2026-12-26. */
  begunBy?: ID | null;
  baseSha: string | null;
  /**
   * In-place projects only: paths that already had uncommitted changes in the owner's folder
   * when the task started. They are the owner's, so they never block completion and the
   * employee is told to leave them alone.
   */
  baseDirty?: string[] | null;
  /** The root of the git repository the task's folder is in (the folder itself may be a subfolder of it). Absent: not a repository, or a task from before this was recorded. */
  repoRoot?: string | null;
  /**
   * Colleagues worked in the same folder (or the same repository) while this task was in progress: their names. From then
   * on only the files this task's own session wrote count as its uncommitted work.
   */
  sharedWith?: string[];
  /** Files this task's session wrote or edited (relative to `repoRoot`), as its hooks reported them. Kept only while the folder is shared. */
  touched?: string[];
  /**
   * In a folder worked in place: the commits this task's session made (read at each of its `git commit`s), so that what
   * colleagues committed on the same branch meanwhile is not taken for this task's work (`TaskManager.noteCommit`).
   */
  ownCommits?: string[];
  /**
   * While it waits for the boss's verdict (`reviewStage: 'boss'`): the manager who gives it in the boss's place — the
   * Project Manager who put the work on the board (the owner, 2026-11-23: "the project manager may approve from review
   * itself, and when it is not sure it asks me"). Null: the boss. `TaskManager.managerFor`.
   */
  approverId?: string | null;
  /** The manager handed the verdict to the boss (`escalate_review`): why. Cleared at the next hand-in. */
  escalated?: { by: string; why: string; ts: ISODate } | null;
  /** Files on the task (see `TaskAttachment`). Absent: none. */
  attachments?: TaskAttachment[];
  requiresReview: boolean;
  /** Who reviews it (see `ReviewBy`); `requiresReview` is `reviewBy !== 'none'`. Absent on tasks from before it existed. */
  reviewBy?: ReviewBy;
  /** While in REVIEW: whose turn it is — a colleague's (`peer`) or the boss's. */
  reviewStage?: 'peer' | 'boss' | null;
  /** The conversation on the task. Absent: nothing was said yet. */
  comments?: TaskComment[];
  /**
   * Set only on what a window is sent when it comes in (never kept): a finished task as the lists need it, without its
   * conversation, long texts and full record. Opening the ticket reads the whole of it (`GET /tasks/:id`).
   */
  light?: true;
  /** With `light`: how many comments the task has. */
  commentCount?: number;
  /**
   * Why a BLOCKED task waits, when it waits for something that will come rather than for a problem to be solved:
   * the answer to a question asked in its conversation, or the parts it was split into.
   */
  waitingFor?: { kind: 'answer'; commentId: ID } | { kind: 'parts' } | null;
  /** The task this one is a part of (it was split off by that task's assignee). */
  parentId?: ID | null;
  /** Colleagues put on the task with its assignee, who leads it. */
  helperIds?: ID[];
  /** How many times it was opened again after it was done (each time its work starts on a fresh branch). */
  reopened?: number;
  reviewerId: ID | null;
  /** Who did the work that is in review (the assignee when it was handed in): never its reviewer, whoever the task is given to afterwards. */
  authorId?: ID | null;
  /** For kind=review: the task under review. */
  reviewOf: ID | null;
  verifyCommand: string | null;
  /**
   * Released tasks are scheduled as soon as their dependencies are done.
   * Unreleased tasks (e.g. proposed by an agent) wait for the owner's go-ahead.
   */
  released: boolean;
  /** How many times Orchffice nudged the agent to continue this task. */
  nudges: number;
  /** The nudges were spent and it stopped again: somebody was told (once; cleared with `nudges`). */
  stalledReported?: boolean;
  /** Counted problems on the way to done. Input for retrospectives and learned routing. */
  friction: { failedVerifications: number; reviewRejections: number; mergeConflicts: number; blockers: number; questions: number; denials: number };
  /**
   * Tokens spent in the turns worked on it, as Claude Code recorded them: what each report of the session's usage added
   * while it was in hand (`SessionRegistry.onUsage`). Absent where nothing was measured (a ChatGPT employee, older tasks).
   */
  spent?: Pick<SessionUsage, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheCreationTokens'>;
  blockedReason: string | null;
  progress: { percent: number | null; note: string | null; ts: ISODate | null };
  evidence: TaskEvidence;
  history: TaskHistoryEntry[];
  attempts: number;
  createdBy: string;
  createdAt: ISODate;
  updatedAt: ISODate;
  startedAt: ISODate | null;
  completedAt: ISODate | null;
  /** Delivery of the task prompt to the session: confirmed only by a real hook. */
  delivery: DeliveryState;
  /**
   * The playbook lessons included in this task's prompts (every delivery of it, in the order first given).
   * Why each was chosen is in the task's `learning.lessons_delivered` events. Absent on tasks from before this existed.
   */
  playbookLessonIds?: ID[];
  /**
   * What the task is about, as whoever proposed it named it (a ticket's id, a URL). A proposal that carries the key of
   * a task this project already has adds nothing: a check that repeats every few minutes must not add the same item twice.
   */
  dedupeKey?: string | null;
}

// ───────────────────── Questions / approvals ─────────────────────

export type QuestionKind = 'question' | 'decision' | 'permission' | 'priority' | 'merge_conflict' | 'deployment' | 'trust_prompt';

/**
 * open        → waiting for the owner
 * answered    → owner replied; delivery in flight
 * delivered   → handed to the runtime (hook stdout written / tool result returned / keys sent)
 * confirmed   → the runtime acknowledged (tool result consumed, matching hook observed)
 * failed      → could not be delivered
 * superseded  → resolved elsewhere (e.g. answered directly in the terminal) or timed out
 */
export type QuestionStatus = 'open' | 'answered' | 'delivered' | 'confirmed' | 'failed' | 'superseded';

/** How a question reached us, which also determines how the answer travels back. */
/** `auto_denied`: Claude Code's own safety check (auto mode) refused an action; the owner may allow it once (see `SessionRegistry.grantOnce`). */
export type QuestionChannel = 'mcp_tool' | 'permission_hook' | 'ask_user_question_hook' | 'terminal' | 'system' | 'auto_denied';

export interface QuestionOption {
  label: string;
  description?: string;
  consequence?: string;
  /**
   * Set by the office, on a question about a release from an employee the release gate holds: an owner choosing this
   * lets them release for an hour (`docs/RELEASE-GATE.md`, "Asked and answered"; the owner, 2026-11-26: "it would not
   * let it through even with my permission"). The office says so in `consequence`.
   */
  releases?: boolean;
  /**
   * Set by the office where the employee marked it: an owner choosing this lets the asker approve on the board in the
   * owner's place for a while (`TaskManager.standIn`; the owner, 2026-11-30: "approve for me whatever is needed on the
   * board" was refused).
   */
  standsIn?: boolean;
}

export interface Question {
  id: ID;
  kind: QuestionKind;
  channel: QuestionChannel;
  /**
   * Whose Inbox it waits in: the people who work with its employee (`CommunicationHub.peopleOf` — who talks to it, whose
   * computer it is on, who looks after it). Absent: every owner's. Any owner may still answer it; the others find it
   * under "Everyone" and in the employee's window. Never set on what only an owner may decide (`ownerOnly`).
   */
  for?: string[];
  employeeId: ID | null;
  sessionId: ID | null;
  taskId: ID | null;
  projectId: ID | null;
  text: string;
  context: string;
  why: string;
  options: QuestionOption[];
  /**
   * For permission requests: the real tool and input Claude wants to run. `notShown`: how many characters of the
   * input are not in `input` (it is longer than the office keeps for showing). What is allowed is the whole input,
   * so a request with anything not shown cannot be allowed from the office — only denied, or decided at the terminal.
   */
  tool: { name: string; input: unknown; notShown?: number } | null;
  /** A held high-risk command: why it is high-risk (the patterns it matched). An owner may "Always allow" these for the employee. */
  risks?: Array<{ pattern: string; label: string }>;
  /** It spends money or credits, or contacts somebody outside: the owner's alone to decide (no manager, client or "always"). */
  ownerOnly?: boolean;
  /** Only a script it starts makes it `ownerOnly`, and beside it the command only looks: an owner may pass that script on (docs/HELD-REQUESTS.md, "One script passed on"). */
  passable?: Pick<PassedScript, 'script' | 'shas' | 'patterns'> & { form: string };
  /** An owner passed exactly this on: a Project Manager may decide it, although it is `ownerOnly`. Who passed it on, and when. */
  passed?: { by: string; at: ISODate } | null;
  /** The message that told a manager this waits for an owner: taken back, or followed by the decision, once it is decided. */
  managerToldId?: string;
  /** Allowed with "Let Project Managers decide this script": from then on they do. */
  passedOn?: boolean;
  /**
   * Not decided in time: the session was told to go on without it, and the request still waits (`OwnerLater`). `mark`
   * is the call it is about, to compare by. An open question without this is one its session stands still at (`standsStill`).
   */
  goneOn?: { at: ISODate; cwd: string | null; hostId: ID; mark: string } | null;
  /** The files the held command names, as its machine found them when it was asked; and those of them that are different by now. */
  files?: NamedFiles;
  filesChanged?: string[];
  /** Allowed after the session had gone on: until when exactly that call is let through, once; and when, and as which hook event, it was. */
  allowedUntil?: ISODate | null;
  usedAt?: ISODate | null;
  usedBy?: string | null;
  /** Who decided it, and where: a person's id (`'owner'` for the root owner). They are told there when their yes came to nothing. */
  decidedFrom?: { person: string; via: 'office' | 'telegram' } | null;
  /** Allowed, and not run after all: why, and whether it is asked about again by itself. Set once; what was told, was told with it. */
  notRun?: { why: string; again: boolean } | null;
  /** Allowed with "Always allow": its risks are always allowed for the employee from then on. */
  always?: boolean;
  /** For multi-part questions (Claude Code's AskUserQuestion): every part needs an answer. */
  parts: Array<{ question: string; header: string | null; options: QuestionOption[]; multiSelect: boolean }>;
  answers: Record<string, string> | null;
  status: QuestionStatus;
  answer: string | null;
  decision: 'allow' | 'deny' | null;
  /**
   * Who answered, when it was not the owner's own reply: a project manager answering on the owner's behalf.
   * 'foreman' is only in records from before the foreman was removed (2026-11-27).
   */
  answeredBy?: { kind: 'owner' | 'foreman' | 'manager' | 'client'; id: ID | null; name: string } | null;
  /** A permission request a client of the office may decide on the Rent portal: asked in that client's turn (docs/RENT.md, "The client approves"). */
  rentClientId?: ID | null;
  /**
   * Asked about work a Project Manager put on the board: it waits for that manager's answer first, not the boss's (the
   * owner, 2026-11-23: "autonomy — and it asks me when it is not sure"). Null once the manager hands it to the boss.
   */
  managerId?: ID | null;
  /** The manager handed it to the boss: why. */
  escalated?: { by: string; why: string; ts: ISODate } | null;
  /** An owner chose the option that `releases`: until when the asker may release. */
  releaseOpened?: ISODate | null;
  /** An owner chose the option that `standsIn`: until when the asker may approve in their place. */
  standInUntil?: ISODate | null;
  createdAt: ISODate;
  answeredAt: ISODate | null;
  deliveredAt: ISODate | null;
  confirmedAt: ISODate | null;
  deliveryDetail: string | null;
  /**
   * For a question held on a Claude Code hook: the id of the hook event it came with. With it the office takes the
   * same question up again when the machine sends that event again because it is still holding the hook (after a
   * restart of the office, a lost connection, a restart of the machine's agent) instead of letting it fall to
   * Claude Code's own prompt in the terminal.
   */
  hookEventId?: string;
  /**
   * capture: an already answered question of the same project that reads like this one (a word-overlap match,
   * not an understanding of the question). Shown to whoever answers; nothing is answered automatically.
   */
  captureAnsweredBefore?: { questionId: ID; text: string; answer: string; answeredAt: ISODate | null; askedBy: string | null; answeredBy: string; lessonId: ID | null; similarity: number } | null;
  /** autopilot: who decided a permission request, as the audit log names them ('owner', 'member:<name>'). Absent on older records. */
  autopilotDecidedBy?: string | null;
}

/** One script an owner passed on to Project Managers: this content of it, started in these ways, held for these reasons. */
export interface PassedScript {
  script: string;
  /** sha256 of every copy the machine looked at; changed by a letter, it is an owner's again. */
  shas: string[];
  /** How it may be started, as text: settings before it, the program, its name, the words after it. */
  forms: string[];
  /** The entries of the owner-only list found in it, and what they are about. */
  patterns: string[];
  labels: string[];
  by: string;
  at: ISODate;
}

/** The files a held command names: each with its sha256 (null: there was none), and in words what could not be looked at. */
export interface NamedFiles {
  files: Array<{ path: string; sha: string | null }>;
  unsure: string[];
}

/** Where a script that a command starts says what only an owner may decide (docs/HELD-REQUESTS.md, "In a script"). */
export interface ScriptFinding {
  path: string;
  line: number;
  /** That line, its secrets taken out. */
  text: string;
  /** Which entry of `OWNER_ONLY_PATTERNS` it is. */
  pattern: string;
}

/** Whether somebody stands still until this is answered: it is open, and its session was not told to go on without it. */
export const standsStill = (q: Pick<Question, 'status' | 'goneOn'>): boolean => q.status === 'open' && !q.goneOn;

// ─────────────────────────── Messaging ───────────────────────────

/**
 * queued → sent (written to the runtime) → confirmed (runtime acknowledged it,
 * e.g. a UserPromptSubmit hook carrying our correlation marker).
 */
export type DeliveryStatus = 'none' | 'queued' | 'sent' | 'confirmed' | 'failed';

export interface DeliveryState {
  status: DeliveryStatus;
  /** `tool_hook`: shown to the model in the middle of a turn, after a tool call (what a person said while it worked). */
  via: 'terminal_paste' | 'stop_hook' | 'tool_hook' | 'mcp_pull' | 'sdk' | 'codex' | null;
  ts: ISODate | null;
  detail: string | null;
}

/** (`comment`: something said on a task's conversation, brought to an employee it concerns — the text says by whom and how to answer.) */
export type MessageKind = 'chat' | 'collab_request' | 'handoff' | 'review_request' | 'review_feedback' | 'task' | 'answer' | 'meeting' | 'system' | 'report_request' | 'comment';

/** A file that went with a message to an employee (a pasted screenshot, a document): what the conversation shows of it. */
export interface SaidFile {
  id: ID;
  name: string;
  mime: string;
  size: number;
}

export interface Message {
  id: ID;
  kind: MessageKind;
  from: { kind: 'owner' | 'employee' | 'system'; id: ID | null; name: string };
  /**
   * Written to the employee directly by an owner of the office (in the office's window or on Telegram, not in a group).
   * `from.kind` is 'owner' for any person's word — a colleague's, a client's on the Rent portal — so this says which.
   */
  fromOwner?: boolean;
  /**
   * The person who wrote it, by their id ("owner" for the root owner, a member's id), when the office knows who it was:
   * in the office's window, on Telegram, out loud in the office. What the employee says to "the boss" goes to the people
   * who talk to it (`CommunicationHub.peopleOf`).
   */
  personId?: string;
  toEmployeeId: ID;
  body: string;
  taskId: ID | null;
  /** Collaboration request this message belongs to. */
  threadId: ID | null;
  delivery: DeliveryState;
  createdAt: ISODate;
  readAt: ISODate | null;
  /** A colleague's or the office's word that asks nothing: it wakes nobody, it is read in the turn they are in or the next they have. */
  fyi?: boolean;
  /** Set when the office sent this as one run of a routine (see `Routine`). */
  routineId?: ID | null;
  /** Files that went with it. Their paths on the employee's machine stand at the end of `body`, after `said`. */
  files?: SaidFile[];
  /** What the person wrote, without the lines about files the office added for the employee. Absent: `body` is it. */
  said?: string;
  /**
   * Where it was written, when not in the office's own window: the employee's Telegram bot (`docs/TELEGRAM.md`), the
   * Rent portal, by a client who rents them (`docs/RENT.md`; `clientId` says which), or out loud in the office, near them
   * (`docs/OFFICE-CHAT.md`; `chat` is the conversation).
   */
  channel?: 'telegram' | 'rent' | 'office';
  /** The language the person wrote in (`chatLanguage`), when it is not English: the employee is told to answer in it. */
  lang?: ChatLang;
  /** The client who wrote it on the Rent portal. */
  clientId?: ID;
  /** A visitor of a website the client is (External Rent, `docs/EMBED.md`): which visitor wrote it. */
  visitorId?: ID;
  /** The Telegram group it came from (its title); none for a private chat. */
  chat?: string;
}

// ───────────────────────────── Rent ──────────────────────────────
// Employees the office rents out to people who never come into the office: a client talks to them on the Rent portal
// at the office's address, and they work only in their own folders and with each other (`docs/RENT.md`).

/** What a rented employee may do. The owner sets it per employee; the office enforces it on their machine and in its tools. */
export interface RentPerms {
  /** Run shell commands (Bash). */
  commands: boolean;
  /** Change files (Edit, Write, MultiEdit, NotebookEdit). Off: they only read. */
  edit: boolean;
  /** Fetch web pages and search the web. */
  web: boolean;
  /** Talk to and work with the other employees the same client rents. */
  teamwork: boolean;
  /** Files both ways: the client sends files, the employee gives files to the client. */
  files: boolean;
  /** Use the office's vault (its credentials). */
  vault: boolean;
  /** Read and write the office's long memory. */
  memory: boolean;
  /** Beyond their folders: the whole machine and other servers (paths outside their folders, in file tools and in commands). */
  anywhere: boolean;
  /**
   * Never waits for the office: what the switches above allow runs without an approval, the high-risk hold included, and
   * they ask the owner nothing — what is the client's to decide they ask the client. The office's own files stay fenced.
   */
  autonomous: boolean;
  /**
   * Office work: they go on working with the whole office as before — the task board, every colleague (and every
   * colleague reaches them), office work handed to them. Off: walled in with the client's other employees.
   */
  office: boolean;
  /**
   * The client approves: what the employee asks permission for in the client's own turn — a step Claude Code asks
   * about, a held high-risk command — the client decides on the portal, as an owner would (the owner, 2026-12-06: "it
   * should not wait for the owner; the one who rents it can approve too"). The owner still can, from the Inbox; the
   * office's own files and "always allow" stay the owner's.
   */
  approve: boolean;
}

export const RENT_PERMS_DEFAULT: RentPerms = { commands: true, edit: true, web: true, teamwork: true, files: true, vault: false, memory: false, anywhere: false, autonomous: false, office: false, approve: true };
export const RENT_PERM_KEYS = Object.keys(RENT_PERMS_DEFAULT) as Array<keyof RentPerms>;
/**
 * An employee on a website talks to strangers (`docs/EMBED.md`): it starts with nothing but reading its own folder and
 * answering. The owner may switch more on; a visitor never approves anything.
 */
export const RENT_SITE_PERMS: RentPerms = { commands: false, edit: false, web: false, teamwork: false, files: false, vault: false, memory: false, anywhere: false, autonomous: false, office: false, approve: false };

export interface Rental {
  employeeId: ID;
  since: ISODate;
  perms: RentPerms;
}

/** Somebody who rents employees of the office. Not a member: they never come into the office. */
export interface RentClient {
  id: ID;
  name: string;
  /** Their company or what they are to the office, as the owner writes it. */
  company: string | null;
  /** The owner's note: what was agreed, what they are for. Never shown to the client or the employees. */
  note: string;
  createdAt: ISODate;
  createdBy: string;
  revokedAt: ISODate | null;
  lastSeenAt: ISODate | null;
  rentals: Rental[];
  /**
   * A website, not a person (External Rent, `docs/EMBED.md`): the office put the employee it rents into a chat on that
   * site, and anybody who visits it talks to them — each visitor in a conversation of their own. Nobody signs in.
   */
  site?: RentSite | null;
}

/** A website the office put an employee on (`docs/EMBED.md`): how the chat looks there, where it may be shown, and its limits. */
export interface RentSite {
  /** The public key the snippet carries (`orch_pk_…`). A new one cuts every page and visitor off the old one. */
  key: string;
  /** The websites that may show it, as origins (`https://shop.example.com`); `*`: any. The browser enforces it (frame-ancestors). */
  origins: string[];
  /** What the employee is there for, in the owner's words: told to them with every visitor's message. */
  brief: string;
  /** The chat's heading on the site ("Ask Kira"). */
  title: string;
  /** The first words a visitor sees, from the employee. */
  greeting: string;
  /** The chat's colour (`#rrggbb`). */
  color: string;
  /** Where the round button sits. */
  position: 'right' | 'left';
  /** Dark, light, or as the visitor's device is. */
  theme: 'dark' | 'light' | 'auto';
  /** Words beside the round button ('' — only the button). */
  launcher: string;
  /** How many messages one visitor may send in an hour. */
  perVisitorHour: number;
  /** How many messages every visitor together may send in a day. */
  perDay: number;
  /** Paused: the chat says it is closed for now; nothing reaches the employee. */
  paused: boolean;
}

/** Somebody who came to a website's chat (`docs/EMBED.md`). Anonymous: an id their browser keeps, and what they said. */
export interface RentVisitor {
  id: ID;
  clientId: ID;
  createdAt: ISODate;
  lastSeenAt: ISODate;
  /** The website they came from (its origin), and the page. */
  origin: string | null;
  page: string | null;
  /** A name, if they gave one. */
  name: string | null;
  /** How many lines their conversation has, and when the last one was. */
  lines: number;
  lastLineAt: ISODate | null;
}

/** One line of a conversation on the Rent portal. */
export interface RentLine {
  id: ID;
  clientId: ID;
  employeeId: ID;
  /** client: what the client wrote; agent: what the employee answered; note: what the office says (could not deliver, started…). */
  from: 'client' | 'agent' | 'note';
  text: string;
  ts: ISODate;
  /** The office's message that carried a client's line to the employee (for its delivery state). */
  messageId?: ID;
  files?: SaidFile[];
  /** On a website (`docs/EMBED.md`): the visitor whose conversation it is. */
  visitorId?: ID;
  /** A goal the client gave (`set`: their line is the goal), and how it ended (`met`, `stopped`: the office's note). */
  goal?: 'set' | 'met' | 'stopped';
}

/** The limits of what a rented employee reaches on its machine (`LaunchSpec.fence`). */
export interface RentFence {
  /** Folders they may read and change: their own, and those of the employees the same client rents (with teamwork). */
  roots: string[];
  commands: boolean;
  edit: boolean;
  web: boolean;
  /** Not fenced to `roots`: the whole machine (the office's own files stay fenced). */
  anywhere?: boolean;
  /** The high-risk list does not hold them (the office's own files still do). */
  autonomous?: boolean;
  /** Who they work for, for the words they are refused with. */
  client: string;
}

// ───────────────────────────── Routines ──────────────────────────

export type RoutineOutcome = 'delivered' | 'skipped_busy' | 'skipped_offline' | 'not_run' | 'failed';

/**
 * A standing instruction for one employee that the office repeats: "check the support desk every five minutes".
 * Each run is delivered into the employee's real session like a message from the owner, when they are between
 * turns; a run that finds them busy is skipped, never queued behind the one before.
 */
export interface Routine {
  id: ID;
  employeeId: ID;
  instruction: string;
  /** Minutes between two runs: a whole number, 1 to 1440. */
  everyMinutes: number;
  enabled: boolean;
  createdAt: ISODate;
  /** Who set it up ("owner", "member:Mila"). */
  createdBy: string;
  /** When it was last handed to the employee. */
  lastRunAt: ISODate | null;
  nextRunAt: ISODate | null;
  /** How many times it was handed to the employee. */
  runs: number;
  /** What the last look at it came to, when, and why in words. */
  lastOutcome: RoutineOutcome | null;
  lastOutcomeAt: ISODate | null;
  lastNote: string | null;
  /** The message of the last run, to see whether it has been delivered yet. */
  lastMessageId: ID | null;
}

export const ROUTINE_LIMITS = { minMinutes: 1, maxMinutes: 1440, defaultMinutes: 5, instruction: 2000, perEmployee: 10 };

export type CollabStatus = 'open' | 'incorporated' | 'new_task' | 'needs_decision' | 'dependency' | 'declined' | 'resolved';

export interface CollabRequest {
  id: ID;
  fromEmployeeId: ID;
  toEmployeeId: ID;
  projectId: ID | null;
  taskId: ID | null;
  summary: string;
  detail: string;
  status: CollabStatus;
  response: string | null;
  /** The responder's task at the time they agreed to help (assist XP is tied to its verified completion). */
  responderTaskId: ID | null;
  /** The task the request became, when the answer was "a separate task" (`new_task`). */
  createdTaskId?: ID | null;
  /** The one who asked said they cannot go on without the answer, and waits for it. */
  waited?: boolean;
  createdAt: ISODate;
  resolvedAt: ISODate | null;
}

// ───────────────────────── Notifications ─────────────────────────

export type NotificationKind =
  | 'question'
  | 'permission'
  | 'test_failure'
  | 'task_completed'
  | 'security'
  | 'blocked'
  | 'host_disconnected'
  | 'host_resources'
  | 'session_lost'
  | 'merge_conflict'
  | 'review'
  | 'mention'
  | 'milestone'
  | 'improvement'
  /** An employee wrote to a person (`message_person`): addressed — see `Notification.for`. */
  | 'message'
  /** A task was assigned to a person (`Task.personId`): addressed to them. */
  | 'task_assigned'
  | 'info';

/** `Notification.for`: every owner of the office (what an employee writes "to the boss"). */
export const FOR_OWNERS = '#owners';

/**
 * Is this notification for that person? One without `for` is the office's own and goes to everyone who gets
 * notifications (owners and colleagues); one with it only to whom it names — a member's id (`'owner'` for the root
 * owner), or `FOR_OWNERS` for every owner.
 */
export function notificationFor(n: Pick<Notification, 'for'>, who: { id: string; owner: boolean }): boolean {
  if (!n.for?.length) return true;
  return n.for.includes(who.id) || (who.owner && n.for.includes(FOR_OWNERS));
}

export interface Notification {
  id: ID;
  kind: NotificationKind;
  severity: 'info' | 'success' | 'warning' | 'critical';
  title: string;
  body: string;
  employeeId: ID | null;
  sessionId: ID | null;
  taskId: ID | null;
  projectId: ID | null;
  questionId: ID | null;
  hostId: ID | null;
  createdAt: ISODate;
  readAt: ISODate | null;
  resolvedAt: ISODate | null;
  /** Addressed to these people only (`notificationFor`); absent for the office's own notifications, which everyone gets. */
  for?: string[];
  /** What this person allowed was not run after all: it stands among what needs them until they put it away. */
  notRun?: boolean;
}

// ──────────────────────────── Meetings ───────────────────────────

export type MeetingStatus = 'scheduled' | 'proposals' | 'responses' | 'synthesis' | 'concluded' | 'cancelled';

export interface MeetingContribution {
  id: ID;
  employeeId: ID;
  round: 'proposal' | 'response' | 'synthesis';
  body: string;
  disagreements: string[];
  ts: ISODate;
}

export interface Meeting {
  id: ID;
  projectId: ID | null;
  topic: string;
  context: string;
  status: MeetingStatus;
  facilitatorId: ID;
  participantIds: ID[];
  /** Participants who did not answer a round in time. Recorded, never invented. */
  absent: ID[];
  contributions: MeetingContribution[];
  decisionDoc: string | null;
  generatedTaskIds: ID[];
  createdAt: ISODate;
  roundStartedAt: ISODate | null;
  concludedAt: ISODate | null;
}

export interface Artifact {
  id: ID;
  kind: 'decision_doc' | 'report' | 'plan' | 'review' | 'test_output' | 'summary';
  title: string;
  content: string;
  projectId: ID | null;
  taskId: ID | null;
  meetingId: ID | null;
  employeeId: ID | null;
  createdAt: ISODate;
}

// ────────────────────────── Progression ──────────────────────────

export type XpReason = 'task_completed' | 'tests_passed' | 'bug_fixed' | 'review_completed' | 'deliverable_accepted' | 'assist';

export interface XpEntry {
  id: ID;
  employeeId: ID;
  amount: number;
  reason: XpReason;
  /** The verified record that justifies this XP (task id, review id…). */
  evidenceRef: string;
  note: string;
  ts: ISODate;
}

/**
 * Who has worked the most in a calendar month (UTC), and for how long: the employee whose session spent the most
 * time in a working state (`isWorking`). It is this month's leader as soon as anybody has worked this month, and
 * last month's until then. Never a team lead: it keeps others working.
 */
export interface EmployeeOfMonth {
  employeeId: ID;
  /** "2026-11". */
  month: string;
  /** Time worked in that month, in milliseconds. */
  ms: number;
}

export interface CompanyStats {
  /** See `EmployeeOfMonth`; null until anybody has worked. */
  employeeOfMonth?: EmployeeOfMonth | null;
  projectsDelivered: number;
  tasksCompleted: number;
  bugsResolved: number;
  testsPassed: number;
  verificationsRun: number;
  reviewsCompleted: number;
  reviewCompletionRate: number | null;
  mergesSucceeded: number;
  mergeConflicts: number;
  questionsAnswered: number;
  /** Reviews that were asked for; with `reviewsCompleted` this gives the completion rate. */
  reviewsRequested: number;
  /** Release commands that really succeeded in a worker's terminal (publish, release, tag, image push). */
  releases: number;
  /** Deployment commands seen in workers' terminals, and how many of them failed. */
  deployments: number;
  deploymentsFailed: number;
  /** Verified refactoring and chore tasks: technical debt that was actually paid down. */
  debtReduced: number;
  /** Time workers spent in progress on tasks that then passed verification (ms): work the owner did not do by hand. */
  agentWorkMs: number;
  /** Sessions started, sessions that were lost unexpectedly, and host disconnections: the basis of the reliability figure. */
  sessionsStarted: number;
  sessionsLost: number;
  hostDisconnects: number;
  /** Share of started sessions that were not lost (0–1), or null before any session ran. */
  infrastructureReliability: number | null;
}

export interface Milestone {
  key: string;
  title: string;
  description: string;
  unlockedAt: ISODate | null;
  /** Office upgrade granted by this milestone, if any. */
  unlocks: string | null;
}

// ──────────────────────── Self-improvement ───────────────────────

export interface EvidenceRef {
  kind: 'task' | 'question' | 'review' | 'event' | 'meeting' | 'approval' | 'lesson' | 'message';
  id: ID;
  note: string;
}

export type LessonSource = 'retrospective' | 'owner_answer' | 'owner' | 'meeting' | 'orchestrator';

/**
 * Something learned from real work, kept and fed back into future prompts.
 * Employee-scoped lessons form that employee's playbook; project and company
 * lessons are shared knowledge. Every lesson cites the records it came from.
 */
export interface Lesson {
  id: ID;
  scope: 'employee' | 'project' | 'company';
  employeeId: ID | null;
  projectId: ID | null;
  /** The reusable rule, phrased as an instruction. */
  text: string;
  /** When it applies, e.g. "when changing an API contract". */
  appliesWhen: string;
  source: LessonSource;
  evidence: EvidenceRef[];
  /** proposed = waiting for the owner; active = included in prompts; retired = kept for the record only. */
  status: 'proposed' | 'active' | 'retired';
  authoredBy: { kind: 'employee' | 'owner' | 'orchestrator'; id: ID | null; name: string };
  /** How many prompts this lesson has been included in. */
  appliedCount: number;
  createdAt: ISODate;
  updatedAt: ISODate;
  /** Playbook bookkeeping (orchestration/src/learning/playbook.ts). Absent until the lesson is first used, merged or promoted. */
  playbook?: LessonPlaybookMeta;
  /** capture: why the rule exists — the evidence, in its author's words. */
  captureWhy?: string;
  /** capture: what the lesson was derived from, when nobody typed it in as a lesson. */
  captureOrigin?: CaptureOrigin;
  /**
   * capture: how many times this knowledge existed and its question was asked again anyway. Above zero means
   * "it did not reach the session that needed it": retrieval should put it in front of everything else.
   */
  captureMustInclude?: number;
  /** Outcomes: tasks given this lesson measurably went better than comparable tasks without it (docs/learning/outcomes.md). Retrieval may prefer these. */
  proven?: boolean;
  /**
   * Outcomes: the record speaks against this lesson, but too few tasks were given it to retire it: ranked at half until
   * it is retired or the record clears it. Only a lesson the office learned by itself, never the owner's words.
   */
  doubted?: boolean;
  /**
   * Outcomes: set when the office retired this lesson by itself because the record showed it was not helping.
   * It stays on the lesson after someone re-activates it, and such a lesson is never retired automatically again.
   */
  outcomesRetired?: { at: ISODate; verdict: 'harmful' | 'not_helping'; why: string } | null;
}

/**
 * What the playbook keeps about one lesson. All of it is counted from what the office did;
 * none of it says whether the lesson helped.
 */
export interface LessonPlaybookMeta {
  /** When it was last included in a task prompt. (How often it was included is `Lesson.appliedCount`.) */
  lastIncludedAt: ISODate | null;
  /** Task prompts it was included in where its words fitted that task (text relevance at or above the match threshold). */
  matchedCount: number;
  /** Task prompts in a row it was included in without fitting the task. At the stale limit it is ranked down, never retired. */
  unmatchedStreak: number;
  /** How many near-duplicates were folded into this lesson. */
  mergedCount: number;
  /** The last few lessons folded in: whose they were and what they said. */
  mergedFrom: Array<{ ts: ISODate; lessonId: ID | null; by: string; text: string; similarity: number }>;
  /** Set on a lesson that was folded into another one (it is then retired): the lesson that carries on. */
  mergedInto: ID | null;
  /** For a project lesson made by promotion: the employees' own lessons it came from. */
  promotedFrom: ID[];
  /** Lessons this one must not be merged with again: a merge of the two was undone. */
  distinctFrom: ID[];
}

/** Measured outcome for an employee on one kind of task. Counts, never estimates. */
export interface PerformanceStat {
  employeeId: ID;
  kind: TaskKind;
  completed: number;
  /** Completed with no failed verification and no review rejection. */
  firstPass: number;
  failedVerifications: number;
  reviewRejections: number;
  mergeConflicts: number;
  /**
   * Outcomes: the same record with recent work counting more — what learned routing reads.
   * `weight` is the effective number of tasks after decay (a task loses half its weight every 45 days);
   * `firstPassRate` and `meanFriction` are weighted the same way; `routingRate` is that first-pass rate
   * with one pass and one fail added, so a short record speaks more quietly than a long one.
   */
  outcomes?: { weight: number; firstPassRate: number; routingRate: number; meanFriction: number; lastCompletedAt: ISODate | null };
}

export type ImprovementKind =
  | 'allow_rule' | 'deny_rule' | 'autonomy' | 'review_policy' | 'verify_command' | 'verify_timeout' | 'sequencing' | 'acceptance_criteria' | 'routing' | 'playbook_contradiction' | 'revert_improvement'
  // Found by the detectors in orchestration/src/learning/detect.ts.
  | 'task_size' | 'dependencies' | 'missing_context' | 'stall' | 'verify_quality' | 'machine_load' | 'idle_capacity';

export type ImprovementAction =
  | { type: 'project.policy.allow'; projectId: ID; rule: string }
  | { type: 'project.policy.deny'; projectId: ID; rule: string }
  | { type: 'project.requireReview'; projectId: ID; value: boolean }
  | { type: 'project.verifyTimeout'; projectId: ID; seconds: number }
  | { type: 'employee.autonomy'; employeeId: ID; level: AutonomyLevel }
  | { type: 'advice' }
  // learning/detect.ts — none of these lets an agent do more without asking.
  /** `taskId` waits for `dependsOnTaskId`. Inverse: take that id out of the task's dependencies again. */
  | { type: 'task.dependsOn'; taskId: ID; dependsOnTaskId: ID }
  /** When free, `employeeId` is preferred for tasks of this kind in the project. Inverse: put back the earlier preference (or none). */
  | { type: 'project.routing'; projectId: ID; kind: TaskKind; employeeId: ID }
  /** Add `text` as a line of the project's documentation notes. Inverse: take the line out again. */
  | { type: 'project.notes.append'; projectId: ID; text: string };

/**
 * A change Orchffice proposes to its own way of working, derived from its
 * recorded history. Whether the office may apply one by itself is decided by
 * the autopilot dial (`SelfImprovementSettings.autopilot`): anything that widens
 * what agents may do without asking waits for the owner unless the dial is on
 * `trusted`, and then only under evidence thresholds and on probation.
 */
export interface Improvement {
  id: ID;
  kind: ImprovementKind;
  title: string;
  rationale: string;
  evidence: EvidenceRef[];
  projectId: ID | null;
  employeeId: ID | null;
  action: ImprovementAction;
  status: 'proposed' | 'applied' | 'dismissed';
  /** Stable key so the same finding is not proposed twice. */
  dedupeKey: string;
  createdAt: ISODate;
  decidedAt: ISODate | null;
  /** Outcomes: for kind `revert_improvement`, the applied improvement the record says made things worse. */
  outcomesRevertOf?: ID | null;
  /** autopilot: who applied it, how to undo it, its probation and whether it was taken back. Absent on records from before the autopilot. */
  autopilot?: ImprovementAutopilot | null;
  /** The office took it back undecided (status `dismissed`): what it said no longer held when the record was read again. */
  withdrawn?: string | null;
  /** What applying replaced, kept so the change can be reversed (set when applied; shape depends on the action). */
  previous?: unknown;
}

export interface SelfImprovementSettings {
  enabled: boolean;
  /** When workers are asked to reflect: after tasks that hit friction, after every task, or never. */
  retrospectives: 'off' | 'friction' | 'always';
  /** Lessons employees propose for the whole project/company become active without owner review. */
  autoApproveSharedLessons: boolean;
  /** Let measured outcomes influence which employee the scheduler picks. */
  learnedRouting: boolean;
  /**
   * Choose the lessons of a task prompt by how well they fit the task (default on). Off: the newest twelve by scope,
   * as before. Read through `playbookSettings()`, which supplies the defaults and the bounds.
   */
  playbookRelevance?: boolean;
  /** How many characters of lessons a task prompt may carry (default 2400, kept within 400–8000). */
  playbookBudgetChars?: number;
  /** Outcomes: retire a lesson by itself once the record shows, with enough tasks, that it is not helping or is making things worse. */
  outcomesAutoRetire: boolean;
  /**
   * autopilot: what the office applies by itself.
   * off = nothing, every suggestion waits; safe = only changes that cannot widen what agents may do without asking;
   * trusted = also widening changes, under evidence thresholds, each on probation and taken back on a counter-signal.
   */
  autopilot: AutopilotMode;
  /** autopilot: at most this many automatic changes per project per day (1–20). */
  autopilotMaxPerDay: number;
}

/** capture: where a lesson came from, with the exact words or output it was derived from. */
export interface CaptureOrigin {
  /**
   * retrospective     the employee's own session recorded it (record_lesson)
   * correction        a message to the employee that reads as a standing rule ("don't…", "from now on…")
   * review_rejection  the owner sent work back with a comment
   * denial            the owner denied an action and said why
   * repeat_failure    verification failed the same way on more than one task of the project
   */
  kind: 'retrospective' | 'correction' | 'review_rejection' | 'denial' | 'repeat_failure';
  /** Whose words they are ("the boss", a colleague's name), for the kinds that quote a person. */
  from?: string | null;
  /** Who was being told. */
  toEmployeeId?: ID | null;
  taskId?: ID | null;
  taskKey?: string | null;
  /** The words or output the lesson was derived from, unedited (shortened). */
  quote?: string;
  /** correction: the wording that made the message count as a rule, so the match can be judged. */
  matched?: string;
  /** What the lesson is about, in a form that can be compared: the friction of the task (retrospective) or the failure (repeat_failure). */
  signatures?: string[];
}

/** capture: one thing an employee's finished work shows. Counts from records, never a judgement. */
export interface MeasuredSkill {
  kind: 'task_kind' | 'file_type' | 'directory' | 'tool';
  /** Ready to show: "bug", ".ts", "src/api", "Bash". */
  label: string;
  /** Finished tasks behind it; for a tool, uses reported by the session's hooks. */
  count: number;
  /** task_kind only: how many of those passed verification and review the first time. */
  firstPass?: number;
}

// ── Outcomes: did what the office learned help? (docs/learning/outcomes.md) ──

/** What one task cost on its way to done. Derived from the task's own record; nothing is estimated. */
export interface TaskOutcome {
  taskId: ID;
  key: string;
  projectId: ID;
  employeeId: ID | null;
  kind: TaskKind;
  startedAt: ISODate | null;
  completedAt: ISODate | null;
  /** Done with no failed verification and no review rejection. */
  firstPass: boolean;
  /** Orchffice ran a verification command itself and it passed (not only the employee's word). */
  verified: boolean;
  failedVerifications: number;
  reviewRejections: number;
  mergeConflicts: number;
  blockers: number;
  /** Questions put to the owner (permission requests are counted separately). */
  questions: number;
  approvalsAsked: number;
  approvalsDenied: number;
  /** Times the employee stopped without finishing and was told to continue, in the last hand-over (the counter restarts with each hand-over). */
  nudges: number;
  /** Times the work came back to the employee: after a failed verification or a review that asked for changes. */
  sentBack: number;
  /** Wall time from the first start to done, waiting included. Null when either end was not recorded. */
  cycleMs: number | null;
  /** What the task cost, as input tokens (`tokenCost`: a cache read a tenth, a cache write double, output five times). Null when it was not measured. */
  tokens: number | null;
  /** The counts above as one number; the weights are in `FRICTION_WEIGHTS` (docs/learning/outcomes.md). 0 is a clean run. */
  frictionScore: number;
}

/** A group of finished tasks in numbers. Rates and means are null for an empty group. */
export interface OutcomeStats {
  tasks: number;
  firstPass: number;
  firstPassRate: number | null;
  meanFriction: number | null;
  questionsPerTask: number | null;
  approvalsPerTask: number | null;
  /** Median wall time from start to done, over the tasks where both were recorded. */
  medianCycleMs: number | null;
  /** Median cost of a task in input tokens (`TaskOutcome.tokens`), over the tasks where it was measured. */
  medianTokens?: number | null;
}

/** One row of a trend table or one point of a trend chart. */
export interface OutcomeTrendRow extends OutcomeStats {
  /** Project id, employee id, task kind, or the Monday (UTC, YYYY-MM-DD) a week starts on. */
  key: string;
  label: string;
}

export interface OutcomeTrends {
  overall: OutcomeStats;
  /** The last `window` finished tasks against the `window` before them. */
  recent: { window: number; last: OutcomeStats; previous: OutcomeStats };
  /** Oldest first, one row per week, weeks without finished tasks included. */
  byWeek: OutcomeTrendRow[];
  byProject: OutcomeTrendRow[];
  byEmployee: OutcomeTrendRow[];
  byKind: OutcomeTrendRow[];
}

/**
 * helping       — measurably better, with enough tasks on both sides.
 * no_effect_yet — nothing can be said yet (`reason` says why; `needed` says how many more tasks).
 * not_helping   — enough tasks, there was room to improve, and a worthwhile improvement is ruled out.
 * harmful       — measurably worse, with enough tasks on both sides.
 */
export type OutcomeVerdict = 'helping' | 'no_effect_yet' | 'not_helping' | 'harmful';
/** Why a verdict is `no_effect_yet`: too few comparable tasks, a difference that is not clear, measures that disagree, or nothing to improve on. */
export type OutcomeUndecided = 'too_few' | 'unclear' | 'mixed' | 'no_room';

/** One measure compared between two groups of comparable tasks (same project, kind and employee). */
export interface OutcomeComparison {
  /** Tasks on each side that have a comparable task on the other side. */
  tasksA: number;
  tasksB: number;
  /** Mean (or rate) on side A; side B's is re-weighted to A's mix of project, kind and employee. */
  a: number | null;
  b: number | null;
  /** a − b, its standard error, and the two divided. Null when there is nothing to compare. */
  diff: number | null;
  se: number | null;
  z: number | null;
}

export interface LessonOutcome {
  lessonId: ID;
  text: string;
  scope: Lesson['scope'];
  employeeId: ID | null;
  projectId: ID | null;
  status: Lesson['status'];
  proven: boolean;
  /** recorded: the tasks say which lessons they were given. inferred: worked out from dates (every lesson in scope that existed when the task started). */
  basis: 'recorded' | 'inferred';
  /** Every finished task that was given it / that could have been and was not (the tasks it was learned from are in neither). */
  given: number;
  notGiven: number;
  /** A = tasks given the lesson, B = comparable tasks without it. */
  firstPass: OutcomeComparison;
  friction: OutcomeComparison;
  /** The cost of a task (the natural logarithm of `TaskOutcome.tokens`: a difference is a share, and one huge task does not decide), over the tasks where it was measured. */
  tokens?: OutcomeComparison;
  verdict: OutcomeVerdict;
  reason: OutcomeUndecided | null;
  /** How many more comparable tasks each side needs before there can be a verdict; null when there are enough. */
  needed: { with: number; without: number } | null;
  /** The verdict as one line of plain English, ready to show. */
  line: string;
}

export interface ImprovementOutcome {
  improvementId: ID;
  kind: ImprovementKind;
  title: string;
  decidedAt: ISODate;
  /** Whose tasks are compared: one project's, one employee's, or (both null) the whole office's. */
  projectId: ID | null;
  employeeId: ID | null;
  /** What this kind of change is judged on, e.g. approvals asked per task for an allow rule. */
  metric: { key: string; label: string; better: 'higher' | 'lower'; before: number | null; after: number | null };
  /** The last tasks finished before the change and the first ones started after it. */
  before: OutcomeStats;
  after: OutcomeStats;
  /** A = after, B = before. */
  comparison: OutcomeComparison;
  /** For changes that widen what agents may do: the first-pass rate must not fall. Null for other kinds. */
  guard: OutcomeComparison | null;
  verdict: OutcomeVerdict;
  reason: OutcomeUndecided | null;
  needed: { before: number; after: number } | null;
  line: string;
  /** The `revert_improvement` suggestion raised because of this, if any. */
  revertProposalId: ID | null;
}

/** GET /api/growth/outcomes */
export interface OutcomesReport {
  generatedAt: ISODate;
  /** Finished tasks the figures are counted from. */
  tasks: number;
  /** The rules behind every verdict, so a screen can explain them. */
  thresholds: { minTasksPerSide: number; minTasksToRetire: number; minTasksForNoBenefit: number; minFirstPassDifference: number; confidence: number; confidenceNoBenefit: number; window: number };
  trends: OutcomeTrends;
  lessons: LessonOutcome[];
  improvements: ImprovementOutcome[];
}

export type AutopilotMode = 'off' | 'safe' | 'trusted';

/** autopilot: the inverse of an applied `ImprovementAction`, with what was there before it. */
export type AutopilotUndo =
  | { type: 'project.policy.allow'; projectId: ID; rule: string; /** false: the rule was already there, so undoing removes nothing */ added: boolean }
  | { type: 'project.policy.deny'; projectId: ID; rule: string; added: boolean }
  | { type: 'project.requireReview'; projectId: ID; previous: boolean; applied: boolean }
  | { type: 'project.verifyTimeout'; projectId: ID; previous: number; applied: number }
  | { type: 'employee.autonomy'; employeeId: ID; previous: AutonomyLevel; applied: AutonomyLevel }
  /** A change made by one of the detectors' own actions: what was there before is on the improvement itself (`previous`). */
  | { type: 'detect' }
  | { type: 'advice' };

/** autopilot: the trial period of a change the office made by itself. */
export interface AutopilotProbation {
  startedAt: ISODate;
  /** It ends at this time… */
  until: ISODate;
  /** …or once this many more tasks of the affected project or employee have finished, whichever comes first. */
  tasksLeft: number;
  /** The finished tasks counted so far. */
  taskIds: ID[];
  /** running; passed = it ended without a counter-signal; reverted = a counter-signal took the change back; ended = a person undid or replaced the change first. */
  status: 'running' | 'passed' | 'reverted' | 'ended';
}

/** autopilot: the record kept with an applied improvement so that it can be explained and reversed. */
export interface ImprovementAutopilot {
  /** 'autopilot', or the person as the audit log names them ('owner', 'member:<name>'). */
  appliedBy: string;
  /** True when the office applied it by itself. */
  auto: boolean;
  appliedAt: ISODate;
  /** Whether the change widened what agents may do without asking, judged when it was applied. */
  widening: boolean;
  undo: AutopilotUndo | null;
  /** Only changes the office made by itself are on probation. */
  probation: AutopilotProbation | null;
  /** Set when it was taken back. `restored` is false when there was nothing left to restore (a person had changed the setting since). */
  reverted: { at: ISODate; by: string; reason: string; evidence: EvidenceRef[]; restored: boolean; note: string } | null;
  /** The autopilot will not apply this one again by itself: it was taken back once. */
  noAuto: boolean;
  history: Array<{ ts: ISODate; what: 'applied' | 'reverted' | 'kept'; by: string; note: string }>;
}

// ───────────────────────── Office layout ─────────────────────────

export interface Desk {
  id: string;
  x: number;
  z: number;
  /** Rotation around Y in radians; the chair sits on the -Z side of the desk in local space. */
  rot: number;
  zone: string;
  kind: 'standard' | 'specialized' | 'executive';
}

export interface RoomDef {
  id: string;
  name: string;
  kind: 'ceo' | 'open' | 'meeting' | 'ops' | 'server' | 'break' | 'reception' | 'hall' | 'team';
  x: number;
  z: number;
  w: number;
  d: number;
  /** Requires a milestone unlock to appear. */
  requires?: string;
  /** Door openings: side of the room, position along that wall (0..1) and width in metres. */
  doors?: Array<{ side: 'n' | 's' | 'e' | 'w'; at: number; width: number }>;
  /** Walls rendered as glass partitions. */
  glass?: boolean;
  /** No walls at all (open-plan areas, halls). */
  open?: boolean;
}

export interface OfficeLayout {
  version: number;
  width: number;
  depth: number;
  rooms: RoomDef[];
  desks: Desk[];
  decorations: Array<{ id: string; kind: string; x: number; z: number; rot: number; requires?: string }>;
  /** What the owner wrote on a table (a desk pod), by pod id; shown on a small sign above it. */
  podLabels?: Record<string, string>;
}

/** An internet radio station for the office hi-fi: a direct audio stream the browser can play. */
export interface RadioStation {
  id: string;
  name: string;
  /** Direct stream URL (http/https), e.g. an Icecast/Shoutcast/AzuraCast mount ending in .mp3 or .aac. */
  url: string;
  /** Optional JSON endpoint that says what is on air (AzuraCast "nowplaying" format is understood). */
  nowPlayingUrl?: string | null;
  /** Optional public page of the station. */
  page?: string | null;
}

export interface RadioSettings {
  stations: RadioStation[];
  /** 0–1. Only where a computer's own volume starts from: how loud each person hears the hi-fi is theirs (the app's preferences). */
  volume: number;
  /** The station that was last played (the office notes it when someone switches one on); nothing starts by itself. */
  lastStationId: string | null;
}

/**
 * What the office's hi-fi is playing right now, for everyone in the office. Kept by the server in memory: after a
 * restart the hi-fi is off. Each window plays the stream itself; the office only says what is on.
 */
/**
 * A colleague who left, remembered in the office (docs/MEMORIAL.md): their room stays where it stood, dark and locked,
 * and in front of its door stand their picture, candles and flowers, with a few words. Put up by an owner.
 */
export interface Memorial {
  id: ID;
  /** The member remembered (a guest's id): their room is the one that stays. Null for somebody remembered by name
   *  alone (never a member of this office): a grave, no room. */
  memberId: ID | null;
  name: string;
  /** What the plaque says. */
  words: string;
  /** The picture's version: 0 while there is none (then their colour and initial stand in the frame). */
  photo: number;
  createdAt: ISODate;
  by: string;
}

export const MEMORIAL_LIMITS = { nameChars: 40, wordsChars: 160, photoBytes: 1_500_000 } as const;

export interface RadioNow {
  /** One of the office's saved stations, as it was when it was switched on. */
  station: RadioStation;
  since: ISODate;
  /** Who switched it on: the member's id ('owner' for the root owner) and their name. */
  by: { id: string; name: string };
}

/** One rate-limit window as Claude Code reports it for a subscription account. */
/** The model families a subscription may limit by the week on their own, strongest first; how a model's name is read. */
export const MODEL_FAMILIES = ['fable', 'mythos', 'opus', 'sonnet', 'haiku'] as const;
/** "claude-fable-5-2", "Fable", "fable[1m]" → "fable"; a name that is none of the families → ''. */
export const modelFamily = (model: string | null | undefined): string => MODEL_FAMILIES.find((f) => new RegExp(`(^|[^a-z])${f}([^a-z]|$)`, 'i').test(String(model ?? ''))) ?? '';

export interface LimitWindow {
  /** Percentage of the window used, 0–100. */
  usedPercent: number;
  /** When the window resets. */
  resetsAt: ISODate | null;
}

/**
 * How much of a Claude account's allowance is used, as Claude Code itself reported it in one of
 * the sessions running on that account. Several employees can share an account; different
 * employees can be on different accounts (a different machine, or a different Claude config folder).
 */
/**
 * Whose models an account's Claude Code talks to: Anthropic's with a Claude login (`anthropic`), Z.AI's GLM Coding
 * Plan with an API key (`zai`), or another service that speaks the same protocol (`custom`). An account is a Claude
 * config folder either way; for the last two the folder's `settings.json` names the service and holds the key.
 */
/**
 * Whose models a Claude account folder talks to: Anthropic's (a Claude login), or another service's through Claude Code
 * — Z.AI and DeepSeek (both answer Anthropic's API themselves), OpenAI (through a proxy on the machine that speaks
 * Anthropic's API, e.g. LiteLLM or claude-code-router), or any other address (`custom`).
 */
export type AccountProvider = 'anthropic' | 'zai' | 'deepseek' | 'openai' | 'custom';
/** The services an account of another provider can be set up for from the office. */
export type ServiceProvider = Exclude<AccountProvider, 'anthropic'>;

/** What a machine says about one of its Claude config folders (`claude.accounts`, `claude.login`, `claude.provider`). */
export interface AccountInfo {
  /** As it was asked for (`~/.claude-2`); null = the machine's default login. */
  dir: string | null;
  /** Where that is on the machine. */
  path: string;
  exists: boolean;
  /** Somebody is signed in there (a Claude login), or a key is set (another service). */
  loggedIn: boolean;
  email: string | null;
  organization: string | null;
  provider?: AccountProvider;
  /** For a service that is not Anthropic: its address's host name ("api.z.ai"). Never the key. */
  endpoint?: string | null;
  /** The command that signs in to it by hand, on that machine. */
  login: string;
  error?: string;
}

/** A sign-in to Claude Code that is in progress on a machine, in a terminal of its own: what that terminal shows. */
export interface AccountLogin {
  dir: string | null;
  /** The sign-in is still running (false: it finished, or was never started). */
  running: boolean;
  /** The last lines of its terminal, as text. */
  lines: string[];
  account: AccountInfo;
}

export interface AccountUsage {
  /** `<hostId>|<config folder or "default">`. */
  key: string;
  hostId: ID;
  /** The Claude config folder this account lives in on that machine; null = the machine's default login. */
  configDir: string | null;
  /** Who is logged in there, read from Claude Code's own config on that machine. */
  email: string | null;
  organization: string | null;
  /** Whose models it talks to; absent or null: not known yet (taken as Anthropic's). */
  provider?: AccountProvider | null;
  endpoint?: string | null;
  fiveHour: LimitWindow | null;
  sevenDay: LimitWindow | null;
  /**
   * The week of one model — the allowance a subscription has for its strongest model apart from the week for all
   * models — by the model's family ("fable", "opus"…). From Claude Code's own report where it gives one
   * (`reported`), or from a turn it refused for that limit (`refused`: used up, until the time it named or the
   * office's best guess). Absent: nothing is known about any.
   */
  modelWeeks?: Record<string, LimitWindow & { from: 'reported' | 'refused' }>;
  /** When these figures were reported, and by whose session. Null: no session on this account has reported yet. */
  reportedAt: ISODate | null;
  reportedBy: ID | null;
  /** Employees currently set up to use this account. */
  employeeIds: ID[];
  /** Is somebody logged in to Claude Code in that folder? Null: not asked yet (or the machine is away). */
  loggedIn?: boolean | null;
  /** Used up for now: a window is at its limit and has not reset. */
  exhausted?: boolean;
  /** A turn on this account was refused for its limit; it counts as used up until then (the figures above do not show every limit). */
  spentUntil?: ISODate | null;
}

/** The office TV: a web browser in the owner's own window. */
export interface TvSettings {
  /** Where it opens when switched on. */
  home: string;
  bookmarks: Array<{ name: string; url: string }>;
}

/**
 * The places an office can stand in (`OwnerSettings.surroundings`). Each is a scene of its own around the same
 * building — `packages/office-3d/src/surroundings/`, `docs/SURROUNDINGS.md`.
 */
export const SURROUNDINGS = ['studio', 'skyline', 'park', 'island', 'north', 'orbit'] as const;
export type Surroundings = (typeof SURROUNDINGS)[number];
/** What a stored value means: one of the places, or the plain one for anything else. */
export function surroundingsOf(value: unknown): Surroundings {
  return (SURROUNDINGS as readonly unknown[]).includes(value) ? (value as Surroundings) : 'studio';
}

export interface OwnerSettings {
  /** The office TV. Browsing happens in the owner's own window; employees have nothing to do with it. */
  tv: TvSettings;
  /** The office hi-fi's stations. What is playing is the office's too (`RadioNow`), heard by everyone in it; nothing is sent to employees. */
  radio: RadioSettings;
  companyName: string;
  ownerName: string;
  gamification: boolean;
  /** Let a headless Claude run interpret commands the rule-based parser cannot. Uses tokens. */
  nlFallback: boolean;
  selfImprovement: SelfImprovementSettings;
  /**
   * false (default): workers load only the Orchffice MCP server. true: they also load the
   * owner's own MCP servers and connectors — more tools, more tokens per request, and autonomous
   * agents gain whatever those connectors can reach.
   */
  workersInheritMcp: boolean;
  /**
   * true (default): any employee may keep the task board moving — release a task, unblock one (saying how), give a
   * task to a colleague, review a colleague's finished work, and start a colleague who is needed. false: those are
   * the owner's. Either way no employee approves a permission request, marks
   * work done without verification, or deletes anything.
   */
  employeesManageBoard?: boolean;
  /**
   * true (default — the owner's word of 2026-11-13: "agents should be able to change models and effort for
   * themselves or other agents, so that e.g. the project manager can put the others on a cheaper model when the
   * work does not need the most expensive"): an employee may set the model and the effort of their own and of a
   * colleague's sessions (the `set_model` tool), each change on the record with its reason. Not the level, not the
   * account, not across to or from a member's own computer. false: those stay the owner's.
   */
  employeesSetModels?: boolean;
  /** Who reviews a finished task when nobody chose for it (`reviewDefaultOf`: a colleague, then the boss). */
  reviewDefault?: ReviewBy;
  /**
   * true (default): on machines where a browser for employees is installed, every session gets it as tools of its own
   * (open a page, click, read it, take a screenshot). false: no session gets it.
   */
  employeesBrowser?: boolean;
  /**
   * true (default): on machines where MEN is installed (`HostInfo.men`, `docs/MEN.md`), the office's own employees
   * there get it — the persistent memory, its hooks and tools. Never a rented employee, a website's, or one on a member's
   * computer. false: no session gets it.
   */
  employeesMen?: boolean;
  /**
   * true (default): where MemPalace is installed on the office's own machine, the office keeps a long memory in it —
   * finished tasks, answers, resolved blockers, lessons, meeting decisions, employees' notes — and employees can ask it.
   * false: nothing is filed and nothing is recalled (what is already filed stays where it is).
   */
  longMemory?: boolean;
  /**
   * false (default): the whip is a gag — a sound and a flinch, and nothing else. true: cracking it at an employee who
   * is waiting for a permission approves that request, for whoever may decide it anyway (it is on the record as
   * theirs, like an approval from the Inbox). Off unless an owner switches it on: a joke must not approve a command.
   */
  whipApproves?: boolean;
  /**
   * true (default): when the Claude account an employee runs on has used up its allowance and another account on the
   * same machine has room, the office puts the employee on that one and restarts their session there. false: they
   * wait for the account to reset.
   */
  accountFailover?: boolean;
  /**
   * An account the office moves employees to must be below both of these (percent used of its 5 hours and of its week;
   * default 80 and 90), so that nobody is moved onto one about to run out too.
   */
  accountFailoverRoom?: { fiveHour: number; sevenDay: number };
  /**
   * When the account employees were moved off has reset (below the room above): 'offer' (default) tells the owners once,
   * 'auto' moves them back between turns, 'off' leaves them where they are.
   */
  accountMoveBack?: 'offer' | 'auto' | 'off';
  /**
   * true (default): an employee on `auto` still needs the owner's approval for commands that match
   * the high-risk list (pushes, sudo, deploys, broad deletions, …). false: those go to Claude Code's
   * auto mode like everything else.
   */
  autoAsksHighRisk: boolean;
  /**
   * The same for employees on `unrestricted` (Claude Code's bypass mode, where the office itself holds such a command
   * until the owner answers). false: an Unrestricted employee is never stopped for approval — what it runs, runs.
   * Not set: as `autoAsksHighRisk` says (how it was before this switch existed). The office's own files on a machine
   * stay fenced off either way.
   */
  unrestrictedAsksHighRisk?: boolean;
  /**
   * The release gate (docs/RELEASE-GATE.md): on, nothing reaches the protected branches or a production server before
   * an owner approved the work. Absent: off. Read with `releaseRulesOf`.
   */
  releaseGate?: { on?: boolean; branches?: string[]; hosts?: string[] } | null;
  /**
   * Claude Code's own questions at the start of a session are answered "yes" by the office itself — the owner's
   * decision of 2026-11-13 ("make it say yes and trust the folder by itself instead of getting stuck", and of the
   * warning about running without permission checks: "this too should pass by itself"):
   *  - **the workspace-trust question** for the folder an employee was put in, whatever their level;
   *  - **the Bypass Permissions warning** for an employee an owner put on Unrestricted, on the office's own machines.
   * Each is on the record (audit and feed). Not set or true: answered by the office. false: as before this switch —
   * the trust question is answered only for employees on Auto and Unrestricted, and the warning is the owner's to
   * accept in the office.
   */
  acceptStartPrompts?: boolean;
  /**
   * Employees on a break together talk to each other in the office chat, each line a turn of their own Claude
   * (`docs/OFFICE-CHAT.md`, the owner of 2026-12-13). Absent or true: on (within its limits). False: they do not.
   * (What a person says near an employee is answered either way.)
   */
  breakChat?: boolean;
  /**
   * Employees come over to a person in the office to tell them something — asked to (`message_person` in person), or
   * when their question waits for an owner who is here — and crack the whip at them when they do not answer
   * (docs/OFFICE-CHAT.md, "Coming to you"). Absent: on.
   */
  comeToYou?: boolean;
  /**
   * Free time: an employee with nothing to do for a while, while somebody is in the office, is asked by its own model
   * what it does with it — where it goes, whom it talks to, what it says — and reacts as it likes when a person walks
   * up to it (docs/ALIVE.md, the owner of 2026-12-13). Each is a turn of its own Claude, within limits. Absent: on.
   */
  freeTime?: boolean;
  /**
   * Alive v2 (docs/ALIVE-V2.md, the owner's plan "Alive Engine v2"): employees go over to a colleague with news of
   * their own — a visit the office carries through, puts off when either gets work, and takes up again. In
   * development: absent or false, it only watches and keeps a log without text; v1 (free time) runs as before.
   */
  aliveV2?: boolean;
  /** Alive v2: how much employees do on their own — calm (no turn of their model), natural, social (`ALIVE_PACE`). Absent: natural. */
  aliveIntensity?: 'calm' | 'natural' | 'social';
  /**
   * A Project Manager gives the boss's verdict on work it put on the board, and hands it to the boss when unsure
   * (`Task.approverId`). Absent or true: on. False: every such verdict is the boss's, as before.
   */
  managersApprove?: boolean;
  /**
   * A Project Manager acts as the boss on the work it put on the board (the owner, 2026-12-04: "the PM should have the
   * same powers as me"): it decides its team's deployment questions (its yes opens the release gate) and permission
   * requests, gives the verdict on any release whatever it touches, and on the boss's spoken yes may release its own
   * work. Absent or false: off. Needs `managersApprove`.
   */
  managersAsBoss?: boolean;
  /**
   * What of a release a project manager may let out too, besides low-risk ones (`RELEASE_RISK_NAMES`: 'the database',
   * 'payments', …). Empty or absent: none — those stay the boss's (`docs/RELEASE-GATE.md`, "Who lets a release out").
   */
  managerReleases?: string[];
  /**
   * Where the office stands: what is seen around the building, from above and through its windows. The office's own
   * (the same for everybody in it), chosen by an owner. Not set: `studio`, the building by itself in the dark, as it
   * was before there was a choice.
   */
  surroundings?: Surroundings;
  /** Mark each project's desks on the floor (outline, sign and counts). Off unless the owner switches it on. */
  projectZones: boolean;
  /** Move the camera in closer when the owner stands at an employee's desk. Off unless the owner switches it on. */
  approachZoom: boolean;
  /**
   * Sessions on the office's own machines that have had no work for this many minutes are stopped to free memory
   * ("asleep"); what they are next needed for starts them again, continuing the same conversation. 0: never.
   */
  sleepAfterMinutes: number;
  /**
   * The size, in tokens, a Claude Code conversation is taken to have room for: it is summarised a little before (about
   * 33 000). Every step reads the whole conversation again, so a smaller one costs less (`docs/EFFICIENCY.md`). From a
   * session's next start. 0: Claude Code's own; otherwise 100 000 – 1 000 000.
   */
  compactWindow: number;
  /**
   * A long conversation whose employee rests is summarised before the provider's cache of it runs out (an hour), so that
   * the next message does not pay for all of it again (`docs/EFFICIENCY.md`, "A summary at rest").
   */
  compactAtRest: boolean;
  quality: 'low' | 'medium' | 'high';
  keybindings: Record<string, string>;
  lastSeenAt: ISODate | null;
}

export interface AuditEntry {
  id: ID;
  ts: ISODate;
  actor: string;
  action: string;
  target: string;
  detail: Record<string, unknown>;
}
