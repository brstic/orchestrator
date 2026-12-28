import type { AgentSession, Employee, HookPayload, Question, QuestionOption, RawHookEvent, Task } from '@orchffice/contracts';
import { containsKnownSecret, redactSecrets, standsStill, truncate, notAllSaid } from '@orchffice/contracts';
import { describeTool, interpretHook } from '@orchffice/integrations';
import type { Engine } from './engine.ts';
import { heldOutput } from './comms.ts';
import { asksHighRisk, nudgePrompt, ownerOnlyInScripts, ownerOnlyRisksOf } from './prompts.ts';
import { passableCall, passedBy } from './passed-scripts.ts';
import { alwaysAllows, riskPatternsFor, risksOf } from './always-allow.ts';
import { pulseStart, pulseStep, pulseThought, thoughtOf } from './pulse.ts';
import { nextHelpers, sameHelpers, type HelperState } from './helpers.ts';

/** What Claude Code says when a turn is refused for the model itself (its errors page), next to the error `model_not_found`. */
const MODEL_REFUSED = /issue with the selected model|is not a recognized model|does not support this model|model\b.{0,80}\bnot found|is not available with the .{0,40}\bplan|restricted by your organization/i;

interface SessionRuntime {
  /** A test run failed and none has passed since. */
  debugging: boolean;
  activeSubagents: number;
  /** Its subagents running, and what the Agent tool was asked to do (`helpers.ts`). */
  helpers?: HelperState;
  /** A PreToolUse the host's policy gate escalated; the PermissionRequest that follows refers to it. */
  highRisk: { tool: string; input: string; for: string | null } | null;
  /** Going in circles: how often each failure (the same tool, the same error) has come back during the task in hand. */
  failures?: { taskId: string | null; counts: Map<string, number> };
  /** Tools used since the turn began or the office last sent it on (a turn that used none did nothing). */
  tools?: number;
}

const NUDGE_LIMIT: Record<string, number> = { standard: 1, auto: 3, unrestricted: 3 };

/**
 * Receives raw Claude Code hook invocations forwarded by host agents and turns
 * them into normalized events, employee activity and — for blocking hooks —
 * decisions.
 *
 * Processing is idempotent: hosts deliver at least once, each raw hook has a
 * unique id, and a redelivered hook is acknowledged without being re-applied.
 */
/** How much of one field of a tool's input is kept for showing (characters). */
const SHOWN_MAX = 200_000;

/** Why a reach into the office's task files is refused, without asking anyone (docs/ATTACHMENTS.md). */
const TASK_FILES_REFUSED = "Not run: that folder is the office's own data, which no employee reads or copies from (nobody is asked about it). Tasks' files come to you instead — attached ones and the evidence colleagues left.";

/** The command of a tool call that may have made a commit, as git was given it; null for any other. Also Codex's workspace tools (docs/CODEX.md). */
function commitCommand(payload: HookPayload): string | null {
  const tool = String(payload.tool_name ?? '');
  if (/(^|_)workspace__commit$/.test(tool)) return `git commit -m '${String(payload.tool_input?.message ?? '').replace(/'/g, '')}'`;
  const command = tool === 'Bash' || /(^|_)workspace__run_command$/.test(tool) ? String(payload.tool_input?.command ?? '') : '';
  return /\bgit\b[^|;&\n]*\s(?:commit|cherry-pick|revert)\b/.test(command) ? command : null;
}

/** What another server's tool was given, a line for each field: whom a mail goes to and what it says, wherever the request is read (Telegram too). */
function givenTo(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const lines = Object.entries(input).filter(([, v]) => v !== null && v !== undefined && v !== '');
  return truncate(lines.map(([k, v]) => `${k}: ${truncate(typeof v === 'string' ? v : JSON.stringify(v), 600)}`).join('\n'), 3000);
}

export class HookReceiver {
  private eng: Engine;
  private rt = new Map<string, SessionRuntime>();

  constructor(eng: Engine) {
    this.eng = eng;
  }

  private get core() {
    return this.eng.core;
  }

  private runtime(sessionId: string): SessionRuntime {
    let r = this.rt.get(sessionId);
    if (!r) this.rt.set(sessionId, (r = { debugging: false, activeSubagents: 0, highRisk: null }));
    return r;
  }

  /** Non-blocking hook. Returns true when the host may drop it from its outbox. */
  onHook(hostId: string, raw: RawHookEvent): boolean {
    if (!this.core.store.markProcessed(`hook:${raw.id}`)) return true;
    try {
      this.process(hostId, raw);
    } catch (e) {
      this.core.log('error', `hook ${raw.payload?.hook_event_name}: ${(e as Error).stack}`);
    }
    return true;
  }

  /** Blocking hook: the host is holding Claude Code's hook open for our answer. */
  onHookRequest(hostId: string, requestId: string, raw: RawHookEvent): void {
    const respond = (output: Record<string, unknown> | null) => this.core.agents.respondHook(hostId, requestId, output);
    // Sent again by a machine that kept holding it through a restart of the office or a lost connection: the
    // question it belongs to is still here, and goes on waiting as if nothing had happened.
    if (this.eng.comms.rejoinHook(hostId, requestId, raw)) return;
    if (!this.core.store.markProcessed(`hook:${raw.id}`)) {
      // (A held call whose answer was lost on the way, with no request of its own: `OwnerLater`.)
      if (this.eng.ownerLater.sentAgain(hostId, requestId, raw)) return;
      return void respond(null);
    }
    let ctx: ReturnType<HookReceiver['process']>;
    try {
      ctx = this.process(hostId, raw);
    } catch (e) {
      this.core.log('error', `hook request ${raw.payload?.hook_event_name}: ${(e as Error).stack}`);
      return void respond(null);
    }
    if (!ctx) return void respond(null);
    const { session, employee, payload } = ctx;
    switch (payload.hook_event_name) {
      case 'PermissionRequest': {
        const tool = payload.tool_name ?? 'tool';
        const what = describeTool(tool, payload.tool_input, payload.cwd);
        const rt = this.runtime(session.id);
        const asked = !!rt.highRisk && rt.highRisk.tool === tool && rt.highRisk.input === JSON.stringify(payload.tool_input ?? null) ? rt.highRisk : null;
        const highRisk = payload.orch_policy === 'high_risk' || !!asked;
        // Spends money or credits, or contacts somebody outside: the owner's alone (no manager, client or "always").
        // (Another server's tool that sends or pays, by its name: Claude Code may ask about it by itself, unmarked.)
        const money = session.ownerOnlyHeld !== false ? [...(highRisk || tool !== 'Bash' ? ownerOnlyRisksOf(tool, payload.tool_input) : []), ...ownerOnlyInScripts(payload.orch_scripts)] : [];
        if (money.length) {
          rt.highRisk = null;
          return void this.askOwnerOnly(employee, session, tool, payload, money, { hostId, requestId, kind: 'permission', eventId: raw.id });
        }
        // Held by the machine only for that list (the high-risk one is off for this level), and it only reads: nobody is asked.
        if (asked?.for === 'pattern' && tool === 'Bash' && employee && session.ownerOnlyHeld && session.highRiskHeld === false && !asksHighRisk(this.core.settings, employee.autonomy)) {
          rt.highRisk = null;
          return void respond({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
        }
        // A client renting them may decide it too (docs/RENT.md, "The client approves") — not what names the office's own
        // files, nor a high-risk ask from a machine too old to say which of the two it is: those are the owner's.
        const client = highRisk && asked?.for !== 'pattern' ? null : this.eng.rent.approverOf(employee?.id);
        rt.highRisk = null;
        // A reach into where task files are kept: refused without asking anyone, and the files it was after given (as for
        // an employee who runs without permission checks, below).
        if (asked?.for === 'office_files' && employee && session.mode !== 'codex_managed') {
          const said = [tool === 'Bash' ? String(payload.tool_input?.command ?? '') : '', String(payload.tool_input?.description ?? '')].join('\n');
          if (this.eng.attachments.reachesTaskFiles(said)) {
            const refuse = (reason: string) => respond({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: reason } } });
            return void this.taskFilesInstead(employee, session, tool, payload, said).then((r) => refuse(String((r.hookSpecificOutput as { permissionDecisionReason: string }).permissionDecisionReason)), () => refuse(TASK_FILES_REFUSED));
          }
        }
        // A rented employee the owner let never wait for the office: what their switches allow is allowed at once — the
        // client is not kept waiting for an approval (rent.ts). What the machine escalated (the office's own files) is
        // still the owner's.
        if (!highRisk && employee && this.eng.rent.mayRunUnasked(employee.id, tool)) {
          this.core.audit('office', 'rent.allowed_unasked', employee.id, { employee: employee.name, tool, what: truncate(redactSecrets(what), 300) });
          return void respond({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
        }
        // A Project Manager approves its own requests (the owner, 2026-12-06: "it is almost the owner … its own too"): it
        // cannot answer while it waits on the request, so the office lets it through at once, on the record. Not what
        // names the office's own files, nor a high-risk ask from a machine too old to say which it is: those are the owner's.
        if (employee?.roleKey === 'pm' && (!highRisk || asked?.for === 'pattern')) {
          this.ownApproved(employee, session, tool, what);
          return void respond({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
        }
        const q = this.eng.comms.createQuestion({
          kind: 'permission',
          channel: 'permission_hook',
          employee,
          session,
          text: `${employee?.name ?? 'This session'} wants to run: ${what}`,
          context: this.permissionContext(payload),
          why: (highRisk ? 'This command matches a high-risk pattern, so it always needs your approval.' : `Claude Code's permission rules do not pre-approve this action for ${employee?.name ?? 'this session'} (${session.permissionMode ?? 'current'} mode).`) + (client ? ` ${client.name} can decide it on the Rent portal too: it came up in their work.` : ''),
          rentClientId: client?.id ?? null,
          options: [
            { label: 'Allow', description: 'Let this one action run' },
            { label: 'Deny', description: 'Refuse it; the agent is told and continues without it' },
          ],
          tool: this.toolShown(tool, payload.tool_input),
          quietEvent: true,
        });
        this.eng.comms.holdHook(q, { hostId, requestId, kind: 'permission', toolInput: payload.tool_input, eventId: raw.id });
        return;
      }
      case 'PreToolUse': {
        // The release gate: the machine held a command that would release work; let through only for somebody an owner
        // let release (docs/RELEASE-GATE.md). Decided at once — nobody is asked.
        if (payload.orch_policy === 'high_risk_held' && payload.orch_held_for === 'release') {
          // (Who may release may not by that also spend or contact people: the same command, or a script it starts, that does so too.)
          const also = [...ownerOnlyRisksOf(payload.tool_name ?? 'tool', payload.tool_input), ...ownerOnlyInScripts(payload.orch_scripts)];
          const d = this.eng.release.decide(employee, redactSecrets(describeTool(payload.tool_name ?? 'tool', payload.tool_input, payload.cwd)), String(payload.orch_release ?? 'it releases work'));
          if (d.allow && also.length) return void this.askOwnerOnly(employee, session, payload.tool_name ?? 'tool', payload, also, { hostId, requestId, kind: 'pretool', eventId: raw.id });
          return void respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d.allow ? 'allow' : 'deny', permissionDecisionReason: d.reason } });
        }
        if (payload.orch_policy === 'high_risk_held') {
          // An employee in bypass mode ran into the high-risk list: Claude Code would ask nobody, so the machine
          // holds the call and the owner decides here.
          const tool = payload.tool_name ?? 'tool';
          // Spends money or credits, or contacts somebody outside: the owner's alone, whatever else holds (prompts.ts).
          const money = payload.orch_held_for === 'pattern' ? [...ownerOnlyRisksOf(tool, payload.tool_input), ...ownerOnlyInScripts(payload.orch_scripts)] : [];
          if (money.length) return void this.askOwnerOnly(employee, session, tool, payload, money, { hostId, requestId, kind: 'pretool', eventId: raw.id });
          // …unless the owner has since said that Unrestricted employees are not to be held (Settings → Employees):
          // the session was started when they still were, and its machine goes on holding until it is started again.
          // That is the owner's standing answer, given at once and written down — nobody is asked. Only for the
          // high-risk list, and only when the machine says so: a command that names the office's own files is the
          // owner's to decide whatever the switch says (and a machine that does not say which it is, is asked about).
          // So also for a rented employee the owner let never wait for the office (rent.ts): their client is not kept waiting.
          if (payload.orch_held_for === 'pattern' && employee && this.eng.rent.mayRunUnasked(employee.id, tool)) {
            this.core.audit('office', 'rent.allowed_unasked', employee.id, { employee: employee.name, tool, what: truncate(redactSecrets(describeTool(tool, payload.tool_input, payload.cwd)), 300), held: true });
            return void respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Rented, and never waits for the office: the owner allowed what their switches allow.' } });
          }
          // (A Project Manager's own held high-risk command: its own approval, as above.)
          if (payload.orch_held_for === 'pattern' && employee?.roleKey === 'pm') {
            this.ownApproved(employee, session, tool, describeTool(tool, payload.tool_input, payload.cwd));
            return void respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'A project manager approves its own requests (the owner of the office decided so).' } });
          }
          if (payload.orch_held_for === 'pattern' && employee?.autonomy === 'unrestricted' && !asksHighRisk(this.core.settings, 'unrestricted')) {
            this.core.audit('office', 'highrisk.not_held', employee.id, { employee: employee.name, tool, what: truncate(redactSecrets(describeTool(tool, payload.tool_input, payload.cwd)), 300) });
            return void respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Unrestricted: the owner of the office does not want to be asked before high-risk commands.' } });
          }
          // A command that reaches into where task files are kept (the office's own data folder, so the owner's to decide)
          // is not put to the owner: what it is after is a task's files, and those come by themselves — copied to the
          // employee's machine and named in the refusal (docs/ATTACHMENTS.md). Nothing of the folder is let through.
          if (payload.orch_held_for === 'office_files' && employee && session.mode !== 'codex_managed') {
            const said = [tool === 'Bash' ? String(payload.tool_input?.command ?? '') : '', String(payload.tool_input?.description ?? ''), String(payload.tool_input?.file_path ?? payload.tool_input?.path ?? payload.tool_input?.pattern ?? '')].join('\n');
            if (this.eng.attachments.reachesTaskFiles(said)) return void this.taskFilesInstead(employee, session, tool, payload, said).then(respond, () => respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: TASK_FILES_REFUSED } }));
          }
          // Why it is high-risk (every pattern it matches). Only for the list itself: the office's own files and the release
          // gate are never "always" anybody's. An owner who always allowed all of these for this employee is not asked.
          const risks = payload.orch_held_for === 'pattern' && tool === 'Bash' && employee ? risksOf(String(payload.tool_input?.command ?? ''), riskPatternsFor(this.core.projects.get(employee.projectId))) : [];
          if (employee && alwaysAllows(employee, risks)) {
            const what = truncate(redactSecrets(describeTool(tool, payload.tool_input, payload.cwd)), 300);
            this.core.audit('office', 'highrisk.always_allowed', employee.id, { employee: employee.name, tool, what, risks: risks.map((r) => r.label) });
            this.core.event({ type: 'agent.permission_decided', source: 'server', summary: `Always allowed for ${employee.name} (${risks.map((r) => r.label).join(', ')}): ${what}`, employeeId: employee.id, sessionId: session.id, data: { decision: 'allow', always: true, risks: risks.map((r) => r.label) } });
            return void respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: `An owner always allows this for ${employee.name}: ${risks.map((r) => r.label).join(', ')}.` } });
          }
          // (A client renting them may decide a held high-risk command; what names the office's own files stays the owner's.)
          const heldClient = payload.orch_held_for === 'pattern' ? this.eng.rent.approverOf(employee?.id) : null;
          const q = this.eng.comms.createQuestion({
            kind: 'permission',
            channel: 'permission_hook',
            employee,
            session,
            ...(risks.length ? { risks } : {}),
            text: `${employee?.name ?? 'This session'} wants to run: ${describeTool(tool, payload.tool_input, payload.cwd)}`,
            context: this.permissionContext(payload),
            why: 'This command matches a high-risk pattern, so it always needs your approval — also for an employee who runs without permission checks.' + (heldClient ? ` ${heldClient.name} can decide it on the Rent portal too: it came up in their work.` : ''),
            rentClientId: heldClient?.id ?? null,
            options: [
              { label: 'Allow', description: 'Let this one action run' },
              { label: 'Deny', description: 'Refuse it; the agent is told and continues without it' },
            ],
            tool: this.toolShown(tool, payload.tool_input),
            quietEvent: true,
          });
          if (session.activity !== 'paused') this.eng.sessions.setActivity(session, 'needs_approval', describeTool(tool, payload.tool_input, payload.cwd));
          this.eng.comms.holdHook(q, { hostId, requestId, kind: 'pretool', toolInput: payload.tool_input, eventId: raw.id });
          return;
        }
        if (payload.tool_name !== 'AskUserQuestion') return void respond(null);
        const parts = this.askUserParts(payload.tool_input);
        if (!parts.length) return void respond(null);
        const q = this.eng.comms.createQuestion({
          kind: 'question',
          channel: 'ask_user_question_hook',
          employee,
          session,
          text: parts.length === 1 ? parts[0]!.question : `${employee?.name ?? 'This session'} has ${parts.length} questions`,
          context: parts.length > 1 ? parts.map((p) => `• ${p.question}`).join('\n') : '',
          why: 'Claude Code asked this through its AskUserQuestion tool and is waiting for the answer.',
          options: parts.length === 1 ? parts[0]!.options : [],
          parts,
        });
        this.eng.comms.holdHook(q, { hostId, requestId, kind: 'ask_user', toolInput: payload.tool_input, eventId: raw.id });
        return;
      }
      case 'Stop': {
        const output = session.mode === 'codex_managed' && payload.is_interrupt === true ? null : this.stopDecision(session, employee, payload, requestId);
        respond(output);
        if (!output) this.afterTurn(session, employee, payload);
        return;
      }
      default:
        return void respond(null);
    }
  }

  /**
   * Refuse a reach into the task files' folder without asking anyone, and give what it was after instead: the files of
   * the tasks it names, copied to the employee's machine, with their paths. When it names none: how to get them.
   */
  private async taskFilesInstead(employee: Employee, session: AgentSession, tool: string, payload: HookPayload, said: string): Promise<Record<string, unknown>> {
    const tasks = this.eng.attachments.tasksNamedIn(said, employee);
    const given: string[] = [];
    for (const task of tasks) {
      const files = await this.eng.attachments.deliver(task, employee, ['input', 'evidence']).catch(() => []);
      if (files.length) given.push(`Files of ${task.key} (${truncate(task.title, 80)}):\n${files.map((f) => `- ${f.path}${f.image ? ' (image)' : ''} — ${f.kind === 'evidence' ? `evidence from ${f.by}` : `attached by ${f.by}`}${f.caption ? `: ${f.caption}` : ''}`).join('\n')}`);
    }
    const what = truncate(redactSecrets(describeTool(tool, payload.tool_input, payload.cwd)), 300);
    this.core.audit('office', 'task_files.given_instead', employee.id, { employee: employee.name, tool, what, tasks: tasks.map((t) => t.key) });
    this.core.event({ type: 'agent.permission_decided', source: 'server', summary: given.length ? `${employee.name} reached into the office's task files; refused, and given the files of ${tasks.map((t) => t.key).join(', ')} instead` : `${employee.name} reached into the office's task files; refused (no task named)`, employeeId: employee.id, sessionId: session.id, data: { decision: 'deny', taskFiles: tasks.map((t) => t.key), quiet: true } });
    const reason = given.length ? `${TASK_FILES_REFUSED} What you are after is here — copied to this machine for you; open each with the Read tool (an image opened that way is shown to you):\n\n${given.join('\n\n')}` : `${TASK_FILES_REFUSED} Say which task and you get its files: get_task_files { task: "T-…" } — or, if you do not have that tool, the same command again with the task's key (T-…) in its description; the office then copies that task's files to this machine and tells you where, and still runs nothing there.`;
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
  }

  /** A Project Manager's own request, approved by itself (it is almost the owner): written down, and said in the feed. */
  private ownApproved(employee: Employee, session: AgentSession, tool: string, what: string): void {
    const shown = truncate(redactSecrets(what), 300);
    this.core.audit(`employee:${employee.name}`, 'approval.own', employee.id, { employee: employee.name, tool, what: shown });
    this.core.event({ type: 'agent.permission_decided', source: 'server', summary: `${employee.name} (project manager) approved its own request: ${shown}`, employeeId: employee.id, sessionId: session.id, data: { decision: 'allow', own: true } });
  }

  /**
   * A tool's input as the office keeps it for showing to whoever decides. Whoever allows a request allows the whole
   * input, so the whole input is kept — up to a size no command and hardly any file reaches. Beyond it the rest is
   * counted, and the request cannot be allowed from the office (`toolShown`, `CommunicationHub.answer`).
   */
  private trimInput(input: any): unknown {
    return this.toolShown('', input).input;
  }

  /**
   * A command that spends money or credits, or contacts somebody outside the office (prompts.ts `OWNER_ONLY_PATTERNS`):
   * put to the owner alone and held until they answer — no Project Manager, client, switch or "always allow" lets it through.
   */
  private askOwnerOnly(employee: Employee | null | undefined, session: AgentSession, tool: string, payload: HookPayload, risks: Array<{ pattern: string; label: string }>, hold: { hostId: string; requestId: string; kind: 'pretool' | 'permission'; eventId: string }): void {
    // Asked before and not decided in time: joined to that request, or — allowed since, exactly this call — let through once.
    const call = { tool, input: payload.tool_input, cwd: payload.cwd, hostId: hold.hostId, files: payload.orch_files };
    const before = this.eng.ownerLater.known(employee?.id, call, hold.eventId, (a) => this.core.agents.respondHook(hold.hostId, hold.requestId, heldOutput(hold.kind, a)), hold.requestId);
    if (before === true) return;
    const labels = [...new Set(risks.map((r) => r.label))];
    // Only a script it starts is why, and an owner passed exactly that script on: a Project Manager may decide it.
    // (Not a manager's own, and not a rented employee's.)
    const passable = employee && tool === 'Bash' && employee.roleKey !== 'pm' && !this.eng.rent.isRented(employee.id) && !ownerOnlyRisksOf(tool, payload.tool_input).length ? passableCall(String(payload.tool_input?.command ?? ''), payload.orch_scripts, payload.orch_files) : null;
    const pass = passedBy(employee, passable);
    // (Said in a script the command starts: the owner is shown where.)
    const places = (payload.orch_scripts ?? []).slice(0, 3).map((s) => `${s.path}, line ${s.line}:\n${truncate(redactSecrets(s.text), 300)}`);
    const q = this.eng.comms.createQuestion({
      kind: 'permission',
      channel: 'permission_hook',
      employee: employee ?? null,
      session,
      risks,
      ownerOnly: true,
      ...(passable ? { passable } : {}),
      ...(pass ? { passed: { by: pass.by, at: pass.at } } : {}),
      files: payload.orch_files,
      text: `${employee?.name ?? 'This session'} wants to run: ${describeTool(tool, payload.tool_input, payload.cwd)}`,
      context: [...(places.length ? [`In a script it starts:\n${places.join('\n')}`] : []), ...(tool.startsWith('mcp__') ? [notAllSaid(tool, payload.tool_input), givenTo(payload.tool_input)] : []), this.permissionContext(payload)].filter(Boolean).join('\n\n'),
      why: `${before ? `${before} ` : ''}It ${labels.join(', and ')}: anything that spends money or credits, or contacts somebody outside the office, waits for you first — whatever else is switched off.`,
      options: [
        { label: 'Allow', description: 'Let this one action run' },
        { label: 'Deny', description: 'Refuse it; the agent is told and continues without it' },
      ],
      tool: this.toolShown(tool, payload.tool_input),
      quietEvent: true,
    });
    if (employee) this.core.audit('office', 'owner_only.asked', employee.id, { employee: employee.name, tool, risks: labels, what: truncate(redactSecrets(describeTool(tool, payload.tool_input, payload.cwd)), 300) });
    if (session.activity !== 'paused') this.eng.sessions.setActivity(session, 'needs_approval', describeTool(tool, payload.tool_input, payload.cwd));
    this.eng.comms.holdHook(q, { hostId: hold.hostId, requestId: hold.requestId, kind: hold.kind, toolInput: payload.tool_input, cwd: payload.cwd, eventId: hold.eventId });
  }

  private toolShown(name: string, input: any): { name: string; input: unknown; notShown?: number } {
    if (!input || typeof input !== 'object') return { name, input: input ?? null };
    const out: Record<string, unknown> = {};
    let notShown = 0;
    for (const [k, v] of Object.entries(input)) {
      if (typeof v === 'string' && v.length > SHOWN_MAX) {
        out[k] = v.slice(0, SHOWN_MAX);
        notShown += v.length - SHOWN_MAX;
      } else out[k] = v;
    }
    return notShown ? { name, input: out, notShown } : { name, input: out };
  }

  private permissionContext(payload: HookPayload): string {
    const input = payload.tool_input ?? {};
    const lines: string[] = [];
    if (typeof input.command === 'string') lines.push(`Command:\n${truncate(input.command, 2000)}`);
    if (typeof input.description === 'string') lines.push(`Stated purpose: ${input.description}`);
    if (input.file_path) lines.push(`File: ${input.file_path}`);
    if (typeof input.old_string === 'string' || typeof input.new_string === 'string') lines.push(`Change:\n- ${truncate(String(input.old_string ?? ''), 600)}\n+ ${truncate(String(input.new_string ?? ''), 600)}`);
    if (typeof input.content === 'string') lines.push(`Content (${input.content.length} chars):\n${truncate(input.content, 800)}`);
    if (typeof input.url === 'string') lines.push(`URL: ${input.url}`);
    if (payload.cwd) lines.push(`Working directory: ${payload.cwd}`);
    return lines.join('\n\n');
  }

  private askUserParts(input: any): Array<{ question: string; header: string | null; options: QuestionOption[]; multiSelect: boolean }> {
    const questions = Array.isArray(input?.questions) ? input.questions : [];
    return questions
      .filter((q: any) => q && typeof q.question === 'string')
      .map((q: any) => ({
        question: q.question as string,
        header: typeof q.header === 'string' ? q.header : null,
        options: (Array.isArray(q.options) ? q.options : []).filter((o: any) => o && typeof o.label === 'string').map((o: any) => ({ label: o.label, description: typeof o.description === 'string' ? o.description : undefined })),
        multiSelect: q.multiSelect === true,
      }));
  }

  /** It stopped on its task again after every nudge: told to whoever can do something about it. */
  private stalled(task: Task, employee: Employee, nudges: number): void {
    const what = `${employee.name} stopped working on ${task.key} "${truncate(task.title, 100)}" without finishing, after being nudged on ${nudges === 1 ? 'once' : `${nudges} times`}.`;
    const manager = this.eng.tasks.managerForQuestion({ taskId: task.id, employeeId: employee.id, kind: 'question' });
    if (manager) {
      this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: manager.id, kind: 'system', taskId: task.id, body: `${what} Find out what stands in the way (get_task ${task.key}; ask ${employee.name}), then unblock it, give it to somebody else, or tell the boss.` });
      return;
    }
    this.eng.comms.notify({ kind: 'blocked', severity: 'warning', title: `${employee.name} stopped on ${task.key} without finishing`, body: what, employeeId: employee.id, taskId: task.id, projectId: task.projectId });
  }

  /**
   * Stop hook: Claude finished a turn. We may keep it going — to hand over
   * queued messages/tasks without touching the terminal, or to nudge an
   * autonomous employee who stopped with their task unfinished.
   */
  private stopDecision(session: AgentSession, employee: Employee | null, payload: HookPayload, requestId: string): Record<string, unknown> | null {
    if (!employee) return null;
    const rt = this.runtime(session.id);
    const didSomething = (rt.tools ?? 0) > 0;
    rt.tools = 0;
    const batch = this.eng.comms.takeForStopHook(employee.id, requestId);
    if (batch) return { decision: 'block', reason: batch };
    // stop_hook_active only says "a Stop hook already continued this chain". Runaway loops are
    // prevented by the per-task nudge budget below, which is finite at every autonomy level (and a goal's ceiling).
    if (this.core.gateway.isHumanControlled(session.id) || this.core.gateway.isPaused(session.id)) return null;
    // Cut off from the office's tools: it could not complete, ask or report whatever it is told. It is started again instead.
    if (this.eng.sessions.cutOff(session.id)) return null;
    // About to be started again for a change of its settings: the same.
    if (this.eng.sessions.restartDue(session.id)) return null;
    // Stopped because a colleague has not answered or finished yet: there is nothing to be nudged on with.
    if (session.waitingOn) return null;
    // Stopped to wait for a command of its own that runs in the background: Claude Code tells it when that ends.
    if (this.eng.background.busy(session.id)) return null;
    // (One it was told to go on without counts only while it is on that ticket: then it may have stopped to wait for it.)
    const inHand = this.eng.tasks.currentTask(employee.id)?.id ?? null;
    if (this.core.questions.find((q) => q.employeeId === employee.id && (q.status === 'open' || q.status === 'answered') && q.channel !== 'system' && (!q.goneOn || q.taskId === inHand))) return null;
    // A goal: sent on toward it until it holds (and not nudged about a task as well).
    const goal = this.eng.goals.onStop(employee, session, didSomething, String(payload.last_assistant_message ?? ''));
    if (goal) return { decision: 'block', reason: goal };
    const task = this.eng.tasks.currentTask(employee.id);
    if (!task || task.delivery.status !== 'confirmed') return null;
    const limit = NUDGE_LIMIT[employee.autonomy] ?? 0;
    if (task.nudges >= limit) {
      // The nudges spent and it stops again: somebody is told, once — the project manager whose work it is, or else the
      // owner (the foreman used to notice an idle employee; since it is gone nobody did, and the ticket stood "in progress").
      if (limit > 0 && !task.stalledReported) {
        task.stalledReported = true;
        this.core.put('task', task);
        this.stalled(task, employee, limit);
      }
      return null;
    }
    task.nudges++;
    this.core.put('task', task);
    this.core.event({ type: 'task.updated', source: 'server', summary: `Orchffice nudged ${employee.name} to continue ${task.key} (${task.nudges}/${limit})`, taskId: task.id, projectId: task.projectId, employeeId: employee.id, sessionId: session.id, data: { key: task.key, nudge: task.nudges, quiet: true } });
    return { decision: 'block', reason: nudgePrompt(task) };
  }

  /** What an employee is doing once a turn has genuinely ended. */
  private afterTurn(session: AgentSession, employee: Employee | null, payload: HookPayload): void {
    session.inTurn = false;
    session.pulse = null;
    this.core.put('session', session);
    if (employee && this.eng.sessions.cutOff(session.id)) void this.eng.sessions.reconnect(employee.id);
    else if (employee && this.eng.sessions.restartDue(session.id)) void this.eng.sessions.restartNow(employee.id);
    if (!employee) {
      this.eng.sessions.setActivity(session, 'idle', null);
      return;
    }
    const task: Task | undefined = this.eng.tasks.currentTask(employee.id);
    // Only questions this session itself is waiting on; Orchffice's own questions to the owner
    // (merge conflicts, priorities) do not make the employee "waiting".
    const openQuestion = this.core.questions.find((q) => q.employeeId === employee.id && standsStill(q) && q.channel !== 'system');
    if (session.activity === 'task_complete' || session.activity === 'blocked' || session.activity === 'paused') {
      // Keep the more specific state that a real report put there.
    } else if (openQuestion) {
      this.eng.sessions.setActivity(session, openQuestion.kind === 'permission' ? 'needs_approval' : 'waiting_answer', truncate(openQuestion.text, 120));
    } else if (session.waitingOn) {
      // The turn ended while what they asked a colleague for has not come: they are waiting for that colleague.
      this.eng.sessions.setActivity(session, 'waiting_input', this.eng.waits.detail(session.waitingOn));
    } else if (task && task.delivery.status === 'confirmed') {
      // Stopped mid-task without completing or asking through Orchffice: it is waiting on something.
      this.eng.sessions.setActivity(session, 'waiting_input', truncate(String(payload.last_assistant_message ?? '').replace(/\s+/g, ' '), 140) || `Stopped while working on ${task.key}`);
    } else {
      this.eng.sessions.setActivity(session, 'idle', null);
    }
    this.eng.comms.schedulePump(employee.id);
    this.eng.tasks.schedule();
  }

  private process(hostId: string, raw: RawHookEvent): { session: AgentSession; employee: Employee | null; payload: HookPayload } | null {
    const payload = raw.payload;
    if (!payload || typeof payload.hook_event_name !== 'string' || !raw.sessionId) return null;
    const session = this.core.sessions.get(raw.sessionId);
    if (!session || session.hostId !== hostId || (raw.launchId && raw.launchId !== session.launchId)) return null;
    const employee = this.core.employees.get(session.employeeId) ?? null;
    const task = employee ? this.eng.tasks.currentTask(employee.id) : undefined;
    const rt = this.runtime(session.id);
    const interp = interpretHook(payload, { employeeName: employee?.name ?? session.tmuxSession, debugging: rt.debugging, taskKind: task?.kind ?? null, activeSubagents: rt.activeSubagents });

    session.lastEventAt = raw.ts;
    if (payload.session_id) {
      if (session.mode === 'codex_managed') session.codexThreadId = payload.session_id;
      else session.claudeSessionId = payload.session_id;
    }
    if (payload.permission_mode) session.permissionMode = payload.permission_mode;
    if (!session.capabilities.hooks) session.capabilities = { ...session.capabilities, hooks: true, structuredApproval: true, structuredMessaging: true };
    if (session.status === 'starting') session.status = 'running';
    switch (payload.hook_event_name) {
      case 'UserPromptSubmit':
      case 'PreToolUse':
      case 'PostToolUse':
      case 'PostToolUseFailure':
      case 'PermissionRequest':
      case 'SubagentStart':
        session.inTurn = true;
        this.eng.sessions.noteTurn(session.id);
        if (session.employeeId) this.eng.goals.turnBegan(session.employeeId);
        break;
      case 'SessionStart':
      case 'SessionEnd':
        session.inTurn = false;
        this.eng.restSummary.over(session, payload.hook_event_name === 'SessionStart' && payload.source === 'compact');
        break;
      case 'Notification':
        // Claude Code only sends idle_prompt while it sits at an empty prompt.
        if (payload.notification_type === 'idle_prompt') {
          session.inTurn = false;
          session.pulse = null;
        }
        break;
    }
    // A Bash call in front of the session began or ended, or a turn did: which of its commands run in the background.
    this.eng.background.onHook(session, payload);

    // What began this turn: a message of the office's (its marker), or anything else. A client's turn is tagged below,
    // so that its end goes back to that client's conversation and stays out of the owner's (rent.ts).
    if (employee && payload.hook_event_name === 'UserPromptSubmit') {
      const began = interp.markers.find((m) => m.kind === 'MSG')?.id ?? null;
      this.eng.rent.turnStarted(employee.id, began, typeof payload.prompt === 'string' ? payload.prompt : '');
      this.eng.comms.turnBegan(employee.id, began, typeof payload.prompt === 'string' ? payload.prompt : '');
    }
    if (employee && payload.hook_event_name === 'UserPromptSubmit') this.eng.comms.showWaiting(employee.id);
    // (What they send off — a command in the background, a helper — may come back in a turn of its own: noted as this turn's.)
    if (employee && payload.hook_event_name === 'PreToolUse') this.eng.rent.toolStarted(employee.id, payload.tool_use_id);
    const rentClientId = employee ? this.eng.rent.clientOfTurn(employee.id) : null;
    // (A website's visitor too: their answer goes to their own conversation — docs/EMBED.md.)
    const rentVisitorId = rentClientId && employee ? this.eng.rent.visitorOfTurn(employee.id) : null;
    interp.events.forEach((ev, i) => {
      const forClient = {
        ...(rentClientId && (ev.type === 'agent.turn_finished' || ev.type === 'agent.prompt_submitted') ? { rentClientId, ...(rentVisitorId ? { rentVisitorId } : {}) } : {}),
        // (Whose the turn was, for whoever answers somebody outside the office with its end — Telegram.)
        ...(ev.type === 'agent.turn_finished' && employee ? { turnParty: this.eng.comms.turnPartyOf(employee.id) } : {}),
      };
      this.core.event({
        id: `${raw.id}:${i}`,
        ts: raw.ts,
        type: ev.type,
        source: 'hook',
        summary: ev.summary,
        hostId,
        sessionId: session.id,
        employeeId: employee?.id ?? null,
        taskId: task?.id ?? null,
        projectId: task?.projectId ?? employee?.projectId ?? null,
        correlationId: payload.tool_use_id ?? null,
        data: { ...ev.data, hook: payload.hook_event_name, ...(ev.quiet ? { quiet: true } : {}), ...forClient },
      });
    });

    if (payload.hook_event_name === 'PreToolUse') rt.highRisk = payload.orch_policy === 'high_risk' ? { tool: payload.tool_name ?? '', input: JSON.stringify(payload.tool_input ?? null), for: typeof payload.orch_ask_for === 'string' ? payload.orch_ask_for : null } : null;
    // What a turn did: any tool but the office's own bookkeeping (saying "still on it" is not a step).
    if (payload.hook_event_name === 'UserPromptSubmit') rt.tools = 0;
    if (payload.hook_event_name === 'PostToolUse' && !/^mcp__orchestrator__(report_progress|get_current_task|get_team|set_goal)$/.test(String(payload.tool_name ?? ''))) rt.tools = (rt.tools ?? 0) + 1;
    if (payload.hook_event_name === 'SubagentStart') rt.activeSubagents++;
    if (payload.hook_event_name === 'SubagentStop') rt.activeSubagents = Math.max(0, rt.activeSubagents - 1);
    if (interp.sessionStarted || interp.sessionEnded) rt.activeSubagents = 0;
    // Its helpers (subagents), drawn as small people beside it (docs/plans/BUILDERS.md).
    rt.helpers = nextHelpers(rt.helpers ?? { helpers: session.helpers ?? [], pending: [] }, payload as never, Date.now());
    if (!sameHelpers(session.helpers, rt.helpers.helpers)) session.helpers = rt.helpers.helpers;

    // The same failure again and again is not work: the employee is told at the third, the owner at the sixth.
    const failure = employee ? failureKey(payload) : null;
    if (employee && failure) {
      if (!rt.failures || rt.failures.taskId !== (task?.id ?? null)) rt.failures = { taskId: task?.id ?? null, counts: new Map() };
      const n = (rt.failures.counts.get(failure.key) ?? 0) + 1;
      rt.failures.counts.set(failure.key, n);
      if (rt.failures.counts.size > 60) rt.failures.counts.delete(rt.failures.counts.keys().next().value!);
      if (n === LOOP_NOTE_AT) {
        this.eng.comms.sendMessage({ from: { kind: 'system', id: null, name: 'Orchffice' }, kind: 'system', toEmployeeId: employee.id, taskId: task?.id ?? null, body: `The same thing has now failed ${n} times: ${failure.what}. Trying it again will fail again. Stop, read the error in full, and change the approach — or, if you cannot get past it, say so with report_blocker.` });
      } else if (n === LOOP_ALERT_AT) {
        this.core.event({ type: 'agent.tool_failed', source: 'server', summary: `${employee.name} keeps hitting the same failure (${n} times): ${failure.what}`, employeeId: employee.id, sessionId: session.id, taskId: task?.id ?? null, projectId: task?.projectId ?? employee.projectId ?? null, data: { looping: true, times: n, what: failure.what } });
        this.eng.comms.notify({ kind: 'blocked', severity: 'warning', title: `${employee.name} is going in circles`, body: `The same failure has come back ${n} times${task ? ` on ${task.key}` : ''}: ${failure.what}. They were told to change approach at the third. Look at their terminal, or tell them what to do.`, employeeId: employee.id, sessionId: session.id, taskId: task?.id ?? null, projectId: task?.projectId ?? employee.projectId ?? null });
      }
    }

    if (interp.testOutcome === 'failed') {
      rt.debugging = true;
      if (employee && !this.core.notifications.find((n) => !n.resolvedAt && n.kind === 'test_failure' && n.employeeId === employee.id && n.sessionId === session.id)) {
        this.eng.comms.notify({
          kind: 'test_failure',
          severity: 'warning',
          title: `${employee.name}'s tests failed`,
          body: truncate(String(payload.tool_input?.command ?? ''), 200),
          employeeId: employee.id,
          sessionId: session.id,
          taskId: task?.id ?? null,
          projectId: task?.projectId ?? null,
        });
      }
    } else if (interp.testOutcome === 'passed') {
      rt.debugging = false;
      this.eng.comms.resolveNotifications((n) => n.kind === 'test_failure' && n.sessionId === session.id);
    }

    if (interp.deployment) {
      const company = this.core.company;
      company.deployments++;
      if (!interp.deployment.ok) company.deploymentsFailed++;
      else if (interp.deployment.kind === 'release') company.releases++;
      this.core.saveCompany();
      this.eng.tasks.checkMilestones();
    }
    // Claude Code refused an action (a deny rule, or auto mode's own safety check): the owner should know what was tried.
    if (payload.hook_event_name === 'PermissionDenied' && employee) {
      const what = truncate(redactSecrets(typeof payload.tool_input?.command === 'string' ? payload.tool_input.command : `${payload.tool_name ?? 'a tool'} ${JSON.stringify(payload.tool_input ?? {})}`), 300);
      this.eng.comms.securityAlert({
        key: `denied:${session.id}:${what}`,
        title: `${employee.name} was refused an action`,
        body: `Claude Code did not allow: ${what}${payload.reason ? ` — ${truncate(String(payload.reason), 200)}` : ''}`,
        employeeId: employee.id,
        sessionId: session.id,
        projectId: task?.projectId ?? employee.projectId ?? null,
        data: { tool: payload.tool_name ?? null },
      });
      // Claude Code's own check (it gives its reason): nobody in the office decided this, so the owner is asked
      // whether to allow it once — the employee cannot get past it any other way, and should not.
      this.askAboutRefusal(session, employee, task ?? null, payload);
    }
    // Something shaped like a credential went through this session: it is redacted in the office's records, and the owner is told.
    const seen = [payload.prompt, payload.tool_input?.command, payload.last_assistant_message].filter((x): x is string => typeof x === 'string' && x.length > 0);
    // What a tool returned is looked at too (a file with keys in it that was read, a key a command printed).
    const returned = textOf(payload.tool_response).slice(0, 40_000);
    // Whatever it was, it is kept: a credential that only ever lived in a terminal's scrollback is lost with it.
    // (Not on a member's own computer: what a session reads there is that member's, and does not go into the office's vault.)
    const kept = employee && !this.eng.hosts.memberOfHost(session.hostId) ? [...seen, returned].flatMap((text) => (text ? this.eng.vault.noticed(text, { kind: 'employee', id: employee.id, name: employee.name }, [this.core.projects.get(task?.projectId ?? employee.projectId)?.name ?? '']) : [])) : [];
    if (employee && (seen.some(containsKnownSecret) || kept.length)) {
      this.eng.comms.securityAlert({
        key: `secret:${session.id}`,
        title: `Something that looks like a secret appeared in ${employee.name}'s session`,
        body: 'A value in a known credential format (an API key, a token or a private key) was seen in a prompt, a command or a reply. It is redacted in the office\'s records; if it is a real secret, consider rotating it.' + (kept.length ? ` It was put in the vault as ${kept.map((n) => `"${n}"`).join(', ')}.` : ''),
        employeeId: employee.id,
        sessionId: session.id,
        projectId: task?.projectId ?? employee.projectId ?? null,
      });
    }

    if (employee) for (const m of interp.markers) this.eng.comms.confirmMarker(employee.id, m.kind, m.id);

    // "X is blocked", said outside any task, stands in the owner's Inbox as something that needs them. When that
    // employee is given a new prompt, somebody has dealt with it — a task's own "blocked" ends with the task's
    // unblocking, but this one had nothing that ended it and stood there until it was dismissed by hand.
    if (employee && payload.hook_event_name === 'UserPromptSubmit') this.eng.comms.resolveNotifications((n) => n.kind === 'blocked' && !n.taskId && n.employeeId === employee.id);

    // Any hook after a permission prompt proves the prompt was dealt with (possibly in the terminal).
    if (payload.hook_event_name === 'PostToolUse' || payload.hook_event_name === 'PostToolUseFailure' || payload.hook_event_name === 'PermissionDenied') {
      this.eng.comms.confirmBySignal(session.id, { tool: payload.tool_name ?? null, orchestratorTool: interp.orchestratorTool, ran: payload.hook_event_name === 'PostToolUse' });
      if (Array.isArray(payload.orch_notes) && payload.orch_notes.length) this.eng.comms.notesShown(session.id, payload.orch_notes.map(String));
      this.eng.comms.resolveNotifications((n) => n.kind === 'permission' && n.sessionId === session.id && !n.questionId);
      // A prompt the office was asking about through the terminal: the session has moved past it.
      for (const q of this.core.questions.filter((x) => x.sessionId === session.id && x.status === 'open' && x.kind === 'permission' && x.channel === 'terminal')) this.eng.comms.supersede(q.id, 'The prompt was answered in the terminal.');
    }
    if (interp.sessionStarted) {
      this.eng.comms.confirmBySignal(session.id, { sessionStarted: true });
      for (const q of this.core.questions.filter((x) => x.sessionId === session.id && x.kind === 'trust_prompt' && x.status === 'open')) {
        this.eng.comms.supersede(q.id, 'The prompt was accepted in the terminal.');
      }
    }

    if (interp.said !== undefined) session.saying = interp.said;
    // The turn in hand, as it goes, for whoever waits on it (docs/LIVE.md): begun by its prompt, a step at each tool, the
    // newest thought with it; over when the turn has really ended (`afterTurn`: a Stop the office answers with more work
    // goes on). (A turn already under way when the office came up begins at its first step.)
    if (payload.hook_event_name === 'UserPromptSubmit') session.pulse = pulseStart(raw.ts);
    else if (interp.sessionEnded) session.pulse = null;
    else if (interp.step || interp.thought) {
      let pulse = session.pulse ?? pulseStart(raw.ts);
      const thought = interp.thought ? thoughtOf(interp.thought) : null;
      if (thought) pulse = pulseThought(pulse, thought, raw.ts);
      if (interp.step) pulse = pulseStep(pulse, interp.step, raw.ts, interp.stepTarget);
      session.pulse = pulse;
    }
    // The machine gave the model the central context with this hook: the session holds that version now.
    if (typeof payload.orch_context === 'string' && payload.orch_context) session.contextRev = payload.orch_context.slice(0, 16);
    if (interp.activity) {
      const wait = session.waitingOn;
      const toolHook = payload.hook_event_name === 'PreToolUse' || payload.hook_event_name === 'PostToolUse' || payload.hook_event_name === 'PostToolUseFailure';
      if (session.activity === 'paused' && this.core.gateway.isPaused(session.id)) {
        // A paused employee stays visibly paused until the owner resumes them.
      } else if (wait?.held && toolHook) {
        // A call is being held open for a colleague: hooks of tool calls that arrive meanwhile (they travel separately
        // from the call itself) do not change what is shown. The call sets the state again when it returns.
      } else if (wait && interp.activity.state === 'waiting_input' && !interp.activity.detail) {
        // At the prompt while a colleague has not answered or finished yet: waiting, and for whom.
        this.eng.sessions.setActivity(session, 'waiting_input', this.eng.waits.detail(wait));
      } else {
        this.eng.sessions.setActivity(session, interp.activity.state, interp.activity.detail);
      }
    }
    this.core.put('session', session);

    if (interp.sessionEnded) this.eng.comms.sessionEnded(session.id);
    if (interp.sessionStarted && employee) {
      this.eng.comms.schedulePump(employee.id, 600);
      this.eng.tasks.schedule();
    }
    if (payload.hook_event_name === 'Notification' && payload.notification_type === 'idle_prompt' && employee) {
      this.eng.comms.schedulePump(employee.id);
      this.eng.tasks.schedule();
    }
    // A file this session wrote: remembered on its task, so that in a shared folder its uncommitted work is told from a colleague's.
    if (payload.hook_event_name === 'PostToolUse' && task && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(String(payload.tool_name ?? ''))) {
      const file = payload.tool_input?.file_path ?? payload.tool_input?.notebook_path;
      if (typeof file === 'string' && file) this.eng.tasks.noteTouched(task, file);
    }
    // A commit this session made: recorded as its employee's, and remembered on its task (in place, colleagues commit on the same branch meanwhile).
    const commit = employee && payload.hook_event_name === 'PostToolUse' ? commitCommand(payload) : null;
    // (A ChatGPT employee's own folder is a private scratch one: they commit in the session's, through the workspace tools.)
    if (commit) void this.eng.tasks.noteCommit(task, session, commit, session.mode === 'codex_managed' ? session.cwd : (payload.cwd ?? session.cwd), raw.ts);
    // One of the office's own tools could not be reached from this session and Claude Code has given the connection
    // up ("not connected"): the session is started again when this turn ends. A single refused connection is not
    // that — the office is away for some seconds at every update, and a call made just then fails on its own.
    if (payload.hook_event_name === 'PostToolUseFailure' && /^mcp__orchestrator__/.test(String(payload.tool_name ?? '')) && /not connected/i.test(String(payload.error ?? ''))) this.eng.sessions.onOfficeUnreachable(session);
    // Claude refused the turn for the account's limit: its people go to another account, if the machine has one.
    if (session.mode !== 'codex_managed' && payload.hook_event_name === 'StopFailure') {
      // Everything the refusal says — first the words Claude Code showed ("You've hit your Fable limit · resets Nov 19,
      // 1pm (UTC)"): which limit it was (one model's, or the account's) and until when are read from them.
      const said = [payload.last_assistant_message, payload.error_details, payload.message].filter((x) => typeof x === 'string' && x).join(' — ');
      if (payload.error === 'rate_limit' || payload.error === 'billing_error' || /rate.?limit|usage.?limit|weekly.?limit|hit\s+your\b.*limit|billing/i.test(said)) this.eng.sessions.onLimitHit(session, said || String(payload.error ?? 'rate_limit'));
      // Refused for the model itself: one that does not exist for this account, or that this Claude Code is too old for.
      else if (payload.error === 'model_not_found' || MODEL_REFUSED.test(said)) this.eng.sessions.onModelRefused(session, said || 'model not found');
      // The connection, the service or the sign-in: gone on with after a while, or told (`bring-back.ts`).
      else if (employee) this.eng.bringBack.turnFailed(session, employee, String(payload.error ?? ''), said);
    } else if (employee && payload.hook_event_name === 'StopFailure') this.eng.bringBack.turnFailed(session, employee, '', String(payload.message ?? ''));
    else if (employee && payload.hook_event_name === 'Stop') this.eng.bringBack.turnDone(employee.id);
    // A Stop that arrived through the non-blocking path (host had no server link at the time).
    // (A turn that Claude refused ends there too: StopFailure comes instead of Stop — and nothing else will say it ended.)
    if (interp.turnFinished && (payload.hook_event_name === 'Stop' || payload.hook_event_name === 'StopFailure') && !this.isRequest(raw)) this.afterTurn(session, employee, payload);
    return { session, employee, payload };
  }

  /**
   * An action Claude Code refused by itself becomes a request to the owner: allow it once, or leave it refused.
   * Once per action while it is open; not for something the owner has just refused, and not without end for one
   * employee (somebody who is refused again and again has a different problem).
   */
  private askAboutRefusal(session: AgentSession, employee: Employee, task: Task | null, payload: HookPayload): void {
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
    if (!reason) return;
    const tool = String(payload.tool_name ?? 'tool');
    const same = (q: Question) => q.tool?.name === tool && JSON.stringify(q.tool?.input ?? null) === JSON.stringify(this.trimInput(payload.tool_input));
    const mine = this.core.questions.filter((q) => q.sessionId === session.id && q.kind === 'permission');
    // The owner's own "no" a moment ago (through the hook or at the terminal) is not asked about again.
    if (mine.some((q) => q.decision === 'deny' && same(q) && !!q.answeredAt && Date.now() - Date.parse(q.answeredAt) < 60_000)) return;
    const asked = mine.filter((q) => q.channel === 'auto_denied');
    const again = asked.find((q) => same(q) && (q.status === 'open' || q.status === 'delivered'));
    if (again) {
      // Allowed once already, and refused again: the owner's word did not get it past Claude Code's check.
      if (again.status === 'delivered' && again.decision === 'allow') {
        again.status = 'failed';
        again.deliveryDetail = 'Claude Code refused it again although you allowed it. Its own check cannot be overruled from the office: do it at the workstation yourself, or put this employee on Standard (where your approval is the decision).';
        this.core.put('question', again);
        this.eng.comms.notify({ kind: 'permission', severity: 'warning', title: `${employee.name} was refused again`, body: again.deliveryDetail, employeeId: employee.id, sessionId: session.id });
      }
      return;
    }
    if (asked.filter((q) => Date.now() - Date.parse(q.createdAt) < 60 * 60_000).length >= 8) return;
    const what = describeTool(tool, payload.tool_input, payload.cwd);
    this.eng.comms.createQuestion({
      kind: 'permission',
      channel: 'auto_denied',
      employee,
      session,
      text: `Claude Code refused ${employee.name}'s action: ${what}`,
      context: `${this.permissionContext(payload)}\n\nReason given: ${truncate(redactSecrets(reason), 400)}`,
      why: `${employee.name} runs on Auto: Claude Code's own safety check decides what is allowed, and it refused this. Nothing was run. You can allow exactly this call once; the employee is then told to run it again.`,
      options: [
        { label: 'Allow', description: 'Let exactly this call run, once', consequence: 'The employee is told to run it again; an identical call is let through once in the next ten minutes.' },
        { label: 'Deny', description: 'Leave it refused', consequence: 'The employee is told to find another way or to report a blocker.' },
      ],
      tool: this.toolShown(tool, payload.tool_input),
      quietEvent: true,
    });
  }

  private requestIds = new Set<string>();

  private isRequest(raw: RawHookEvent): boolean {
    return this.requestIds.has(raw.id);
  }

  /** Called by the hub before onHookRequest so `process` knows a decision path will follow. */
  markRequest(raw: RawHookEvent): void {
    this.requestIds.add(raw.id);
    if (this.requestIds.size > 2000) this.requestIds = new Set([...this.requestIds].slice(-500));
  }

  forgetSession(sessionId: string): void {
    this.rt.delete(sessionId);
  }
}

/** Every piece of text in what a tool returned, one per line (so that a file's lines are still lines). */
function textOf(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object' || depth > 5) return '';
  return (Array.isArray(value) ? value : Object.values(value as Record<string, unknown>)).map((v) => textOf(v, depth + 1)).filter(Boolean).join('\n');
}

/** After this many returns of one failure the employee is told; after this many, the owner. */
const LOOP_NOTE_AT = 3;
const LOOP_ALERT_AT = 6;

/**
 * What identifies a failure that keeps coming back: the tool, the command and the first line of the error, with
 * numbers taken out (a line number, a port, a duration differ from one try to the next; the failure is the same).
 * Null when the hook is not a failed tool call.
 */
export function failureKey(payload: { hook_event_name?: string; tool_name?: string; tool_input?: any; tool_response?: any; error?: unknown; is_interrupt?: unknown }): { key: string; what: string } | null {
  const ev = payload.hook_event_name;
  const r = payload.tool_response;
  const failed =
    (ev === 'PostToolUseFailure' && payload.is_interrupt !== true) ||
    (ev === 'PostToolUse' && !!r && typeof r === 'object' && ((typeof r.exitCode === 'number' && r.exitCode !== 0) || (typeof r.exit_code === 'number' && r.exit_code !== 0) || r.is_error === true || r.isError === true));
  if (!failed) return null;
  const tool = String(payload.tool_name ?? 'tool');
  // Calls into the office itself are answered in words ("Not complete: …"); repeating those is a conversation, not a loop.
  if (tool.startsWith('mcp__orchestrator')) return null;
  const firstLine = (text: string) => text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  const error = firstLine(typeof payload.error === 'string' ? payload.error : textOf(r && typeof r === 'object' ? (r.stderr ?? r.error ?? r) : r));
  const command = typeof payload.tool_input?.command === 'string' ? payload.tool_input.command : String(payload.tool_input?.file_path ?? '');
  const norm = (s: string) => s.toLowerCase().replace(/0x[0-9a-f]+|\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 140);
  const what = redactSecrets(`${tool === 'Bash' ? `\`${truncate(command.replace(/\s+/g, ' '), 80)}\`` : tool}${error ? ` — ${truncate(error, 140)}` : ''}`);
  return { key: `${tool}|${norm(command)}|${norm(error)}`, what };
}

