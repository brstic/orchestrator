import { hasConversation, listConversations } from './conversations.ts';
import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AgentRequest,
  AgentRpc,
  AgentSessionReport,
  AgentToServer,
  ExecutionMode,
  HookPayload,
  HostInfo,
  HostResources,
  LaunchSpec,
  RawHookEvent,
  ServerToAgent,
  SessionCapabilities,
  RentFence,
  ContextGiven,
  ContextPack,
  AccountProvider,
  CodexModel,
} from '@orchestrator/contracts';
import { HOOKS_VERSION, PROTOCOL_VERSION, notAllSaid, reachesOut, redactSecrets, releaseOf, nextContextPart, renderContext, renderContextChange, slugify, type ReleaseRules } from '@orchestrator/contracts';
import type { AccountInfo, AccountLogin, CodexAccount, CodexLogin, NamedFiles } from '@orchestrator/contracts';
import { codexAccountPath, codexAuth, hasNpm, installArgv, listCodexModels, ownCodexBin, ownCodexDir, resolveCodexBin, signInArgv } from './codex-account.ts';
import {
  NESTED_SESSION_ENV,
  PaneStream,
  ResourceSampler,
  Tmux,
  claudeVersion,
  claudeEffortLevels,
  findBrowserMcp,
  findMen,
  agentAwayMark,
  currentBranch,
  ensureWorktree,
  gitDiff,
  gitLog,
  gitStatus,
  inspectPath,
  listFolders,
  createFolder,
  listMarkdown,
  looksLikeClaude,
  mergeBranch,
  integrationStatus,
  promoteIntegration,
  planClaudeLaunch,
  syncedPlugins,
  type ClaudeLaunchPlan,
  readMarkdown,
  readLastWords, readTranscriptUsage, readChat,
  readProcessTable,
  toolShells,
  runVerify,
  detectChecks,
  startBranch,
  commitWip,
  vaultHelper,
} from '@orchestrator/execution';
import { AGENT_VERSION, type AgentConfig, coalesced, paths, readJson, saveConfig, toWsUrl, writePrivate } from './config.ts';
import type { CodexSpec } from './codex-runner.ts';
import { CREDENTIAL_SEGMENT } from './codex-files.ts';
import type { ManagedSpec } from './managed-runner.ts';
import { AlreadyRunning, LEAVING_WAIT_MS, listenAlone, pidIn, untilFree } from './one-agent.ts';
import { locateSdk } from './sdk.ts';
import * as mover from './move.ts';
import { isSystemLog, namedFiles, notCompared, printOf } from './named-files.ts';
import { inStartedScripts } from './started-scripts.ts';

/** What the office can send to a managed worker without touching its terminal. */
type ManagedItem = { type: 'prompt'; text: string } | { type: 'interrupt' } | { type: 'exit' };

/** Hook events an SDK-managed worker reports (SDK hook callbacks plus the runner's own lifecycle and approval events). */
const MANAGED_HOOK_EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop', 'SubagentStart', 'SubagentStop', 'PermissionRequest'];
const CODEX_HOOK_EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Notification', 'Stop', 'StopFailure'];

function codexVersion(bin: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(bin, ['--version'], { timeout: 3000 }, (error, stdout) => {
      resolve(error ? null : stdout.trim() || null);
    });
  });
}

/** How to start this same program again as a worker runner (bundle: itself; sources: cli.ts next to this file). */
function runnerCommand(command: 'managed-run' | 'codex-run' = 'managed-run'): string[] {
  const self = fileURLToPath(import.meta.url);
  const entry = path.basename(self) === 'agent.ts' ? path.join(path.dirname(self), 'cli.ts') : self;
  // The office's own MCP tools are pre-approved by an allow rule, as they are for interactive
  // workers; the SDK's notice that such rules bypass the permission callback is expected here.
  const flags = command === 'managed-run' ? ['--disable-warning=CLAUDE_SDK_CAN_USE_TOOL_SHADOWED'] : [];
  return [process.execPath, ...flags, entry, command];
}

interface Tracked {
  /** The name of the start this session's running process belongs to (null: its hooks do not say). */
  hookLaunch?: string | null;
  /** The version of the hook commands in this session's settings (`HOOKS_VERSION` when it was started). */
  hooksVersion?: number;
  sessionId: string;
  launchId?: string | null;
  origin: 'managed' | 'attached';
  mode: ExecutionMode;
  tmuxSession: string;
  paneId: string;
  cwd: string;
  claudeSessionId: string | null;
  codexThreadId?: string | null;
  hookToken: string | null;
  spec: LaunchSpec | null;
  /** A rented employee's fence as the office last sent it (`session.fence`); absent: the one in `spec`. */
  fence?: RentFence | null;
  /** The release gate's rules as last changed live (`session.release`); undefined: as the launch spec says. */
  release?: ReleaseRules | null;
  /** The central context as the office last sent it (`session.context`); absent: the one in `spec` (docs/CONTEXT.md). */
  context?: ContextPack | null;
  /** The pack this session's model was last given (whole, or as a change): what the next change is measured against. */
  contextGiven?: ContextGiven | null;
  startedAt: string;
  transcriptPath: string | null;
  hooksSeen: boolean;
  hookEvents: string[];
  permissionMode: string | null;
  alive: boolean;
  pid: number | null;
  command: string | null;
  cols: number;
  rows: number;
  branch: string | null;
  repoRoot: string | null;
  exitReason: string | null;
  gone: boolean;
}

interface Runtime {
  stream: PaneStream | null;
  subscribed: boolean;
  opening: Promise<void> | null;
  usageTimer: NodeJS.Timeout | null;
  /** SDK-managed workers: prompts and interrupts waiting for the runner to collect. */
  inbox: ManagedItem[];
  inboxWaiter: (() => void) | null;
  codexContextPreview?: { launch: string; pack: ContextPack };
  /** SDK-managed workers: the running cost estimate last reported by the SDK. */
  costUsdEstimate: number | null;
  /** Exact tool calls the owner allowed once after Claude Code refused them (see `session.grant`). */
  grants?: Array<{ key: string; until: number }>;
  /** What a person said while the session was in a turn, waiting for its next tool call to be shown (see `session.notes`). */
  notes?: Array<{ id: string; text: string }>;
}

interface PendingHook {
  resolve: (output: Record<string, unknown> | null) => void;
  timer: NodeJS.Timeout;
  /** What was sent, so it can be sent again if the connection drops before the server answers. */
  event?: RawHookEvent;
  /**
   * A request somebody may be deciding (a permission, a question, a held high-risk call): kept through a short loss
   * of the office — its restart, a blip — and sent again when the office is back, so that the employee does not
   * fall to Claude Code's own prompt in the terminal because of a deploy.
   */
  keep?: boolean;
}

type Logger = (level: 'info' | 'warn' | 'error', msg: string) => void;

const OUTBOX_LIMIT = 5000;
/** After another agent took this one's place in the office: away for a minute, then twice as long each time, up to this. */
const REPLACED_FIRST_MS = 60_000;
const REPLACED_MOST_MS = 15 * 60_000;

/**
 * A session as it is written to the agent's state file. One that is gone keeps what identifies it and what the office
 * is told of it, without its instructions and the office's context — tens of kilobytes each, and the file is written
 * again every second or so while sessions work: on the office's server 78 ended sessions made it 5.4 MB, about
 * 1 MB/s onto a worn disk (2026-12-18). A session that is started again gets both anew from the office.
 */
export function onDisk(t: Tracked): Tracked {
  if (!t.gone) return t;
  const { context: _c, contextGiven: _g, ...rest } = t;
  return { ...rest, ...(t.spec ? { spec: { ...t.spec, appendSystemPrompt: '', context: null } } : {}) } as Tracked;
}

/** How what a person said in the middle of a turn is put in front of the model (with a PostToolUse). */
export function midTurnNotes(texts: string[]): string {
  return `While you were working, ${texts.length === 1 ? 'this message came in' : 'these messages came in'}. Read ${texts.length === 1 ? 'it' : 'them'} now: ${texts.length === 1 ? 'it' : 'they'} may change what you are doing. Take ${texts.length === 1 ? 'it' : 'them'} into account before your next step, and answer in your reply.\n\n${texts.join('\n\n---\n\n')}`;
}

/** Where Claude Code is sent for Z.AI's GLM Coding Plan (their instructions: docs.z.ai/devpack/tool/claude). */
const ZAI_BASE_URL = 'https://api.z.ai/api/anthropic';
/** DeepSeek answers Anthropic's API itself (their instructions for Claude Code). */
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/anthropic';
/** Their model for Claude Code's three names, unless the owner says otherwise. */
const DEEPSEEK_MODEL = 'deepseek-chat';
/** A proxy on this machine may speak plain http: nothing leaves the machine on the way to it. */
const LOOPBACK_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;
/** The keys the office may press in a sign-in's terminal, by the names it uses for them. */
const LOGIN_KEYS: Record<string, string> = { enter: 'Enter', up: 'Up', down: 'Down', left: 'Left', right: 'Right', escape: 'Escape', tab: 'Tab', backspace: 'BSpace', space: 'Space' };

/** Does this Claude Code have the `auth login` command? Its own help says so; an older one answers with its general help. */
function hasAuthLogin(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(bin, ['auth', '--help'], { encoding: 'utf8', timeout: 15000 }, (err, stdout) => resolve(!err && /\blogin\b/.test(stdout) && /authentication/i.test(stdout)));
  });
}

/**
 * The host agent daemon. It owns nothing but observation and delivery: tmux
 * sessions keep running whether or not this process (or the server) is alive.
 */
/** What makes two tool calls "the same call": for a shell command its text, otherwise the tool and its whole input. */
export function grantKey(tool: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (tool === 'Bash' && typeof i.command === 'string') return `Bash\u0000${i.command.trim()}`;
  // (All of it, whatever lies inside: another server's tool may send its description to people.)
  return `${tool}\u0000${JSON.stringify(Object.entries(i).sort(([a], [b]) => (a < b ? -1 : 1)))}`;
}

/** The branch checked out in a folder (for a push that names none), or null. */
function branchOf(dir: string): string | null {
  try {
    const b = execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return b && b !== 'HEAD' ? b : null;
  } catch {
    return null;
  }
}

/**
 * A file a command sends to a production server to run there (`< probe.php`), for the release gate to read what it
 * does (`releaseOf`): a plain file of at most 256 KB, relative to where the command runs. Null: it cannot be read here,
 * and the command is held.
 */
function readSmall(cwd: string): (file: string) => string | null {
  return (file) => {
    try {
      const at = path.resolve(cwd, file.replace(/^~(?=\/)/, os.homedir()));
      const st = fs.statSync(at);
      return st.isFile() && st.size <= 256 * 1024 ? fs.readFileSync(at, 'utf8') : null;
    } catch {
      return null;
    }
  };
}

export class HostAgent {
  readonly cfg: AgentConfig;
  readonly home: string;
  readonly p: ReturnType<typeof paths>;
  readonly tmux: Tmux;
  /** Sign-ins to Claude accounts run on a tmux server of their own: they are not sessions, and are never found as one. */
  private readonly loginTmux: Tmux;
  private ws: WebSocket | null = null;
  private connected = false;
  private stopping = false;
  private reconnectDelay = 500;
  /** How long to stay away after another agent took this one's place in the office (`replaced`), ms. */
  private replacedDelay = REPLACED_FIRST_MS;
  private connectedAt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private lastMessageAt = Date.now();
  private tracked = new Map<string, Tracked>();
  private runtime = new Map<string, Runtime>();
  /** The files named in held commands that this agent told the office about (`orch_files`). */
  private reportedFiles = new Set<string>();
  private outbox: RawHookEvent[] = [];
  private outboxDirty = false;
  private hostSeq = Date.now() * 1000;
  private pendingHooks = new Map<string, PendingHook>();
  /** Runs while the office is gone but may be back in a moment (see `dropLink`); null when connected or given up. */
  private linkGrace: NodeJS.Timeout | null = null;
  private pendingRequests = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private hookServer: http.Server | null = null;
  private timers: NodeJS.Timeout[] = [];
  private sampler = new ResourceSampler();
  private info: HostInfo | null = null;
  private tickCount = 0;
  private ticking = false;
  /** What was last told the office about each session's command shells (their pids), so that only changes are sent. */
  private shellsSent = new Map<string, string>();
  private rejected: string | null = null;
  /** Another agent holds this folder: nothing in it is this one's to save or to put away. */
  private refused = false;
  log: Logger;
  onWelcome: (() => void) | null = null;

  constructor(cfg: AgentConfig, home: string, log?: Logger) {
    this.cfg = cfg;
    this.home = home;
    this.p = paths(home);
    this.tmux = new Tmux({ socketName: cfg.tmuxSocketName });
    this.loginTmux = new Tmux({ socketName: `${cfg.tmuxSocketName ?? 'orchestrator'}-login` });
    this.log = log ?? ((level, msg) => console.error(`[${new Date().toISOString()}] ${level.toUpperCase()} ${msg}`));
  }

  // ───────────────────────── lifecycle ─────────────────────────

  async start(): Promise<void> {
    if (!this.cfg.serverUrl) throw new Error('not logged in: run `orchestrator-agent login --server <url> --token <enrollment-token>` first');
    await this.alone(() => untilFree(this.p, LEAVING_WAIT_MS, () => this.log('warn', 'another host agent still answers for this folder; waiting for it to leave')));
    this.info = await this.collectInfo();
    if (!this.info.tmuxVersion) this.log('warn', 'tmux was not found on PATH; sessions cannot be created or attached');
    this.loadState();
    // Until the office has answered for the first time, a request for a decision waits for it (as after a lost
    // link): a hook that was in flight while this agent was being restarted comes again at once — so this stands
    // before the socket is opened, not after.
    const graceMs = (this.cfg.linkGraceSeconds ?? 90) * 1000;
    if (graceMs > 0) {
      this.linkGrace = setTimeout(() => this.releaseHeld(), graceMs);
      this.linkGrace.unref();
    }
    await this.alone(() => this.startHookServer());
    // Hooks that found nobody here stopped waiting for this agent (`hookCommand`); it is back.
    fs.rmSync(agentAwayMark(this.p.socket), { force: true });
    await this.reconcile();
    this.connect();
    this.timers.push(setInterval(() => void this.tick(), 2000));
    this.timers.push(setInterval(() => void this.reportResources(), 5000));
    this.timers.push(setInterval(() => this.persistOutbox(), 1500));
    this.timers.push(
      setInterval(() => {
        // The server pings every 20s; silence for a minute means the link is dead.
        if (this.ws && this.connected && Date.now() - this.lastMessageAt > 60000) {
          this.log('warn', 'server connection is silent; reconnecting');
          this.dropLink(this.ws);
        }
      }, 10000),
    );
    fs.writeFileSync(this.p.pid, String(process.pid));
  }

  /** Taking the folder: when another agent holds it, this one ends without having touched anything there. */
  private async alone(take: () => Promise<void>): Promise<void> {
    try {
      await take();
    } catch (e) {
      if (e instanceof AlreadyRunning) {
        this.refused = this.stopping = true;
        if (this.linkGrace) clearTimeout(this.linkGrace);
        this.linkGrace = null;
      }
      throw e;
    }
  }

  async stop(): Promise<void> {
    if (this.refused) return;
    // A sign-in somebody left open goes with the agent: it is of no use to anybody without it.
    for (const l of this.logins.values()) await this.loginTmux.killSession(l.name).catch(() => undefined);
    this.logins.clear();
    if (this.codexJob) await this.loginTmux.killSession(this.codexJob.name).catch(() => undefined);
    this.codexJob = null;
    this.stopping = true;
    for (const t of this.timers) clearInterval(t);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    for (const rt of this.runtime.values()) rt.stream?.close();
    this.persistOutbox(true);
    this.saveState();
    this.stateWrites.flush();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    // Release the runners' long-polls. A hook that is being held is not answered: its connection is closed below,
    // and the hook tries again — the agent that is started next takes the request up (see `hookCommand`).
    for (const rt of this.runtime.values()) rt.inboxWaiter?.();
    if (this.linkGrace) clearTimeout(this.linkGrace);
    this.linkGrace = null;
    for (const pending of this.pendingHooks.values()) clearTimeout(pending.timer);
    this.pendingHooks.clear();
    await new Promise<void>((r) => {
      if (!this.hookServer) return r();
      this.hookServer.close(() => r());
      this.hookServer.closeAllConnections();
    });
    // (The socket's file went with the server that was closed above. Never by name here: by now it may be the one of
    // the agent that takes over. The pid file only while it names this process.)
    if (pidIn(this.p.pid) === process.pid) fs.rmSync(this.p.pid, { force: true });
  }

  private async collectInfo(): Promise<HostInfo> {
    const runtimes: ExecutionMode[] = ['interactive_cli'];
    if (locateSdk(this.cfg, this.p.home)) runtimes.push('managed_sdk');
    const codex = await this.codexStatus();
    if (codex.installed) runtimes.push('codex_managed');
    return {
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      agentVersion: AGENT_VERSION,
      hooksVersion: HOOKS_VERSION,
      saysHeldFor: true,
      rentFence: true,
      releaseGate: true,
      tmuxVersion: await this.tmux.version(),
      claudeVersion: await claudeVersion(this.cfg.claudeBin),
      claudeEffortLevels: await claudeEffortLevels(this.cfg.claudeBin),
      browser: ((b) => (b ? { mcp: b.version, engine: b.engine } : null))(this.browserMcp()),
      men: ((m) => (m ? { version: m.version } : null))(findMen()),
      cpus: os.cpus().length,
      totalMemBytes: os.totalmem(),
      user: os.userInfo().username,
      runtimes,
      codex,
      moves: true,
    };
  }

  // ─────────────────────── persistence ────────────────────────

  private loadState(): void {
    const state = readJson<{ sessions: Tracked[] }>(this.p.state, { sessions: [] });
    for (const t of state.sessions ?? []) this.tracked.set(t.sessionId, t);
    this.outbox = readJson<RawHookEvent[]>(this.p.outbox, []);
  }

  /** Asked for on every change; written at most once a second, compact (`coalesced`). */
  /** What was last written (the same is not written again). */
  private stateWritten = '';
  private stateWrites = coalesced(() => {
    try {
      const text = JSON.stringify({ sessions: [...this.tracked.values()].map(onDisk) });
      if (text === this.stateWritten) return;
      writePrivate(this.p.state, text);
      this.stateWritten = text;
    } catch (e) {
      this.log('warn', `could not save state: ${(e as Error).message}`);
    }
  }, 1000);

  private saveState(): void {
    this.stateWrites.request();
  }

  private persistOutbox(force = false): void {
    if (!this.outboxDirty && !force) return;
    this.outboxDirty = false;
    try {
      writePrivate(this.p.outbox, JSON.stringify(this.outbox));
    } catch (e) {
      this.log('warn', `could not persist outbox: ${(e as Error).message}`);
    }
  }

  /** After a restart, pick the still-running tmux sessions back up. */
  private async reconcile(): Promise<void> {
    const panes = await this.tmux.listPanes().catch(() => []);
    for (const t of this.tracked.values()) {
      const pane = panes.find((p) => p.paneId === t.paneId && p.sessionName === t.tmuxSession);
      if (!pane) {
        t.alive = false;
        t.gone = true;
        t.exitReason = t.exitReason ?? 'tmux session no longer exists';
        continue;
      }
      t.gone = false;
      t.alive = !pane.dead;
      t.pid = pane.panePid;
      t.command = pane.currentCommand;
      t.cols = pane.width;
      t.rows = pane.height;
      await this.openStream(t).catch((e) => this.log('warn', `reattach ${t.tmuxSession}: ${e.message}`));
    }
    this.saveState();
  }

  // ───────────────────────── server link ───────────────────────

  private connect(): void {
    if (this.stopping) return;
    const url = toWsUrl(this.cfg.serverUrl!, '/ws/agent');
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      this.log('error', `cannot open ${url}: ${(e as Error).message}`);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.lastMessageAt = Date.now();
      this.rawSend({
        t: 'hello',
        protocol: PROTOCOL_VERSION,
        hostId: this.cfg.hostId,
        credential: this.cfg.credential,
        name: this.cfg.name,
        info: this.info!,
      });
    };
    ws.onmessage = (ev) => {
      this.lastMessageAt = Date.now();
      let msg: ServerToAgent;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      void this.onMessage(msg).catch((e) => this.log('error', `handling ${msg.t}: ${e?.stack ?? e}`));
    };
    ws.onclose = (ev) => (ev.code === 4004 && this.ws === ws ? this.replaced(ws) : this.dropLink(ws));
    // A connection that is accepted but never answers (a dead tunnel, a proxy with nothing behind it)
    // must not hold up the next attempt: no welcome within a few seconds means try again.
    const handshake = setTimeout(() => {
      if (this.ws === ws && !this.connected) {
        this.log('warn', `no answer from ${this.cfg.serverUrl} yet; trying again`);
        this.dropLink(ws);
      }
    }, 8000);
    handshake.unref();
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  /** This connection is over (closed, or given up on): clean up after it and schedule the next attempt. */
  private dropLink(ws: WebSocket): void {
    if (this.ws !== ws) return;
    const was = this.connected;
    this.connected = false;
    this.ws = null;
    try {
      ws.close();
    } catch {
      /* already closed, or still connecting */
    }
    for (const rt of this.runtime.values()) rt.subscribed = false;
    // The office was there a moment ago: for a while (its restart takes seconds) what waits for a decision goes on
    // waiting. If it is not back by then, those are let go as well (`releaseHeld`).
    const graceMs = (this.cfg.linkGraceSeconds ?? 90) * 1000;
    if (was && graceMs > 0 && !this.linkGrace && !this.stopping) {
      this.linkGrace = setTimeout(() => this.releaseHeld(), graceMs);
      this.linkGrace.unref();
    }
    // Other blocking hooks cannot be answered any more; let Claude Code fall back to its own dialog.
    for (const [id, pending] of this.pendingHooks) {
      if (pending.keep && this.linkGrace) continue;
      clearTimeout(pending.timer);
      // The server may never have seen this event (it was on the wire, or the server was just going down): it is
      // kept and sent again after reconnecting, like any event that could not be delivered. A turn that ended during
      // a restart would otherwise leave its session looking busy for good. The server ignores an event it already has.
      if (pending.event) this.enqueue(pending.event);
      pending.resolve(null);
      this.pendingHooks.delete(id);
    }
    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(new Error('server connection lost'));
      this.pendingRequests.delete(id);
    }
    if (was) this.log('warn', 'disconnected from server; tmux sessions keep running');
    this.scheduleReconnect();
  }

  /**
   * The office closed this connection because another agent came in as the same machine (4004): a copy of this data
   * folder somewhere, in all likelihood. Coming straight back would only put that one out in turn, on and on; so this
   * one stays away, longer each time, unless it was let be for a good while in between.
   */
  private replaced(ws: WebSocket): void {
    if (this.connectedAt && Date.now() - this.connectedAt > 2 * REPLACED_MOST_MS) this.replacedDelay = REPLACED_FIRST_MS;
    const delay = this.replacedDelay;
    this.replacedDelay = Math.min(REPLACED_MOST_MS, delay * 2);
    this.reconnectDelay = delay;
    const minutes = Math.round(delay / 60_000);
    this.log('error', `another agent has come into the office with the same identity (${this.cfg.name}), so the office closed this one's connection. Trying again in ${minutes} minute${minutes === 1 ? '' : 's'}. Stop one of the two; a copied data folder (${this.home}) has to be enrolled again as a machine of its own.`);
    this.dropLink(ws);
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer || this.rejected) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(15000, Math.round(this.reconnectDelay * 1.7));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private rawSend(msg: AgentToServer): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  /** The office did not come back in time: what was kept waiting for it is let go, as at any lost connection. */
  private releaseHeld(): void {
    this.linkGrace = null;
    if (this.connected) return;
    for (const [id, pending] of this.pendingHooks) {
      clearTimeout(pending.timer);
      if (pending.event) this.enqueue(pending.event);
      pending.resolve(null);
      this.pendingHooks.delete(id);
    }
  }

  private send(msg: AgentToServer): boolean {
    return this.connected ? this.rawSend(msg) : false;
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get rejection(): string | null {
    return this.rejected;
  }

  private async onMessage(msg: ServerToAgent): Promise<void> {
    switch (msg.t) {
      case 'welcome': {
        this.connected = true;
        this.reconnectDelay = 500;
        this.connectedAt = Date.now();
        // The office is told about every session's commands again (at the next look), whatever it had before.
        this.shellsSent.clear();
        if (msg.credential || msg.hostId !== this.cfg.hostId) {
          this.cfg.hostId = msg.hostId;
          if (msg.credential) this.cfg.credential = msg.credential;
          saveConfig(this.cfg, this.home);
        }
        this.log('info', `connected to ${this.cfg.serverUrl} as host "${msg.name}" (${msg.hostId})`);
        this.send({ t: 'sessions', sessions: [...this.tracked.values()].filter((t) => !t.gone || t.origin === 'managed').map((t) => this.report(t)) });
        for (const ev of this.outbox) this.send({ t: 'hook', event: ev });
        // What was kept waiting through the loss of the office: asked again, under the same name.
        if (this.linkGrace) clearTimeout(this.linkGrace);
        this.linkGrace = null;
        for (const [requestId, pending] of this.pendingHooks) if (pending.keep && pending.event) this.send({ t: 'hook.request', requestId, event: pending.event });
        for (const rt of this.runtime.values()) rt.stream?.requestScreen();
        void this.reportResources();
        this.onWelcome?.();
        break;
      }
      case 'rejected':
        this.rejected = msg.reason;
        this.log('error', `server rejected this host: ${msg.reason}`);
        try {
          this.ws?.close();
        } catch {
          /* ignore */
        }
        break;
      case 'ack': {
        const ids = new Set(msg.ids);
        const before = this.outbox.length;
        this.outbox = this.outbox.filter((e) => !ids.has(e.id));
        if (this.outbox.length !== before) this.outboxDirty = true;
        break;
      }
      case 'ping':
        this.rawSend({ t: 'pong' });
        break;
      case 'hook.response': {
        const pending = this.pendingHooks.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingHooks.delete(msg.requestId);
          pending.resolve(msg.output);
        }
        break;
      }
      case 'response': {
        const pending = this.pendingRequests.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingRequests.delete(msg.id);
          if (msg.ok) pending.resolve(msg.result);
          else pending.reject(new Error(msg.error ?? 'request failed'));
        }
        break;
      }
      case 'rpc': {
        const { id } = msg;
        try {
          const result = await this.handleRpc(msg as unknown as AgentRpc);
          this.send({ t: 'rpc.result', id, ok: true, result });
        } catch (e) {
          this.send({ t: 'rpc.result', id, ok: false, error: (e as Error).message });
        }
        break;
      }
    }
  }

  /** Ask the server to do something on behalf of the local operator (CLI). */
  request<T = unknown>(req: AgentRequest, timeoutMs = 60000): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      if (!this.send({ t: 'request', id, ...req } as AgentToServer)) return reject(new Error('not connected to the Orchestrator server'));
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error('server did not answer in time'));
      }, timeoutMs);
      this.pendingRequests.set(id, { resolve, reject, timer });
    });
  }

  // ───────────────────────── sessions ──────────────────────────

  private capabilities(t: Tracked): SessionCapabilities {
    const hooks = t.origin === 'managed' ? t.hookEvents.length > 0 : t.hooksSeen;
    if (t.mode === 'managed_sdk') return { terminal: !t.gone, hooks: true, mcp: !!t.spec?.mcp, structuredApproval: true, structuredMessaging: true, usage: true };
    if (t.mode === 'codex_managed') return { terminal: !t.gone, hooks: true, mcp: !!t.spec?.mcp, structuredApproval: false, structuredMessaging: true, usage: false };
    return {
      terminal: !t.gone,
      hooks,
      mcp: !!t.spec?.mcp,
      structuredApproval: hooks && (t.origin !== 'managed' || t.hookEvents.includes('PermissionRequest')),
      structuredMessaging: hooks && (t.origin !== 'managed' || t.hookEvents.includes('Stop')),
      usage: !!t.transcriptPath,
    };
  }

  private report(t: Tracked): AgentSessionReport {
    return {
      sessionId: t.sessionId,
      launchId: t.launchId ?? null,
      origin: t.origin,
      mode: t.mode,
      tmuxSession: t.tmuxSession,
      tmuxPane: t.paneId,
      cwd: t.cwd,
      repoRoot: t.repoRoot,
      branch: t.branch,
      pid: t.pid,
      alive: t.alive && !t.gone,
      command: t.command,
      cols: t.cols,
      rows: t.rows,
      claudeSessionId: t.claudeSessionId,
      ...(t.mode === 'codex_managed' ? { codexThreadId: t.codexThreadId ?? null } : {}),
      capabilities: this.capabilities(t),
      permissionMode: t.permissionMode,
      // (A session started before this agent knew of versions runs with the first ones.)
      ...(t.origin === 'managed' && t.mode === 'interactive_cli' ? { hooksVersion: t.hooksVersion ?? 1 } : {}),
      model: t.spec?.model ?? null,
      startedAt: t.startedAt,
      exitReason: t.exitReason,
    };
  }

  private rt(sessionId: string): Runtime {
    let rt = this.runtime.get(sessionId);
    if (!rt) {
      rt = { stream: null, subscribed: false, opening: null, usageTimer: null, inbox: [], inboxWaiter: null, costUsdEstimate: null };
      this.runtime.set(sessionId, rt);
    }
    return rt;
  }

  private openStream(t: Tracked): Promise<void> {
    const rt = this.rt(t.sessionId);
    if (rt.stream) return Promise.resolve();
    if (rt.opening) return rt.opening;
    const stream = new PaneStream(this.tmux, t.tmuxSession, t.paneId, { screenIntervalMs: 900 });
    stream.on('output', (seq, data) => {
      if (rt.subscribed) this.send({ t: 'term.output', sessionId: t.sessionId, seq, data: data.toString('base64') });
    });
    stream.on('screen', (screen) => this.send({ t: 'term.screen', sessionId: t.sessionId, screen }));
    stream.on('resize', (cols, rows) => {
      t.cols = cols;
      t.rows = rows;
      this.send({ t: 'session', session: this.report(t) });
    });
    stream.on('resync', () => {
      // Our tmux client had to reattach: viewers need a fresh snapshot.
      this.send({ t: 'session', session: this.report(t) });
    });
    stream.on('closed', (reason) => {
      if (rt.stream === stream) rt.stream = null;
      this.log('info', `terminal stream for ${t.tmuxSession} closed: ${reason}`);
      void this.tick();
    });
    rt.opening = stream
      .open()
      .then(() => {
        rt.stream = stream;
        t.cols = stream.cols;
        t.rows = stream.rows;
      })
      .finally(() => {
        rt.opening = null;
      });
    return rt.opening;
  }

  private requireStream(sessionId: string): PaneStream {
    const stream = this.runtime.get(sessionId)?.stream;
    if (!stream || !stream.connected) throw new Error('session terminal is not available on this host');
    return stream;
  }

  private requireTracked(sessionId: string): Tracked {
    const t = this.tracked.get(sessionId);
    if (!t) throw new Error(`unknown session ${sessionId}`);
    return t;
  }

  /**
   * A folder that may be moved off or into: inside what this machine lets the office into, and narrower than it — not
   * a whole allowed root or the home folder (an employee who lives there is given a folder of their own first) — and
   * nothing of the office's own.
   */
  private movable(p: string): string {
    const abs = this.assertAllowed(p);
    const real = realpathOfDeepestExisting(abs);
    const wide = [os.homedir(), ...this.cfg.allowedRoots].map((r) => realpathOfDeepestExisting(path.resolve(r)));
    if (wide.includes(real)) throw new Error(`${abs} is a whole folder of this machine (${real === realpathOfDeepestExisting(os.homedir()) ? 'the home folder' : 'an allowed root'}): give the employee a folder of their own before moving them`);
    const office = [this.home, ...this.officeServers()].map((r) => realpathOfDeepestExisting(path.resolve(r)));
    if (office.some((o) => real === o || real.startsWith(o + path.sep) || o.startsWith(real + path.sep))) throw new Error(`${abs} holds the office's own files on this machine`);
    if (!fs.statSync(real, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${abs} is not a folder on this machine`);
    return real;
  }

  /** Where Claude Code keeps conversations for an account folder (null: this machine's default). Only inside the home folder, as for a launch. */
  private claudeBase(configDir: string | null): string {
    if (!configDir) return this.cfg.claudeHome ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
    const dir = path.resolve(configDir.startsWith('~/') ? path.join(os.homedir(), configDir.slice(2)) : configDir);
    if (dir !== os.homedir() && !dir.startsWith(os.homedir() + path.sep)) throw new Error(`the Claude account folder must be inside your home folder on this machine (${dir})`);
    return dir;
  }

  /** Refuse to operate outside the directories this host was told to allow. */
  private assertAllowed(p: string): string {
    const abs = path.resolve(p);
    const real = realpathOfDeepestExisting(abs);
    const ok = this.cfg.allowedRoots.some((root) => {
      const r = realpathOfDeepestExisting(path.resolve(root));
      return real === r || real.startsWith(r + path.sep);
    });
    if (!ok) throw new Error(`path ${abs} is outside this host's allowed roots (${this.cfg.allowedRoots.join(', ')})`);
    return abs;
  }

  /** Sessions whose launch is in progress; the periodic monitor leaves them alone until it finishes. */
  private launching = new Map<string, Promise<void>>();

  /**
   * The process of a session being started runs, and may report in, before the start is finished and the session is on
   * the list. What it says then waits for that instead of being turned away as a stranger's (its first hook is how the
   * office learns that it is ready).
   */
  private async trackedAfterStart(sessionId: string | null): Promise<Tracked | undefined> {
    if (!sessionId) return undefined;
    if (!this.tracked.has(sessionId)) await this.launching.get(sessionId);
    return this.tracked.get(sessionId);
  }

  async createSession(sessionId: string, spec: LaunchSpec): Promise<AgentSessionReport> {
    let started = () => {};
    this.launching.set(sessionId, new Promise<void>((resolve) => (started = resolve)));
    try {
      return await this.launchSession(sessionId, spec);
    } finally {
      this.launching.delete(sessionId);
      started();
    }
  }

  private async launchSession(sessionId: string, spec: LaunchSpec): Promise<AgentSessionReport> {
    const codex = spec.mode === 'codex_managed';
    const codexBin = this.codexBin();
    if (codex && spec.fence) throw new Error('Codex-managed workers do not support rental fences');
    // Workers reach the office the way this agent does. That matters when the office is only
    // reachable from here through a tunnel (an SSH link): its own address means nothing on this machine.
    if (spec.mcp && this.cfg.serverUrl) {
      const mine = new URL(this.cfg.serverUrl);
      const theirs = new URL(spec.mcp.url);
      mine.protocol = mine.protocol === 'wss:' ? 'https:' : mine.protocol === 'ws:' ? 'http:' : mine.protocol;
      if (mine.origin !== theirs.origin) spec = { ...spec, mcp: { ...spec.mcp, url: `${mine.origin}${theirs.pathname}` } };
    }
    // A Claude account of its own: the config folder must be this user's, and Claude Code must have been logged in there.
    if (!codex && spec.env?.CLAUDE_CONFIG_DIR) {
      const raw = spec.env.CLAUDE_CONFIG_DIR;
      const dir = path.resolve(raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw);
      if (dir !== os.homedir() && !dir.startsWith(os.homedir() + path.sep)) throw new Error(`the Claude account folder must be inside your home folder on this machine (${dir})`);
      if (!fs.existsSync(path.join(dir, '.claude.json'))) throw new Error(`nobody is logged in to Claude Code in ${dir} on this machine yet. Log in there once: CLAUDE_CONFIG_DIR=${dir} claude`);
      // The office knows this account by the folder as the owner wrote it; that name is what gets reported back.
      spec = { ...spec, env: { ...spec.env, CLAUDE_CONFIG_DIR: dir, ORCH_CLAUDE_ACCOUNT: raw } };
    }
    const cwd = this.assertAllowed(spec.cwd);
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error(`working directory does not exist: ${cwd}`);
    // Additional repositories obey the same limits as the working directory.
    {
      const dirs = (spec.addDirs ?? []).map((d) => this.assertAllowed(d));
      for (const d of dirs) if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw new Error(`additional repository does not exist on this machine: ${d}`);
      // The files people attach to tasks are kept in a folder of this agent's own; every session may read there.
      fs.mkdirSync(this.filesRoot(), { recursive: true, mode: 0o700 });
      spec = { ...spec, addDirs: [...new Set([...dirs, this.filesRoot()])] };
    }
    const sdk = spec.mode === 'managed_sdk' ? locateSdk(this.cfg, this.p.home) : null;
    if (spec.mode === 'managed_sdk' && !sdk) throw new Error('the Claude Agent SDK is not installed on this host (run `orchestrator-agent sdk install`, then restart the agent)');
    if (!codex && spec.mode !== 'interactive_cli' && spec.mode !== 'managed_sdk') throw new Error(`execution mode ${spec.mode} is not supported by this host agent`);
    const version = codex ? await codexVersion(codexBin) : this.info?.claudeVersion ?? (await claudeVersion(this.cfg.claudeBin));
    if (!version) {
      if (codex) throw new Error(`Codex CLI not found (${codexBin}); install it or set codexBin in the agent config`);
      throw new Error(`Claude Code CLI not found (${this.cfg.claudeBin}); install it or set claudeBin in the agent config`);
    }

    const existing = this.tracked.get(sessionId);
    const panes = await this.tmux.listPanes();
    const existingPane = existing ? panes.find((p) => p.paneId === existing.paneId && p.sessionName === existing.tmuxSession) : undefined;
    if (existing && existingPane && !existingPane.dead) throw new Error('session is already running');

    const sessionDir = path.join(this.p.sessions, sessionId);
    fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
    const hookToken = existing?.hookToken ?? crypto.randomBytes(24).toString('hex');
    // This start's own name: hooks of the process started now carry it, and hooks that carry another one come from
    // a process of an earlier start (see `onHook`).
    const hookLaunch = crypto.randomBytes(9).toString('hex');
    const plan = codex
      ? this.planCodexLaunch({ ...spec, cwd }, sessionId, sessionDir, hookToken, hookLaunch)
      : sdk
      ? this.planManagedLaunch({ ...spec, cwd }, sessionId, sessionDir, hookToken, sdk.entry)
      : planClaudeLaunch({
          claudeBin: this.cfg.claudeBin,
          spec: { ...spec, cwd },
          sessionId,
          sessionDir,
          hookSocket: this.p.socket,
          hookToken,
          claudeVersion: version,
          approvalWaitSeconds: this.cfg.approvalWaitSeconds,
          hookEvents: this.cfg.hookEvents,
          hookRetrySeconds: this.cfg.hookRetrySeconds,
          hookLaunch,
          effortLevels: spec.effort ? (this.info?.claudeEffortLevels ?? (await claudeEffortLevels(this.cfg.claudeBin))) : null,
          browser: spec.browser ? this.browserMcp() : null,
          men: spec.men ? this.menHere() : null,
          syncedPlugins: spec.noSyncedPlugins ? syncedPlugins(this.claudeBase(spec.env?.CLAUDE_CONFIG_DIR || null)) : null,
        });
    for (const f of plan.files) {
      writePrivate(f.path, f.content);
      const mode = (f as { mode?: number }).mode;
      if (mode) fs.chmodSync(f.path, mode);
    }
    // Anything queued for a previous run of this worker is stale now.
    const rt = this.rt(sessionId);
    rt.inbox = [];
    rt.costUsdEstimate = null;

    let tmuxSession: string;
    let paneId: string;
    // Whatever was streaming the previous incarnation's pane is over, whether that pane is reused or gone.
    rt.stream?.close();
    rt.stream = null;
    // From here on the hooks that count are those of the process started now (its first one may arrive before
    // this function has finished).
    if (existing && !sdk) existing.hookLaunch = hookLaunch;
    if (existing && existingPane) {
      // Same tmux session, same pane, scrollback preserved: only the dead process is restarted.
      tmuxSession = existing.tmuxSession;
      paneId = existing.paneId;
      await this.tmux.respawnPane(paneId, cwd, plan.run ?? plan.argv);
    } else {
      tmuxSession = `orch-${slugify(spec.displayName, 24)}-${sessionId.slice(0, 6)}`;
      const pane = await this.tmux.newSession({ name: tmuxSession, cwd, cols: spec.cols, rows: spec.rows, argv: plan.run ?? plan.argv });
      paneId = pane.paneId;
    }
    const insp = await inspectPath(cwd);
    const t: Tracked = {
      sessionId,
      launchId: spec.launchId ?? null,
      origin: 'managed',
      mode: spec.mode,
      tmuxSession,
      paneId,
      cwd,
      claudeSessionId: codex ? null : spec.claudeSessionId,
      ...(codex ? { codexThreadId: spec.resume ? spec.codexThreadId ?? null : null } : {}),
      hookToken,
      spec: { ...spec, cwd },
      hooksVersion: HOOKS_VERSION,
      hookLaunch: sdk ? null : hookLaunch,
      startedAt: new Date().toISOString(),
      transcriptPath: codex ? null : existing?.transcriptPath ?? null,
      hooksSeen: false,
      hookEvents: plan.hookEvents,
      permissionMode: codex ? 'read-only' : spec.permissionMode,
      alive: true,
      pid: null,
      command: codex ? codexBin : this.cfg.claudeBin,
      cols: spec.cols,
      rows: spec.rows,
      branch: insp.branch,
      repoRoot: insp.repoRoot,
      exitReason: null,
      gone: false,
    };
    this.tracked.set(sessionId, t);
    this.saveState();
    await this.openStream(t);
    const pane = (await this.tmux.listPanes()).find((p) => p.paneId === paneId);
    t.pid = pane?.panePid ?? null;
    t.alive = !!pane && !pane.dead;
    const worker = codex ? 'Codex-managed' : `${sdk ? 'SDK-managed' : 'interactive'} Claude Code`;
    this.log('info', `started ${spec.resume ? 'resumed ' : ''}${worker} worker "${spec.displayName}" in tmux session ${tmuxSession} (${cwd})`);
    return this.report(t);
  }

  private planCodexLaunch(spec: LaunchSpec, sessionId: string, sessionDir: string, hookToken: string, hookLaunch: string): ClaudeLaunchPlan {
    const specPath = path.join(sessionDir, 'codex.json');
    // Their ChatGPT account: the office's folder they were put on, or the machine's own login.
    const loginHome = codexAccountPath(spec.env?.ORCH_CODEX_HOME || null);
    if (spec.env?.ORCH_CODEX_HOME && !fs.existsSync(path.join(loginHome, 'auth.json'))) throw new Error(`nobody is signed in to the ChatGPT account ${spec.env.ORCH_CODEX_HOME} on this machine: sign in from Company → AI Providers`);
    const managed: CodexSpec = {
      loginHome,
      sessionId,
      codexBin: this.codexBin(),
      cwd: spec.cwd,
      displayName: spec.displayName,
      // The model and effort chosen for the employee in the office; the machine's own `codexModel` / `codexEffort` when none.
      model: spec.model || this.cfg.codexModel?.trim() || null,
      effort: spec.effort || this.cfg.codexEffort?.trim() || null,
      fileDeny: spec.permissions.deny,
      // The office's own files, as for every employee (`officeFiles`) — but the session's own folder too: it holds its tokens.
      officeRoots: [path.dirname(this.p.sessions), ...this.officeServers()],
      appendSystemPrompt: spec.appendSystemPrompt,
      mcp: spec.mcp,
      codexThreadId: spec.resume ? spec.codexThreadId ?? null : null,
      socketPath: this.p.socket,
      hookToken,
      hookLaunch,
      env: { ORCH_SESSION_ID: sessionId },
    };
    const files: ClaudeLaunchPlan['files'] = [{ path: specPath, content: JSON.stringify(managed, null, 2) }];
    // A terminal (docs/CODEX.md, "A terminal"): `run_command` in the workspace tools, every command gated here as a
    // Claude employee's Bash is (`localPolicy`), and the vault's helper as a Claude session has it — by name, from a
    // command, the value never in the conversation.
    if (spec.codexShell) {
      managed.shell = true;
      if (spec.mcp) {
        const vault = vaultHelper(sessionDir);
        files.push(...vault.files, { path: path.join(sessionDir, 'mcp.json'), content: JSON.stringify({ mcpServers: { orchestrator: { type: 'http', url: spec.mcp.url, headers: { Authorization: `Bearer ${spec.mcp.token}` } } } }, null, 2), mode: 0o600 });
        managed.env.ORCH_VAULT = vault.command;
      }
      files[0] = { path: specPath, content: JSON.stringify(managed, null, 2) };
    }
    // A preexisting tmux server can have an older PATH or a different Codex home.
    const hostEnv = ['PATH', 'CODEX_HOME', 'ELECTRON_RUN_AS_NODE'];
    const unset = [...NESTED_SESSION_ENV, ...hostEnv].flatMap((k) => ['-u', k]);
    const passthrough = hostEnv.flatMap((key) =>
      process.env[key] !== undefined ? [`${key}=${process.env[key]}`] : [],
    );
    return {
      argv: ['/usr/bin/env', ...unset, ...passthrough, ...runnerCommand('codex-run'), '--spec', specPath],
      files,
      hookEvents: CODEX_HOOK_EVENTS,
    };
  }

  /**
   * The launch plan for an SDK-managed worker: the runner (this same program,
   * started with `managed-run`) inside the tmux pane, configured by a private
   * spec file. Permission modes and rules are the same ones an interactive
   * worker gets; nothing is bypassed.
   */
  private planManagedLaunch(spec: LaunchSpec, sessionId: string, sessionDir: string, hookToken: string, sdkEntry: string): ClaudeLaunchPlan {
    const specPath = path.join(sessionDir, 'managed.json');
    const managed: ManagedSpec = {
      sessionId,
      sdkEntry,
      claudeBin: this.cfg.claudeBin,
      cwd: spec.cwd,
      displayName: spec.displayName,
      model: spec.model,
      permissionMode: spec.permissionMode,
      allow: [...new Set([...spec.permissions.allow, ...spec.allowedTools, ...(spec.mcp ? ['mcp__orchestrator'] : [])])],
      deny: [...new Set([...spec.permissions.deny, ...spec.disallowedTools])],
      ask: spec.permissions.ask,
      strictMcp: spec.strictMcp,
      appendSystemPrompt: spec.appendSystemPrompt,
      mcp: spec.mcp,
      claudeSessionId: spec.claudeSessionId,
      resume: spec.resume,
      socketPath: this.p.socket,
      hookToken,
      approvalWaitSeconds: this.cfg.approvalWaitSeconds,
      env: { ...spec.env, ORCH_SESSION_ID: sessionId },
    };
    const unset = NESTED_SESSION_ENV.flatMap((k) => ['-u', k]);
    // When the agent itself runs on Electron's Node, the runner must too.
    const passthrough = process.env.ELECTRON_RUN_AS_NODE ? [`ELECTRON_RUN_AS_NODE=${process.env.ELECTRON_RUN_AS_NODE}`] : [];
    return {
      argv: ['/usr/bin/env', ...unset, ...passthrough, ...runnerCommand(), '--spec', specPath],
      files: [{ path: specPath, content: JSON.stringify(managed, null, 2) }],
      hookEvents: MANAGED_HOOK_EVENTS,
    };
  }

  /** Hand something to an SDK-managed worker's runner. */
  private toManaged(sessionId: string, item: ManagedItem): void {
    const t = this.requireTracked(sessionId);
    if (!t.alive || t.gone) throw new Error('the worker process is not running');
    const rt = this.rt(sessionId);
    rt.inbox.push(item);
    rt.inboxWaiter?.();
  }

  /**
   * Attach to a tmux session that is already running. We add one control
   * client and nothing else: the process inside is not touched.
   */
  async attachSession(sessionId: string, tmuxSession: string, tmuxPane?: string | null): Promise<AgentSessionReport> {
    const panes = await this.tmux.listPanes();
    const candidates = panes.filter((p) => p.sessionName === tmuxSession);
    if (!candidates.length) throw new Error(`no tmux session named "${tmuxSession}" on this host`);
    const pane = tmuxPane ? candidates.find((p) => p.paneId === tmuxPane) : (candidates.find((p) => p.active && p.windowIndex === candidates[0]!.windowIndex) ?? candidates[0]);
    if (!pane) throw new Error(`pane ${tmuxPane} not found in tmux session "${tmuxSession}"`);
    const codexCommand = path.basename(this.codexBin());
    if (pane.currentCommand === codexCommand || /(?:^|[\s/"'])codex(?:-run|\.exe)?(?:$|[\s"'])/.test(pane.startCommand)) {
      throw new Error('existing Codex sessions cannot be attached');
    }
    for (const other of this.tracked.values()) {
      if (other.paneId === pane.paneId && other.tmuxSession === tmuxSession && !other.gone) throw new Error(`that pane is already connected (session ${other.sessionId})`);
    }
    const insp = await inspectPath(pane.currentPath || os.homedir()).catch(() => null);
    const t: Tracked = {
      sessionId,
      origin: 'attached',
      mode: 'interactive_cli',
      tmuxSession,
      paneId: pane.paneId,
      cwd: pane.currentPath,
      claudeSessionId: null,
      hookToken: null,
      spec: null,
      startedAt: new Date(pane.sessionCreated * 1000 || Date.now()).toISOString(),
      transcriptPath: null,
      hooksSeen: false,
      hookEvents: [],
      permissionMode: null,
      alive: !pane.dead,
      pid: pane.panePid,
      command: pane.currentCommand,
      cols: pane.width,
      rows: pane.height,
      branch: insp?.branch ?? null,
      repoRoot: insp?.repoRoot ?? null,
      exitReason: null,
      gone: false,
    };
    this.tracked.set(sessionId, t);
    this.saveState();
    await this.openStream(t);
    this.log('info', `attached to existing tmux session ${tmuxSession} (${pane.paneId}) without restarting it`);
    return this.report(t);
  }

  /**
   * Why a worker's process ended, in its own words when it said something: the last thing it printed
   * (for example Claude Code's "The current directory no longer exists") next to the exit status.
   */
  private async whyExited(paneId: string, status: number | null | undefined): Promise<string> {
    const base = `process exited with status ${status ?? '?'}`;
    if (!status) return base;
    try {
      const text = await this.tmux.exec(['capture-pane', '-p', '-J', '-t', paneId, '-S', '-25']);
      const said = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/^Pane is dead/.test(l))
        .slice(-2)
        .join(' ')
        .slice(0, 300);
      return said ? `${base}: ${said}` : base;
    } catch {
      return base;
    }
  }

  private forget(sessionId: string): void {
    const rt = this.runtime.get(sessionId);
    rt?.stream?.close();
    if (rt?.usageTimer) clearTimeout(rt.usageTimer);
    this.runtime.delete(sessionId);
    this.tracked.delete(sessionId);
    this.saveState();
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      this.tickCount++;
      if (!this.tracked.size) return;
      const listedAt = Date.now();
      const panes = await this.tmux.listPanes();
      for (const t of [...this.tracked.values()]) {
        // A session started while the pane list was being read is not in that list yet; judging it
        // by this snapshot would report a brand-new session as gone (e.g. stop immediately followed by start).
        if (t.origin === 'managed' && Date.parse(t.startedAt) >= listedAt) continue;
        // …and one that is being (re)started right now is about to be replaced: its launch reports the outcome.
        if (this.launching.has(t.sessionId)) continue;
        if (this.tracked.get(t.sessionId) !== t) continue;
        const pane = panes.find((p) => p.paneId === t.paneId && p.sessionName === t.tmuxSession);
        if (!pane) {
          if (!t.gone) {
            t.gone = true;
            t.alive = false;
            t.exitReason = 'tmux session ended';
            this.rt(t.sessionId).stream?.close();
            this.rt(t.sessionId).stream = null;
            this.send({ t: 'session.gone', sessionId: t.sessionId, reason: t.exitReason, launchId: t.launchId ?? null });
            this.log('info', `tmux session ${t.tmuxSession} is gone`);
            if (t.origin === 'attached') this.forget(t.sessionId);
            else this.saveState();
          }
          continue;
        }
        let changed = false;
        const alive = !pane.dead;
        if (t.gone) {
          t.gone = false;
          changed = true;
        }
        if (alive !== t.alive) {
          t.alive = alive;
          t.exitReason = alive ? null : await this.whyExited(t.paneId, pane.deadStatus);
          changed = true;
        }
        if (pane.panePid !== t.pid || pane.currentCommand !== t.command) {
          t.pid = pane.panePid;
          t.command = pane.currentCommand;
          changed = true;
        }
        if (pane.width !== t.cols || pane.height !== t.rows) {
          t.cols = pane.width;
          t.rows = pane.height;
          changed = true;
        }
        if (t.origin === 'attached' && pane.currentPath && pane.currentPath !== t.cwd) {
          t.cwd = pane.currentPath;
          changed = true;
        }
        if (this.tickCount % 4 === 0 && t.cwd) {
          const branch = await currentBranch(t.cwd).catch(() => null);
          if (branch !== t.branch) {
            t.branch = branch;
            changed = true;
          }
        }
        if (!this.rt(t.sessionId).stream && !this.rt(t.sessionId).opening) {
          await this.openStream(t).catch(() => undefined);
          changed = true;
        }
        if (changed) {
          this.send({ t: 'session', session: this.report(t) });
          this.saveState();
        }
      }
      await this.watchShells();
    } catch (e) {
      this.log('warn', `monitor tick failed: ${(e as Error).message}`);
    } finally {
      this.ticking = false;
    }
  }

  /**
   * The commands each session is running: the shells Claude Code started for them that are still alive (see
   * `toolShells`). The office is told when the set changes — a command began or ended — and it tells the one in front
   * of the session from those that run in the background. One look at the process table for all sessions.
   */
  private async watchShells(): Promise<void> {
    if (!this.connected) return;
    const sessions = [...this.tracked.values()].filter((t) => this.shellsSent.get(t.sessionId) !== '' || (!t.gone && t.alive && t.pid));
    if (!sessions.length) return;
    const rows = sessions.some((t) => !t.gone && t.alive && t.pid) ? await readProcessTable() : new Map();
    for (const t of sessions) {
      const shells = !t.gone && t.alive && t.pid ? toolShells(rows, t.pid) : [];
      const seen = shells.map((x) => x.pid).join(',');
      if (this.shellsSent.get(t.sessionId) === seen) continue;
      this.shellsSent.set(t.sessionId, seen);
      this.send({ t: 'shells', sessionId: t.sessionId, shells: shells.slice(0, 20).map((x) => ({ pid: x.pid, command: x.command.slice(0, 4000), seconds: x.seconds })) });
    }
    for (const id of this.shellsSent.keys()) if (!this.tracked.has(id)) this.shellsSent.delete(id);
  }

  private async reportResources(): Promise<void> {
    if (!this.connected) return;
    const s = await this.sampler.sample();
    const resources: HostResources = {
      ts: new Date().toISOString(),
      cpuPercent: s.cpuPercent,
      loadAvg1: s.loadAvg1,
      memUsedBytes: s.memUsedBytes,
      memTotalBytes: s.memTotalBytes,
      sessionCount: [...this.tracked.values()].filter((t) => !t.gone && t.alive).length,
      processes: [...this.tracked.values()].filter((t) => !t.gone).map((t) => ({ sessionId: t.sessionId, pid: t.pid, alive: t.alive, command: t.command })),
    };
    this.send({ t: 'resources', resources });
  }

  private scheduleUsage(t: Tracked): void {
    if (!t.transcriptPath) return;
    const rt = this.rt(t.sessionId);
    if (rt.usageTimer) return;
    rt.usageTimer = setTimeout(() => {
      rt.usageTimer = null;
      void readTranscriptUsage(t.transcriptPath!).then((usage) => {
        if (usage) this.send({ t: 'usage', sessionId: t.sessionId, usage: rt.costUsdEstimate == null ? usage : { ...usage, costUsdEstimate: rt.costUsdEstimate } });
      });
    }, 800);
  }

  // ─────────────────────────── RPC ─────────────────────────────

  private async handleRpc(rpc: AgentRpc): Promise<unknown> {
    switch (rpc.method) {
      case 'session.create':
        return this.createSession(rpc.params.sessionId, rpc.params.spec);
      case 'session.attach': {
        // Requested by the office, not by someone at this machine: only what this host's policy allows.
        const policy = this.cfg.remoteAttach ?? 'claude';
        if (policy === 'none') throw new Error('this host does not allow the office to attach existing sessions; run `orchestrator-agent attach` on the machine itself');
        if (policy === 'claude') {
          const panes = (await this.tmux.listPanes()).filter((p) => p.sessionName === rpc.params.tmuxSession && (!rpc.params.tmuxPane || p.paneId === rpc.params.tmuxPane));
          if (panes.length && !panes.some((p) => looksLikeClaude(p))) {
            throw new Error(`"${rpc.params.tmuxSession}" is not running Claude Code. For safety the office can only attach Claude Code sessions on this host; attach other sessions from the machine itself with \`orchestrator-agent attach --tmux-session ${rpc.params.tmuxSession}\``);
          }
        }
        return this.attachSession(rpc.params.sessionId, rpc.params.tmuxSession, rpc.params.tmuxPane);
      }
      case 'session.detach':
        this.forget(rpc.params.sessionId);
        return { ok: true };
      case 'session.kill': {
        const t = this.requireTracked(rpc.params.sessionId);
        if (t.origin !== 'managed') throw new Error('refusing to kill a session Orchestrator did not start; detach it instead');
        await this.tmux.killSession(t.tmuxSession);
        void this.tick();
        return { ok: true };
      }
      case 'session.interrupt': {
        const { mode } = this.requireTracked(rpc.params.sessionId);
        if (mode === 'managed_sdk' || mode === 'codex_managed') {
          this.toManaged(rpc.params.sessionId, { type: 'interrupt' });
          return { ok: true, via: mode === 'codex_managed' ? 'codex' : 'sdk' };
        }
        // Escape is Claude Code's own interrupt key: it stops the current turn without ending the process.
        await this.requireStream(rpc.params.sessionId).keys(['Escape']);
        return { ok: true, via: 'terminal' };
      }
      case 'session.paste': {
        const { mode } = this.requireTracked(rpc.params.sessionId);
        if (mode === 'codex_managed' && !rpc.params.submit) throw new Error('Codex-managed workers accept submitted prompts only');
        if ((mode === 'managed_sdk' || mode === 'codex_managed') && rpc.params.submit) {
          this.toManaged(rpc.params.sessionId, { type: 'prompt', text: rpc.params.text });
          return { ok: true, via: mode === 'codex_managed' ? 'codex' : 'sdk' };
        }
        await this.requireStream(rpc.params.sessionId).paste(rpc.params.text, rpc.params.submit);
        return { ok: true, via: 'terminal' };
      }
      case 'session.grant': {
        const t = this.requireTracked(rpc.params.sessionId);
        if (t.mode === 'codex_managed') throw new Error('Codex-managed workers do not accept tool grants');
        const rt = this.rt(t.sessionId);
        const now = Date.now();
        rt.grants = [...(rt.grants ?? []).filter((g) => g.until > now), { key: grantKey(rpc.params.tool, rpc.params.input), until: now + Math.max(10_000, Math.min(Number(rpc.params.ttlMs) || 0, 30 * 60_000)) }].slice(-20);
        return { ok: true };
      }
      case 'session.context': {
        // The office's central context changed for this employee: given whole at the next start or compaction, and as
        // a change at their next prompt (docs/CONTEXT.md).
        const t = this.requireTracked(rpc.params.sessionId);
        t.context = rpc.params.context ?? null;
        this.saveState();
        return { ok: true };
      }
      case 'session.notes': {
        // What a person said to an employee in the middle of a turn: shown to the model with the next PostToolUse, so
        // it is read while the work it is about is still going on, not when the turn is over (docs/CLAUDE-CODE-INTEGRATION.md).
        const t = this.requireTracked(rpc.params.sessionId);
        if (t.mode !== 'interactive_cli') throw new Error('only interactive sessions take notes in the middle of a turn');
        const notes = Array.isArray(rpc.params.notes) ? rpc.params.notes.filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string').slice(0, 50) : [];
        this.rt(t.sessionId).notes = notes;
        return { ok: true };
      }
      case 'session.release': {
        // The release gate was switched or changed: it holds from the next command on (docs/RELEASE-GATE.md).
        const t = this.requireTracked(rpc.params.sessionId);
        t.release = rpc.params.release ?? null;
        this.saveState();
        return { ok: true };
      }
      case 'session.fence': {
        // A rental changed: what this session may reach changes now, not at its next start (docs/RENT.md).
        const t = this.requireTracked(rpc.params.sessionId);
        if (t.mode === 'codex_managed' && rpc.params.fence) throw new Error('Codex-managed workers do not support rental fences');
        t.fence = rpc.params.fence ?? null;
        this.saveState();
        return { ok: true };
      }
      case 'session.keys':
        if (this.requireTracked(rpc.params.sessionId).mode === 'codex_managed') throw new Error('Codex-managed terminals are read-only');
        await this.requireStream(rpc.params.sessionId).keys(rpc.params.keys);
        return { ok: true };
      case 'term.subscribe': {
        const t = this.requireTracked(rpc.params.sessionId);
        if (!this.rt(t.sessionId).stream) await this.openStream(t);
        const stream = this.requireStream(rpc.params.sessionId);
        // Start forwarding first, then snapshot: the viewer drops chunks with seq <= snapshot.seq.
        this.rt(t.sessionId).subscribed = true;
        const snap = await stream.snapshot();
        return { sessionId: t.sessionId, cols: snap.cols, rows: snap.rows, data: snap.data.toString('base64'), seq: snap.seq };
      }
      case 'term.unsubscribe':
        this.rt(rpc.params.sessionId).subscribed = false;
        return { ok: true };
      case 'term.input':
        if (this.requireTracked(rpc.params.sessionId).mode === 'codex_managed') throw new Error('Codex-managed terminals are read-only');
        await this.requireStream(rpc.params.sessionId).input(rpc.params.data);
        return { ok: true };
      case 'term.resize':
        await this.requireStream(rpc.params.sessionId).resize(rpc.params.cols, rpc.params.rows);
        return { ok: true };
      case 'term.history':
        return { text: await this.requireStream(rpc.params.sessionId).history(rpc.params.lines, rpc.params.colours === true), ...(rpc.params.colours === true ? { colours: true } : {}) };
      case 'proc.claude':
        return { processes: await this.claudeProcesses() };
      case 'tmux.discover': {
        // The office only learns about sessions it would be allowed to attach.
        const policy = this.cfg.remoteAttach ?? 'claude';
        const panes = await this.discover();
        return { panes: policy === 'any' ? panes : policy === 'none' ? panes.filter((p) => p.connectedAs) : panes.filter((p) => p.looksLikeClaude || p.connectedAs), policy };
      }
      case 'move.pack':
        return mover.pack(this.home, { ...rpc.params, path: this.movable(rpc.params.path) }, this.claudeBase(rpc.params.claude?.configDir ?? null));
      case 'move.read':
        return mover.readPiece(this.home, rpc.params);
      case 'move.write':
        return mover.writePiece(this.home, rpc.params);
      case 'move.unpack':
        return mover.unpack(this.home, { ...rpc.params, parent: this.assertAllowed(rpc.params.parent) }, this.claudeBase(rpc.params.claude?.configDir ?? null));
      case 'move.fetchBack':
        return mover.fetchBack(this.home, { ...rpc.params, repo: this.movable(rpc.params.repo) }, this.claudeBase(rpc.params.claude?.configDir ?? null));
      case 'move.undo':
        return mover.undo(this.home, rpc.params.moveId);
      case 'move.status':
        return { stage: mover.status(rpc.params.moveId) };
      case 'move.drop':
        mover.drop(this.home, rpc.params.moveId);
        return { ok: true };
      case 'files.put':
        return this.putFile(rpc.params);
      case 'files.get':
        return this.getFile(rpc.params);
      case 'claude.version': {
        const now = { claudeVersion: await claudeVersion(this.cfg.claudeBin), claudeEffortLevels: await claudeEffortLevels(this.cfg.claudeBin) };
        if (this.info && now.claudeVersion) this.info = { ...this.info, ...now };
        return now;
      }
      case 'claude.accounts':
        return { accounts: (rpc.params.dirs ?? []).map((raw: string | null) => this.describeAccount(raw, rpc.params.prepare === true)) };
      case 'claude.login':
        return this.accountLogin(rpc.params);
      case 'claude.provider':
        return { account: this.setAccountProvider(rpc.params) };
      case 'account.forget':
        return this.forgetAccount(String(rpc.params?.dir ?? ''));
      case 'account.export':
        return this.exportLogin(rpc.params);
      case 'account.import':
        return this.importLogin(rpc.params);
      case 'codex.login':
        return this.codexLogin(rpc.params);
      case 'codex.accounts':
        // Who is signed in to each ChatGPT account (Codex home) asked about: the machine's own (null) and the office's folders.
        return { accounts: (rpc.params.dirs ?? [null]).map((dir: string | null) => { try { return { dir, ...codexAuth(codexAccountPath(dir)) }; } catch (e) { return { dir, signedIn: false, via: null, email: null, plan: null, error: (e as Error).message }; } }) };
      case 'files.now': {
        // Only what this agent itself reported with a held command, or what lies in the folders the office may look into.
        const files: NamedFiles['files'] = [];
        const logs: string[] = [];
        const { command, cwd } = rpc.params as { command?: unknown; cwd?: unknown };
        let compared: Set<string> | null = null;
        for (const p of (rpc.params.paths ?? []).slice(0, 64).map(String)) {
          if (!this.reportedFiles.has(p)) {
            // (Asked about by an agent before this one, which still compared the system's logs.)
            if (typeof command === 'string' && (await isSystemLog(p))) {
              compared ??= new Set((await namedFiles(command, typeof cwd === 'string' ? cwd : '/')).files.map((f) => f.path));
              if (!compared.has(p)) logs.push(p);
              else files.push({ path: p, sha: (await printOf(p)) ?? null });
              continue;
            }
            try {
              this.assertAllowed(p);
            } catch {
              continue;
            }
          }
          const sha = await printOf(p);
          if (sha !== undefined) files.push({ path: p, sha });
        }
        return { files, ...(logs.length ? { logs, unsure: [notCompared(logs)] } : {}) };
      }
      case 'fs.inspect':
        return inspectPath(this.assertAllowed(rpc.params.path));
      case 'fs.browse': {
        // Choosing a folder for an employee: only inside the folders this host was told to allow.
        const roots = this.cfg.allowedRoots.map((r) => path.resolve(r));
        const listing = await listFolders(this.assertAllowed(rpc.params.path || roots[0] || os.homedir()));
        const atRoot = roots.some((r) => realpathOfDeepestExisting(r) === listing.path);
        return { ...listing, parent: atRoot ? null : listing.parent, roots };
      }
      case 'fs.mkdir': {
        // A new folder for an employee to work in: one level, inside what this host allows — as browsing is.
        const parent = this.assertAllowed(rpc.params.parent);
        const made = await createFolder(parent, rpc.params.name);
        this.assertAllowed(made.path);
        return made;
      }
      case 'fs.docs.list':
        return listMarkdown(this.assertAllowed(rpc.params.cwd));
      case 'fs.docs.read':
        return readMarkdown(this.assertAllowed(rpc.params.cwd), rpc.params.path);
      case 'git.status':
        return gitStatus(this.assertAllowed(rpc.params.cwd));
      case 'git.diff':
        return gitDiff(this.assertAllowed(rpc.params.cwd), rpc.params.base ?? null, rpc.params.maxBytes, rpc.params.commits);
      case 'git.log':
        return { commits: await gitLog(this.assertAllowed(rpc.params.cwd), rpc.params.range, rpc.params.max) };
      case 'git.worktree.ensure':
        this.assertAllowed(rpc.params.repo);
        this.assertAllowed(rpc.params.path);
        return this.gitExclusive(() => ensureWorktree(rpc.params));
      case 'git.branch.start':
        return this.gitExclusive(() => startBranch({ ...rpc.params, cwd: this.assertAllowed(rpc.params.cwd) }));
      case 'git.wip':
        return this.gitExclusive(() => commitWip({ ...rpc.params, cwd: this.assertAllowed(rpc.params.cwd) }));
      case 'git.merge':
        this.assertAllowed(rpc.params.repo);
        this.assertAllowed(rpc.params.worktree);
        return this.gitExclusive(() => mergeBranch(rpc.params));
      case 'git.integration.status':
        return integrationStatus({ ...rpc.params, repo: this.assertAllowed(rpc.params.repo) });
      case 'git.promote':
        return this.gitExclusive(() => promoteIntegration({ ...rpc.params, repo: this.assertAllowed(rpc.params.repo) }));
      case 'repo.checks': {
        const insp = await inspectPath(this.assertAllowed(rpc.params.path));
        return { candidates: detectChecks(insp.repoRoot ?? insp.path) };
      }
      case 'verify.run':
        if (!this.cfg.allowVerify) throw new Error('verification commands are disabled on this host (allowVerify=false)');
        return runVerify({ cwd: this.assertAllowed(rpc.params.cwd), command: rpc.params.command, timeoutMs: rpc.params.timeoutMs });
      case 'claude.conversations': {
        const cwd = this.assertAllowed(rpc.params.cwd);
        const base = this.claudeBase(rpc.params.configDir ?? null);
        if (rpc.params.id) return { there: await hasConversation(base, cwd, rpc.params.id) };
        return { conversations: await listConversations(base, cwd) };
      }
      case 'transcript.read': {
        const t = this.requireTracked(rpc.params.sessionId);
        if (!t.transcriptPath) return { entries: [], next: 0, size: 0, start: 0, none: true };
        return await readChat(t.transcriptPath, typeof rpc.params.from === 'number' ? rpc.params.from : null);
      }
      case 'usage.read': {
        const t = this.requireTracked(rpc.params.sessionId);
        return { usage: t.transcriptPath ? await readTranscriptUsage(t.transcriptPath) : null };
      }
      case 'claude.headless':
        if (!this.cfg.allowHeadless) throw new Error('headless Claude runs are disabled on this host (allowHeadless=false)');
        return this.headless(this.assertAllowed(rpc.params.cwd), rpc.params.prompt, rpc.params.jsonSchema, rpc.params.timeoutMs);
      default:
        throw new Error(`unsupported rpc method ${(rpc as any).method}`);
    }
  }

  private gitChain: Promise<unknown> = Promise.resolve();

  /**
   * Orchestrator's own repository mutations (creating worktrees and branches,
   * merging) run one at a time on a host, so employees starting together can
   * never race on shared refs.
   */
  private gitExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.gitChain.then(fn, fn);
    this.gitChain = next.catch(() => undefined);
    return next;
  }

  /**
   * Claude Code processes of this user that are NOT inside a tmux pane (started in a plain SSH
   * terminal, screen, an IDE…). They cannot be taken over — there is no terminal to attach to —
   * but the office can say where they run, so their conversation can be continued in tmux.
   */
  async claudeProcesses(): Promise<Array<{ pid: number; cwd: string | null; tty: string | null; elapsed: string; command: string }>> {
    const ps = await new Promise<string>((resolve) => execFile('ps', ['-u', String(process.getuid?.() ?? ''), '-o', 'pid=,ppid=,tty=,etime=,args='], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (_e, out) => resolve(out ?? '')));
    // Every tmux server of this user, not only the one the office uses: a pane anywhere means "inside tmux".
    const panePids = new Set((await this.tmux.listPanes().catch(() => [])).map((p) => p.panePid).filter(Boolean));
    const rows = new Map<number, { ppid: number; tty: string; elapsed: string; args: string }>();
    for (const line of ps.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line);
      if (m) rows.set(Number(m[1]), { ppid: Number(m[2]), tty: m[3]!, elapsed: m[4]!, args: m[5]! });
    }
    const insideTmux = (pid: number): boolean => {
      for (let at = pid, hops = 0; at > 1 && hops < 40; hops++) {
        const row = rows.get(at);
        if (panePids.has(at) || (row && /(^|\/)tmux(: server)?(\s|$)/.test(row.args))) return true;
        if (!row) return false;
        at = row.ppid;
      }
      return false;
    };
    const out: Array<{ pid: number; cwd: string | null; tty: string | null; elapsed: string; command: string }> = [];
    for (const [pid, row] of rows) {
      const exe = row.args.split(/\s+/)[0] ?? '';
      // The CLI itself: `claude …`, or node running its entry file. Not one-shot `claude -p` runs and not this agent.
      if (!/(^|\/)claude(\.exe)?$/.test(exe) && !/claude-code\/(cli\.js|bin\/claude)/.test(row.args) && !/^(\S*\/)?node\s+(\S*\/)?claude(\s|$)/.test(row.args)) continue;
      if (/\s(-p|--print)(\s|$)/.test(row.args) || /orchestrator-agent/.test(row.args)) continue;
      // Its own helpers have a claude parent: report the top one only.
      const parent = rows.get(row.ppid);
      if (parent && (/(^|\/)claude(\.exe)?(\s|$)/.test(parent.args) || /claude-code\/(cli\.js|bin\/claude)/.test(parent.args))) continue;
      if (insideTmux(pid)) continue;
      let cwd: string | null = null;
      try {
        cwd = process.platform === 'linux' ? fs.readlinkSync(`/proc/${pid}/cwd`) : await new Promise<string | null>((resolve) => execFile('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }, (_e, o) => resolve(/^n(.+)$/m.exec(o ?? '')?.[1] ?? null)));
      } catch {
        cwd = null;
      }
      out.push({ pid, cwd, tty: row.tty === '?' || row.tty === '??' ? null : row.tty, elapsed: row.elapsed, command: redactSecrets(row.args).slice(0, 200) });
    }
    return out;
  }

  async discover(): Promise<Array<Record<string, unknown>>> {
    const panes = await this.tmux.listPanes();
    return panes.map((p) => {
      const tracked = [...this.tracked.values()].find((t) => t.paneId === p.paneId && t.tmuxSession === p.sessionName && !t.gone);
      return {
        tmuxSession: p.sessionName,
        paneId: p.paneId,
        window: p.windowIndex,
        command: p.currentCommand,
        cwd: p.currentPath,
        size: `${p.width}x${p.height}`,
        dead: p.dead,
        looksLikeClaude: looksLikeClaude(p),
        connectedAs: tracked?.sessionId ?? null,
      };
    });
  }

  private headless(cwd: string, prompt: string, jsonSchema: unknown, timeoutMs: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const env: Record<string, string | undefined> = { ...process.env };
      for (const k of NESTED_SESSION_ENV) delete env[k];
      const args = ['-p', prompt, '--output-format', 'json', '--permission-mode', 'plan', '--strict-mcp-config'];
      if (jsonSchema) args.push('--json-schema', JSON.stringify(jsonSchema));
      execFile(this.cfg.claudeBin, args, { cwd, env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
        if (err) return reject(new Error(`headless claude failed: ${err.message}`));
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error('headless claude returned non-JSON output'));
        }
      });
    });
  }

  // ───────────────────────── hook receiver ─────────────────────

  private async startHookServer(): Promise<void> {
    const server = http.createServer((req, res) => {
      void this.onHttp(req, res).catch((e) => {
        this.log('warn', `hook handler: ${e?.message ?? e}`);
        if (!res.headersSent) res.writeHead(200);
        res.end();
      });
    });
    server.requestTimeout = 0;
    server.headersTimeout = 0;
    server.keepAliveTimeout = 0;
    server.timeout = 0;
    this.hookServer = server;
    await listenAlone(server, this.p);
    try {
      fs.chmodSync(this.p.socket, 0o600);
    } catch {
      /* best effort */
    }
  }

  private readBody(req: http.IncomingMessage, limit = 8 * 1024 * 1024): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > limit) {
          reject(new Error('body too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  private async onHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://orchestrator');
    if (url.pathname === '/hook' && req.method === 'POST') return this.onHook(req, res);
    if (url.pathname === '/statusline' && req.method === 'POST') return this.onStatusLine(req, res);
    if (url.pathname.startsWith('/managed/')) return this.onManaged(url, req, res);
    if (url.pathname.startsWith('/control/')) return this.onControl(url, req, res);
    res.writeHead(404);
    res.end();
  }

  /** Endpoints used by managed workers, authenticated with each session's own token. */
  private async onManaged(url: URL, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const t = await this.trackedAfterStart(String(req.headers['x-orch-session'] ?? '') || null);
    const launch = String(req.headers['x-orch-launch'] ?? '');
    if (!t?.hookToken || (t.mode !== 'managed_sdk' && t.mode !== 'codex_managed') || !safeEqual(String(req.headers['x-orch-token'] ?? ''), t.hookToken)
      || (t.mode === 'codex_managed' && launch !== t.hookLaunch)) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (t.mode === 'codex_managed' && url.pathname === '/managed/ready' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ready: !this.launching.has(t.sessionId) }));
      return;
    }
    const rt = this.rt(t.sessionId);
    if (t.mode === 'codex_managed' && url.pathname === '/managed/context' && req.method === 'GET') {
      const pack = t.context !== undefined ? t.context : (t.spec?.context ?? null);
      const text = pack ? renderContextChange(t.contextGiven ?? null, pack) : null;
      rt.codexContextPreview = pack && text ? { launch, pack } : undefined;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ text: text ?? '', rev: text ? pack!.rev : null }));
      return;
    }
    if (url.pathname === '/managed/inbox' && req.method === 'GET') {
      if (!rt.inbox.length) {
        const waitMs = Math.min(60, Math.max(1, Number(url.searchParams.get('wait')) || 25)) * 1000;
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            if (rt.inboxWaiter === done) rt.inboxWaiter = null;
            resolve();
          };
          const timer = setTimeout(done, waitMs);
          rt.inboxWaiter = done;
          res.on('close', done);
        });
      }
      if (res.destroyed) return;
      if (t.mode === 'codex_managed' && (this.tracked.get(t.sessionId) !== t || launch !== t.hookLaunch)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const item = rt.inbox.shift();
      res.writeHead(item ? 200 : 204, { 'content-type': 'application/json' });
      res.end(item ? JSON.stringify(item) : undefined);
      return;
    }
    if (t.mode === 'managed_sdk' && url.pathname === '/managed/usage' && req.method === 'POST') {
      const body = JSON.parse((await this.readBody(req, 64 * 1024)) || '{}');
      if (typeof body.costUsdEstimate === 'number' && Number.isFinite(body.costUsdEstimate)) rt.costUsdEstimate = body.costUsdEstimate;
      this.scheduleUsage(t);
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  }

  private isBlocking(payload: HookPayload): boolean {
    const ev = payload.hook_event_name;
    return ev === 'PermissionRequest' || ev === 'Stop' || (ev === 'PreToolUse' && payload.tool_name === 'AskUserQuestion');
  }

  /** Whether a command is one of those only an owner may decide (`LaunchSpec.ownerOnlyPatterns`). */
  private ownersOnly(t: Tracked, command: string): boolean {
    return (t.spec?.ownerOnlyPatterns ?? []).some((p) => {
      try {
        return new RegExp(p, 'i').test(command);
      } catch {
        return false;
      }
    });
  }

  /**
   * Host-side policy gate: a command matching a project's high-risk patterns is
   * escalated to "ask", which forces Claude Code's own permission flow (and so
   * the owner's approval) no matter how permissive the session's mode is.
   */
  private localPolicy(t: Tracked, payload: HookPayload): Record<string, unknown> | null {
    if (payload.hook_event_name !== 'PreToolUse') return null;
    // The owner allowed exactly this call, once, after Claude Code had refused it: it is let through — and the grant is used up.
    const rt = this.runtime.get(t.sessionId);
    if (rt?.grants?.length) {
      const key = grantKey(String(payload.tool_name ?? ''), payload.tool_input);
      const i = rt.grants.findIndex((g) => g.key === key && g.until > Date.now());
      if (i >= 0) {
        rt.grants.splice(i, 1);
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Allowed once by the owner of the office, for exactly this call.' }, orchGranted: true };
      }
    }
    // The office's own files on this machine — other sessions' folders (each holds that session's token for the
    // office's tools), this agent's records, and the office's data where it runs here (its
    // owner token, the vault's key). Every session runs as the same user and could open them; none has a reason to.
    // (Not for the office's own Builder, whom the owner let reach everything — `LaunchSpec.officeOpen`.)
    const open = t.spec?.officeOpen === true;
    const reach = this.officeFiles(t);
    const named = ['file_path', 'path', 'notebook_path'].map((k) => payload.tool_input?.[k]).find((v): v is string => typeof v === 'string' && !!v);
    if (!open && payload.tool_name !== 'Bash' && named && reach.holds(named, payload.cwd ?? t.cwd)) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: "Orchestrator policy: that is one of the office's own files on this machine (another session's folder, the agent's records, or the office's data). It is not part of anybody's work; leave it alone." } };
    }
    // A rented employee: their own folders only, and only what the owner lets them do (docs/RENT.md).
    const fenced = this.rentFence(t, payload);
    if (fenced) return fenced;
    // Another server's tool that sends something to people or pays (the owner's own mail, given as a connector): the
    // owner's to decide, as a command that does the same. (By this machine's own list, so for sessions already running too.)
    const out = open ? null : reachesOut(String(payload.tool_name ?? ''));
    if (out) {
      if (holdsHere(t)) return { orchHold: true, pattern: String(payload.tool_name) };
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `Orchestrator policy: this tool ${out}, which only an owner of the office decides.` } };
    }
    if (payload.tool_name !== 'Bash') return null;
    const command = String(payload.tool_input?.command ?? '');
    if (!open && reach.mentioned(command)) {
      if (holdsHere(t)) return { orchHold: true, fence: true, pattern: "the office's own files on this machine" };
      return { orchFor: 'office_files', hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: "Orchestrator policy: this command names the office's own files on this machine (another session's folder, the agent's records, or the office's data) and needs the owner's approval." } };
    }
    // The release gate: what would reach a protected branch or a production server is held for the office, which lets
    // it through only for work an owner approved (docs/RELEASE-GATE.md).
    const gate = t.release !== undefined ? t.release : (t.spec?.release ?? null);
    if (gate?.on) {
      const why = releaseOf(command, gate, payload.cwd ?? t.cwd, branchOf, readSmall(payload.cwd ?? t.cwd));
      if (why) return { orchHold: true, release: why };
    }
    // A rented employee the owner let never wait for the office: the high-risk list does not hold them (docs/RENT.md).
    const rented = t.fence !== undefined ? t.fence : (t.spec?.fence ?? null);
    // What only an owner may decide, said in a script this command starts: as if the command said it itself. Before the
    // high-risk list, which others may decide or an owner may have switched off.
    const inScript = open ? undefined : inStartedScripts(command, payload.cwd ?? t.cwd, t.spec?.ownerOnlyPatterns ?? []).found[0];
    if (inScript) {
      if (holdsHere(t)) return { orchHold: true, pattern: inScript.pattern };
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `Orchestrator policy: ${path.basename(inScript.path)}, line ${inScript.line}, does what only an owner of the office decides.` } };
    }
    // (What spends money or contacts people is the owner's even then: `ownerOnlyPatterns`.)
    for (const pattern of rented?.autonomous ? (t.spec?.ownerOnlyPatterns ?? []) : (t.spec?.highRiskPatterns ?? [])) {
      try {
        if (new RegExp(pattern, 'i').test(command)) {
          // In bypass mode Claude Code asks nobody, so "ask" would mean nothing there: the call is held here until
          // the owner has answered in the office (see the hook handler), and refused if no answer comes.
          if (holdsHere(t)) return { orchHold: true, pattern };
          return {
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'ask',
              permissionDecisionReason: `Orchestrator policy: this command matches a high-risk pattern (${pattern}) and needs the owner's approval.`,
            },
          };
        }
      } catch {
        /* invalid pattern: ignore rather than block all work */
      }
    }
    return null;
  }

  /**
   * The fence of a rented employee (`LaunchSpec.fence`, or as `session.fence` changed it): a tool the owner did not allow
   * is refused, and so is a file or a folder outside the ones they work in — named to a file tool, or written out in a
   * command. Like the fence around the office's own files, a command is read for the paths it names; a path the command
   * puts together itself is not seen (`docs/RENT.md`, "Limits").
   */
  private rentFence(t: Tracked, payload: HookPayload): Record<string, unknown> | null {
    const f = t.fence !== undefined ? t.fence : (t.spec?.fence ?? null);
    if (!f) return null;
    const tool = String(payload.tool_name ?? '');
    const deny = (why: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Orchestrator policy — you are rented to ${f.client}: ${why}` } });
    if (!f.web && (tool === 'WebFetch' || tool === 'WebSearch')) return deny('the owner has not let you use the web.');
    if (!f.edit && RENT_WRITE_TOOLS.has(tool)) return deny('the owner has let you read files, not change them.');
    if (!f.commands && tool === 'Bash') return deny('the owner has not let you run commands.');
    // Anywhere: the whole machine and the servers the work needs — only the switches above (and the office's own files) hold.
    if (f.anywhere) return null;
    const reach = this.rentReach(t, f);
    const cwd = payload.cwd ?? t.cwd;
    const where = f.roots.length ? f.roots.join(', ') : t.cwd;
    const input = payload.tool_input ?? {};
    const named = ['file_path', 'path', 'notebook_path'].map((k) => input[k]).filter((v): v is string => typeof v === 'string' && !!v);
    // Glob's pattern may be a path of its own ("/etc/**").
    if (tool === 'Glob' && typeof input.pattern === 'string' && /^(\/|~)/.test(input.pattern)) named.push(input.pattern.replace(/[*?[{].*$/, '') || '/');
    if (tool !== 'Bash') {
      const out = named.find((p) => !reach.holds(p, cwd));
      return out ? deny(`${out} is outside the folders you work in (${where}). Stay in them.`) : null;
    }
    const outside = reach.outsideIn(String(input.command ?? ''), cwd);
    return outside ? deny(`this command names ${outside}, which is outside the folders you work in (${where}). Work inside them.`) : null;
  }

  /** What a rented employee may reach: their folders, the session's own, the files said to them, and the system's programs and scratch space. */
  private rentReach(t: Tracked, f: RentFence): { holds: (file: string, cwd: string) => boolean; outsideIn: (command: string, cwd: string) => string | null } {
    const real = (p: string) => realpathOfDeepestExisting(path.resolve(p));
    const homeDir = os.homedir();
    const roots = [...f.roots, t.cwd, this.filesRoot(), path.join(this.p.sessions, t.sessionId)].filter(Boolean).map(real);
    const system = RENT_SYSTEM_ROOTS.map((r) => path.resolve(r));
    const inside = (p: string, root: string) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
    const resolve = (file: string, cwd: string): string => {
      const expanded = file.replace(/^\$\{?HOME\}?(?=\/|$)/, homeDir).replace(/^~(?=\/|$)/, homeDir);
      return path.resolve(path.isAbsolute(expanded) ? expanded : path.join(cwd || homeDir, expanded));
    };
    const holds = (file: string, cwd: string): boolean => {
      let abs: string;
      try {
        abs = resolve(file, cwd);
      } catch {
        return false;
      }
      if (system.some((r) => inside(abs, r))) return true;
      return roots.some((r) => inside(real(abs), r));
    };
    // In a command: every word that is a path — written from the root or the home folder, or one that climbs out
    // (`..`). A word longer than any path, or more of them than are worth following, ends the reading: refused.
    const outsideIn = (command: string, cwd: string): string | null => {
      const words = [...new Set(command.replace(/\$\{?HOME\}?/g, homeDir).split(/[\s"'`;|&<>()=,]+/).filter((w) => /^(\/|~|\.\.)/.test(w) || w.includes('/..')))];
      let budget = FENCE_LOOKUPS;
      for (const w of words) {
        if (w.length > PATH_LONGEST || (budget -= w.split('/').length) < 0) return 'more paths than can be checked';
        // (An address on the web is not a path on this machine.)
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(w)) continue;
        if (!holds(w, cwd)) return w;
      }
      return null;
    };
    return { holds, outsideIn };
  }

  /**
   * Which paths on this machine are the office's own, for one session: this agent's home except the files the office
   * put there for employees and the session's own folder, and the office's data folder when the office runs here.
   * `holds`: is this path one of them (symlinks resolved)? `mentioned`: does a command name one?
   */
  private officeFiles(t: Tracked): { holds: (file: string, cwd: string) => boolean; mentioned: (command: string) => boolean } {
    const home = path.dirname(this.p.sessions);
    const real = (p: string) => realpathOfDeepestExisting(path.resolve(p));
    const mine = [real(this.filesRoot()), real(path.join(this.p.sessions, t.sessionId))];
    const servers = this.officeServers();
    const closed = [real(home), ...servers.map(real)];
    /** The same places as somebody would write them, a link in their path or not. */
    const written = [...new Set([...closed, path.resolve(home), ...servers.map((d) => path.resolve(d))])];
    const inside = (p: string, root: string) => p === root || p.startsWith(root + path.sep);
    const holds = (file: string, cwd: string): boolean => {
      let p: string;
      try {
        const expanded = file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file;
        p = real(path.isAbsolute(expanded) ? expanded : path.join(cwd || os.homedir(), expanded));
      } catch {
        return false;
      }
      return closed.some((root) => inside(p, root)) && !mine.some((root) => inside(p, root));
    };
    // In a command: any word that is such a path, written out in full or from the home folder (`~/…`, `$HOME/…`).
    // A path put together by the command itself is not seen — this is a fence at the obvious way in, not a wall.
    //
    // Every word costs look-ups on the disk, on the agent's one thread, and the command is the session's to shape:
    // so a word longer than any path is not looked up, a word is looked up once, and the look-ups have a budget.
    // Words that name one of those places as they are written come first and are all looked at, whatever else the
    // command holds (padding does not get a plain path past the fence); the rest — which could only lead there
    // through a link — as far as the budget goes.
    const mentioned = (command: string): boolean => {
      const homeDir = os.homedir();
      const words = [...new Set(command.replace(/\$\{?HOME\}?/g, homeDir).split(/[\s"'`;|&<>()=]+/).filter((w) => w.includes('/') && w.length <= PATH_LONGEST))];
      const asWritten = (w: string): boolean => {
        const expanded = w.startsWith('~/') ? path.join(homeDir, w.slice(2)) : w;
        const abs = path.resolve(path.isAbsolute(expanded) ? expanded : path.join(t.cwd || homeDir, expanded));
        return written.some((root) => inside(abs, root));
      };
      const plain = words.filter(asWritten);
      let budget = FENCE_LOOKUPS;
      for (const w of plain) {
        // More such paths than are worth following one by one: the command is all about the office's folders.
        if ((budget -= w.split('/').length) < 0) return true;
        if (holds(w, t.cwd)) return true;
      }
      const set = new Set(plain);
      for (const w of words) {
        if (set.has(w)) continue;
        if ((budget -= w.split('/').length) < 0) return false;
        if (holds(w, t.cwd)) return true;
      }
      return false;
    };
    return { holds, mentioned };
  }

  private lastLimits = new Map<string, string>();
  private limitNames = new Set<string>();

  /**
   * Claude Code's status line input for one of our sessions. Only the account's rate limits are
   * taken from it; together with who is logged in (read from Claude Code's own config file in the
   * session's config folder) they are passed to the office. Nothing else is kept.
   */
  private async onStatusLine(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const tracked = this.tracked.get(String(req.headers['x-orch-session'] ?? ''));
    const body = await this.readBody(req);
    res.writeHead(tracked?.hookToken && tracked.mode !== 'codex_managed' && safeEqual(String(req.headers['x-orch-token'] ?? ''), tracked.hookToken) ? 200 : 403);
    res.end();
    if (res.statusCode !== 200 || !tracked) return;
    let input: any;
    try {
      input = JSON.parse(body);
    } catch {
      return;
    }
    const win = (w: any) => (w && typeof w.used_percentage === 'number' ? { usedPercent: Math.max(0, Math.min(100, w.used_percentage)), resetsAt: typeof w.resets_at === 'number' ? new Date(w.resets_at * 1000).toISOString() : null } : null);
    const fiveHour = win(input?.rate_limits?.five_hour);
    const sevenDay = win(input?.rate_limits?.seven_day);
    // Whatever other windows it gives — a model's own week, where Claude Code reports one — are passed on under
    // their own names: the office knows what to make of `seven_day_<model>`, and keeps the rest out of the way.
    const windows: Record<string, { usedPercent: number; resetsAt: string | null }> = {};
    for (const [name, value] of Object.entries(input?.rate_limits && typeof input.rate_limits === 'object' ? (input.rate_limits as Record<string, unknown>) : {})) {
      if (name === 'five_hour' || name === 'seven_day' || !/^[a-z0-9_]{1,40}$/.test(name)) continue;
      const w = win(value);
      if (w) windows[name] = w;
    }
    const names = Object.keys(input?.rate_limits && typeof input.rate_limits === 'object' ? input.rate_limits : {}).sort().join(', ');
    if (names && !this.limitNames.has(names)) {
      // Said once for each set of windows seen: which windows this Claude Code reports at all.
      this.limitNames.add(names);
      this.log('info', `Claude Code reports these limit windows: ${names}`);
    }
    if (!fiveHour && !sevenDay && !Object.keys(windows).length) return; // not a subscription account, or no answer yet in this session
    const who = this.claudeAccount(tracked.spec?.env?.CLAUDE_CONFIG_DIR || null);
    const msg = { t: 'limits' as const, sessionId: tracked.sessionId, configDir: tracked.spec?.env?.ORCH_CLAUDE_ACCOUNT || null, email: who.email, organization: who.organization, fiveHour, sevenDay, ...(Object.keys(windows).length ? { windows } : {}) };
    // The same figures again are not news.
    const key = JSON.stringify([msg.fiveHour, msg.sevenDay, msg.email, windows]);
    if (this.lastLimits.get(tracked.sessionId) === key) return;
    this.lastLimits.set(tracked.sessionId, key);
    this.send(msg);
  }

  /** The office's servers' homes on this machine (where one keeps its owner token). */
  private officeServers(): string[] {
    const home = path.dirname(this.p.sessions);
    return [process.env.ORCH_SERVER_HOME, path.join(os.homedir(), '.orchestrator', 'server'), path.join(path.dirname(home), 'server')].filter((d): d is string => !!d && fs.existsSync(path.join(d, 'owner-token')));
  }

  /** Where the files attached to tasks stand on this machine: a folder of the agent's own, outside every repository. */
  private filesRoot(): string {
    return path.join(path.dirname(this.p.sessions), 'files');
  }

  /**
   * MEN here, for a session the office offers it to (`docs/MEN.md`): its program, and one store for every such session
   * on this machine, in this agent's own home — inside the office's own files, so no session reaches it but through
   * MEN's hooks and tools (`officeFiles`). A store not made yet is made now (`men init` of the store's own folder,
   * nothing integrated: the office puts MEN into each session itself).
   */
  private menHere(): { command: string; home: string } | null {
    const m = findMen();
    if (!m) return null;
    const home = path.join(path.dirname(this.p.sessions), 'men');
    if (!fs.existsSync(path.join(home, 'men.db'))) {
      try {
        fs.mkdirSync(home, { recursive: true, mode: 0o700 });
        execFileSync(m.command, ['init', '--home', home, '--no-integrate', '--no-scan', '--cwd', home], { timeout: 30_000, env: { ...process.env, MEN_HOME: home, MEN_VAULT_KEYSTORE: 'off', MEN_IN_HOOK: '1' }, stdio: 'ignore' });
      } catch {
        // MEN's hooks do nothing without a store; the session starts all the same.
      }
    }
    return { command: m.command, home };
  }

  /** The browser employees here can drive, if one is installed (beside the office program, or in this agent's home). */
  private browserMcp(): ReturnType<typeof findBrowserMcp> {
    const entry = process.argv[1] ? path.dirname(fs.realpathSync(process.argv[1])) : process.cwd();
    // The agent's bundle is at <install>/app/apps/host-agent/dist: the browser is installed beside `app`, where an update does not touch it.
    return findBrowserMcp([path.resolve(entry, '..', '..', '..', '..'), path.resolve(entry, '..', '..', '..'), path.dirname(this.p.sessions), path.join(os.homedir(), '.orchestrator')]);
  }

  /** A piece of a task's attachment arrives. One folder per task; the name was made safe by the office and is checked again here. */
  private putFile(p: { folder: string; name: string; offset: number; dataBase64: string; last: boolean }): { path: string; size: number } {
    // (Letters and digits of any alphabet stay: two names that differ only in such letters must stay two files.)
    const clean = (x: string) => String(x ?? '').normalize('NFC').replace(/[^\p{L}\p{N}._ ()@+-]/gu, '_').replace(/^\.+/, '').slice(0, 120) || 'file';
    const dir = path.join(this.filesRoot(), clean(p.folder));
    const file = path.join(dir, clean(p.name));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const data = Buffer.from(String(p.dataBase64 ?? ''), 'base64');
    if (p.offset === 0) fs.writeFileSync(file, data, { mode: 0o600 });
    else {
      if (!fs.existsSync(file) || fs.statSync(file).size !== p.offset) throw new Error(`the next piece of ${p.name} does not follow what is here`);
      fs.appendFileSync(file, data);
    }
    return { path: file, size: fs.statSync(file).size };
  }

  /**
   * A piece of a file an employee names as evidence. Only a regular file, and only from where this agent may look:
   * its allowed roots, its own folders (a session's browser shots, attachments) and the machine's temp folder.
   */
  private getFile(p: { path: string; cwd?: string | null; sessionId?: string | null; offset: number; length: number }): { dataBase64: string; size: number; name: string } {
    const raw = String(p.path ?? '').trim();
    if (!raw) throw new Error('no file was named');
    const expanded = raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw;
    const abs = path.resolve(p.cwd && !path.isAbsolute(expanded) ? p.cwd : os.homedir(), expanded);
    if (!fs.existsSync(abs)) throw new Error(`there is no file at ${abs}`);
    const real = fs.realpathSync(abs);
    if (fs.statSync(real).isDirectory()) throw new Error(`${abs} is not a file`);
    // Where an employee's evidence comes from: the folder it works in, the folder its browser saves to, the files
    // the office itself put on this machine for it, and temporary folders. Not "anywhere this machine lets the office
    // work": that is usually the whole home folder, with keys and the office's own data in it — and what is attached
    // here can be opened by everyone who sees the task. The agent reads the file itself, so none of Claude Code's
    // own checks stand in front of this.
    const tracked = p.sessionId ? this.tracked.get(p.sessionId) : undefined;
    // A working folder the office names counts only if it is a folder, and one this machine lets the office work in
    // (the office is somebody else's machine on a member's computer: "the folder is this very file" must not be a
    // way around what follows).
    const folder = (dir: string | null | undefined, mustBeAllowed: boolean): string | null => {
      if (typeof dir !== 'string' || !dir) return null;
      try {
        const r = realpathOfDeepestExisting(path.resolve(mustBeAllowed ? this.assertAllowed(dir) : dir));
        return fs.existsSync(r) && fs.statSync(r).isDirectory() ? r : null;
      } catch {
        return null;
      }
    };
    // A ChatGPT (Codex) session gives nothing but the pictures it made, which its runner puts into the session's own
    // `images` folder (codex-runner.ts, `giveImage`): Codex has no file tools of its own on this machine.
    const pictures = tracked ? folder(path.join(this.p.sessions, tracked.sessionId, 'images'), false) : null;
    // One with a terminal (`run_command`, `Employee.codexShell`) makes files with its commands — a screenshot, a report —
    // so it gives them too, but only from the folder it works in (its task's folder, that folder's repository): not a
    // temporary folder, not the folder a browser saves to (2026-12-21, T-1788).
    const codexShell = tracked?.mode === 'codex_managed' && tracked.spec?.codexShell === true;
    const bases = (tracked?.mode === 'codex_managed' ? [pictures, ...(codexShell ? [folder(tracked.cwd, false), folder(tracked.repoRoot, false)] : [])] : [folder(p.cwd, true), folder(tracked?.cwd, false), folder(tracked?.repoRoot, false), tracked ? folder(path.join(this.p.sessions, tracked.sessionId, 'browser'), false) : null, pictures, folder(this.filesRoot(), false), folder(os.tmpdir(), false), folder('/tmp', false)]).filter((x): x is string => !!x);
    const base = bases.filter((r) => real.startsWith(r + path.sep)).sort((x, y) => y.length - x.length)[0];
    const where = [p.cwd ?? tracked?.cwd, 'the folder your browser saves to', 'a temporary folder'].filter(Boolean).join(', ');
    if (!base) {
      throw new Error(`${abs} cannot be attached from there. A file is taken from your working folder (${where}); if this is something to show, save or copy it there first.`);
    }
    // Nothing hidden (a `.git`, a `.env`, a `.ssh`, a `.netrc`), and nothing that is a key or a credential by its name.
    const below = real.slice(base.length + 1).split(path.sep);
    if (below.some((part) => part.startsWith('.'))) throw new Error(`${abs} is a hidden file or in a hidden folder; those are not attached to tasks`);
    if (codexShell && base !== pictures) {
      // As `run_command` refuses them: a credential file by any part of its name, and the office's own files on this
      // machine — its folders, the servers' — with no exception for the session's own folder, which holds its tokens.
      if (below.some((part) => CREDENTIAL_SEGMENT.test(part))) throw new Error(`${path.basename(real)} looks like a key or a credential; those are not attached to tasks`);
      const inside = (root: string) => { const r = realpathOfDeepestExisting(path.resolve(root)); return real === r || real.startsWith(r + path.sep); };
      if ([path.dirname(this.p.sessions), ...this.officeServers()].some(inside)) throw new Error(`${abs} is one of the office's own files; those are not attached to tasks`);
    }
    if (/(^|\/)(id_(rsa|dsa|ecdsa|ed25519)[^/]*|[^/]*\.(pem|key|p12|pfx|kdbx|keystore)|owner-token|vault\.key|[^/]*credentials[^/]*|netrc|config\.json|mcp\.json|settings\.json|managed\.json|state\.json|outbox\.json|vault(\.mjs)?)$/i.test(real)) throw new Error(`${path.basename(real)} looks like a key or a credential; those are not attached to tasks`);
    const st = fs.statSync(real);
    if (!st.isFile()) throw new Error(`${abs} is not a file`);
    const length = Math.max(0, Math.min(Number(p.length) || 0, 2 * 1024 * 1024, st.size - (Number(p.offset) || 0)));
    const buf = Buffer.alloc(length);
    if (length) {
      const fd = fs.openSync(real, 'r');
      try {
        fs.readSync(fd, buf, 0, length, Number(p.offset) || 0);
      } finally {
        fs.closeSync(fd);
      }
    }
    return { dataBase64: buf.toString('base64'), size: st.size, name: path.basename(real) };
  }

  /** A Claude config folder as the owner wrote it (`~/.claude-2`) → where it is on this machine. Only inside this user's home. */
  /**
   * A returned account's folder (docs/ACCOUNTS.md, "Lending an account to another machine"): this machine's login to it
   * is deleted with the folder. Only an account folder the office makes — `~/.claude-…` or `~/.codex-…`, never the
   * default `~/.claude` or `~/.codex` — and only a real folder: a link is taken away, not followed. What is linked
   * inside it (a Claude account's `projects`, shared with the default account's conversations) is not followed either.
   */
  private forgetAccount(raw: string): { dir: string; deleted: boolean } {
    if (!/^~\/\.(?:claude|codex)-[A-Za-z0-9._@+-]+$/.test(raw)) throw new Error(`${raw} is not an account folder the office made`);
    const dir = path.join(os.homedir(), raw.slice(2));
    const info = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!info) return { dir: raw, deleted: false };
    if (info.isSymbolicLink() || !info.isDirectory()) {
      fs.rmSync(dir, { force: true });
      return { dir: raw, deleted: true };
    }
    fs.rmSync(dir, { recursive: true, force: true });
    this.log('info', `deleted the returned account folder ${raw}`);
    return { dir: raw, deleted: true };
  }

  /**
   * A lent account's login, as a file (docs/ACCOUNTS.md, "Lending an account to another machine"): Claude Code's
   * `.credentials.json` (with who it is, from `.claude.json`), or Codex's `auth.json`. `full: false` says only how new
   * it is and a fingerprint, so the office can keep the copies in step without the login crossing the network each
   * time. On a Mac Claude Code keeps its login in the Keychain, not in a file: then there is nothing to copy.
   */
  private loginFile(service: 'claude' | 'chatgpt', raw: string | null): string {
    if (raw !== null && !/^~\/\.(?:claude|codex)(?:-[A-Za-z0-9._@+-]+)?$/.test(raw)) throw new Error(`${raw} is not an account folder of the office`);
    if (service === 'chatgpt') return path.join(codexAccountPath(raw), 'auth.json');
    const base = raw ? this.accountDir(raw) : (process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'));
    return path.join(base, '.credentials.json');
  }

  private exportLogin(p: { service: 'claude' | 'chatgpt'; dir: string | null; full?: boolean }): { missing: true } | { stamp: number; hash: string; files?: { login: string; account?: unknown } } {
    const service = p.service === 'chatgpt' ? 'chatgpt' : 'claude';
    const file = this.loginFile(service, p.dir ?? null);
    if (service === 'claude' && process.platform === 'darwin') throw new Error('this Mac keeps the Claude login in its Keychain, not in a file: it cannot be copied');
    // No login here at all is an answer of its own (the office may then copy one in); anything else is an error.
    if (!fs.existsSync(file)) return { missing: true };
    const text = fs.readFileSync(file, 'utf8');
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`the login file here is not readable (${path.basename(file)})`);
    }
    const hash = crypto.createHash('sha256').update(text).digest('hex');
    // How new it is: Claude's access token's expiry, Codex's last refresh. 0: not known — the office then does not
    // compare (a file's time says nothing of which login is the valid one).
    const stamp = Number(json?.claudeAiOauth?.expiresAt) || Date.parse(json?.last_refresh ?? '') || 0;
    if (!p.full) return { stamp, hash };
    const account = service === 'claude' ? this.claudeOauthAccount(p.dir ?? null) : undefined;
    return { stamp, hash, files: { login: text, ...(account ? { account } : {}) } };
  }

  private claudeOauthAccount(raw: string | null): unknown {
    for (const file of raw ? [path.join(this.accountDir(raw), '.claude.json')] : [path.join(process.env.CLAUDE_CONFIG_DIR ?? os.homedir(), '.claude.json'), path.join(os.homedir(), '.claude.json')]) {
      try {
        const account = JSON.parse(fs.readFileSync(file, 'utf8'))?.oauthAccount;
        if (account && typeof account === 'object') return account;
      } catch {
        /* not there */
      }
    }
    return undefined;
  }

  /**
   * Put a lent account's login here (a copy of the other machine's), so employees can work on it at once. Into an
   * account folder of the office's, or — keeping the copies in step after a refresh on the other side — into the
   * machine's own. Written whole and then renamed, readable by this user only.
   */
  private importLogin(p: { service: 'claude' | 'chatgpt'; dir: string | null; files: { login: string; account?: unknown } }): { dir: string | null; written: boolean } {
    const service = p.service === 'chatgpt' ? 'chatgpt' : 'claude';
    const raw = p.dir ?? null;
    const text = String(p.files?.login ?? '');
    try {
      JSON.parse(text);
    } catch {
      throw new Error('that is not a login file');
    }
    if (text.length > 64_000) throw new Error('that login file is too big');
    const file = this.loginFile(service, raw);
    if (service === 'claude' && raw) this.describeAccount(raw, true);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (had !== text) {
      const tmp = `${file}.orch-${process.pid}`;
      fs.writeFileSync(tmp, text, { mode: 0o600 });
      fs.renameSync(tmp, file);
      fs.chmodSync(file, 0o600);
    }
    if (service === 'claude' && raw) {
      // Who it is and that the folder is set up, so the first session neither asks to sign in nor shows first-run screens.
      const state = path.join(this.accountDir(raw), '.claude.json');
      let own: Record<string, any> = {};
      try {
        const was = JSON.parse(fs.readFileSync(state, 'utf8'));
        if (was && typeof was === 'object' && !Array.isArray(was)) own = was;
      } catch {
        /* none yet */
      }
      own.hasCompletedOnboarding = true;
      if (p.files.account && typeof p.files.account === 'object') own.oauthAccount = p.files.account;
      fs.writeFileSync(state, JSON.stringify(own, null, 2) + '\n', { mode: 0o600 });
    }
    if (had !== text) this.log('info', `wrote the lent ${service === 'claude' ? 'Claude' : 'ChatGPT'} login in ${raw ?? 'the default account'}`);
    return { dir: raw, written: had !== text };
  }

  private accountDir(raw: string): string {
    const dir = path.resolve(raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw);
    if (dir === os.homedir() || !dir.startsWith(os.homedir() + path.sep)) throw new Error(`the Claude account folder must be inside your home folder on this machine (${dir})`);
    return dir;
  }

  /**
   * One Claude account of this machine: is its folder there, is anybody logged in, who. With `prepare`, a folder
   * that does not exist yet is made, and its conversations are the default account's (a link to the same `projects`
   * folder) — so an employee moved from one account to another goes on with the conversation they had.
   */
  private describeAccount(raw: string | null, prepare: boolean): AccountInfo {
    const base = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
    if (!raw) {
      const who = this.claudeAccount(null);
      const other = this.accountProvider(base);
      if (other) return { dir: null, path: base, exists: true, loggedIn: other.hasKey, email: null, organization: null, provider: other.provider, endpoint: other.endpoint, login: '' };
      return { dir: null, path: base, exists: true, loggedIn: !!who.email || fs.existsSync(path.join(os.homedir(), '.claude.json')), ...who, provider: 'anthropic', login: `${this.cfg.claudeBin}   (then /login)` };
    }
    let dir: string;
    try {
      dir = this.accountDir(raw);
    } catch (e) {
      return { dir: raw, path: raw, exists: false, loggedIn: false, email: null, organization: null, login: '', error: (e as Error).message };
    }
    const login = `CLAUDE_CONFIG_DIR=${dir} ${this.cfg.claudeBin}   (then /login)`;
    try {
      if (prepare) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const projects = path.join(dir, 'projects');
        const shared = path.join(base, 'projects');
        if (!fs.existsSync(projects) && dir !== base) {
          fs.mkdirSync(shared, { recursive: true, mode: 0o700 });
          fs.symlinkSync(shared, projects, 'dir');
        }
      }
    } catch (e) {
      return { dir: raw, path: dir, exists: fs.existsSync(dir), loggedIn: false, email: null, organization: null, login, error: (e as Error).message };
    }
    const other = this.accountProvider(dir);
    if (other) return { dir: raw, path: dir, exists: true, loggedIn: other.hasKey, email: null, organization: null, provider: other.provider, endpoint: other.endpoint, login: '' };
    const who = this.claudeAccount(dir);
    return { dir: raw, path: dir, exists: fs.existsSync(dir), loggedIn: fs.existsSync(path.join(dir, '.claude.json')) && !!who.email, ...who, provider: 'anthropic', login };
  }

  /**
   * Does this config folder send Claude Code to another service than Anthropic's? Read from the folder's own
   * `settings.json` (`env.ANTHROPIC_BASE_URL`). Says which service and whether a key is set — never the key.
   */
  private accountProvider(configDir: string): { provider: Exclude<AccountProvider, 'anthropic'>; endpoint: string | null; hasKey: boolean } | null {
    try {
      const env = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'))?.env;
      const url = typeof env?.ANTHROPIC_BASE_URL === 'string' ? env.ANTHROPIC_BASE_URL.trim() : '';
      if (!url) return null;
      let endpoint: string | null = null;
      try {
        endpoint = new URL(url).hostname;
      } catch {
        /* not an address: said as it is not */
      }
      // (OpenAI is reached through a proxy whose address says nothing: the office marks the folder when it sets it up.)
      const provider = env.ORCH_PROVIDER === 'openai' ? 'openai' : endpoint && /(^|\.)z\.ai$/.test(endpoint) ? 'zai' : endpoint && /(^|\.)deepseek\.com$/.test(endpoint) ? 'deepseek' : 'custom';
      return { provider, endpoint, hasKey: !!String(env.ANTHROPIC_AUTH_TOKEN ?? env.ANTHROPIC_API_KEY ?? '').trim() };
    } catch {
      return null;
    }
  }

  /**
   * Make a config folder an account of another service that speaks Claude Code's protocol (Z.AI's GLM Coding Plan):
   * the service's address and the key go into the folder's own `settings.json` (`env`), readable by this user only.
   * Claude Code started with `CLAUDE_CONFIG_DIR` at that folder then talks to that service; nobody signs in.
   * The folder is marked as set up (`hasCompletedOnboarding`), so that the first session does not stop at the
   * first-run screens. What was in the folder's settings stays; only these keys are written.
   */
  private setAccountProvider(p: { dir: string; provider: Exclude<AccountProvider, 'anthropic'>; token: string; baseUrl?: string; models?: { opus?: string; sonnet?: string; haiku?: string } }): AccountInfo {
    const token = String(p.token ?? '').trim();
    if (!token || /\s/.test(token) || token.length > 512) throw new Error('that does not look like an API key');
    if (!['zai', 'deepseek', 'openai', 'custom'].includes(p.provider)) throw new Error('unknown kind of account');
    const baseUrl = p.provider === 'zai' ? ZAI_BASE_URL : p.provider === 'deepseek' ? DEEPSEEK_BASE_URL : String(p.baseUrl ?? '').trim();
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new Error('the address of the service is not a web address');
    }
    // https — or plain http to a proxy on this very machine (OpenAI through LiteLLM or claude-code-router).
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK_HOST.test(url.hostname) && (p.provider === 'openai' || p.provider === 'custom'))) throw new Error('the address of the service must begin with https:// (or be a proxy on this machine: http://127.0.0.1:…)');
    const prepared = this.describeAccount(p.dir, true);
    if (prepared.error) throw new Error(prepared.error);
    const dir = this.accountDir(p.dir);
    const file = path.join(dir, 'settings.json');
    let settings: Record<string, any> = {};
    try {
      const had = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (had && typeof had === 'object' && !Array.isArray(had)) settings = had;
    } catch {
      /* none yet */
    }
    const env: Record<string, unknown> = { ...(settings.env && typeof settings.env === 'object' ? settings.env : {}) };
    env.ANTHROPIC_BASE_URL = url.toString().replace(/\/$/, '');
    env.ANTHROPIC_AUTH_TOKEN = token;
    delete env.ANTHROPIC_API_KEY;
    // The services answer more slowly than Anthropic's; their own instructions set this.
    env.API_TIMEOUT_MS ??= '3000000';
    if (p.provider === 'openai') env.ORCH_PROVIDER = 'openai';
    else delete env.ORCH_PROVIDER;
    // DeepSeek: their model for all three of Claude Code's names, unless the owner named others.
    const models = p.provider === 'deepseek' && !p.models ? { opus: DEEPSEEK_MODEL, sonnet: DEEPSEEK_MODEL, haiku: DEEPSEEK_MODEL } : p.models;
    for (const [key, name] of [['opus', 'ANTHROPIC_DEFAULT_OPUS_MODEL'], ['sonnet', 'ANTHROPIC_DEFAULT_SONNET_MODEL'], ['haiku', 'ANTHROPIC_DEFAULT_HAIKU_MODEL']] as const) {
      const model = String(models?.[key] ?? '').trim();
      if (model && /^[A-Za-z0-9._:\[\]\/-]{1,80}$/.test(model)) env[name] = model;
      else if (models && key in models) delete env[name];
    }
    settings.env = env;
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    const state = path.join(dir, '.claude.json');
    let own: Record<string, any> = {};
    try {
      const had = JSON.parse(fs.readFileSync(state, 'utf8'));
      if (had && typeof had === 'object' && !Array.isArray(had)) own = had;
    } catch {
      /* none yet */
    }
    if (own.hasCompletedOnboarding !== true) {
      own.hasCompletedOnboarding = true;
      fs.writeFileSync(state, JSON.stringify(own, null, 2) + '\n', { mode: 0o600 });
    }
    return this.describeAccount(p.dir, false);
  }

  /** Sign-ins in progress: the tmux session of each, by config folder, and when it was started. */
  private logins = new Map<string, { name: string; pane: string; at: number }>();
  /** Does this Claude Code have `claude auth login`? Asked once (its help says so). */
  private authLogin: boolean | null = null;

  /**
   * Signing in to a Claude account from the office. Claude Code's own sign-in runs in a terminal of its own on this
   * machine (a tmux server apart from the one employees work in, so it is never taken for a session); the office
   * shows what that terminal shows and types into it what the person at the office types: it prints a link, the
   * person opens it in their own browser and signs in, and pastes the code the page gives back here. Nothing of
   * the sign-in is read or kept by the agent beyond that terminal's text; the login itself is Claude Code's.
   */
  private async accountLogin(p: { op: 'start' | 'screen' | 'input' | 'stop'; dir: string | null; text?: string; key?: string; email?: string }): Promise<AccountLogin> {
    const key = p.dir ?? 'default';
    // A sign-in nobody finished is not left standing.
    for (const [k, l] of this.logins) if (Date.now() - l.at > 30 * 60_000) (await this.loginTmux.killSession(l.name), this.logins.delete(k));
    let cur = this.logins.get(key);
    if (p.op === 'start') {
      const account = this.describeAccount(p.dir, true);
      if (account.error) throw new Error(account.error);
      if (cur) await this.loginTmux.killSession(cur.name);
      if (this.authLogin === null) this.authLogin = await hasAuthLogin(this.cfg.claudeBin);
      const email = String(p.email ?? '').trim();
      // `claude auth login` is the sign-in and nothing else. A Claude Code without it is started as it is: in a folder
      // nobody is signed in to, it begins with the sign-in by itself (and `/login` typed there starts it otherwise).
      const argv = this.authLogin ? [this.cfg.claudeBin, 'auth', 'login', ...(/^[^\s@]+@[^\s@]+$/.test(email) ? ['--email', email] : [])] : [this.cfg.claudeBin];
      const name = `orch-login-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 10)}`;
      await this.loginTmux.killSession(name);
      // (Wide, so that the long address of the sign-in page is printed in one piece.)
      const pane = await this.loginTmux.newSession({ name, cwd: os.homedir(), cols: 420, rows: 32, argv, env: p.dir ? { CLAUDE_CONFIG_DIR: account.path } : {} });
      cur = { name, pane: pane.paneId, at: Date.now() };
      this.logins.set(key, cur);
    } else if (p.op === 'input' && cur) {
      const text = String(p.text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 4096);
      if (text) await this.loginTmux.sendKeys(cur.pane, ['-l', '--', text]);
      const named = LOGIN_KEYS[String(p.key ?? '')];
      if (named) await this.loginTmux.sendKeys(cur.pane, [named]);
    } else if (p.op === 'stop' && cur) {
      await this.loginTmux.killSession(cur.name);
      this.logins.delete(key);
      cur = undefined;
    }
    let lines: string[] = [];
    let running = false;
    if (cur) {
      try {
        const text = await this.loginTmux.exec(['capture-pane', '-p', '-J', '-t', cur.pane, '-S', '-200']);
        lines = text.replace(/\s+$/, '').split('\n').map((l) => l.replace(/\s+$/, '')).slice(-80);
        running = (await this.loginTmux.exec(['display-message', '-p', '-t', cur.pane, '#{pane_dead}'])).trim() !== '1';
      } catch {
        // The terminal is gone (the tmux server was stopped): the sign-in is over.
        this.logins.delete(key);
      }
    }
    return { dir: p.dir, running, lines, account: this.describeAccount(p.dir, false) };
  }

  /** Which Codex this agent uses (`resolveCodexBin`): the configured one, else the one the office installed, else `codex`. */
  private codexBin(): string {
    return resolveCodexBin(this.cfg.codexBin, this.p.home);
  }

  /** ChatGPT on this machine: Codex installed or not, and who is signed in to it. */
  private async codexStatus(): Promise<CodexAccount> {
    const bin = this.codexBin();
    const version = await codexVersion(bin);
    const auth = codexAuth();
    return { installed: !!version, version, own: bin === ownCodexBin(this.p.home), canInstall: await hasNpm(), ...auth, ...(version ? { models: await this.codexModels(bin, version, auth.email) } : {}) };
  }

  /** The models Codex offers here (`listCodexModels`), asked again when Codex or who is signed in changes, or after six hours. */
  private codexModelList: { key: string; at: number; list: CodexModel[] } | null = null;
  private async codexModels(bin: string, version: string, email: string | null): Promise<CodexModel[]> {
    const key = `${bin}\u0000${version}\u0000${email ?? ''}`;
    const known = this.codexModelList;
    if (known && known.key === key && Date.now() - known.at < 6 * 3600_000 && known.list.length) return known.list;
    const list = await listCodexModels(bin, this.p.home);
    this.codexModelList = { key, at: Date.now(), list: list.length ? list : known?.key === key ? known.list : [] };
    return this.codexModelList.list;
  }

  /** Installing Codex, or signing in to it, from the office: one at a time, in a terminal of its own. */
  private codexJob: { name: string; pane: string; at: number; what: 'install' | 'sign-in'; dir: string | null } | null = null;

  /**
   * Connecting ChatGPT from the office (docs/CODEX.md). `install` puts Codex into the agent's own folder with npm;
   * `start` runs Codex's own device-code sign-in: it prints a page and a one-time code, which the office shows, and
   * finishes by itself when the person has signed in there. Like a Claude sign-in it runs on the agent's login tmux
   * server, never taken for an employee's session, and is put away after thirty minutes nobody finished it in. The
   * answer carries the machine's runtimes as they are now, so the office knows at once that it can hire for ChatGPT.
   */
  private async codexLogin(p: { op: 'install' | 'start' | 'screen' | 'input' | 'stop'; key?: string; dir?: string | null }): Promise<CodexLogin> {
    // Which ChatGPT account: the machine's own Codex home (null) or one of the office's (`~/.codex-…`, made here, 700).
    const dir = p.dir ?? null;
    const accountHome = codexAccountPath(dir);
    const name = 'orch-login-codex';
    if (this.codexJob && Date.now() - this.codexJob.at > 30 * 60_000) {
      await this.loginTmux.killSession(this.codexJob.name).catch(() => undefined);
      this.codexJob = null;
    }
    if (p.op === 'install' || p.op === 'start') {
      let argv: string[];
      if (p.op === 'install') {
        if (!(await hasNpm())) throw new Error('npm is not on this machine, so the office cannot install Codex here: install it there (npm install -g @openai/codex), then connect again');
        fs.mkdirSync(ownCodexDir(this.p.home), { recursive: true });
        argv = installArgv(this.p.home);
      } else {
        const bin = this.codexBin();
        if (!(await codexVersion(bin))) throw new Error('Codex is not installed on this machine yet');
        if (dir) fs.mkdirSync(accountHome, { recursive: true, mode: 0o700 });
        argv = signInArgv(bin);
      }
      await this.loginTmux.killSession(name).catch(() => undefined);
      const pane = await this.loginTmux.newSession({ name, cwd: os.homedir(), cols: 160, rows: 40, argv, env: p.op === 'start' && dir ? { CODEX_HOME: accountHome } : {} });
      this.codexJob = { name, pane: pane.paneId, at: Date.now(), what: p.op === 'install' ? 'install' : 'sign-in', dir };
    } else if (p.op === 'input' && this.codexJob) {
      const named = LOGIN_KEYS[String(p.key ?? '')];
      if (named) await this.loginTmux.sendKeys(this.codexJob.pane, [named]);
    } else if (p.op === 'stop' && this.codexJob?.what === 'sign-in') {
      // (Only a sign-in is put away with the window: an install half done would leave a broken Codex behind, so it runs to its end.)
      await this.loginTmux.killSession(this.codexJob.name).catch(() => undefined);
      this.codexJob = null;
    }
    let lines: string[] = [];
    let running = false;
    const job = this.codexJob;
    if (job) {
      try {
        const text = await this.loginTmux.exec(['capture-pane', '-p', '-J', '-t', job.pane, '-S', '-200']);
        lines = text.replace(/\s+$/, '').split('\n').map((l) => l.replace(/\s+$/, '')).slice(-60);
        running = (await this.loginTmux.exec(['display-message', '-p', '-t', job.pane, '#{pane_dead}'])).trim() !== '1';
      } catch {
        this.codexJob = null;
      }
    }
    const codex = await this.codexStatus();
    // What the office is told now, and again on the next connection.
    if (this.info) {
      const runtimes: ExecutionMode[] = (this.info.runtimes ?? []).filter((r) => r !== 'codex_managed');
      if (codex.installed) runtimes.push('codex_managed');
      this.info = { ...this.info, runtimes, codex };
    }
    // (The account this sign-in is for: its own state, beside the machine's.)
    const account = { dir, ...codexAuth(accountHome) };
    return { what: job?.what ?? null, running: running && (job?.what === 'install' || job?.dir === dir), lines: job?.what === 'install' || job?.dir === dir ? lines : [], codex, account, runtimes: this.info?.runtimes ?? [] };
  }

  /** Who is logged in to Claude Code in this config folder (or the default one), from its own config file. */
  private claudeAccount(configDir: string | null): { email: string | null; organization: string | null } {
    for (const file of configDir ? [path.join(configDir, '.claude.json')] : [path.join(process.env.CLAUDE_CONFIG_DIR ?? os.homedir(), '.claude.json'), path.join(os.homedir(), '.claude.json')]) {
      try {
        const account = JSON.parse(fs.readFileSync(file, 'utf8'))?.oauthAccount;
        if (account) return { email: typeof account.emailAddress === 'string' ? account.emailAddress : null, organization: typeof account.organizationName === 'string' ? account.organizationName : null };
      } catch {
        /* not there, or not readable */
      }
    }
    return { email: null, organization: null };
  }

  private async onHook(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const token = String(req.headers['x-orch-token'] ?? '');
    const sid = String(req.headers['x-orch-session'] ?? '') || null;
    const pane = String(req.headers['x-tmux-pane'] ?? '') || null;
    const body = await this.readBody(req);
    let tracked = await this.trackedAfterStart(sid);
    if (!tracked && pane) tracked = [...this.tracked.values()].find((t) => t.paneId === pane && !t.gone);
    const authorized = tracked?.hookToken ? safeEqual(token, tracked.hookToken) : safeEqual(token, this.cfg.localToken);
    if (!authorized) {
      res.writeHead(403);
      res.end();
      return;
    }
    // The last words of a process that was replaced: the session was started again since, and this hook belongs to
    // the start before. It says nothing about the process that runs now — not that it is alive, not that it is
    // between turns — and it gets no answer.
    // (A hook that names no start at all is one too, when the running process was given a name: it comes from a
    // process started before starts had names.)
    const launch = String(req.headers['x-orch-launch'] ?? '');
    if (tracked?.hookLaunch && launch !== tracked.hookLaunch) {
      res.writeHead(200);
      res.end();
      return;
    }
    let payload: HookPayload;
    try {
      payload = JSON.parse(body);
    } catch {
      res.writeHead(200);
      res.end();
      return;
    }
    if (!tracked || typeof payload?.hook_event_name !== 'string') {
      // A hook from a session we are not tracking: nothing to attribute it to.
      res.writeHead(200);
      res.end();
      return;
    }
    let reportChanged = false;
    if (!tracked.hooksSeen) {
      tracked.hooksSeen = true;
      reportChanged = true;
    }
    if (tracked.mode !== 'codex_managed' && payload.transcript_path && payload.transcript_path !== tracked.transcriptPath) {
      tracked.transcriptPath = payload.transcript_path;
      reportChanged = true;
    }
    if (tracked.mode === 'codex_managed') {
      if (payload.hook_event_name === 'SessionStart' && payload.session_id && payload.session_id !== tracked.codexThreadId) {
        tracked.codexThreadId = payload.session_id;
        reportChanged = true;
      }
    } else if (payload.session_id && payload.session_id !== tracked.claudeSessionId) {
      tracked.claudeSessionId = payload.session_id;
      reportChanged = true;
    }
    if (tracked.mode !== 'codex_managed' && payload.permission_mode && payload.permission_mode !== tracked.permissionMode) {
      tracked.permissionMode = payload.permission_mode;
      reportChanged = true;
    }
    if (reportChanged) {
      this.send({ t: 'session', session: this.report(tracked) });
      this.saveState();
    }
    if (payload.hook_event_name === 'Stop' || payload.hook_event_name === 'SessionEnd') this.scheduleUsage(tracked);
    // What the agent wrote before this tool — the sentence one reads in the terminal above it — goes with the hook,
    // for the line of a conversation that says what they are doing (one small read of the end of the transcript).
    if (payload.hook_event_name === 'PreToolUse' && tracked.transcriptPath) {
      const { said, thought } = await readLastWords(tracked.transcriptPath);
      if (said) payload = { ...payload, orch_said: said };
      // (And the end of its newest thought: what it is about to do, for whoever waits on the turn — docs/LIVE.md.)
      if (thought) payload = { ...payload, orch_thought: thought };
    }

    // A hook that tries again after this agent was restarted comes under the same name: the event keeps its id, so
    // the office knows it for the request it is already asking about.
    const named = /^[0-9]{1,10}-[0-9]{9,11}$/.test(String(req.headers['x-orch-hook'] ?? '')) ? String(req.headers['x-orch-hook']) : null;
    const hex = named ? crypto.createHash('sha256').update(`${tracked.sessionId}|${named}|${payload.hook_event_name}`).digest('hex') : '';
    const left = Number(req.headers['x-orch-left']);
    const event: RawHookEvent = {
      id: named ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}` : crypto.randomUUID(),
      ts: new Date().toISOString(),
      hostSeq: ++this.hostSeq,
      sessionId: tracked.sessionId,
      tmuxPane: pane ?? tracked.paneId,
      ...(tracked.mode === 'codex_managed' ? { launchId: tracked.launchId ?? undefined } : {}),
      payload,
    };

    // The turn is over (or a new one starts): what was not shown in it goes with the end of the turn, from the office.
    if (payload.hook_event_name === 'Stop' || payload.hook_event_name === 'UserPromptSubmit' || payload.hook_event_name === 'SessionEnd') this.rt(tracked.sessionId).notes = [];
    let local = this.localPolicy(tracked, payload);
    // Bypass mode and a high-risk command: wait for the owner's decision; without one, the call is refused.
    let held: string | null = null;
    let releasing: string | null = null;
    if (local?.orchHold) {
      held = String(local.pattern ?? '');
      releasing = local.release ? String(local.release) : null;
      // Which of the two it is held for: the office's own files (always the owner's to decide), or the high-risk
      // list (which the owner may have switched off for this level since the session was started).
      payload = { ...payload, orch_policy: 'high_risk_held', orch_held_for: local.release ? 'release' : local.fence === true ? 'office_files' : 'pattern', ...(local.release ? { orch_release: String(local.release) } : {}) };
      local = null;
    }
    if (local) {
      const granted = local.orchGranted === true;
      delete local.orchGranted;
      // (What an "ask" is for: the office's own files are the owner's alone to decide; the high-risk list is anybody's
      // who may decide for this employee — a client renting them, too.)
      const askFor = local.orchFor === 'office_files' ? 'office_files' : 'pattern';
      delete local.orchFor;
      event.payload = { ...payload, orch_policy: granted ? 'granted_once' : 'high_risk', ...(granted ? {} : { orch_ask_for: askFor }) };
      this.enqueue(event);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(local));
      return;
    }

    // The office's central context: whole when a session starts, is resumed or was compacted (what it held is gone),
    // and the change since what it was last given at a prompt. Answered here, from what this machine holds: nothing
    // waits on the office (docs/CONTEXT.md).
    if (tracked.mode === 'codex_managed' && payload.hook_event_name === 'UserPromptSubmit') {
      const rt = this.rt(tracked.sessionId);
      const preview = rt.codexContextPreview;
      rt.codexContextPreview = undefined;
      if (preview && preview.launch === tracked.hookLaunch && preview.pack.rev === payload.orch_codex_context_rev) {
        tracked.contextGiven = preview.pack;
        event.payload = { ...payload, orch_context: preview.pack.rev };
        this.saveState();
      }
    } else if (held === null && (payload.hook_event_name === 'SessionStart' || payload.hook_event_name === 'UserPromptSubmit')) {
      const pack = tracked.context !== undefined ? tracked.context : (tracked.spec?.context ?? null);
      const whole = payload.hook_event_name === 'SessionStart';
      const summarised = payload.source === 'compact' || payload.source === 'clear';
      // Claude Code shows a model only the beginning of a long text from a hook: a pack goes in parts it shows whole.
      // Codex has no such limit, and its runner puts the start's answer into the first prompt itself.
      const part = !pack ? null : tracked.mode === 'codex_managed' ? { text: renderContext(pack, summarised), given: pack } : nextContextPart(whole ? null : (tracked.contextGiven ?? null), pack, summarised);
      if (part) {
        this.giveContext(tracked, event, payload, part, res);
        return;
      }
      // What was still owed no longer exists: the session holds all of it after all, and the office is told so.
      if (pack && tracked.contextGiven?.owed) {
        tracked.contextGiven = pack;
        this.saveState();
        payload = { ...payload, orch_context: pack.rev };
        event.payload = payload;
      }
    }
    // A tool call came back in the middle of a turn: what a person said meanwhile is put in front of the model now.
    if (held === null && payload.hook_event_name === 'PostToolUse' && tracked.mode === 'interactive_cli') {
      const rt = this.rt(tracked.sessionId);
      const notes = rt.notes ?? [];
      if (notes.length) {
        rt.notes = [];
        event.payload = { ...payload, orch_notes: notes.map((n) => n.id) };
        this.enqueue(event);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: midTurnNotes(notes.map((n) => n.text)) } }));
        return;
      }
    }
    // The rest of a context too long for one text, in the middle of a turn too (a compaction comes there, and no prompt
    // follows it). Not with a helper's tool call: that would tell the helper, not the employee.
    if (held === null && payload.hook_event_name === 'PostToolUse' && tracked.mode !== 'codex_managed' && tracked.contextGiven?.owed && !payload.agent_id) {
      const pack = tracked.context !== undefined ? tracked.context : (tracked.spec?.context ?? null);
      const part = pack ? nextContextPart(tracked.contextGiven, pack) : null;
      if (part) {
        this.giveContext(tracked, event, payload, part, res);
        return;
      }
      // What was still owed no longer exists: the session holds all of it after all, and the office is told so.
      if (pack && tracked.contextGiven?.owed) {
        tracked.contextGiven = pack;
        this.saveState();
        payload = { ...payload, orch_context: pack.rev };
        event.payload = payload;
      }
    }
    // What only an owner may decide can be allowed long after it was asked: the files it names go with it, as they are now.
    delete payload.orch_files;
    delete payload.orch_scripts;
    // …and so do the scripts it starts, where one of them is why it is the owner's. `asItWas`: what they were when it was asked.
    const asItWas = new Map<string, string | null>();
    const asks = payload.tool_name === 'Bash' && (held !== null || payload.hook_event_name === 'PermissionRequest') && tracked.spec?.officeOpen !== true;
    const scripts = asks ? inStartedScripts(String(payload.tool_input?.command ?? ''), payload.cwd ?? tracked.cwd, tracked.spec?.ownerOnlyPatterns ?? []) : null;
    if (scripts?.found.length) {
      for (const p of scripts.read) asItWas.set(p, (await printOf(p)) ?? null);
      payload = { ...payload, orch_scripts: scripts.found };
      event.payload = payload;
    }
    if (tracked.mode === 'interactive_cli' && asks && (asItWas.size || this.ownersOnly(tracked, String(payload.tool_input?.command ?? '')))) {
      const files = await namedFiles(String(payload.tool_input?.command ?? ''), payload.cwd ?? tracked.cwd);
      for (const [p, sha] of asItWas) if (!files.files.some((f) => f.path === p)) files.files.push({ path: p, sha });
      if (this.reportedFiles.size > 2000) this.reportedFiles.clear();
      for (const f of files.files) this.reportedFiles.add(f.path);
      payload = { ...payload, orch_files: files };
      event.payload = payload;
    }
    if (tracked.mode === 'interactive_cli' && (held !== null || payload.hook_event_name === 'PermissionRequest') && tracked.spec?.officeOpen !== true && reachesOut(String(payload.tool_name ?? '')) && !notAllSaid(String(payload.tool_name), payload.tool_input)) {
      // (All it does is in what it is given, and that is part of "exactly that call". Where it is not — a draft by its
      // id — there is no such mark, and no yes for later.)
      payload = { ...payload, orch_files: { files: [], unsure: [] } };
      event.payload = payload;
    }
    if (held !== null) event.payload = payload;
    const refuse = (why: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: releasing ? `Orchestrator release gate: this command releases work (${releasing}), which the office lets through only for work an owner approved. ${why} Do not try it another way.` : `Orchestrator policy: this command matches a high-risk pattern (${held}) and needs the owner's approval. ${why} Do not try it another way: wait, or ask the boss (ask_boss).` } });
    // The office went away a moment ago and may be back in a moment (a restart): a request for a decision waits for it.
    const waitsForOffice = !this.connected && !!this.linkGrace && payload.hook_event_name !== 'Stop';
    if (held !== null && !this.connected && !waitsForOffice) {
      this.enqueue(event);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(refuse('The office cannot be reached right now, so nobody could be asked.'));
      return;
    }
    if (held === null && (!this.isBlocking(payload) || (!this.connected && !waitsForOffice))) {
      this.enqueue(event);
      res.writeHead(200);
      res.end();
      return;
    }

    // Blocking hook: hold the request open while the server (and possibly the owner) decides.
    const requestId = crypto.randomUUID();
    // Not longer than the hook itself still waits (it says how long): the answer "nobody answered" must come from
    // here, not from a hook that ran out of time and said nothing.
    const waitMs = payload.hook_event_name === 'Stop' ? 5000 : Math.max(1, Math.min(this.cfg.approvalWaitSeconds, Number.isFinite(left) && left > 0 ? left - 4 : Infinity)) * 1000;
    let finished = false;
    const output = await new Promise<Record<string, unknown> | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingHooks.delete(requestId);
        // No answer to the end of a turn: the link may be dead without this machine knowing it yet. The event is kept
        // and sent again (the office ignores one it already has) — lost, the employee would look busy for good.
        if (payload.hook_event_name === 'Stop') this.enqueue(event);
        resolve(null);
      }, waitMs);
      this.pendingHooks.set(requestId, { resolve, timer, event, keep: payload.hook_event_name !== 'Stop' });
      res.on('close', () => {
        // (When this agent is being stopped the hook is not over: it tries again, and the next agent takes it up.)
        if (finished || this.stopping) return;
        // Claude Code gave up on the hook (timeout, interrupt, session ended).
        const pending = this.pendingHooks.get(requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingHooks.delete(requestId);
          this.send({ t: 'hook.settled', requestId, outcome: 'abandoned', detail: 'hook connection closed before a decision' });
          pending.resolve(null);
        }
      });
      // (While the office is away for a moment it is not sent now: it goes out when the office is back.)
      if (!waitsForOffice && !this.send({ t: 'hook.request', requestId, event })) {
        clearTimeout(timer);
        this.pendingHooks.delete(requestId);
        this.enqueue(event);
        resolve(null);
      }
    });
    finished = true;
    if (res.destroyed || res.writableEnded) return;
    // A yes is for the script the owner was shown: written anew while they decided, it is not let through.
    const said = output?.hookSpecificOutput as { permissionDecision?: string; decision?: { behavior?: string } } | undefined;
    if (asItWas.size && (said?.permissionDecision === 'allow' || said?.decision?.behavior === 'allow')) {
      const other: string[] = [];
      for (const [p, sha] of asItWas) if (((await printOf(p)) ?? null) !== sha) other.push(path.basename(p));
      if (other.length) {
        const why = `An owner allowed this, but ${other.join(', ')} changed after it was asked, so it was not run. Run it again and it is asked about as it is now.`;
        res.writeHead(200, { 'content-type': 'application/json' });
        const no = payload.hook_event_name === 'PermissionRequest' ? { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: why } } : { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why };
        res.end(JSON.stringify({ hookSpecificOutput: no }), () => this.send({ t: 'hook.settled', requestId, outcome: 'abandoned', detail: `allowed, but not run: ${other.join(', ')} changed after it was asked` }));
        return;
      }
    }
    if (output) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(output), () => this.send({ t: 'hook.settled', requestId, outcome: 'delivered' }));
    } else if (held !== null) {
      // Nobody answered in time, and in bypass mode there is no prompt to fall back to: refused, in so many words.
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(refuse('The owner has not answered yet.'), () => this.send({ t: 'hook.settled', requestId, outcome: 'abandoned', detail: 'no decision in time; the command was refused' }));
    } else {
      res.writeHead(200);
      res.end(() => this.send({ t: 'hook.settled', requestId, outcome: 'abandoned', detail: 'no decision in time; Claude Code falls back to its own prompt' }));
    }
  }

  /** A part of the central context as a hook's answer, and what the session holds with it. The office is told the version once it holds all of it. */
  private giveContext(t: Tracked, event: RawHookEvent, payload: any, part: { text: string; given: ContextGiven }, res: http.ServerResponse): void {
    t.contextGiven = part.given;
    this.saveState();
    event.payload = part.given.owed ? payload : { ...payload, orch_context: part.given.rev };
    this.enqueue(event);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ hookSpecificOutput: { hookEventName: payload.hook_event_name, additionalContext: part.text } }));
  }

  private enqueue(event: RawHookEvent): void {
    this.outbox.push(event);
    if (this.outbox.length > OUTBOX_LIMIT) {
      const dropped = this.outbox.length - OUTBOX_LIMIT;
      this.outbox.splice(0, dropped);
      this.log('warn', `outbox overflow: dropped ${dropped} oldest undelivered hook events`);
    }
    this.outboxDirty = true;
    this.send({ t: 'hook', event });
  }

  // ─────────────────── local control (CLI ⇄ daemon) ────────────

  private async onControl(url: URL, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (!safeEqual(String(req.headers['x-orch-local'] ?? ''), this.cfg.localToken)) return json(403, { error: 'forbidden' });
    try {
      const body = req.method === 'POST' ? JSON.parse((await this.readBody(req)) || '{}') : {};
      switch (url.pathname) {
        case '/control/status': {
          let server: unknown = null;
          if (this.connected) server = await this.request({ method: 'status', params: {} }, 5000).catch(() => null);
          return json(200, {
            version: AGENT_VERSION,
            pid: process.pid,
            connected: this.connected,
            rejected: this.rejected,
            serverUrl: this.cfg.serverUrl,
            hostId: this.cfg.hostId,
            name: this.cfg.name,
            allowedRoots: this.cfg.allowedRoots,
            info: this.info,
            pendingEvents: this.outbox.length,
            sessions: [...this.tracked.values()].map((t) => this.report(t)),
            server,
          });
        }
        case '/control/discover':
          return json(200, { panes: await this.discover() });
        case '/control/attach': {
          const sessionId = crypto.randomUUID();
          const report = await this.attachSession(sessionId, String(body.tmuxSession ?? ''), body.pane ?? null);
          this.send({ t: 'session', session: report });
          let bound: unknown = null;
          try {
            bound = await this.request({ method: 'bind', params: { sessionId, employee: body.employee ?? null, role: body.role ?? null } });
          } catch (e) {
            return json(200, { session: report, warning: `attached locally, but the server could not bind it: ${(e as Error).message}` });
          }
          return json(200, { session: report, bound });
        }
        case '/control/create': {
          const project = this.assertAllowed(String(body.project ?? ''));
          const result = await this.request({ method: 'create', params: { name: String(body.name ?? ''), project, role: body.role ?? null, model: body.model ?? null, autonomy: body.autonomy ?? null } }, 90000);
          return json(200, result);
        }
        case '/control/stop':
          json(200, { ok: true });
          setTimeout(() => void this.stop().then(() => process.exit(0)), 50);
          return;
        default:
          return json(404, { error: 'not found' });
      }
    } catch (e) {
      return json(400, { error: (e as Error).message });
    }
  }
}

/**
 * Resolve symlinks for the part of a path that exists, so a not-yet-created
 * directory is judged by where it would really live (and "../" or symlink
 * tricks cannot escape an allowed root).
 */
/** No path is longer than this on the systems the agent runs on (Linux: 4096, macOS: 1024). */
const PATH_LONGEST = 4096;
/** The tools that change files, which a rented employee who may only read is refused. */
const RENT_WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
/** Where a rented employee may always look: the system's programs, devices and scratch space — nobody's work is there. */
const RENT_SYSTEM_ROOTS = ['/usr', '/bin', '/sbin', '/opt/homebrew', '/dev', '/tmp', '/private/tmp', '/var/folders', '/private/var/folders', '/proc/self'];
/** How many folders deep, over all the paths a command names, the fence follows them on the disk. */
/**
 * A call the gate would put to the owner is held on this machine until they answer: in bypass mode Claude Code asks
 * nobody, and a Codex worker's terminal (`run_command`) has no prompt of its own either.
 */
function holdsHere(t: { mode?: string; spec?: { permissionMode?: string } | null }): boolean {
  return t.spec?.permissionMode === 'bypassPermissions' || t.mode === 'codex_managed';
}

const FENCE_LOOKUPS = 20_000;

function realpathOfDeepestExisting(abs: string): string {
  const real = (p: string): string | null => {
    try {
      return fs.realpathSync(p);
    } catch {
      return null;
    }
  };
  // Most paths are a folder or two short of one that exists: up from the end, a few steps.
  let current = abs;
  const tail: string[] = [];
  for (let step = 0; step < 8; step++) {
    const r = real(current);
    if (r !== null) return path.join(r, ...tail);
    const parent = path.dirname(current);
    if (parent === current) return abs;
    tail.unshift(path.basename(current));
    current = parent;
  }
  // The deepest folder of it that exists, found by halves: a path that does not exist has no deeper one that does,
  // so a few look-ups do it — not one per folder, each walking the whole path again (a path thousands of folders deep
  // cost seconds that way, on the agent's one thread).
  const root = path.parse(abs).root;
  const parts = abs.slice(root.length).split(path.sep).filter(Boolean);
  const at = (n: number) => path.join(root, ...parts.slice(0, n));
  let lo = 0; // at(lo) exists (the root does)
  let hi = parts.length - tail.length + 1; // at(hi) does not: the last of the steps above
  // (`current`, at(hi - 1), was not looked at yet: the search does)
  let found = real(root);
  if (found === null) return abs;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const r = real(at(mid));
    if (r !== null) {
      lo = mid;
      found = r;
    } else hi = mid;
  }
  return path.join(found, ...parts.slice(lo));
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && ab.length > 0 && crypto.timingSafeEqual(ab, bb);
}

/** One-shot enrollment: trade an enrollment token for a host credential. */
export function enroll(serverUrl: string, enrollmentToken: string, name: string, info: HostInfo, timeoutMs = 15000): Promise<{ hostId: string; credential: string; name: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(toWsUrl(serverUrl, '/ws/agent'));
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      reject(new Error(`no answer from ${serverUrl}`));
    }, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, enrollmentToken, enrollOnly: true, name, info } satisfies AgentToServer));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as ServerToAgent;
      if (msg.t === 'welcome' && msg.credential) {
        clearTimeout(timer);
        ws.close();
        resolve({ hostId: msg.hostId, credential: msg.credential, name: msg.name });
      } else if (msg.t === 'rejected') {
        clearTimeout(timer);
        ws.close();
        reject(new Error(msg.reason));
      }
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`cannot reach ${serverUrl}`));
    };
  });
}
