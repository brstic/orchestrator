import type { AgentSession, ChatLang, CollabRequest, Employee, Message, MessageKind, Notification, NotificationKind, PassedScript, Question, QuestionOption, Task } from '@orchffice/contracts';
import { chatLanguage, correlationMarker, gatherSecOf, matchRole, newId, nowIso, optionsIn, redactDeep, standsStill, truncate } from '@orchffice/contracts';
import { xpForAssist } from '@orchffice/game-systems';
import { EngineError } from './core.ts';
import type { Engine } from './engine.ts';
import { alsoWith, passedBy } from './passed-scripts.ts';
import { answerPrompt, messagePrompt } from './prompts.ts';
import { BOSS_ANSWERS, MANAGER_ANSWERS } from './tasks.ts';
import { hideSecrets } from './vault-detect.ts';

/** How much of a permission request a manager is shown in the message that asks them, in characters. */
const REQUEST_MAX = 16_000;
/** How much of what waits a manager is given at once (`waitingFor`): one request of the greatest length always fits. */
const WAITING_MAX = 40_000;

/**
 * Keys that select the affirmative option of Claude Code's workspace-trust
 * prompt, derived from the screen: find the highlighted option (❯) and the
 * "Yes…" option, move between them, confirm. Returns null if the screen does
 * not look like the prompt — we never press keys blind.
 */
export function trustPromptKeys(lines: string[]): string[] | null {
  return optionKeys(lines, (label) => /^Yes\b/.test(label));
}

/**
 * Claude Code's question when the conversation it continues was started on another account than the one logged in
 * now (2.1.3xx: "This session belongs to another account" — Exit Claude Code / Change login / Copy to <login> and
 * continue). The keys that move to "Copy to … and continue" and confirm it; null when the question is not on the screen
 * or its answers cannot be read — no key is pressed blind.
 */
export const OTHER_ACCOUNT = /This session belongs to another account/i;
export function accountCopyKeys(lines: string[]): string[] | null {
  const plain = plainScreen(lines);
  const start = plain.findIndex((l) => OTHER_ACCOUNT.test(l));
  if (start < 0) return null;
  const options: Array<{ selected: boolean; label: string }> = [];
  for (const line of plain.slice(start + 1)) {
    const m = /^[\s│┃|]*(❯|>|›)?\s*(?:\d+\.\s*)?((?:Exit Claude Code|Change login|Copy to .+ and continue)\b.*?)[\s│┃|]*$/.exec(line);
    if (m) options.push({ selected: !!m[1], label: m[2]!.trim() });
  }
  const from = options.findIndex((o) => o.selected);
  const to = options.findIndex((o) => /^Copy to .+ and continue$/i.test(o.label));
  if (options.length < 2 || from < 0 || to < 0) return null;
  const keys: string[] = [];
  for (let i = 0; i < Math.abs(to - from); i++) keys.push(to > from ? 'Down' : 'Up');
  keys.push('Enter');
  return keys;
}

/**
 * The question Claude Code asks right after "Copy to … and continue": "Copy this session to <login>?" — continuing
 * shares the conversation's history with that account (its organization's admins may read it) — with "Go Back"
 * chosen (seen on the server, 2026-12-09). The keys to "Continue"; null when it is not on the screen or unreadable.
 */
export const ACCOUNT_COPY_CONFIRM = /Copy this session to .+\?/i;
export function accountCopyConfirmKeys(lines: string[]): string[] | null {
  const plain = plainScreen(lines);
  const start = plain.findIndex((l) => ACCOUNT_COPY_CONFIRM.test(l));
  if (start < 0) return null;
  const options: Array<{ selected: boolean; label: string }> = [];
  for (const line of plain.slice(start + 1)) {
    const m = /^[\s│┃|]*(❯|>|›)?\s*(?:\d+\.\s*)?(Continue|Go Back)[\s│┃|]*$/.exec(line);
    if (m) options.push({ selected: !!m[1], label: m[2]! });
  }
  const from = options.findIndex((o) => o.selected);
  const to = options.findIndex((o) => o.label === 'Continue');
  if (options.length < 2 || from < 0 || to < 0) return null;
  const keys: string[] = [];
  for (let i = 0; i < Math.abs(to - from); i++) keys.push(to > from ? 'Down' : 'Up');
  keys.push('Enter');
  return keys;
}

/**
 * A screen's lines as plain text, for the patterns below: colour codes out, and no more of a line than a wide
 * terminal shows. (A machine's agent sends what it captured; a member's own computer could send lines of any length,
 * and three of these patterns take time with the square or the cube of a line of spaces.)
 */
export function plainScreen(lines: string[]): string[] {
  return (Array.isArray(lines) ? lines : []).slice(-500).map((l) => String(l ?? '').slice(0, 8000).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').slice(0, 600));
}

/**
 * The keys that move, in a numbered menu on screen ("❯ 1. Stop and wait for limit to reset", "  2. …"), from the
 * marked option to the one `wanted` picks, and confirm it. Null when the menu cannot be read — no key is pressed blind.
 */
export function menuKeys(lines: string[], wanted: (label: string) => boolean): string[] | null {
  const options: Array<{ selected: boolean; label: string }> = [];
  for (const line of plainScreen(lines)) {
    const m = /^[\s│┃|]*(❯|>|›)?\s*\d+\.\s+(.+?)[\s│┃|]*$/.exec(line);
    if (m) options.push({ selected: !!m[1], label: m[2]!.trim() });
  }
  const from = options.findIndex((o) => o.selected);
  const to = options.findIndex((o) => wanted(o.label));
  if (options.length < 2 || from < 0 || to < 0) return null;
  const keys: string[] = [];
  for (let i = 0; i < Math.abs(to - from); i++) keys.push(to > from ? 'Down' : 'Up');
  keys.push('Enter');
  return keys;
}

/** The keys that move from the highlighted option of a Yes/No list on screen to the one `wanted` picks, and confirm it. */
function optionKeys(lines: string[], wanted: (label: string) => boolean): string[] | null {
  const plain = plainScreen(lines);
  const options: Array<{ selected: boolean; label: string }> = [];
  for (const line of plain) {
    // (A dialog may be drawn in a box: its border stands before and after the option.)
    const m = /^[\s│┃|]*(❯|>|›)?\s*(?:\d+\.\s*)?((?:Yes|No)\b.*?)[\s│┃|]*$/.exec(line);
    if (!m) continue;
    options.push({ selected: !!m[1], label: m[2]!.trim() });
  }
  const from = options.findIndex((o) => o.selected);
  const to = options.findIndex((o) => wanted(o.label));
  if (options.length < 2 || from < 0 || to < 0) return null;
  const keys: string[] = [];
  for (let i = 0; i < Math.abs(to - from); i++) keys.push(to > from ? 'Down' : 'Up');
  keys.push('Enter');
  return keys;
}

/**
 * Claude Code's input box, as it stands in a terminal, and what is typed in it — or null when the screen shows
 * something else: a dialog with numbered answers (where Enter would choose one), a program that is not at a prompt.
 * The box is what lies between the last two horizontal rules, starting with the prompt sign; a terminal without
 * rules that ends in a line with the prompt sign counts too.
 *
 * Read when a prompt was typed into a session and never acknowledged: a session that was only just started takes
 * the pasted text when it is ready and loses the Enter that came with it — the text then stands in the box, unsent,
 * and the employee sits in front of it (seen on the live office, 2026-11-12: a review that waited 40 minutes).
 */
export function inputBox(lines: string[]): { text: string } | null {
  const plain = plainScreen(lines).map((l) => l.trimEnd());
  while (plain.length && !plain[plain.length - 1]!.trim()) plain.pop();
  if (!plain.length) return null;
  const tail = plain.slice(-40);
  // A list of numbered answers is a dialog: Enter there is an answer, not a submission.
  if (tail.filter((l) => /^\s*(?:❯|>|›)?\s*\d+\.\s+\S/.test(l)).length >= 2 && tail.some((l) => /^\s*(?:❯|>|›)\s*\d+\.\s/.test(l))) return null;
  const rule = (l: string) => /^\s*[─━═╌-]{20,}\s*$/.test(l);
  // (The line above the box carries the session's name: "────── Kira ─".)
  const above = (l: string) => rule(l) || /^\s*[─━═╌]{3,}\s.*[─━═╌]\s*$/.test(l);
  const sign = /^\s*(?:❯|>)(?:\s|$)/;
  let bottom = -1;
  for (let i = tail.length - 1; i >= 0; i--) if (rule(tail[i]!)) { bottom = i; break; } // prettier-ignore
  if (bottom > 0) {
    let top = -1;
    for (let i = bottom - 1; i >= 0; i--) if (above(tail[i]!)) { top = i; break; } // prettier-ignore
    const inside = tail.slice(top + 1, bottom);
    if (top >= 0 && inside.length && sign.test(inside[0]!)) return { text: inside.join('\n').replace(sign, '').trim() };
  }
  const last = tail[tail.length - 1]!;
  return sign.test(last) ? { text: last.replace(sign, '').trim() } : null;
}

/**
 * A screen with its colour codes, without what stands there in dim letters. Claude Code proposes a next prompt in the
 * empty input box that way; in plain text it reads like words somebody typed and did not send. The prompt sign stays,
 * dim or not. The first letter of a proposal may carry the cursor (drawn inverse) and not be dim itself: it goes with it.
 * tmux does not repeat a colour at the start of a line, so it is followed from the top.
 */
export function withoutDim(lines: string[]): string[] {
  let dim = false;
  let inverse = false;
  return lines.map((line) => {
    let out = '';
    let cursor = ''; // what the cursor stands on, until it is known whether dim letters follow
    for (const part of line.slice(0, 8000).split(/(\x1b\[[0-9;?]*[A-Za-z])/)) {
      const code = /^\x1b\[([0-9;]*)m$/.exec(part);
      if (code) {
        const n = (code[1] || '0').split(';').map(Number);
        for (let i = 0; i < n.length; i++) {
          if (n[i] === 38 || n[i] === 48) i += n[i + 1] === 2 ? 4 : 2; // a colour by number: its own numbers are not codes
          else if (n[i] === 0) dim = inverse = false;
          else if (n[i] === 2) dim = true;
          else if (n[i] === 22) dim = false;
          else if (n[i] === 7) inverse = true;
          else if (n[i] === 27) inverse = false;
        }
        continue;
      }
      if (!part || part.startsWith('\x1b[')) continue;
      if (dim) {
        cursor = '';
        out += part.replace(out.trim() ? /[^\s─━═╌]/g : /[^\s❯>─━═╌]/g, ' ');
      } else if (inverse && [...part].length === 1) cursor = part;
      else {
        out += cursor + part;
        cursor = '';
      }
    }
    return out + cursor;
  });
}

/**
 * One of Claude Code's own questions stands on the screen — a list of answers with one marked and "Enter to confirm"
 * under it — and no input box. Whatever is typed there is lost, and its Enter picks the marked answer, which is often
 * "No, exit" or "Exit Claude Code" (2026-12-09: a message waiting for a resumed session was typed into "This session
 * belongs to another account" and exited it, again at every start).
 */
export function dialogOnScreen(lines: string[]): boolean {
  if (inputBox(lines)) return false;
  const plain = plainScreen(lines).map((l) => l.trimEnd());
  while (plain.length && !plain[plain.length - 1]!.trim()) plain.pop();
  const tail = plain.slice(-16);
  return tail.some((l) => /Enter to confirm/i.test(l)) && tail.some((l) => /^[\s│┃|]*(?:❯|›)\s*\S/.test(l));
}

/** Does the box hold this prompt — its end, as the box shows the end of a long text — or a paste folded into a tag? */
export function boxHolds(box: { text: string }, prompt: string): boolean {
  if (/\[pasted\b/i.test(box.text)) return true;
  const bare = (t: string) => t.replace(/\s+/g, '');
  const end = bare(prompt).slice(-48);
  return end.length >= 12 && bare(box.text).includes(end);
}

/**
 * Claude Code's own permission dialog, as it stands in a terminal: what it asks about, and the keys for each answer.
 * Null when the screen shows none. It is there when the office could not hold the request — the wait for an answer
 * ran out, or the office was restarted meanwhile — and then the employee waits at it until somebody answers.
 *
 * "Allow" is the plain *Yes* — never "Yes, and don't ask again", which would widen what the session may do.
 */
export function permissionPrompt(lines: string[]): { what: string; allow: string[] | null; deny: string[] | null } | null {
  const plain = plainScreen(lines).map((l) => l.trimEnd());
  // The question is the last "Do you want to …?" on screen, with its numbered options right under it.
  let at = -1;
  for (let i = plain.length - 1; i >= 0; i--) {
    if (/^\s*│?\s*Do you want to\b.*\?\s*│?$/.test(plain[i]!)) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  const below = plain.slice(at + 1, at + 8);
  const isOption = (l: string) => /^\s*│?\s*(❯|>|›)?\s*\d+\.\s*(Yes|No)\b/.test(l);
  if (!below.some((l) => /^\s*│?\s*(❯|>|›)\s*\d+\.\s*(Yes|No)\b/.test(l))) return null;
  // A dialog that is being shown is the bottom of the screen: after its options come only its own last lines
  // (the key hints, a border). Anything more means the session is past it and this is old text further up.
  const lastOption = at + 1 + below.map(isOption).lastIndexOf(true);
  if (plain.slice(lastOption + 1).filter((l) => l.trim()).length > 3) return null;
  const options = below.map((l) => l.replace(/^\s*│\s?/, '').replace(/\s*│$/, ''));
  const allow = optionKeys(options, (label) => /^Yes$/.test(label)) ?? optionKeys(options, (label) => /^Yes\b/.test(label) && !/don.t ask|always|all /i.test(label));
  const deny = optionKeys(options, (label) => /^No\b/.test(label));
  // What it is about: the boxed lines of the dialog above the question (the command or file, and why it is asked),
  // up to the rule that opens the dialog.
  let top = at;
  while (top > 0 && at - top < 40 && !/^\s*[─━]{20,}/.test(plain[top - 1]!)) top--;
  const above = plain.slice(top, at);
  const boxed = above.filter((l) => /^\s*│/.test(l)).map((l) => l.replace(/^\s*│\s?/, '').replace(/\s*│$/, '').trim());
  const what = (boxed.length ? boxed : above.filter((l) => l.trim()).slice(-3).map((l) => l.trim())).filter((l) => l && !/^\[settings\]$/.test(l)).join('\n');
  return { what: what.slice(0, 1500), allow, deny };
}

/** How a message is marked that reached its reader as the result of the tool call that was waiting for it. */
const RETURNED = 'Returned as the result of the tool call that was waiting for it';

/** Something waiting to be typed (or hook-fed) into an employee's real session. */
export interface Delivery {
  id: string;
  employeeId: string;
  marker: 'TASK' | 'MSG' | 'ANSWER' | 'MEETING' | 'REVIEW' | 'REPORT' | 'RETRO';
  /** Id embedded in the correlation marker; a UserPromptSubmit hook carrying it confirms delivery. */
  markerId: string;
  ref: { kind: 'task' | 'message' | 'question' | 'meeting' | 'report' | 'retro'; id: string };
  text: string;
  createdAt: number;
  attempts: number;
  sentAt: number | null;
  via: 'terminal_paste' | 'stop_hook' | 'tool_hook' | 'sdk' | 'codex' | null;
  /** Stop-hook request this delivery rode on, until the host settles it. */
  stopRequestId: string | null;
  /** Start the employee's session for this if they have none (a routine that is due), as talking to them does. */
  wake?: boolean;
  /** How many times it was sent again after Claude Code did not acknowledge it (see `recover`). */
  recovered?: number;
  /** Not typed to an idle session before this (ms): a colleague's message that is gathered with the next ones (`ProjectPolicy.gatherSec`). It still goes at once with whatever else is handed to the session. */
  holdUntil?: number;
  /** Asks nothing of them (`Message.fyi`): shown in a turn they have anyway, never a turn of its own before `holdUntil`. */
  fyi?: boolean;
  /** What other colleagues' words were typed in the same prompt: sent, confirmed and lost together with this one. */
  riders?: Delivery[];
}

/** Colleagues' words typed as one prompt come to no more than this many characters. */
const TOGETHER_CHARS = 24_000;
const BETWEEN = '\n\n---\n\n';
/** All that is typed for a delivery, its riders' words included. */
const typedText = (d: Delivery): string => [d, ...(d.riders ?? [])].map((x) => x.text).join(BETWEEN);
/** A delivery that goes back to the queue, and what rode with it: each waits for itself again. */
function apart(d: Delivery): Delivery[] {
  const riders = d.riders ?? [];
  delete d.riders;
  return [d, ...riders];
}

/** A word that asks nothing is typed by itself only to someone awake who has had no turn for this long. */
const FYI_ALONE_MS = 12 * 60 * 60_000;

/**
 * What to type next into an idle session, from what waits for it: the first that is not being gathered — or, when
 * everything is, nothing yet and how long until the first of them is due.
 */
export function nextToType(list: Pick<Delivery, 'holdUntil'>[], now: number): { index: number } | { waitMs: number } | null {
  if (!list.length) return null;
  const index = list.findIndex((d) => !d.holdUntil || d.holdUntil <= now);
  if (index >= 0) return { index };
  return { waitMs: Math.min(...list.map((d) => d.holdUntil!)) - now };
}

/** What an employee brings to "the boss" — and so goes to the people who work with it (`peopleOf`). */
const TO_ITS_PEOPLE = new Set<NotificationKind>(['mention', 'question', 'permission', 'review', 'blocked', 'test_failure', 'info', 'message']);
/** Said with a person's words shown in the middle of a turn: the turn's own reply comes only when it is over. */
const ANSWER_NOW = '\n\n(Your reply at the end of this turn may be a long while away: answer them now, in a line with message_person, then go on.)';
/** Said before a person's words when the employee was stopped for them. */
const STOPPED_FOR = (who: string) => `(You were stopped in the middle of your work because ${who} wrote to you and it had waited a minute. Nothing is lost. Answer them first, then go on with what you were doing.)`;
/** How long "the person who last talked to it" counts. */
const PEOPLE_OF_DAYS = 7;

/** An answer to a held call, in the shape its hook reads. */
export function heldOutput(kind: 'permission' | 'pretool', a: { allow: boolean; reason: string }): Record<string, unknown> {
  return kind === 'pretool'
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: a.allow ? 'allow' : 'deny', permissionDecisionReason: a.reason } }
    : { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: a.allow ? { behavior: 'allow' } : { behavior: 'deny', message: a.reason } } };
}

interface HookPending {
  hostId: string;
  requestId: string;
  /** `pretool`: a high-risk call held before it runs (bypass mode), answered in the shape of a PreToolUse hook. */
  kind: 'permission' | 'ask_user' | 'pretool';
  toolInput: any;
  /** The folder the call was made in. */
  cwd?: string;
  /** The hook event's own id: the same when the machine sends the held request again. */
  eventId?: string;
}

/**
 * Questions, approvals, messages, collaboration requests, notifications and
 * the delivery queue that carries Orchffice's words into real sessions.
 *
 * Nothing here reports success early: a delivery is `sent` when it was handed
 * to the runtime and `confirmed` only when the runtime acknowledged it.
 */
/**
 * The answer is this choice: its label, or its label and then why ("Run it once. I read the script: …" — a manager
 * says why it decided). Another choice that only starts with the same words is not it.
 */
export function chose(label: string, answer: string | null | undefined): boolean {
  const a = (answer ?? '').trim();
  if (!label || !a.toLowerCase().startsWith(label.toLowerCase())) return false;
  return a.length === label.length || /^[\s.,;:!—–-]/.test(a.slice(label.length));
}

/** Which of the choices the answer is: the longest label it is ("Run it once with delete" is not "Run it once"). */
export function choiceOf<T extends { label: string }>(options: T[], answer: string | null | undefined): T | undefined {
  return options.filter((o) => chose(o.label, answer)).sort((a, b) => b.label.length - a.label.length)[0];
}

/** Handed to a machine for after the next tool call this lately, it is looked after again after a restart (`restore`). */
export const NOTES_RESTORE_MS = 2 * 3600_000;

/** A Codex worker the office lost sight of in a turn is written to after this long without a word (see `silentFor`). */
const CODEX_SILENT_MS = 5 * 60_000;

export class Comms {
  private eng: Engine;
  private queue = new Map<string, Delivery[]>();
  private inflight = new Map<string, Delivery>();
  /** What a person said in the middle of a turn, handed to the session's machine to be shown after the next tool call (`session.notes`). */
  private notes = new Map<string, { sessionId: string; hostId: string; list: Delivery[] }>();
  /** Machines whose agent is too old to take notes in the middle of a turn: what is said there waits for the end of the turn, as before. */
  private noNotes = new Set<string>();
  /** Deliveries Claude Code has acknowledged. One of these is done with, whatever is heard about it afterwards. */
  private taken = new WeakSet<Delivery>();
  private pumpTimers = new Map<string, { timer: NodeJS.Timeout; due: number }>();
  private hookPending = new Map<string, HookPending>();
  /** Questions whose hook a machine may still be holding although the link to it is gone (see `rejoinHook`). */
  private awaitingRejoin = new Set<string>();
  /** Of those, the ones answered meanwhile: the answer goes out when the machine is back. */
  private unsentAnswers = new Set<string>();
  private rejoinTimers = new Map<string, NodeJS.Timeout>();
  private requestToQuestion = new Map<string, string>();
  private waiters = new Map<string, Set<(q: Question) => void>>();
  /** The tool calls of each session that are being answered now. */
  private heldCalls = new Map<string, Set<AbortController>>();

  /**
   * A tool call of this session is being answered: `call` is cut off when the session ends. A machine that lost its power
   * closes no connection, so the call seemed to go on, and the answer to its question was handed to nobody.
   * Returns what says that the call is over.
   */
  holdCall(sessionId: string, call: AbortController): () => void {
    const set = this.heldCalls.get(sessionId) ?? new Set();
    this.heldCalls.set(sessionId, set.add(call));
    return () => {
      set.delete(call);
      if (!set.size && this.heldCalls.get(sessionId) === set) this.heldCalls.delete(sessionId);
    };
  }
  private stopBatches = new Map<string, Delivery[]>();
  /** Per employee: when the office last tried to start their session for something waiting, and what went wrong if it did. */
  private wakes = new Map<string, { at: number; problem: string | null; running: boolean }>();

  constructor(eng: Engine) {
    this.eng = eng;
  }

  private get core() {
    return this.eng.core;
  }

  /** Rebuild the in-memory queue after a restart from persisted delivery states. */
  restore(): void {
    for (const m of this.core.messages.filter((x) => x.delivery.status === 'queued')) this.enqueueMessage(m, false);
    // Handed to the machine to be shown after the next tool call (`noteMidTurn`): kept as such again, so that it is
    // confirmed when the machine shows it, or given again the usual way when the turn ends without it — before, it was
    // known only in memory, and after a restart (every Put live) it stayed "sent" for ever (seen live, 2026-12-18).
    // (Only lately handed over: an old one stuck before this was fixed is not brought up again — seen live at its first
    // release, 2026-12-18: four messages of the day before, long answered, given again.)
    const lately = (m: Message) => Date.now() - Date.parse(m.delivery.ts ?? m.createdAt) < NOTES_RESTORE_MS;
    for (const m of this.core.messages.filter((x) => x.delivery.status === 'sent' && x.delivery.via === 'tool_hook' && !!x.toEmployeeId && lately(x))) {
      const d = { ...this.deliveryOf(m), attempts: 1, sentAt: Date.now(), via: 'tool_hook' as const };
      const session = this.core.runningSessionOf(m.toEmployeeId!);
      if (!session) {
        this.enqueue({ ...d, attempts: 0, sentAt: null, via: null }, false);
        continue;
      }
      const notes = this.notes.get(m.toEmployeeId!) ?? { sessionId: session.id, hostId: session.hostId, list: [] };
      notes.list.push(d);
      this.notes.set(m.toEmployeeId!, notes);
    }
    // A turn that ends with notes not shown — also one stopped with Escape, which Claude Code ends without a Stop hook —
    // gives them back at once (`pump` takes them back), not only when something else comes for that employee.
    this.core.bus.on('entity', (kind: string, op: string, data: unknown) => {
      if (kind !== 'session' || op !== 'upsert') return;
      const s = data as { employeeId?: string; id: string; inTurn?: boolean; status?: string };
      const held = s.employeeId ? this.notes.get(s.employeeId) : undefined;
      if (held && held.sessionId === s.id && (s.inTurn === false || s.status !== 'running')) this.schedulePump(s.employeeId!, 500);
    });
    for (const q of this.core.questions.filter((x) => x.status === 'answered' && x.channel === 'mcp_tool' && !!x.employeeId)) this.enqueueAnswer(q, false);
    // A question held on a hook: the machine keeps holding it through a restart of the office (for a minute and a
    // half) and sends it again when it is back — see `rejoinHook`. Until then it stays as it is. One that does not
    // come back is given up (`giveUpHeld`): Claude Code then shows its own prompt in the terminal, which is noticed
    // on the session's screen and asked anew (SessionRegistry.onScreen).
    for (const q of this.core.questions.filter((x) => standsStill(x) && (x.channel === 'permission_hook' || x.channel === 'ask_user_question_hook'))) {
      if (q.hookEventId) this.awaitingRejoin.add(q.id);
      else this.supersede(q.id, 'Orchffice restarted while this request was pending; Claude Code falls back to its own prompt in the terminal.');
    }
    // Answered, and the office was restarted before it knew the answer had arrived: if the machine still holds the
    // hook it sends it again and gets the answer (again); if not, the question is closed when the wait for it ends.
    for (const q of this.core.questions.filter((x) => x.status === 'answered' && (x.channel === 'permission_hook' || x.channel === 'ask_user_question_hook'))) {
      if (!q.hookEventId) {
        this.setStatus(q, 'failed', 'The office was restarted before this answer was known to have arrived.');
        continue;
      }
      this.awaitingRejoin.add(q.id);
      this.unsentAnswers.add(q.id);
    }
    if (this.awaitingRejoin.size) this.rejoinTimer('*', this.core.timings.hookRejoinMs ?? 120_000);
    // Questions that were asked with their choices written into the text, before the office read them out of it.
    for (const q of this.core.questions.filter((x) => x.status === 'open' && x.channel === 'mcp_tool' && x.kind !== 'permission' && !x.options.length && !x.parts.length)) {
      const found = optionsIn(q.text);
      if (!found.length) continue;
      q.options = found;
      this.core.put('question', q);
    }
    // (The same employee, the same task, the same words.)
    // The same question asked twice by the same employee (before the office knew to recognise it): one stays.
    const kept = new Set<string>();
    for (const q of this.core.questions.filter((x) => x.status === 'open' && x.channel === 'mcp_tool' && !!x.employeeId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
      const key = `${q.employeeId}|${q.taskId ?? ''}|${q.text.trim().replace(/\s+/g, ' ')}`;
      if (kept.has(key)) this.supersede(q.id, 'The same question was asked again; the later one is the one that waits for the answer.');
      else kept.add(key);
    }
  }

  // ───────────────────────── notifications ─────────────────────────

  /**
   * An employee gave the boss a file in their conversation: one line in the Inbox for the files given one after another
   * until the boss looked, not one each (2026-11-27: 89 "gave you a file" lines in a week from one employee, a picture
   * at a time). The files themselves are in the conversation.
   */
  noteGivenFile(employee: Employee, name: string, caption: string | null): Notification {
    const line = `${name}${caption ? ` — ${caption}` : ''}`;
    const since = Date.now() - 3 * 3600_000;
    const open = this.core.notifications.find((n) => n.kind === 'info' && n.employeeId === employee.id && !n.readAt && !n.resolvedAt && /^.+ gave you (a file|\d+ files)$/.test(n.title) && Date.parse(n.createdAt) > since);
    if (!open) return this.notify({ kind: 'info', severity: 'info', title: `${employee.name} gave you a file`, body: line, employeeId: employee.id });
    const lines = [...open.body.split('\n').filter(Boolean), line];
    return this.core.put('notification', { ...open, title: `${employee.name} gave you ${lines.length} files`, body: lines.slice(-12).join('\n'), createdAt: nowIso() });
  }

  /**
   * The people an employee works with, to whom what it brings to "the boss" goes: the member whose computer it is on,
   * the member who looks after it (a shared employee), and the person who last talked to it (in the last
   * `PEOPLE_OF_DAYS` days). Empty: nobody in particular — every owner, as before. Only people the office knows now.
   */
  peopleOf(employeeId: string): string[] {
    const e = this.core.employees.get(employeeId);
    if (!e) return [];
    const known = new Set(this.people().map((p) => p.id));
    const out = new Set<string>();
    const add = (id: string | null | undefined) => {
      if (id && known.has(id)) out.add(id);
    };
    add(this.eng.hosts.memberOfHost(e.hostId));
    add(e.keptBy?.id);
    add(this.lastPersonOf(employeeId));
    return [...out];
  }

  /** The person who last wrote to this employee (in the last `PEOPLE_OF_DAYS` days), by id; null: nobody. */
  lastPersonOf(employeeId: string): string | null {
    const since = Date.now() - PEOPLE_OF_DAYS * 86_400_000;
    let last: Message | undefined;
    for (const m of this.core.messages.filter((x) => x.toEmployeeId === employeeId && !!x.personId && Date.parse(x.createdAt) >= since)) {
      if (!last || m.createdAt > last.createdAt) last = m;
    }
    return last?.personId ?? null;
  }

  /**
   * What the office knows about the person who wrote this (the central context's "person" layer), to go with it: an
   * employee who never talked to them before knows what the others learned (how they work, what they want).
   */
  private aboutWriter(msg: Message): string {
    if (!msg.personId || msg.channel === 'rent' || msg.kind === 'system') return '';
    const person = this.people().find((p) => p.id === msg.personId);
    if (!person) return '';
    const facts = this.eng.context.personFacts(person.id).filter((f) => f.always).slice(-12);
    const lines = facts.map((f) => `- **${f.title}** — ${f.text}`);
    // A person who hears nothing for half an hour thinks they were not heard (2026-12-18: an owner's "show me" and
    // "give me the login" were answered only when a long turn ended, and the owner complained the employee did not listen).
    const name = person.id === 'owner' ? 'boss' : person.name;
    return `\n\n${lines.length ? `What the office knows about ${person.name} (the central context):\n${lines.join('\n')}\n` : ''}(If doing what ${person.name} asks takes more than a few minutes, or you are in the middle of something else, first tell them in one line — message_person to "${name}" — that you saw it, what you will do and about when; then do it. Learn something lasting about how ${person.name} works or what they want — a preference, a correction, how they like answers? Keep it for everybody with propose_context, layer "person": the next colleague they talk to will know it.)`;
  }

  notify(n: {
    kind: NotificationKind;
    severity: Notification['severity'];
    title: string;
    body?: string;
    employeeId?: string | null;
    sessionId?: string | null;
    taskId?: string | null;
    projectId?: string | null;
    questionId?: string | null;
    hostId?: string | null;
    for?: string[];
    notRun?: boolean;
  }): Notification {
    // What an employee brings to "the boss" goes to the people who work with it, not to every owner (the owner's word of
    // 2026-12-18: "I get requests for Lazar's work, that should not be"). The office's own news stays everyone's.
    const forThem = !n.for?.length && n.employeeId && TO_ITS_PEOPLE.has(n.kind) ? this.peopleOf(n.employeeId) : [];
    if (forThem.length) n = { ...n, for: forThem };
    const note: Notification = {
      id: newId(),
      kind: n.kind,
      severity: n.severity,
      title: n.title,
      body: n.body ?? '',
      employeeId: n.employeeId ?? null,
      sessionId: n.sessionId ?? null,
      taskId: n.taskId ?? null,
      projectId: n.projectId ?? null,
      questionId: n.questionId ?? null,
      hostId: n.hostId ?? null,
      createdAt: nowIso(),
      readAt: null,
      resolvedAt: null,
      ...(n.for?.length ? { for: n.for } : {}),
      ...(n.notRun ? { notRun: true } : {}),
    };
    return this.core.put('notification', note);
  }

  private lastAlert = new Map<string, number>();

  /**
   * A security issue for the owner's queue: an event on the record and a notification.
   * `key` identifies the kind of incident, so a repeating one is reported once per ten minutes.
   */
  securityAlert(a: { key: string; title: string; body: string; severity?: Notification['severity']; employeeId?: string | null; sessionId?: string | null; hostId?: string | null; projectId?: string | null; data?: Record<string, unknown> }): boolean {
    const last = this.lastAlert.get(a.key) ?? 0;
    if (Date.now() - last < 10 * 60_000) return false;
    if (this.lastAlert.size > 500) this.lastAlert.clear();
    this.lastAlert.set(a.key, Date.now());
    this.core.event({ type: 'security.alert', source: 'server', summary: a.title, employeeId: a.employeeId ?? null, sessionId: a.sessionId ?? null, hostId: a.hostId ?? null, projectId: a.projectId ?? null, data: { detail: a.body, ...(a.data ?? {}) } });
    this.notify({ kind: 'security', severity: a.severity ?? 'warning', title: a.title, body: a.body, employeeId: a.employeeId ?? null, sessionId: a.sessionId ?? null, hostId: a.hostId ?? null, projectId: a.projectId ?? null });
    return true;
  }

  /**
   * The people of the office an employee may write to (`message_person`): the owners and colleagues who are in now —
   * not visitors, not anyone revoked or run out. The office's members are the server's to know (apps/server sets this).
   * `id`: the member's id, `'owner'` for the root owner.
   */
  people: () => Array<{ id: string; name: string; owner: boolean }> = () => [];

  /** Says something to a person in the private chat they have with that employee's bot; false when it did not arrive (apps/server sets this). */
  tellOnTelegram: (personId: string, employeeId: string, text: string) => Promise<boolean> = async () => false;

  resolveNotifications(match: (n: Notification) => boolean): void {
    for (const n of this.core.notifications.filter((x) => !x.resolvedAt && match(x))) {
      n.resolvedAt = nowIso();
      this.core.put('notification', n);
    }
  }

  markRead(ids: string[] | 'all'): void {
    for (const n of this.core.notifications.filter((x) => !x.readAt && (ids === 'all' || ids.includes(x.id)))) {
      n.readAt = nowIso();
      this.core.put('notification', n);
    }
  }

  /** Keep the notification table from growing without bound. */
  prune(): void {
    const resolved = this.core.notifications.filter((n) => !!n.resolvedAt).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    for (const n of resolved.slice(300)) this.core.remove('notification', n.id);
  }

  // ─────────────────────────── questions ───────────────────────────

  createQuestion(q: {
    kind: Question['kind'];
    channel: Question['channel'];
    employee: Employee | null;
    session: AgentSession | null;
    text: string;
    context?: string;
    why?: string;
    /** `release`: the employee's mark on the choice that lets it release (a deployment question, the gate on). */
    options?: Array<QuestionOption & { release?: boolean; stand_in?: boolean }>;
    tool?: Question['tool'];
    risks?: Question['risks'];
    parts?: Question['parts'];
    taskId?: string | null;
    projectId?: string | null;
    quietEvent?: boolean;
    /** Asked in a task's conversation: the comment is written by whoever asks, not mirrored from here. */
    onTask?: boolean;
    /** A permission request the client whose turn it is may decide on the Rent portal (rent.ts `approverOf`). */
    rentClientId?: string | null;
    /** The owner's alone to decide: it spends money or credits, or contacts somebody outside (prompts.ts `OWNER_ONLY_PATTERNS`). */
    ownerOnly?: boolean;
    files?: Question['files'];
    /** A script an owner may pass on, or has passed on, to Project Managers (passed-scripts.ts). */
    passable?: Question['passable'];
    passed?: Question['passed'];
  }): Question {
    const task = q.employee ? this.eng.tasks.currentTask(q.employee.id) : undefined;
    // Whose Inbox it waits in: the people who work with this employee (not what only an owner decides, which every owner sees).
    const forThem = q.employee && !q.ownerOnly ? this.peopleOf(q.employee.id) : [];
    const question: Question = {
      id: newId(),
      kind: q.kind,
      channel: q.channel,
      ...(forThem.length ? { for: forThem } : {}),
      employeeId: q.employee?.id ?? null,
      sessionId: q.session?.id ?? null,
      taskId: q.taskId ?? task?.id ?? null,
      projectId: q.projectId ?? task?.projectId ?? q.employee?.projectId ?? null,
      // However it was asked (a tool, a hook, the office itself), a question has a length: it is read by people, and
      // by the office's own comparisons of questions with one another.
      text: truncate(q.text, 4000),
      context: truncate(q.context ?? '', 16_000),
      why: truncate(q.why ?? '', 2000),
      // Choices the employee wrote into the question instead of giving them ("A) … B) …") are choices all the same:
      // read out of the text, they are there to click at the desk, in the Inbox and on the task.
      options: (q.options?.length ? q.options : q.channel === 'mcp_tool' && q.kind !== 'permission' ? optionsIn(q.text) : []).slice(0, 24),
      tool: q.tool ?? null,
      ...(q.risks?.length ? { risks: q.risks } : {}),
      ...(q.rentClientId && !q.ownerOnly ? { rentClientId: q.rentClientId } : {}),
      ...(q.ownerOnly ? { ownerOnly: true, ...(q.files ? { files: q.files } : {}), ...(q.passable ? { passable: q.passable } : {}), ...(q.passable && q.passed ? { passed: q.passed } : {}) } : {}),
      parts: q.parts ?? [],
      answers: null,
      status: 'open',
      answer: null,
      decision: null,
      createdAt: nowIso(),
      answeredAt: null,
      deliveredAt: null,
      confirmedAt: null,
      deliveryDetail: null,
    };
    question.options = this.standInChoices(this.releaseChoices(question, q.options ?? [], q.employee), q.options ?? [], q.employee);
    // Asked before in this project? The earlier answer is shown with it; the question stays open for a person.
    const answeredBefore = this.eng.improver.capture.repeatedQuestion(question);
    // About work a Project Manager put on the board: its to answer first (set before it is stored, so that nothing —
    // Telegram included — takes it to the boss meanwhile).
    const manager = !this.ownersAlone(question) && (q.channel === 'mcp_tool' || q.kind === 'merge_conflict' || (q.kind === 'permission' && this.eng.tasks.managersAsBoss())) ? this.eng.tasks.managerForQuestion(question) : null;
    if (manager) question.managerId = manager.id;
    this.core.put('question', question);
    if (question.taskId && q.channel !== 'system' && q.kind !== 'permission' && q.kind !== 'trust_prompt') {
      const t = this.core.tasks.get(question.taskId);
      if (t) {
        t.friction.questions++;
        this.core.put('task', t);
      }
    }
    const who = q.employee?.name ?? 'Orchffice';
    const isPermission = q.kind === 'permission';
    if (manager) {
      const task = question.taskId ? this.core.tasks.get(question.taskId) : undefined;
      this.sendMessage({
        from: { kind: 'system', id: null, name: 'the office' },
        toEmployeeId: manager.id,
        kind: 'system',
        taskId: question.taskId,
        body: this.managerBrief(question, who, task) + (answeredBefore ? `\n${hideSecrets(answeredBefore)}` : ''),
      });
    } else this.notify({
      kind: isPermission ? 'permission' : q.kind === 'merge_conflict' ? 'merge_conflict' : 'question',
      severity: 'warning',
      title: isPermission ? `${who} needs approval` : `${who} needs a decision`,
      body: `${truncate(q.text, 240)}${answeredBefore ? `\n${answeredBefore}` : ''}`,
      employeeId: question.employeeId,
      sessionId: question.sessionId,
      taskId: question.taskId,
      projectId: question.projectId,
      questionId: question.id,
    });
    // (A courtesy to the manager: the request itself is asked and held, whatever becomes of the notice.)
    if (question.ownerOnly && !manager) {
      try {
        this.managerWaits(question);
      } catch (e) {
        this.core.log('warn', `the manager was not told of request ${question.id}: ${(e as Error).message}`);
      }
    }
    // A question about a task is part of that task's conversation.
    if (!q.onTask) this.eng.talk.questionAsked(question);
    if (!q.quietEvent) {
      this.core.event({
        type: 'agent.question',
        source: q.channel === 'mcp_tool' ? 'mcp' : q.channel === 'system' ? 'server' : 'hook',
        summary: `${who} asked: ${truncate(q.text, 140)}`,
        employeeId: question.employeeId,
        sessionId: question.sessionId,
        taskId: question.taskId,
        projectId: question.projectId,
        correlationId: question.id,
        data: { questionId: question.id, kind: q.kind, channel: q.channel },
      });
    }
    return question;
  }

  /**
   * A question this employee has already put to the boss in the same words and that is still waiting (or answered
   * and not handed over yet). Asking it again is waiting for the same answer.
   */
  sameQuestion(employeeId: string, text: string, taskId: string | null): Question | undefined {
    const norm = (t: string) => t.trim().replace(/\s+/g, ' ');
    const wanted = norm(text);
    // (On the same task: the same sentence asked about another task is another question.)
    return this.core.questions
      .filter((q) => q.employeeId === employeeId && q.channel === 'mcp_tool' && (q.status === 'open' || q.status === 'answered') && (q.taskId ?? null) === taskId && norm(q.text) === wanted)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  }

  /** A blocking hook is being held open on a host until this question is answered. */
  holdHook(question: Question, pending: HookPending): void {
    this.hookPending.set(question.id, pending);
    this.requestToQuestion.set(pending.requestId, question.id);
    if (pending.eventId && question.hookEventId !== pending.eventId) {
      question.hookEventId = pending.eventId;
      this.core.put('question', question);
    }
  }

  /**
   * A machine sends a held request again — it kept holding it while the office was restarted or the connection was
   * lost. If the question it belongs to is still waiting here, it is taken up again as it stands (and an answer given
   * meanwhile is delivered now). False: this is not such a request.
   */
  rejoinHook(hostId: string, requestId: string, raw: { id: string; payload?: { hook_event_name?: string; tool_input?: unknown; cwd?: string } }): boolean {
    const q = this.core.questions.find((x) => !!x.hookEventId && x.hookEventId === raw.id && (x.status === 'open' || x.status === 'answered') && (x.channel === 'permission_hook' || x.channel === 'ask_user_question_hook'));
    if (!q || this.core.sessions.get(q.sessionId)?.hostId !== hostId) return false;
    // Its session was told to go on, and that did not arrive: told again. (The request itself waits on without the hook.)
    if (q.goneOn) {
      this.core.agents.respondHook(hostId, requestId, heldOutput(raw.payload?.hook_event_name === 'PreToolUse' ? 'pretool' : 'permission', { allow: false, reason: this.eng.ownerLater.toldAgain(q) }));
      return true;
    }
    // Held under another name before (the machine's agent was restarted and the hook came to it anew): that one is over.
    const before = this.hookPending.get(q.id);
    if (before) this.requestToQuestion.delete(before.requestId);
    this.awaitingRejoin.delete(q.id);
    const kind: HookPending['kind'] = q.channel === 'ask_user_question_hook' ? 'ask_user' : raw.payload?.hook_event_name === 'PreToolUse' ? 'pretool' : 'permission';
    this.holdHook(q, { hostId, requestId, kind, toolInput: raw.payload?.tool_input, cwd: raw.payload?.cwd, eventId: raw.id });
    // What the session is doing is not kept across a restart of the office: it is waiting for this.
    const session = this.core.sessions.get(q.sessionId);
    if (session && q.status === 'open' && q.kind === 'permission' && session.activity !== 'paused' && session.activity !== 'needs_approval') this.eng.sessions.setActivity(session, 'needs_approval', truncate(q.text.replace(/^.*? wants to run: /, ''), 200));
    if (q.status === 'answered') {
      this.unsentAnswers.delete(q.id);
      this.answerHook(q);
    }
    return true;
  }

  /** The call held right now for this question (`OwnerLater`). */
  heldCall(questionId: string): Readonly<HookPending> | undefined {
    return this.hookPending.get(questionId);
  }

  /** Answer the held call and hold it no longer; the question is left as it is. False: it could not be sent, or none is held. */
  releaseHeld(questionId: string, answer: { allow: boolean; reason: string }): boolean {
    const pending = this.hookPending.get(questionId);
    if (!pending || pending.kind === 'ask_user') return false;
    if (!this.core.agents.respondHook(pending.hostId, pending.requestId, heldOutput(pending.kind, answer))) return false;
    this.hookPending.delete(questionId);
    this.requestToQuestion.delete(pending.requestId);
    return true;
  }

  /** What became of an answer to a request whose session had gone on (`OwnerLater`). */
  settleLater(q: Question, status: 'delivered' | 'confirmed' | 'failed' | 'superseded', detail: string): void {
    this.setStatus(q, status, detail);
  }

  /** A machine's connection is gone. What it was holding for us it may still hold: those questions wait for it. */
  hostGone(hostId: string): void {
    let any = false;
    for (const [qid, pending] of [...this.hookPending]) {
      if (pending.hostId !== hostId) continue;
      this.hookPending.delete(qid);
      this.requestToQuestion.delete(pending.requestId);
      const q = this.core.questions.get(qid);
      if (!q || (q.status !== 'open' && q.status !== 'answered')) continue;
      this.awaitingRejoin.add(qid);
      any = true;
    }
    if (any) this.rejoinTimer(hostId, this.core.timings.hookRejoinMs ?? 120_000);
  }

  /** A machine has reported in again. What it still holds follows at once; what does not come is no longer held. */
  private heldBack(hostId: string): void {
    if (![...this.awaitingRejoin].some((qid) => this.core.sessions.get(this.core.questions.get(qid)?.sessionId)?.hostId === hostId)) return;
    this.rejoinTimer(hostId, this.core.timings.hookRejoinGraceMs ?? 10_000);
  }

  private rejoinTimer(key: string, ms: number): void {
    const old = this.rejoinTimers.get(key);
    if (old) clearTimeout(old);
    const t = setTimeout(() => {
      this.rejoinTimers.delete(key);
      this.giveUpHeld(key === '*' ? null : key);
    }, ms);
    t.unref?.();
    this.rejoinTimers.set(key, t);
  }

  /** Nothing came back for these: Claude Code is no longer waiting on the hook, its own prompt stands in the terminal. */
  private giveUpHeld(hostId: string | null): void {
    for (const qid of [...this.awaitingRejoin]) {
      const q = this.core.questions.get(qid);
      if (hostId && q && this.core.sessions.get(q.sessionId)?.hostId !== hostId) continue;
      this.awaitingRejoin.delete(qid);
      if (!q || this.hookPending.has(qid)) continue;
      if (q.status === 'open') this.fellToTerminal(q, 'The office was restarted, or the connection to the machine was lost, while this was pending; Claude Code falls back to its own prompt in the terminal.');
      else if (q.status === 'answered' && this.unsentAnswers.delete(qid)) {
        this.setStatus(q, 'failed', 'Claude Code was no longer waiting when its machine came back; answer the prompt in the terminal instead.');
        if (q.kind === 'permission' && q.sessionId) this.eng.sessions.promptOnScreen(q.sessionId, true);
      } else if (q.status === 'answered') {
        // Sent to the machine just before the connection went; whether it arrived was never heard. If it did, the
        // tool's own report confirms it later; if not, Claude Code asks in the terminal, and that is found there.
        this.setStatus(q, 'delivered', 'Sent to the machine before the connection to it was lost; its arrival was not confirmed.');
        if (q.kind === 'permission' && q.sessionId) this.eng.sessions.promptOnScreen(q.sessionId, true);
      }
    }
  }

  /**
   * A held question was let go without an answer: Claude Code now asks in the terminal itself. A permission prompt
   * the office can see there is asked again from here; otherwise the owner is told where the employee waits.
   */
  private fellToTerminal(q: Question, detail: string): void {
    this.supersede(q.id, detail);
    const emp = this.core.employees.get(q.employeeId);
    if (q.kind === 'permission' && q.sessionId && this.eng.sessions.promptOnScreen(q.sessionId, true)) return;
    if (q.kind !== 'permission' && this.core.sessions.get(q.sessionId)?.status !== 'running') return;
    this.notify({
      kind: q.kind === 'permission' ? 'permission' : 'question',
      severity: 'warning',
      title: `${emp?.name ?? 'Employee'} is waiting at a ${q.kind === 'permission' ? 'terminal prompt' : 'question in the terminal'}`,
      body:
        q.kind === 'permission'
          ? 'The request was not answered in time, so Claude Code is showing its own permission prompt. Open the workstation to answer it.'
          : `${truncate(q.text, 300)}\n\nIt was not answered from the office in time, so Claude Code is asking in the terminal itself, and ${emp?.name ?? 'the employee'} waits there. Open the workstation to answer it.`,
      employeeId: q.employeeId,
      sessionId: q.sessionId,
    });
  }

  /** Write the answer of a question held on a hook to that hook. */
  private answerHook(q: Question): void {
    const pending = this.hookPending.get(q.id);
    if (!pending) {
      // Its machine may come back still holding it (the office was restarted, or the connection was lost): the
      // answer is kept and delivered then.
      if (this.awaitingRejoin.has(q.id)) {
        this.unsentAnswers.add(q.id);
        q.deliveryDetail = 'Kept until the employee\'s machine is connected again';
        this.core.put('question', q);
        return;
      }
      return this.setStatus(q, 'failed', q.channel === 'permission_hook' ? 'The permission hook is no longer waiting; answer the prompt in the terminal instead.' : 'Claude Code is no longer waiting on this question; answer it in the terminal instead.');
    }
    if (q.channel === 'permission_hook') {
      const decision = q.decision === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: q.answer || 'Denied by the boss in Orchffice.' };
      const output =
        pending.kind === 'pretool'
          ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: q.decision === 'allow' ? 'allow' : 'deny', permissionDecisionReason: q.decision === 'allow' ? 'Allowed by the boss in Orchffice.' : q.answer || 'Denied by the boss in Orchffice.' } }
          : { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } };
      if (!this.core.agents.respondHook(pending.hostId, pending.requestId, output)) this.keepForRejoin(q, pending);
      return;
    }
    const answers = q.answers ?? (q.parts[0] ? { [q.parts[0].question]: q.answer ?? '' } : {});
    const ok = this.core.agents.respondHook(pending.hostId, pending.requestId, {
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: q.answeredBy?.kind === 'foreman' ? `Answered by ${q.answeredBy.name} (the foreman) on the boss's behalf` : 'Answered by the boss in Orchffice', updatedInput: { ...(pending.toolInput ?? {}), answers } },
    });
    if (!ok) this.keepForRejoin(q, pending);
  }

  /**
   * The answer could not be sent: the link to the machine is down, or closing while the office still holds it (the
   * office has not heard it close yet). The machine may still hold the request and send it again when it is back, as
   * after any lost link: the answer is kept for that, and given up as any held request is if nothing comes.
   */
  private keepForRejoin(q: Question, pending: HookPending): void {
    this.hookPending.delete(q.id);
    this.requestToQuestion.delete(pending.requestId);
    this.awaitingRejoin.add(q.id);
    this.unsentAnswers.add(q.id);
    q.deliveryDetail = 'Kept until the employee\'s machine is connected again';
    this.core.put('question', q);
    this.rejoinTimer(pending.hostId, this.core.timings.hookRejoinMs ?? 120_000);
  }

  private setStatus(q: Question, status: Question['status'], detail?: string): void {
    q.status = status;
    if (detail !== undefined) q.deliveryDetail = detail;
    if (status === 'delivered') q.deliveredAt = nowIso();
    if (status === 'confirmed') {
      q.confirmedAt = nowIso();
      q.deliveredAt = q.deliveredAt ?? q.confirmedAt;
    }
    this.core.put('question', q);
    if (status === 'delivered' || status === 'confirmed' || status === 'superseded' || status === 'failed') {
      this.resolveNotifications((n) => n.questionId === q.id);
    }
    if (status === 'delivered') {
      this.core.event({
        type: 'agent.question_delivered',
        source: 'server',
        summary: `${this.core.employees.get(q.employeeId)?.name ?? 'Employee'} received ${q.answeredBy?.kind === 'foreman' ? `${q.answeredBy.name}'s (the foreman's)` : "the boss's"} ${q.kind === 'permission' ? 'decision' : 'answer'}`,
        employeeId: q.employeeId,
        sessionId: q.sessionId,
        taskId: q.taskId,
        projectId: q.projectId,
        correlationId: q.id,
        data: { questionId: q.id, via: q.channel, detail: q.deliveryDetail },
      });
    }
  }

  supersede(questionId: string, detail: string): void {
    const q = this.core.questions.get(questionId);
    if (!q || q.status === 'confirmed' || q.status === 'superseded' || q.status === 'failed') return;
    const pending = this.hookPending.get(questionId);
    if (pending) {
      this.requestToQuestion.delete(pending.requestId);
      this.hookPending.delete(questionId);
    }
    this.awaitingRejoin.delete(questionId);
    this.unsentAnswers.delete(questionId);
    this.setStatus(q, 'superseded', detail);
    this.wake(q);
  }

  private wake(q: Question): void {
    const set = this.waiters.get(q.id);
    if (!set) return;
    this.waiters.delete(q.id);
    for (const fn of set) fn(q);
  }

  /** Used by the ask_boss tool: resolves when the question is answered, or null on timeout. */
  waitForAnswer(questionId: string, timeoutMs: number, signal?: AbortSignal): Promise<Question | null> {
    const q = this.core.questions.get(questionId);
    if (!q) return Promise.resolve(null);
    if (q.status !== 'open') return Promise.resolve(q);
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      let set = this.waiters.get(questionId);
      if (!set) this.waiters.set(questionId, (set = new Set()));
      const gone = () => {
        clearTimeout(timer);
        set!.delete(fn);
        if (!set!.size && this.waiters.get(questionId) === set) this.waiters.delete(questionId);
        resolve(null);
      };
      const fn = (answered: Question) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', gone);
        resolve(answered);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', gone);
        set!.delete(fn);
        resolve(null);
      }, timeoutMs);
      timer.unref?.();
      // The call that was waiting is gone (the caller hung up): nobody listens there any more, and an answer must
      // not be counted as returned by it.
      signal?.addEventListener('abort', gone, { once: true });
      set.add(fn);
    });
  }

  hasWaiter(questionId: string): boolean {
    return (this.waiters.get(questionId)?.size ?? 0) > 0;
  }

  /** The tool call that was waiting returned the answer to the agent. */
  answerReturnedByTool(questionId: string): void {
    const q = this.core.questions.get(questionId);
    if (q && q.status === 'answered') this.setStatus(q, 'delivered', 'Returned as the result of the ask_boss tool call');
  }

  /**
   * What a permission request would run, whole, as the manager who decides it reads it: every field of the tool's
   * input, credentials masked. `question.text` has only its beginning (`describeTool`), and nobody can approve what
   * they cannot read. Past `REQUEST_MAX` it is cut and `whole` is false: the manager may then only deny it or pass it on.
   */
  private requestShown(question: Question): { text: string; whole: boolean } {
    const input = question.tool?.input;
    if (!question.tool || !input || typeof input !== 'object') return { text: truncate(hideSecrets(question.text), 1500), whole: true };
    const fields = Object.entries(redactDeep(input) as Record<string, unknown>).map(([k, v]) => `${k}: ${hideSecrets(typeof v === 'string' ? v : JSON.stringify(v))}`);
    const all = fields.join('\n');
    const left = Math.max(0, all.length - REQUEST_MAX) + (question.tool.notShown ?? 0);
    return { text: `${question.tool.name}\n${all.slice(0, REQUEST_MAX)}${left ? `\n[${left} more characters are not shown]` : ''}`, whole: !left };
  }

  /**
   * The owner's reply to a question or approval — or a project manager's reply on the owner's behalf (`by`,
   * `answerAsManager`). A permission request is never decided by anyone but the owner.
   */
  /** What a manager is told of a question that waits for its answer in the boss's place. */
  private managerBrief(question: Question, who: string, task: Task | undefined, theirs = true): string {
    const about = `${task ? `${task.key} "${truncate(task.title, 80)}"` : 'their task'}${theirs && task ? ', which you see to' : ''}`;
    const choices = question.options.length && question.kind !== 'permission' ? `\nChoices: ${question.options.map((o) => `${hideSecrets(o.label)}${o.releases ? ' (opens the release gate for them for an hour)' : ''}`).join(' / ')}` : '';
    if (question.kind === 'permission') {
      const shown = this.requestShown(question);
      const why = question.passed ? `${question.passable!.script} ${[...new Set((question.risks ?? []).map((r) => r.label))].join(', and ')}. ${question.passed.by} (an owner) lets Project Managers decide this script; it is unchanged since then (what it loads from other files the office does not see). Allow it only for work that is approved` : question.risks?.length ? `it is on the high-risk list: ${[...new Set(question.risks.map((r) => r.label))].join(', ')}` : question.why;
      return `${who} asks for permission on ${about} — it waits for your decision, in the boss's place. ${shown.whole ? 'The whole request' : 'The beginning of the request'} (credentials masked):\n---\n${shown.text}\n---\n${why ? `Why it needs permission: ${why}\n` : ''}${shown.whole ? `Decide it with answer_team_question (question_id "${question.id}", decision "allow" or "deny"). If it needs the boss, escalate_question with why.` : `It is too long to show you whole, so you cannot allow it: deny it with answer_team_question (question_id "${question.id}", decision "deny") and ask for it in smaller steps, or pass it to the boss with escalate_question.`}`;
    }
    return `${who} asks about ${about} — it waits for your answer, in the boss's place:\n${truncate(hideSecrets(question.text), 1500)}${choices}\nAnswer it with answer_team_question (question_id "${question.id}"). If it needs the boss — the direction of the work, money, anything that cannot be undone, or you are not sure — escalate_question with why: the boss answers it then.`;
  }

  /** What waits for an owner alone, in a line or two for a manager: whose, on what, since when, why. Nothing to answer with. */
  private ownersLine(q: Question): string {
    const task = q.taskId ? this.core.tasks.get(q.taskId) : undefined;
    const why = q.ownerOnly ? `it ${[...new Set((q.risks ?? []).map((r) => r.label))].join(', and ') || 'spends money or credits, or contacts somebody'}` : q.escalated ? `${q.escalated.by} passed it to the boss` : 'it is the boss\'s to decide';
    return `${this.core.employees.get(q.employeeId)?.name ?? 'A colleague'}, ${task ? `${task.key} "${truncate(task.title, 80)}"` : 'no ticket'}, since ${q.createdAt.slice(0, 16).replace('T', ' ')} UTC. Held because ${why}. It begins:\n> ${truncate(this.requestShown(q).text.replace(/\s+/g, ' '), 300)}`;
  }

  /**
   * A colleague's request waits for an owner alone: their manager is told, once, so that it can plan around it (the
   * boss's own rule keeps the decision from it, and until 2026-12-22 it did not even know).
   */
  managerWaits(question: Question): void {
    const manager = this.eng.tasks.managerForQuestion(question, { run: true });
    if (!manager) return;
    // (The same request asked again within the hour is the one it was told of.)
    const same = JSON.stringify(question.tool?.input ?? question.text);
    const since = new Date(Date.now() - 3600_000).toISOString();
    const before = this.core.questions.filter((q) => q.id !== question.id && !!q.ownerOnly && q.employeeId === question.employeeId && q.createdAt >= since && JSON.stringify(q.tool?.input ?? q.text) === same);
    if (before.length) {
      const told = before.find((q) => q.managerToldId && q.status === 'open')?.managerToldId;
      if (told) question.managerToldId = told;
      if (told) this.core.put('question', question);
      return;
    }
    const told = this.sendMessage({
      from: { kind: 'system', id: null, name: 'the office' },
      toEmployeeId: manager.id,
      kind: 'system',
      taskId: question.taskId,
      body: `A colleague waits for an owner: ${this.ownersLine(question)}\n\nThis is for you to know. Only an owner decides it, in their Inbox; you cannot answer it, also not in the boss's place. If other work depends on it, plan around it.`,
    });
    question.managerToldId = told.id;
    this.core.put('question', question);
  }

  /** What a manager was told waits for an owner is decided: not said at all where it was not read yet, else the decision follows. */
  private managerWaitsNoMore(q: Question, actor: string): void {
    const m = q.managerToldId ? this.core.messages.get(q.managerToldId) : undefined;
    if (!m) return;
    if (m.delivery.status === 'queued') return this.withdraw(m.id, 'decided before it was read');
    if (m.delivery.status === 'none') return;
    const who = actor === 'owner' ? 'the boss' : actor.replace(/^[a-z]+:/, '');
    const task = q.taskId ? this.core.tasks.get(q.taskId) : undefined;
    this.sendMessage({
      from: { kind: 'system', id: null, name: 'the office' },
      toEmployeeId: m.toEmployeeId!,
      kind: 'system',
      fyi: true,
      wake: false,
      taskId: q.taskId,
      body: `${this.core.employees.get(q.employeeId)?.name ?? 'A colleague'}${task ? ` (${task.key})` : ''} no longer waits for an owner: ${who} ${q.decision === 'allow' ? 'allowed' : 'refused'} it at ${q.answeredAt!.slice(11, 16)} UTC. Nothing is asked of you.`,
    });
  }

  /**
   * What waits now, for a manager just let approve in the boss's place: every request and question it may decide, each
   * whole and with its id, and apart what stays an owner's. Empty where nothing waits.
   */
  waitingFor(manager: Employee): string {
    if (manager.roleKey !== 'pm') return '';
    const open = this.core.questions
      .filter((q) => q.status === 'open' && q.employeeId !== manager.id && BOSS_ANSWERS.has(q.kind) && (!q.managerId || q.managerId === manager.id) && (!q.projectId || this.eng.tasks.canSee(manager, { projectId: q.projectId })))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const owners = open.filter((q) => this.ownersAlone(q) || q.escalated);
    const parts: string[] = [];
    let size = 0;
    let left = 0;
    for (const q of open.filter((x) => !owners.includes(x))) {
      const brief = this.managerBrief(q, this.core.employees.get(q.employeeId)?.name ?? 'A colleague', q.taskId ? this.core.tasks.get(q.taskId) : undefined, false);
      // (Whole or not at all: nobody decides what they were shown a part of.)
      if (left || (parts.length && size + brief.length > WAITING_MAX)) {
        left++;
        continue;
      }
      size += brief.length;
      parts.push(brief);
    }
    const out: string[] = [];
    if (parts.length) out.push(`Waiting now, yours to decide (${parts.length}${left ? ` of ${parts.length + left}; the rest did not fit here: call approve_for_boss again when these are decided` : ''}):\n\n${parts.join('\n\n')}`);
    if (owners.length) out.push(`Only an owner decides these, in their Inbox (${owners.length}); for you to know:\n${owners.slice(0, 20).map((q) => `- ${this.ownersLine(q)}`).join('\n')}${owners.length > 20 ? `\n- and ${owners.length - 20} more` : ''}`);
    return out.join('\n\n');
  }

  /**
   * The boss now lets managers act as them: what waits for the boss that is now a manager's to decide goes to that
   * manager (the owner's Inbox line is closed; the boss may still answer it).
   */
  handOverToManagers(): void {
    for (const q of this.core.questions.filter((x) => x.status === 'open' && !x.managerId && !x.escalated && !this.ownersAlone(x))) {
      const manager = this.eng.tasks.managerForQuestion(q);
      if (!manager) continue;
      q.managerId = manager.id;
      this.core.put('question', q);
      for (const n of this.core.notifications.filter((x) => x.questionId === q.id && !x.resolvedAt)) this.core.put('notification', { ...n, resolvedAt: nowIso() });
      const task = q.taskId ? this.core.tasks.get(q.taskId) : undefined;
      this.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: manager.id, kind: 'system', taskId: q.taskId, body: this.managerBrief(q, this.core.employees.get(q.employeeId)?.name ?? 'A colleague', task) });
    }
  }

  /** A project manager answers a question about work it put on the board, in the boss's place. */
  async answerAsManager(manager: Employee, questionId: string, input: { answer?: string | null; answers?: Record<string, string> | null; decision?: 'allow' | 'deny' | null }): Promise<Question> {
    const q = this.core.questions.get(questionId);
    // A Project Manager decides any question that waits for the boss and is the boss's to decide (a permission request,
    // a deployment, a question about work) — anybody's, its own requests too (the owner, 2026-12-06: "the project manager
    // is almost the owner … its own too"). Not its own questions to the boss: those it asks to consult them.
    const mine = !!q && q.employeeId === manager.id;
    // (Also what a manager had handed to the boss: the owner, 2026-12-26. Never what only an owner decides.)
    const asBoss = !!q && q.status === 'open' && !this.ownersAlone(q) && manager.roleKey === 'pm' && BOSS_ANSWERS.has(q.kind) && (!mine || q.kind === 'permission' || q.kind === 'deployment');
    if (q && (this.ownersAlone(q) || (q.ownerOnly && (mine || manager.roleKey !== 'pm')))) throw new EngineError('That spends money or credits, or contacts somebody outside the office: only the boss decides it.');
    if (!q || (q.managerId !== manager.id && !asBoss)) throw new EngineError(mine ? 'That is your own question to the boss: they answer it.' : 'That question is not waiting for your answer.');
    if (q.kind === 'permission' && input.decision === 'allow' && !this.requestShown(q).whole) throw new EngineError('This request was too long to show you whole, so you cannot allow it. Deny it and ask for it in smaller steps, or pass it to the boss with escalate_question.');
    if (asBoss) q.managerId = manager.id;
    return this.answer(q.id, q.kind === 'permission' ? { decision: input.decision ?? null } : input, `employee:${manager.name}`, { kind: 'manager', id: manager.id, name: manager.name });
  }

  /** A project manager hands a question to the boss: it needs the boss, or it is not sure. */
  escalateQuestion(manager: Employee, questionId: string, why: string): Question {
    const q = this.core.questions.get(questionId);
    if (!q || q.managerId !== manager.id || q.status !== 'open') throw new EngineError('That question is not waiting for your answer.');
    const reason = String(why ?? '').trim();
    if (reason.length < 8) throw new EngineError('say why the boss should answer it (a sentence)');
    q.managerId = null;
    q.escalated = { by: manager.name, why: truncate(reason, 600), ts: nowIso() };
    this.core.put('question', q);
    const asker = this.core.employees.get(q.employeeId);
    this.notify({ kind: 'question', severity: 'warning', title: `${asker?.name ?? 'An employee'} needs a decision`, body: `${truncate(q.text, 240)}\n${manager.name} passes it to you: ${truncate(reason, 200)}`, employeeId: q.employeeId, sessionId: q.sessionId, taskId: q.taskId, projectId: q.projectId, questionId: q.id });
    this.core.audit(`employee:${manager.name}`, 'question.escalated', q.id, { employee: asker?.name, why: truncate(reason, 300) });
    return q;
  }

  /**
   * A question about a release from an employee the gate holds (`docs/RELEASE-GATE.md`, "Asked and answered"): the
   * choice the employee marked as the one that lets it release says so, in the office's words — or, none marked, the
   * office puts its own in — so that the owner's yes is one click, and the owner sees what the click does. Anything
   * else: the choices as given (and no mark of the employee's survives).
   */
  private releaseChoices(question: Question, given: Array<QuestionOption & { release?: boolean }>, employee: Employee | null): QuestionOption[] {
    const plain = question.options.map((o) => {
      const { release: _r, releases: _rs, stand_in: _s, standsIn: _ss, ...rest } = o as QuestionOption & { release?: boolean; stand_in?: boolean };
      return rest as QuestionOption;
    });
    if (question.kind !== 'deployment' || !employee || !this.eng.release.rulesFor(employee)) return plain;
    const says = `Opens the release gate for ${employee.name} for an hour: what they asked about goes through.`;
    const marked = new Set(given.filter((o) => o.release === true).map((o) => o.label));
    if (!marked.size) return [{ label: 'Yes, let them release it', description: `${employee.name} may push to the protected branches and change production for an hour.`, consequence: says, releases: true }, ...plain];
    return plain.map((o) => (marked.has(o.label) ? { ...o, releases: true, consequence: o.consequence ? `${says} ${o.consequence}` : says } : o));
  }

  /** The choice the employee marked `stand_in` says, in the office's words, what choosing it does (`TaskManager.standIn`). */
  private standInChoices(options: QuestionOption[], given: Array<QuestionOption & { stand_in?: boolean }>, employee: Employee | null): QuestionOption[] {
    if (!employee) return options;
    const marked = new Set(given.filter((o) => o.stand_in === true).map((o) => o.label));
    if (!marked.size) return options;
    const says = `Lets ${employee.name} approve on the board in your place for 4 hours — your verdicts, releases included; never on work they did.`;
    return options.map((o) => (marked.has(o.label) ? { ...o, standsIn: true, consequence: o.consequence ? `${says} ${o.consequence}` : says } : o));
  }

  /** An owner takes back what they always allowed for an employee: one reason (its pattern), or all of them. */
  forgetAlwaysAllowed(employeeId: string, pattern: string | null, actor: string): Employee {
    const e = this.core.employees.require(employeeId);
    const gone = (e.alwaysAllowed ?? []).filter((a) => pattern === null || a.pattern === pattern);
    e.alwaysAllowed = (e.alwaysAllowed ?? []).filter((a) => !gone.includes(a));
    this.core.put('employee', e);
    if (gone.length) this.core.audit(actor, 'highrisk.always_forgotten', e.id, { employee: e.name, risks: gone.map((a) => a.label) });
    return e;
  }

  /** Whether only an owner may decide it: Money or contact, unless an owner passed exactly that script on and still does. */
  ownersAlone(q: Question): boolean {
    return !!q.ownerOnly && !(q.passed && passedBy(this.core.employees.get(q.employeeId), q.passable));
  }

  /** An owner lets Project Managers decide this script of this employee from now on (docs/HELD-REQUESTS.md, "One script passed on"). */
  private passOn(employee: Employee, q: Question, also: string | null, actor: string): void {
    const call = q.passable!;
    const before = employee.passedScripts?.find((p) => p.script === call.script);
    const entry: PassedScript = {
      script: call.script,
      // (This version of it takes the place of the one before; the ways to start it that an owner allowed stay.)
      shas: call.shas,
      forms: [...new Set([...(before?.forms ?? []), call.form, ...alsoWith(call, also)])],
      patterns: call.patterns,
      labels: [...new Set((q.risks ?? []).map((r) => r.label))],
      by: actor === 'owner' ? 'The boss' : actor.replace(/^[a-z]+:/, ''),
      at: nowIso(),
    };
    employee.passedScripts = [...(employee.passedScripts ?? []).filter((p) => p !== before), entry];
    this.core.put('employee', employee);
    this.core.audit(actor, 'owner_only.passed_on', employee.id, { employee: employee.name, script: entry.script, shas: entry.shas, forms: entry.forms, reasons: entry.labels, question: q.id });
    this.core.event({ type: 'agent.permission_decided', source: 'owner', summary: `${entry.by} lets Project Managers decide ${entry.script} of ${employee.name} from now on`, employeeId: employee.id, taskId: q.taskId, projectId: q.projectId, data: { passedOn: entry.script } });
    this.recallPassed(employee);
  }

  /** An owner takes a passed-on script back: from this moment it is an owner's alone, what waits now included. */
  takeBackPassed(employeeId: string, script: string, actor: string): Employee {
    const e = this.core.employees.require(employeeId);
    const gone = (e.passedScripts ?? []).filter((p) => p.script === script);
    if (!gone.length) return e;
    e.passedScripts = (e.passedScripts ?? []).filter((p) => !gone.includes(p));
    this.core.put('employee', e);
    this.core.audit(actor, 'owner_only.pass_taken_back', e.id, { employee: e.name, script });
    this.recallPassed(e);
    return e;
  }

  /** What was put to a manager and is no longer passed on goes back to the owners; a manager's yes not used yet ends. */
  private recallPassed(employee: Employee): void {
    for (const q of this.core.questions.filter((x) => x.employeeId === employee.id && !!x.passed && this.ownersAlone(x))) {
      if (q.status === 'delivered' && q.allowedUntil && !q.usedAt && q.answeredBy?.kind === 'manager') this.eng.ownerLater.notRun(q, 'an owner decides this script again', false, true);
      if (q.status !== 'open') continue;
      const manager = this.core.employees.get(q.managerId);
      q.passed = null;
      q.managerId = null;
      this.core.put('question', q);
      if (manager) this.sendMessage({ from: { kind: 'system', id: null, name: 'the office' }, toEmployeeId: manager.id, kind: 'system', taskId: q.taskId, wake: false, body: `${employee.name}'s request (question_id "${q.id}") is an owner's to decide after all: an owner decides ${q.passable?.script ?? 'that script'} again. Nothing for you to do.` });
      this.notify({ kind: 'permission', severity: 'warning', title: `${employee.name} needs approval`, body: truncate(q.text, 240), employeeId: q.employeeId, sessionId: q.sessionId, taskId: q.taskId, projectId: q.projectId, questionId: q.id });
    }
  }

  async answer(questionId: string, input: { answer?: string | null; decision?: 'allow' | 'deny' | null; answers?: Record<string, string> | null; always?: boolean; passOn?: { also?: string | null } | null }, actor = 'owner', by: { kind: 'manager'; id: string; name: string } | null = null, caller: { owner: boolean; person?: string; via?: 'office' | 'telegram' } = { owner: actor === 'owner' }, client: { id: string; name: string } | null = null): Promise<Question> {
    const q = this.core.questions.require(questionId);
    // A client of the office deciding on the Rent portal: only a permission request asked in their own turn (rent.ts).
    if (client && (q.kind !== 'permission' || q.rentClientId !== client.id || input.always)) throw new EngineError('That is not yours to decide.', 403);
    if (q.ownerOnly && (client || (by ? this.ownersAlone(q) : !caller.owner))) throw new EngineError('That spends money or credits, or contacts somebody outside the office: only an owner decides it.', 403);
    if (by && !(this.eng.tasks.managersAsBoss() ? BOSS_ANSWERS : MANAGER_ANSWERS).has(q.kind)) throw new EngineError('Only the owner can decide this.', 403);
    if (q.status === 'open') this.eng.ownerLater.stillWanted(q);
    if (q.status !== 'open') throw new EngineError(`this ${q.kind === 'permission' ? 'request' : 'question'} is no longer open (${q.status})`, 409);
    const employee = this.core.employees.get(q.employeeId);
    if (q.kind === 'permission') {
      if (input.decision !== 'allow' && input.decision !== 'deny') throw new EngineError('a permission request needs decision "allow" or "deny"');
      // What is allowed is everything the tool was given. A request the office cannot show in full is not allowed
      // from here on the strength of its beginning.
      if (input.decision === 'allow' && q.tool?.notShown) throw new EngineError(`This request is too long to show in full (${q.tool.notShown} characters are not shown), so it cannot be allowed from the office. Deny it, or decide it at the employee's terminal.`);
      // "Always allow": a person who is an owner, on a held high-risk command, for this employee (not a manager in the
      // boss's place: a standing exception to the high-risk list is a person's to make).
      if (input.always) {
        if (input.decision !== 'allow' || !q.risks?.length) throw new EngineError('Only a held high-risk command can be always allowed.');
        if (q.ownerOnly) throw new EngineError('What spends money or credits, or contacts somebody, is asked about every time.');
        if (by || !caller.owner) throw new EngineError('Only an owner can always allow a high-risk command.', 403);
      }
      // "Let Project Managers decide this script": an owner's alone to say, on a request where that is all there is.
      if (input.passOn) {
        if (by || client || !caller.owner) throw new EngineError('Only an owner can pass a script on to Project Managers.', 403);
        if (input.decision !== 'allow') throw new EngineError('To pass a script on, allow the request.');
        if (!q.ownerOnly || !q.passable || !employee) throw new EngineError('This cannot be passed on: only a script can, with nothing beside it but commands that look.');
        try {
          alsoWith(q.passable, input.passOn.also);
        } catch (e) {
          throw new EngineError((e as Error).message);
        }
      }
    } else if (q.parts.length) {
      for (const part of q.parts) if (!input.answers?.[part.question]) throw new EngineError(`missing answer for: ${part.question}`);
    } else if (!input.answer?.trim()) throw new EngineError('an answer is required');

    // An answer that carries a credential ("the password is …"): the credential goes to the vault, the answer names it.
    if (input.answer) input = { ...input, answer: this.eng.vault.capture(input.answer, by ? { kind: 'employee', id: by.id, name: by.name } : { kind: 'owner', id: null, name: actor === 'owner' ? 'The boss' : actor.replace(/^[a-z]+:/, '') }, [employee?.name ?? '']).text };
    q.answer = input.answer?.trim() ?? (q.parts.length ? Object.values(input.answers ?? {}).join('; ') : null);
    q.answers = input.answers ?? null;
    q.decision = input.decision ?? null;
    q.answeredAt = nowIso();
    q.status = 'answered';
    if (q.kind === 'permission' && caller.person) q.decidedFrom = { person: caller.person, via: caller.via ?? 'office' };
    if (by) q.answeredBy = by;
    if (client) q.answeredBy = { kind: 'client', id: client.id, name: client.name };
    // An owner chose the release: it goes through, for an hour (set before the answer reaches them).
    // (Or a manager the boss lets act as them.)
    const asBoss = (!by && caller.owner) || (!!by && this.eng.tasks.managersAsBoss());
    if (q.kind === 'deployment' && asBoss && q.employeeId && this.eng.release.on() && choiceOf(q.options, q.answer)?.releases) {
      q.releaseOpened = this.eng.release.grant(q.employeeId, 60, by ? `${by.name} (the manager, in the boss's place)` : actor === 'owner' ? 'The boss' : actor.replace(/^[a-z]+:/, '')).until;
    }
    // An owner chose to let them approve in their place.
    if (!by && caller.owner && q.employeeId && q.kind !== 'permission' && choiceOf(q.options, q.answer)?.standsIn) {
      q.standInUntil = this.eng.tasks.standIn(q.employeeId, 4, actor === 'owner' ? 'The boss' : actor.replace(/^[a-z]+:/, '')).until;
    }
    if (input.always && employee && q.risks?.length) {
      const by = actor === 'owner' ? 'The boss' : actor.replace(/^[a-z]+:/, '');
      const kept = (employee.alwaysAllowed ?? []).filter((a) => !q.risks!.some((r) => r.pattern === a.pattern));
      employee.alwaysAllowed = [...kept, ...q.risks.map((r) => ({ pattern: r.pattern, label: r.label, by, at: nowIso() }))];
      this.core.put('employee', employee);
      this.core.audit(actor, 'highrisk.always_allow', employee.id, { employee: employee.name, risks: q.risks.map((r) => r.label) });
      q.always = true;
    }
    if (input.passOn && employee && q.passable) {
      this.passOn(employee, q, input.passOn.also ?? null, actor);
      q.passedOn = true;
    }
    if (q.ownerOnly && by) this.core.audit(actor, 'owner_only.manager_decided', q.id, { decision: q.decision, by: by.name, employee: employee?.name, script: q.passable?.script, form: q.passable?.form, shas: q.passable?.shas, passedOnBy: q.passed?.by, task: this.core.tasks.get(q.taskId)?.key });
    this.core.put('question', q);
    try {
      this.managerWaitsNoMore(q, actor);
    } catch (e) {
      this.core.log('warn', `the manager was not told that request ${q.id} is decided: ${(e as Error).message}`);
    }
    this.core.audit(actor, q.kind === 'permission' ? 'approval.decide' : 'question.answer', q.id, { decision: q.decision, employee: employee?.name, ...(by ? { onBehalfOfOwner: true } : {}) });
    this.core.company.questionsAnswered++;
    this.core.saveCompany();
    if (q.kind === 'permission') {
      if (q.decision === 'deny' && q.taskId) {
        const t = this.core.tasks.get(q.taskId);
        if (t) {
          t.friction.denials++;
          this.core.put('task', t);
        }
      }
      // A denial with a note says what should have been known: kept as a lesson candidate.
      // (A client's decision is not the owner's: it teaches the office nothing about what the owner pre-approves.)
      if (q.decision === 'deny' && !client) this.eng.improver.capture.onDenied(q);
      // Each decision is evidence about what the owner is comfortable pre-approving.
      if (!client) this.eng.improver.scheduleAnalyze();
    } else if (!by) this.eng.improver.captureOwnerAnswer(q); // only the owner's own answers become "decided by the boss" knowledge
    this.core.event({
      type: q.kind === 'permission' ? 'agent.permission_decided' : 'agent.question_answered',
      source: by ? 'mcp' : 'owner',
      summary:
        q.kind === 'permission'
          ? `${client ? `${client.name} (a client, on the Rent portal)` : by ? `${by.name} (project manager)` : 'Boss'} ${q.decision === 'allow' ? 'approved' : 'denied'} ${employee?.name ?? 'employee'}'s request`
          : `${by ? by.name : 'Boss'} answered ${employee?.name ?? 'employee'}: ${truncate(q.answer ?? '', 100)}`,
      employeeId: q.employeeId,
      sessionId: q.sessionId,
      taskId: q.taskId,
      projectId: q.projectId,
      correlationId: q.id,
      data: { questionId: q.id, decision: q.decision, ...(by ? { answeredBy: by } : client ? { answeredBy: q.answeredBy } : {}) },
    });

    switch (q.channel) {
      case 'permission_hook':
      case 'ask_user_question_hook':
        if (q.goneOn) this.eng.ownerLater.answered(q);
        else this.answerHook(q);
        break;
      case 'mcp_tool': {
        // Written on the task it was asked on; a task that was parked on it goes back to its employee with it.
        const onTask = this.eng.talk.hasWaiterFor(q);
        const returned = this.eng.talk.questionAnswered(q, actor);
        if (this.hasWaiter(q.id)) this.wake(q);
        else if (returned) this.setStatus(q, 'delivered', 'Given back with the task that waited for it');
        else if (onTask) this.setStatus(q, 'delivered', 'Returned as the result of the comment_on_task call');
        else if (q.employeeId) this.enqueueAnswer(q, true);
        else this.setStatus(q, 'failed', 'No session to deliver the answer to.');
        // Whoever asked was given nothing new while the question was open: now they can be.
        this.eng.tasks.schedule();
        break;
      }
      case 'terminal': {
        // e.g. the workspace trust prompt: the answer is a keypress in the real terminal.
        const session = this.core.sessions.get(q.sessionId);
        if (!session || !this.core.agents.isOnline(session.hostId)) {
          this.setStatus(q, 'failed', 'The session is not reachable.');
          break;
        }
        if (q.kind === 'permission') {
          // Answered with keys, worked out from what the prompt shows right now — and only if it still shows.
          const prompt = permissionPrompt(this.core.gateway.screens.get(session.id)?.lines ?? []);
          const keys = prompt ? (q.decision === 'allow' ? prompt.allow : prompt.deny) : null;
          if (!keys) {
            this.setStatus(q, 'failed', prompt ? 'Could not find that answer among the options on screen; open the workstation and answer it in the terminal.' : 'The prompt is no longer on the screen: it was answered in the terminal, or the session moved on.');
            break;
          }
          try {
            await this.core.agents.rpc(session.hostId, { method: 'session.keys', params: { sessionId: session.id, keys } });
            this.setStatus(q, 'delivered', `Chose "${q.decision === 'allow' ? 'Yes' : 'No'}" on the prompt in the terminal (${keys.join(' ')})`);
          } catch (e) {
            this.setStatus(q, 'failed', (e as Error).message);
          }
          break;
        }
        // How a long conversation is continued: the owner's choice, picked on the screen.
        if (q.kind === 'trust_prompt' && q.tool?.name === 'resume_choice' && /^resume/i.test(q.answer ?? '')) {
          const full = /full/i.test(q.answer ?? '');
          const keys = menuKeys(this.core.gateway.screens.get(session.id)?.lines ?? [], (l) => (full ? /^Resume full session/i : /^Resume from summary/i).test(l));
          if (!keys) this.setStatus(q, 'failed', 'Could not read the question on screen; open the workstation and answer it in the terminal.');
          else
            await this.core.agents.rpc(session.hostId, { method: 'session.keys', params: { sessionId: session.id, keys } }).then(
              () => this.setStatus(q, 'delivered', `Chose "${full ? 'Resume full session as-is' : 'Resume from summary'}" in the terminal (${keys.join(' ')})`),
              (e) => this.setStatus(q, 'failed', (e as Error).message),
            );
          break;
        }
        const copy = q.tool?.name === 'account_copy';
        if (q.kind === 'trust_prompt' && (copy ? /^copy/i : /^(trust|yes)/i).test(q.answer ?? '')) {
          try {
            // Work out the keystrokes from what the prompt actually shows right now: the
            // default selection differs between Claude Code versions (it can be "No, exit").
            const lines = this.core.gateway.screens.get(session.id)?.lines ?? [];
            const keys = copy ? accountCopyKeys(lines) : trustPromptKeys(lines);
            if (!keys) {
              this.setStatus(q, 'failed', 'Could not read the trust prompt on screen; open the workstation and answer it in the terminal.');
              break;
            }
            await this.core.agents.rpc(session.hostId, { method: 'session.keys', params: { sessionId: session.id, keys } });
            this.setStatus(q, 'delivered', copy ? `Selected "Copy to … and continue" in the terminal (${keys.join(' ')})` : `Selected "Yes" on the trust prompt in the terminal (${keys.join(' ')})`);
            // Claude Code's bypass warning is accepted per account: sessions of the same account on the same machine
            // that stand at it too (several were started together) are answered with it, not asked one by one.
            if (q.tool?.name === 'bypass_warning') {
              for (const other of this.core.questions.filter((x) => x.id !== q.id && x.status === 'open' && x.channel === 'terminal' && x.tool?.name === 'bypass_warning' && JSON.stringify(x.tool.input) === JSON.stringify(q.tool!.input))) {
                const os = this.core.sessions.get(other.sessionId);
                const ok = os ? trustPromptKeys(this.core.gateway.screens.get(os.id)?.lines ?? []) : null;
                if (!os || !ok) continue;
                other.answer = q.answer;
                other.answeredAt = nowIso();
                this.core.put('question', other);
                await this.core.agents.rpc(os.hostId, { method: 'session.keys', params: { sessionId: os.id, keys: ok } }).then(
                  () => this.setStatus(other, 'delivered', 'Accepted with your answer for the same Claude account'),
                  () => undefined,
                );
              }
            }
          } catch (e) {
            this.setStatus(q, 'failed', (e as Error).message);
          }
        } else {
          this.setStatus(q, 'superseded', 'Left for the owner to handle in the terminal.');
        }
        break;
      }
      case 'auto_denied': {
        // Claude Code's own check refused it. The owner's word is given to the session the two ways Claude Code
        // takes one: the machine lets exactly that call through once, and the employee is told — as a message from
        // the owner, in the conversation — that it may run it again.
        const session = this.core.sessions.get(q.sessionId);
        const employee = this.core.employees.get(q.employeeId);
        if (!session || session.status !== 'running' || !employee) {
          this.setStatus(q, 'failed', 'The session is no longer running.');
          break;
        }
        const what = typeof (q.tool?.input as any)?.command === 'string' ? String((q.tool!.input as any).command) : `${q.tool?.name ?? 'the tool'} ${JSON.stringify(q.tool?.input ?? {})}`;
        if (q.decision === 'allow') {
          const granted = await this.eng.sessions.grantOnce(session, q.tool?.name ?? '', q.tool?.input ?? {}).catch(() => false);
          this.sendMessage({ from: { kind: 'owner', id: null, name: 'the boss' }, toEmployeeId: employee.id, kind: 'system', taskId: q.taskId, body: `I, the owner of this office, allow this once — exactly as you tried it:\n${truncate(what, 1500)}\n\nRun exactly the same call again now. If it is refused again, do not look for a way around it: say so with report_blocker.` });
          this.setStatus(q, 'delivered', granted ? 'Allowed once: the machine lets exactly that call through, and the employee was told to run it again' : 'The employee was told that you allow it (this machine could not be told to let the call through)');
        } else {
          this.sendMessage({ from: { kind: 'owner', id: null, name: 'the boss' }, toEmployeeId: employee.id, kind: 'system', taskId: q.taskId, body: `The action that was refused stays refused (${truncate(what, 200)}).${q.answer ? ` ${q.answer}` : ''} Do it another way, or report_blocker if the task cannot be done without it.` });
          this.setStatus(q, 'confirmed', 'Left refused; the employee was told');
        }
        break;
      }
      case 'system':
        await this.eng.onSystemAnswer(q);
        if (q.status === 'answered') this.setStatus(q, 'confirmed', 'Handled by Orchffice');
        break;
    }
    return q;
  }

  /** A host told us what became of a hook we were holding open. */
  hookSettled(requestId: string, outcome: 'delivered' | 'abandoned', detail?: string): void {
    const batch = this.stopBatches.get(requestId);
    if (batch) {
      this.stopBatches.delete(requestId);
      for (const d of batch) {
        if (outcome === 'delivered') this.markConfirmed(d, 'Fed to the agent as Stop-hook feedback');
        else this.requeue(d);
      }
      return;
    }
    // Allowed, and its machine did not let it through: a file it names was changed while, or after, an owner decided.
    const changed = outcome === 'abandoned' ? /^allowed, but not run: (.+)$/s.exec(detail ?? '')?.[1] : undefined;
    if (this.eng.ownerLater.settled(requestId, changed)) return;
    const qid = this.requestToQuestion.get(requestId);
    if (!qid) return;
    this.requestToQuestion.delete(requestId);
    const allowed = this.core.questions.get(qid);
    if (changed && allowed?.status === 'answered') {
      this.hookPending.delete(qid);
      return this.eng.ownerLater.notRun(allowed, changed, false);
    }
    const wasHeld = this.hookPending.get(qid)?.kind === 'pretool';
    this.hookPending.delete(qid);
    const q = this.core.questions.get(qid);
    if (!q) return;
    if (outcome === 'delivered' && q.status === 'answered') {
      this.setStatus(q, 'delivered', q.channel === 'permission_hook' ? 'Decision written to the PermissionRequest hook' : 'Answer supplied to AskUserQuestion through the hook');
    } else if (q.status === 'open' || q.status === 'answered') {
      this.setStatus(q, 'superseded', detail ?? 'Claude Code stopped waiting; the prompt is now in the terminal.');
      const emp = this.core.employees.get(q.employeeId);
      if (wasHeld) {
        // A high-risk call of an employee in bypass mode, held for an answer that did not come: it was refused, and
        // there is no prompt anywhere to answer later. The employee was told to wait or to ask.
        this.notify({ kind: 'permission', severity: 'warning', title: `${emp?.name ?? 'Employee'} was refused a high-risk command: nobody answered`, body: `${truncate(q.text, 300)}\n\nIt was not run. If you want it done, tell ${emp?.name ?? 'them'} to try again and answer the request when it comes.`, employeeId: q.employeeId, sessionId: q.sessionId });
        return;
      }
      // The prompt is in the terminal now — unless Claude Code itself let go of the hook (the turn was interrupted,
      // the session ended): then nothing is asked anywhere any more.
      if (q.kind === 'permission' || /no decision in time/.test(detail ?? '')) this.fellToTerminal(q, q.deliveryDetail ?? '');
    }
  }

  /** Real evidence that the runtime acted on our answer (e.g. the approved tool actually ran). */
  confirmBySignal(sessionId: string, signal: { tool?: string | null; orchestratorTool?: string | null; sessionStarted?: boolean; ran?: boolean }): void {
    for (const q of this.core.questions.filter((x) => x.sessionId === sessionId && x.status === 'delivered' && !x.goneOn)) {
      if (q.channel === 'permission_hook' && signal.tool && q.tool?.name === signal.tool) this.setStatus(q, 'confirmed', q.decision === 'deny' ? 'Claude Code reported the denial to the agent' : 'The approved tool ran');
      else if (q.channel === 'ask_user_question_hook' && signal.tool === 'AskUserQuestion') this.setStatus(q, 'confirmed', 'AskUserQuestion completed with the supplied answer');
      else if (q.channel === 'mcp_tool' && (signal.orchestratorTool === 'ask_boss' || signal.orchestratorTool === 'wait_for_answer')) this.setStatus(q, 'confirmed', 'The tool result reached the agent');
      else if (q.channel === 'terminal' && q.kind === 'permission' && signal.tool) this.setStatus(q, 'confirmed', q.decision === 'deny' ? 'Claude Code went on without it' : 'The approved tool ran');
      else if (q.channel === 'auto_denied' && signal.ran && signal.tool && q.tool?.name === signal.tool) this.setStatus(q, 'confirmed', 'The allowed call ran');
      else if (q.channel === 'terminal' && signal.sessionStarted) this.setStatus(q, 'confirmed', 'The session started after the prompt was accepted');
    }
    // A colleague's answer that was returned by the tool call that waited for it: that call has now come back.
    if (signal.orchestratorTool === 'request_collaboration' || signal.orchestratorTool === 'request_help' || signal.orchestratorTool === 'wait_for_colleague') {
      const employeeId = this.core.sessions.get(sessionId)?.employeeId;
      for (const m of this.core.messages.filter((x) => x.toEmployeeId === employeeId && x.delivery.status === 'sent' && x.delivery.via === 'mcp_pull')) {
        m.delivery = { status: 'confirmed', via: 'mcp_pull', ts: nowIso(), detail: 'The tool result reached the agent' };
        this.core.put('message', m);
      }
    }
  }

  /** A session ended: nothing can be delivered to it any more. */
  sessionEnded(sessionId: string): void {
    for (const call of this.heldCalls.get(sessionId) ?? []) call.abort();
    this.heldCalls.delete(sessionId);
    for (const q of this.core.questions.filter((x) => x.sessionId === sessionId && !x.goneOn && (x.status === 'open' || x.status === 'answered') && x.channel !== 'mcp_tool' && x.channel !== 'system')) {
      this.supersede(q.id, 'The session ended before this was resolved.');
    }
  }

  // ─────────────────────────── messages ────────────────────────────

  /** `returned`: it is handed to the recipient as the result of a tool call of theirs that is waiting for it, so nothing is typed into their terminal. */
  /** The language each person last wrote to each employee in (memory only: a restart starts from their next words). */
  private personLang = new Map<string, ChatLang>();

  sendMessage(input: { from: Message['from']; fromOwner?: boolean; personId?: string; toEmployeeId: string; body: string; kind?: MessageKind; wake?: boolean; fyi?: boolean; taskId?: string | null; threadId?: string | null; routineId?: string | null; returned?: boolean; files?: Message['files']; said?: string; channel?: Message['channel']; chat?: string; clientId?: string; visitorId?: string }): Message {
    const to = this.core.employees.require(input.toEmployeeId);
    // The language a person writes in, so the employee answers in it (`answerInLanguage`): from their words, else as they
    // wrote last to this employee ("ok" decides nothing). Not a client's on the Rent portal: rent.ts says it there.
    let lang: ChatLang | null = null;
    if (input.from.kind === 'owner' && input.kind !== 'system' && !input.clientId) {
      const key = `${input.chat ? `chat:${input.chat}` : `from:${input.from.name}`}:${to.id}`;
      lang = chatLanguage(input.said ?? input.body, this.personLang.get(key) ?? null);
      this.personLang.set(key, lang);
    }
    // A credential somebody wrote into a message goes to the vault; the message goes on with its name there. (Not a
    // stranger's on a website, docs/EMBED.md: what they paste is not the office's to keep.)
    const stranger = !!input.visitorId;
    const body = stranger || input.from.kind === 'system' || input.kind === 'system' ? input.body : this.eng.vault.capture(input.body, input.from.kind === 'employee' ? { kind: 'employee', id: input.from.id, name: input.from.name.replace(/ \(.*\)$/, '') } : { kind: 'owner', id: null, name: input.from.name.replace(/ \(.*\)$/, '') }, [to.name], { for: to.id }).text;
    // What the person said, as a window shows it, is the same words: a credential in it goes the same way (a value
    // already taken from the body is replaced by the name it got there). Kept as written, it stood in the stored
    // message and in every window's state while the body beside it had only the name.
    const said = input.said === undefined || stranger || input.from.kind === 'system' || input.kind === 'system' ? input.said : this.eng.vault.capture(input.said, input.from.kind === 'employee' ? { kind: 'employee', id: input.from.id, name: input.from.name.replace(/ \(.*\)$/, '') } : { kind: 'owner', id: null, name: input.from.name.replace(/ \(.*\)$/, '') }, [to.name], { for: to.id }).text;
    input = { ...input, body, ...(said === undefined ? {} : { said }) };
    const msg: Message = {
      id: newId(),
      kind: input.kind ?? 'chat',
      from: input.from,
      toEmployeeId: to.id,
      body: input.body,
      taskId: input.taskId ?? null,
      threadId: input.threadId ?? null,
      delivery: input.returned ? { status: 'sent', via: 'mcp_pull', ts: nowIso(), detail: RETURNED } : { status: 'queued', via: null, ts: nowIso(), detail: null },
      createdAt: nowIso(),
      readAt: input.returned ? nowIso() : null,
      ...(input.fyi && (input.from.kind === 'employee' || input.from.kind === 'system') ? { fyi: true } : {}),
      ...(input.routineId ? { routineId: input.routineId } : {}),
      // What the person said, as a window shows it, where the prompt the employee is given says more (files, a chat's context).
      ...(input.files?.length ? { files: input.files, said: input.said ?? input.body } : input.said !== undefined && input.said !== input.body ? { said: input.said } : {}),
      ...(input.channel ? { channel: input.channel } : {}),
      ...(lang && lang !== 'en' ? { lang } : {}),
      ...(input.fromOwner ? { fromOwner: true } : {}),
      ...(input.personId && !input.clientId ? { personId: input.personId } : {}),
      ...(input.chat ? { chat: input.chat } : {}),
      ...(input.clientId ? { clientId: input.clientId } : {}),
      ...(input.clientId && input.visitorId ? { visitorId: input.visitorId } : {}),
    };
    this.core.put('message', msg);
    this.core.event({
      type: 'agent.message',
      source: input.from.kind === 'owner' ? 'owner' : input.from.kind === 'employee' ? 'mcp' : 'server',
      // (A client of the Rent portal: their words stay in their conversation, not in the office's feed — rent.ts.)
      summary: msg.channel === 'rent' ? (msg.visitorId ? `${input.from.name} wrote to ${to.name}` : `${input.from.name.replace(/ \(.*\)$/, '')} wrote to ${to.name} on the Rent portal`) : `${input.from.name} → ${to.name}: ${truncate(input.body, 120)}`,
      employeeId: input.from.kind === 'employee' ? input.from.id : to.id,
      taskId: msg.taskId,
      projectId: to.projectId,
      correlationId: msg.threadId ?? msg.id,
      data: { messageId: msg.id, toEmployeeId: to.id, fromEmployeeId: input.from.kind === 'employee' ? input.from.id : null, kind: msg.kind, ...(msg.routineId ? { routineId: msg.routineId } : {}), ...(msg.channel === 'rent' ? { rentClientId: msg.clientId, ...(msg.visitorId ? { rentVisitorId: msg.visitorId } : {}), quiet: true } : {}) },
    });
    if (!input.returned) this.enqueueMessage(msg, true, !!input.wake);
    // A message that reads as a standing rule ("don't…", "from now on…") is kept as a lesson candidate.
    this.eng.improver.capture.onMessage(msg);
    return msg;
  }

  /** `wake`: it starts the session of an employee who has none (beside a routine's run and a request waited on). */
  private enqueueMessage(msg: Message, pump: boolean, wake = false): void {
    this.enqueue(this.deliveryOf(msg, wake), pump);
  }

  /**
   * A message as something to deliver. Its id is the message's own (`m:<id>`): the same after a restart of the office,
   * so that a machine that shows a note it was handed before the restart is understood (`notesShown`).
   */
  private deliveryOf(msg: Message, wake = false): Delivery {
    const collab = msg.threadId ? this.core.collabs.get(msg.threadId) : undefined;
    return (
      {
        id: `m:${msg.id}`,
        employeeId: msg.toEmployeeId,
        marker: 'MSG',
        markerId: msg.id,
        ref: { kind: 'message', id: msg.id },
        text: messagePrompt(msg, collab) + this.aboutWriter(msg),
        createdAt: Date.now(),
        attempts: 0,
        sentAt: null,
        via: null,
        stopRequestId: null,
        // A run of a routine, and a request whose sender cannot go on without the answer, start the session of someone who has none.
        // So does whatever a person says to them: they are spoken to because they are wanted (found in a real run,
        // 2026-11-23: the boss's request to a manager who had never been started waited thirty minutes for nobody). A
        // colleague's word still starts only someone the office put to sleep, as before.
        wake: wake || !!msg.routineId || (msg.kind === 'collab_request' && !!collab?.waited) || msg.from.kind === 'owner',
        ...(msg.fyi ? { fyi: true, holdUntil: Date.parse(msg.createdAt) + FYI_ALONE_MS } : this.gathered(msg) ? { holdUntil: Date.now() + this.gathered(msg) * 1000 } : {}),
      }
    );
  }

  /**
   * For how many seconds this message is gathered with the next ones (0: it goes at once). Only what one employee
   * says to another in passing — a message, a comment on a ticket — and only in a project that chose it: every wake of
   * an idle session is a whole turn of its model over everything it holds, so three notes a minute apart cost three
   * turns where one would do. Never a person's words, a routine, or a request somebody waits on.
   */
  private gathered(msg: Message): number {
    if (!this.inPassing(msg)) return 0;
    const to = this.core.employees.get(msg.toEmployeeId);
    return gatherSecOf(to?.projectId ? this.core.projects.get(to.projectId) : null);
  }

  /** What one employee says to another in writing, and nobody stands still for. (Said out loud, `channel`, it is a conversation.) */
  private inPassing(msg: Message | undefined): boolean {
    if (!msg || msg.from.kind !== 'employee' || msg.routineId || msg.channel || (msg.kind !== 'chat' && msg.kind !== 'comment')) return false;
    return !(msg.threadId && this.core.collabs.get(msg.threadId));
  }

  /**
   * Colleagues' words that wait behind the one about to be typed go with it, due or not: handed over at the end of its
   * turn they would cost a second one. Nothing rides with a person's words, a task or the office's own.
   */
  private takeRiders(d: Delivery, list: Delivery[]): void {
    const passing = (x: Delivery) => x.ref.kind === 'message' && this.inPassing(this.core.messages.get(x.ref.id));
    if (!passing(d)) return;
    let room = TOGETHER_CHARS - d.text.length;
    const riders: Delivery[] = [];
    for (const x of list.filter(passing)) {
      room -= x.text.length + BETWEEN.length;
      if (room < 0) break;
      riders.push(x);
    }
    if (!riders.length) return;
    for (const x of riders) list.splice(list.indexOf(x), 1);
    d.riders = riders;
  }

  private enqueueAnswer(q: Question, pump: boolean): void {
    this.enqueue(
      {
        id: newId(),
        employeeId: q.employeeId!,
        marker: 'ANSWER',
        markerId: q.id,
        ref: { kind: 'question', id: q.id },
        text: answerPrompt(q),
        createdAt: Date.now(),
        attempts: 0,
        sentAt: null,
        via: null,
        stopRequestId: null,
      },
      pump,
    );
  }

  /**
   * Messages an employee can pull with the check_messages tool: what has not reached them. One that is known to have been
   * put into their conversation is only marked as read (nothing did that, so the first look brought every old one again,
   * tens of thousands of characters); one handed over but never confirmed is given: it may not have arrived.
   */
  pullMessages(employeeId: string): Message[] {
    const unread = this.core.messages.filter((m) => m.toEmployeeId === employeeId && !m.readAt).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const pending = unread.filter((m) => m.delivery.status !== 'confirmed');
    for (const m of unread) {
      m.readAt = nowIso();
      if (m.delivery.status === 'queued') {
        m.delivery = { status: 'confirmed', via: 'mcp_pull', ts: nowIso(), detail: 'Read by the agent with check_messages' };
        this.dropQueued((d) => d.ref.kind === 'message' && d.ref.id === m.id);
      }
      this.core.put('message', m);
    }
    return pending;
  }

  // ───────────────────────── collaboration ─────────────────────────

  /** Resolve "Alex" or "backend" to a teammate. */
  resolveTeammate(from: Employee, to: string): Employee | undefined {
    const byName = this.core.employeeByName(to);
    // (A rented employee and the rest of the office do not reach each other: such a name is no teammate — rent.ts.)
    if (byName && byName.id !== from.id) return this.eng.rent.reaches(from, byName) ? byName : undefined;
    const role = matchRole(to);
    if (!role) return undefined;
    const candidates = this.core.employees.filter((e) => !e.archived && e.id !== from.id && e.roleKey === role.key && this.eng.rent.reaches(from, e));
    const sameProject = candidates.filter((e) => e.projectId && e.projectId === from.projectId);
    const pool = sameProject.length ? sameProject : candidates;
    return pool.find((e) => !!this.core.runningSessionOf(e.id)) ?? pool[0];
  }

  /** `waited`: the one who asks cannot go on without the answer and waits for it; the colleague is told so, and is started for it if they have no session. */
  requestCollaboration(from: Employee, toRef: string | Employee, summary: string, detail: string, opts: { waited?: boolean } = {}): CollabRequest {
    const to = typeof toRef === 'string' ? this.resolveTeammate(from, toRef) : toRef;
    if (!to) throw new EngineError(`no teammate matches "${toRef}". Use get_team to see who is available, or ask_boss.`);
    const task = this.eng.tasks.currentTask(from.id);
    const collab: CollabRequest = {
      id: newId().slice(0, 8),
      fromEmployeeId: from.id,
      toEmployeeId: to.id,
      projectId: from.projectId,
      taskId: task?.id ?? null,
      summary,
      detail,
      status: 'open',
      response: null,
      responderTaskId: null,
      createdAt: nowIso(),
      resolvedAt: null,
      ...(opts.waited ? { waited: true } : {}),
    };
    this.core.put('collab', collab);
    this.core.event({
      type: 'agent.collaboration_requested',
      source: 'mcp',
      summary: `${from.name} asked ${to.name}${collab.waited ? ' and is waiting for the answer' : ''}: ${truncate(summary, 120)}`,
      employeeId: from.id,
      taskId: collab.taskId,
      projectId: collab.projectId,
      correlationId: collab.id,
      data: { collabId: collab.id, fromEmployeeId: from.id, toEmployeeId: to.id, ...(collab.waited ? { waited: true } : {}) },
    });
    this.sendMessage({ from: { kind: 'employee', id: from.id, name: `${from.name} (${from.title})` }, toEmployeeId: to.id, body: `${summary}\n${detail}`.trim(), kind: 'collab_request', taskId: collab.taskId, threadId: collab.id });
    return collab;
  }

  /**
   * A colleague's answer to a request was handed to the one who asked as the result of a tool call (they came back
   * to wait for an answer that was already there): the copy queued for their terminal is not needed any more.
   */
  responseReturnedByTool(requestId: string, employeeId: string): void {
    for (const m of this.core.messages.filter((x) => x.threadId === requestId && x.toEmployeeId === employeeId && x.delivery.status === 'queued')) {
      this.dropQueued((d) => d.ref.kind === 'message' && d.ref.id === m.id);
      m.delivery = { status: 'sent', via: 'mcp_pull', ts: nowIso(), detail: RETURNED };
      m.readAt = nowIso();
      this.core.put('message', m);
    }
  }

  /** A message still in the queue whose reason is gone: it is not delivered. One that has reached them stays as it is. */
  withdraw(messageId: string, why: string): void {
    const m = this.core.messages.get(messageId);
    if (m?.delivery.status !== 'queued') return;
    this.dropQueued((d) => d.ref.kind === 'message' && d.ref.id === m.id);
    m.delivery = { status: 'none', via: null, ts: nowIso(), detail: why };
    m.readAt = nowIso();
    this.core.put('message', m);
  }

  /** Answer a request. The result says whether the one who asked was waiting in a held tool call and has the answer now. */
  respondToRequest(responder: Employee, requestId: string, action: CollabRequest['status'], note: string): { collab: CollabRequest; unblocked: boolean } {
    const collab = this.core.collabs.get(requestId) ?? this.core.collabs.find((c) => c.id.startsWith(requestId));
    if (!collab) throw new EngineError(`no collaboration request "${requestId}"`);
    if (collab.toEmployeeId !== responder.id) throw new EngineError('that request was not addressed to you');
    if (collab.status !== 'open') throw new EngineError(`that request was already answered (${collab.status})`);
    const requester = this.core.employees.require(collab.fromEmployeeId);
    // Is a tool call of the one who asked being held open for this answer? Then the answer goes back through it.
    const held = this.eng.waits.holding(collab.id);
    collab.status = action;
    collab.response = note;
    collab.resolvedAt = nowIso();
    collab.responderTaskId = this.eng.tasks.currentTask(responder.id)?.id ?? null;
    // "A separate task" becomes one on the board before the answer is recorded: the answer names it.
    if (action === 'new_task' && collab.projectId) {
      const project = this.core.projects.get(collab.projectId);
      // (Only where the responder may take work at all: not in a project in a room its member closed.)
      if (project && this.eng.tasks.canSee(responder, { projectId: project.id } as Parameters<typeof this.eng.tasks.canSee>[1])) {
        collab.createdTaskId = this.eng.tasks.createTask(
          {
            projectId: project.id,
            title: truncate(collab.summary, 90),
            description: `Requested by ${requester.name} from ${responder.name}.\n\n${collab.detail}\n\n${responder.name}'s note: ${note}`,
            roleHint: responder.roleKey,
            assigneeId: responder.id,
            kind: 'feature',
            released: project.policy.autoAssign,
          },
          `employee:${responder.name}`,
        ).id;
      }
    }
    this.core.put('collab', collab);
    this.core.event({
      type: 'agent.collaboration_resolved',
      source: 'mcp',
      summary: `${responder.name} answered ${requester.name}'s request: ${action.replace('_', ' ')}`,
      employeeId: responder.id,
      taskId: collab.responderTaskId,
      projectId: collab.projectId,
      correlationId: collab.id,
      data: { collabId: collab.id, action, fromEmployeeId: requester.id, toEmployeeId: responder.id },
    });
    const outcome: Record<string, string> = {
      incorporated: 'will handle it as part of their current task',
      new_task: 'says it should be a separate task (created on the board)',
      needs_decision: 'has asked the boss to prioritise it',
      dependency: 'reports that it depends on other work',
      declined: 'declined it',
    };
    this.sendMessage({
      from: { kind: 'employee', id: responder.id, name: `${responder.name} (${responder.title})` },
      toEmployeeId: requester.id,
      body: `Re: "${collab.summary}" — ${responder.name} ${outcome[action] ?? action}. ${note}`,
      kind: 'chat',
      taskId: collab.taskId,
      // The answer belongs to the same thread as the request it answers.
      threadId: collab.id,
      returned: held,
    });
    if (action === 'needs_decision') {
      this.createQuestion({
        kind: 'priority',
        channel: 'system',
        employee: responder,
        session: this.core.runningSessionOf(responder.id) ?? null,
        text: `${requester.name} asked ${responder.name} for: ${collab.summary}. ${responder.name} needs you to prioritise it.`,
        context: `${collab.detail}\n\n${responder.name}: ${note}`,
        why: `${requester.name} may be waiting on this.`,
        options: [
          { label: 'Do it next', description: `Create a high-priority task for ${responder.name}`, consequence: `It starts as soon as ${responder.name} finishes their current task.` },
          { label: 'Backlog it', description: 'Create a normal-priority task and keep current priorities' },
          { label: 'Decline', description: `Tell ${requester.name} it will not be done` },
        ],
        projectId: collab.projectId,
      });
    }
    // Everything about the answer is on record: whoever was waiting for it has it now.
    return { collab, unblocked: this.eng.waits.answered(collab) };
  }

  /** Assist XP is granted only once the helper's own task passed verification. */
  awardAssistsFor(taskId: string): void {
    for (const collab of this.core.collabs.filter((c) => c.status === 'incorporated' && c.responderTaskId === taskId)) {
      collab.status = 'resolved';
      this.core.put('collab', collab);
      const requester = this.core.employees.get(collab.fromEmployeeId);
      this.eng.tasks.awardXp(xpForAssist(collab.toEmployeeId, collab.id, `Delivered what ${requester?.name ?? 'a teammate'} asked for: ${truncate(collab.summary, 80)}`));
    }
  }

  // ────────────────────────── delivery queue ───────────────────────

  enqueue(d: Delivery, pump = true): void {
    let list = this.queue.get(d.employeeId);
    if (!list) this.queue.set(d.employeeId, (list = []));
    list.push(d);
    if (pump) this.schedulePump(d.employeeId, 0);
  }

  /** Queue a prompt for an employee's session (task, meeting, report request…). */
  deliver(employeeId: string, marker: Delivery['marker'], markerId: string, ref: Delivery['ref'], text: string): void {
    this.enqueue({ id: newId(), employeeId, marker, markerId, ref, text, createdAt: Date.now(), attempts: 0, sentAt: null, via: null, stopRequestId: null });
  }

  private dropQueued(match: (d: Delivery) => boolean): void {
    for (const [emp, list] of this.queue) {
      const kept = list.filter((d) => !match(d));
      if (kept.length !== list.length) this.queue.set(emp, kept);
    }
  }

  cancelFor(ref: Delivery['ref']): void {
    this.dropQueued((d) => d.ref.kind === ref.kind && d.ref.id === ref.id);
  }

  queued(employeeId: string): Delivery[] {
    return this.queue.get(employeeId) ?? [];
  }

  /** A turn began: what asks nothing and has waited for one is shown in it. */
  showWaiting(employeeId: string): void {
    if (this.queue.get(employeeId)?.some((d) => d.fyi)) this.schedulePump(employeeId, 1500);
  }

  schedulePump(employeeId: string, delayMs = this.core.timings.deliverySettleMs): void {
    const due = Date.now() + delayMs;
    const existing = this.pumpTimers.get(employeeId);
    if (existing) {
      // Keep whichever fires first.
      if (existing.due <= due) return;
      clearTimeout(existing.timer);
    }
    const timer = setTimeout(() => {
      this.pumpTimers.delete(employeeId);
      void this.pump(employeeId).catch((e) => this.core.log('warn', `delivery pump for ${employeeId}: ${e.message}`));
    }, delayMs);
    timer.unref?.();
    this.pumpTimers.set(employeeId, { timer, due });
  }

  /** Why (if at all) Orchffice must not type into this session right now. */
  private blockedReason(session: AgentSession | undefined): string | null {
    if (!session) return 'no running session';
    if (session.status !== 'running') return `session is ${session.status}`;
    if (!this.core.agents.isOnline(session.hostId)) return 'host offline';
    if (this.core.gateway.isHumanControlled(session.id)) return 'the owner is controlling the terminal';
    if (this.core.gateway.isPaused(session.id)) return 'paused by the owner';
    if (this.eng.restSummary.busy(session.id)) return 'its conversation is being summarised';
    // With hooks we know when Claude is between turns; without them we cannot tell.
    if (this.silentFor(session) >= CODEX_SILENT_MS) return null;
    if (session.capabilities.hooks && session.inTurn !== false) return session.inTurn === null ? 'waiting for the session to report in' : `mid-turn (${session.activity})`;
    return null;
  }

  /**
   * How long a Codex worker, in a turn when the office lost sight of it, has said nothing since; -1 when that is not so.
   * An idle Codex worker never reports by itself (Claude Code does, after a minute), so an end of turn that was lost
   * would leave it "busy" for good. Its runner keeps a prompt that comes in the middle of a turn for the next one, so
   * writing to it disturbs nothing (`codex-runner.ts`, `enqueue`).
   */
  private silentFor(session: AgentSession): number {
    if (session.mode !== 'codex_managed' || session.activity !== 'unknown' || session.inTurn === false) return -1;
    // Since it was last heard, not since the connection came back: one that drops every few minutes would start the wait
    // anew each time. Half a minute after it is back all the same: what the machine kept comes first.
    const back = Date.now() - Date.parse(session.activitySince);
    const heard = Date.now() - Date.parse(session.lastEventAt ?? session.activitySince);
    return back < 30_000 ? Math.min(heard, CODEX_SILENT_MS - 30_000 + back) : heard;
  }

  /** What a queued delivery is, in words, for the record of why someone was woken. */
  private whatFor(d: Delivery): string {
    if (d.ref.kind === 'message') {
      const m = this.core.messages.get(d.ref.id);
      if (m?.kind === 'collab_request' && this.core.collabs.get(m.threadId)?.waited) return `a request from ${m.from.name}, who is waiting for the answer`;
      if (m?.channel === 'rent' && m.visitorId) return `a visitor's message on the website ${this.eng.rent.get(m.clientId ?? '')?.name ?? ''}`.trimEnd();
      if (m?.channel === 'rent') return `a message from ${this.eng.rent.get(m.clientId ?? '')?.name ?? 'a client'} on the Rent portal`;
      return m?.routineId ? 'a routine that was due' : `a message from ${m?.from.kind === 'owner' ? 'the boss' : (m?.from.name ?? 'a teammate')}`;
    }
    return { task: 'a task', question: 'the answer to their question', meeting: 'a meeting', report: 'a report the boss asked for', retro: 'a look back at their last task', round: 'a round' }[d.ref.kind];
  }

  /** The office is starting this employee's session now, for what is waiting for them. */
  waking(employeeId: string): boolean {
    return !!this.wakes.get(employeeId)?.running;
  }

  /** Why the office could not start this employee's session for what is waiting for them; null when nothing went wrong. */
  wakeProblem(employeeId: string): string | null {
    return this.wakes.get(employeeId)?.problem ?? null;
  }

  /**
   * Something is waiting for an employee who has no session. Someone the office itself put to sleep is started
   * again for anything; someone who was never started, or whom the owner stopped, only for what asks for it.
   * One attempt at a time, and after a failed one not again for a while.
   */
  private wakeFor(employeeId: string, list: Delivery[]): void {
    // (Someone the office has already begun to wake for what is waiting stays wanted until it has been handed over.)
    if (!this.eng.sessions.asleep(employeeId) && !list.some((d) => d.wake) && !this.wakes.has(employeeId)) return;
    const now = Date.now();
    const last = this.wakes.get(employeeId);
    if (last?.running || (last?.problem && now - last.at < this.core.timings.wakeRetryMs)) return;
    const employee = this.core.employees.get(employeeId);
    const no = this.eng.sessions.cannotStart(employee);
    if (no) {
      // Nothing to try (their machine is away): said once, tried again when the machine is back or something new arrives.
      this.wakes.set(employeeId, { at: now, problem: no, running: false });
      return;
    }
    // Being brought back after their machine was away: not while they are signed out (what a person writes starts them
    // all the same), and a few at a time — the computer has just been started too (`bring-back.ts`).
    const hold = list.some((d) => this.fromPerson(d)) ? null : this.eng.bringBack.hold(employee!);
    if (hold && hold !== 'later') {
      this.wakes.set(employeeId, { at: now, problem: hold, running: false });
      return;
    }
    if (hold || !this.eng.bringBack.room(employee!.hostId)) return this.schedulePump(employeeId, 1000);
    this.wakes.set(employeeId, { at: now, problem: null, running: true });
    void this.eng.sessions
      .wake(employeeId, this.whatFor(list.find((d) => d.wake) ?? list[0]!))
      .then(() => this.wakes.set(employeeId, { at: Date.now(), problem: null, running: false }))
      .catch((e: Error) => {
        const again = last?.problem === e.message;
        this.wakes.set(employeeId, { at: Date.now(), problem: e.message, running: false });
        if (!again) this.core.event({ type: 'session.lost', source: 'server', summary: `${employee?.name ?? 'An employee'} could not be woken for ${this.whatFor(list[0]!)}: ${truncate(e.message, 160)}`, employeeId, data: { wake: true, reason: e.message } });
      });
  }

  /** Written by a person (not by the office or a colleague). */
  private fromPerson(d: Delivery): boolean {
    return d.ref.kind === 'message' && this.core.messages.get(d.ref.id)?.from.kind === 'owner';
  }

  /** A machine is back: whoever on it has something waiting gets another look — those in the middle of a task first. */
  hostBack(hostId: string): void {
    this.heldBack(hostId);
    for (const [employeeId, list] of this.queue) {
      if (!list.length || this.core.employees.get(employeeId)?.hostId !== hostId) continue;
      this.wakes.delete(employeeId);
      this.schedulePump(employeeId, this.eng.tasks.currentTask(employeeId) ? 500 : 1500);
    }
  }

  /**
   * Is anything on its way to this employee: queued, or handed over and still waiting to be acknowledged?
   * `exceptRoutines`: runs of routines do not count (two routines of one employee that come due together are both
   * handed over, one after the other — neither holds the other back for good).
   */
  pending(employeeId: string, exceptRoutines = false, exceptAlive = false): boolean {
    const counts = (d: Delivery) => {
      // (A word that asks nothing keeps nobody from anything: it waits for whatever comes next.)
      if (d.fyi && !d.sentAt) return false;
      if (d.ref.kind !== 'message') return true;
      const m = exceptRoutines || exceptAlive ? this.core.messages.get(d.ref.id) : undefined;
      // (Alive v2's own question — whether to go over to somebody — is not somebody it waits on.)
      return !(exceptRoutines && m?.routineId) && !(exceptAlive && m?.channel === 'office' && m.chat?.startsWith('alive:'));
    };
    if (this.queue.get(employeeId)?.some(counts)) return true;
    const flying = this.inflight.get(employeeId);
    return !!flying && counts(flying) && Date.now() - (flying.sentAt ?? 0) < this.core.timings.deliveryConfirmMs;
  }

  /** Something was typed at their prompt and Claude Code has not taken it yet. */
  holdsPrompt(employeeId: string): boolean {
    return this.inflight.has(employeeId);
  }

  async pump(employeeId: string): Promise<void> {
    // Notes handed over in a turn that is now over (or a session that is gone) and never shown: they go the usual way.
    const noted = this.notes.get(employeeId);
    if (noted) {
      const now = this.core.runningSessionOf(employeeId);
      if (!now || now.id !== noted.sessionId || now.inTurn === false) this.takeBackNotes(employeeId);
    }
    const flying = this.inflight.get(employeeId);
    // (What was typed and not acknowledged yet is looked at also when nothing else waits behind it: before, it was
    // only noticed when the next thing came — and a prompt that stood unsent in a terminal stood there until then.)
    if (!this.queue.get(employeeId)?.length && !flying) return;
    const session = this.core.runningSessionOf(employeeId);
    if (!session) {
      const waiting = this.queue.get(employeeId)?.filter((x) => !x.fyi);
      return waiting?.length ? this.wakeFor(employeeId, waiting) : undefined;
    }
    if (flying) {
      // One prompt at a time: wait for the hook that confirms it (or give up waiting).
      if (Date.now() - (flying.sentAt ?? 0) < this.core.timings.deliveryConfirmMs) return this.schedulePump(employeeId, 1000);
      this.inflight.delete(employeeId);
      if (await this.recover(flying, session)) return;
      this.markUnconfirmed(flying);
    }
    const list = this.queue.get(employeeId);
    if (!list?.length) return;
    const blocked = this.blockedReason(session);
    if (blocked) {
      // In the middle of a turn: what a person said is not kept until the turn is over (docs/CLAUDE-CODE-INTEGRATION.md).
      if (session.inTurn === true && blocked.startsWith('mid-turn')) await this.noteMidTurn(employeeId, session, list);
      const silent = this.silentFor(session);
      if (silent >= 0 && silent < CODEX_SILENT_MS) this.schedulePump(employeeId, CODEX_SILENT_MS - silent + 50);
      return;
    }
    // A session that was only just started: what is typed before its input box is up arrives without its Enter.
    // (Only where the office sees the screen; and not for ever — a terminal it cannot read is typed into as before.)
    if (session.mode === 'interactive_cli' && session.capabilities.hooks && Date.now() - Date.parse(session.startedAt) < 20_000) {
      const screen = this.core.gateway.screens.get(session.id);
      if (screen && !inputBox(screen.lines)) return this.schedulePump(employeeId, 700);
    }
    // Never into one of Claude Code's own questions: its Enter would pick an answer (see `dialogOnScreen`).
    if (session.mode === 'interactive_cli') {
      const screen = this.core.gateway.screens.get(session.id);
      if (screen && dialogOnScreen(screen.lines)) {
        this.eng.terminals.standing(session, screen.lines);
        return this.schedulePump(employeeId, 2000);
      }
    }
    // One thing at a time there: a `/goal` being typed, whose turn has not begun yet.
    if (session.mode === 'interactive_cli' && this.eng.goals.holdsPrompt(employeeId)) return this.schedulePump(employeeId, 500);
    // What is being gathered waits; anything else goes first, and what was gathered rides behind it (the Stop hook).
    const next = nextToType(list, Date.now());
    if (!next) return;
    if ('waitMs' in next) return this.schedulePump(employeeId, next.waitMs + 20);
    const d = list.splice(next.index, 1)[0]!;
    d.attempts++;
    const hooks = session!.capabilities.hooks;
    // An SDK-managed worker takes the prompt as structured input; nothing is typed into its terminal.
    d.via = session!.mode === 'codex_managed' ? 'codex' : session!.mode === 'managed_sdk' ? 'sdk' : 'terminal_paste';
    d.sentAt = Date.now();
    // Tracked before it is sent: the acknowledging hook can arrive in the same network read as the
    // host's reply to the send, i.e. before the code after the await below has run.
    if (hooks) this.inflight.set(employeeId, d);
    if (hooks && session!.mode === 'interactive_cli') this.takeRiders(d, list);
    try {
      const sent = await this.core.agents.rpc<{ via?: string }>(session!.hostId, { method: 'session.paste', params: { sessionId: session!.id, text: typedText(d), submit: true } }, 15000);
      d.sentAt = Date.now();
      this.wakes.delete(employeeId);
      if (sent?.via === 'terminal') d.via = 'terminal_paste';
      else if (sent?.via === 'sdk' || sent?.via === 'codex') d.via = sent.via;
      if (hooks) {
        // Still waiting for the acknowledgement? Then it is "sent". (If the hook already came, it is confirmed.)
        if (this.inflight.get(employeeId) === d) {
          this.markSent(d, session!);
          this.schedulePump(employeeId, this.core.timings.deliveryConfirmMs + 200);
        } else this.schedulePump(employeeId, 200);
      } else {
        this.markSent(d, session!);
        // No hooks: nothing will ever confirm this, and we cannot see when the agent is idle again.
        this.markUnconfirmed(d);
        if (list.length) this.schedulePump(employeeId, 4000);
      }
    } catch (e) {
      // The host did not answer the send — its agent was restarted, the link dropped — but the session may have
      // taken the prompt all the same, and said so with its hook while the answer was awaited. (The host answers
      // only once it has seen the prompt leave the input box, several seconds after it was typed.) What Claude Code
      // acknowledged is never sent again: sent twice, the employee does the work twice.
      if (this.taken.has(d)) return this.schedulePump(employeeId, 200);
      if (this.inflight.get(employeeId) === d) this.inflight.delete(employeeId);
      if (d.attempts < 3) {
        list.unshift(...apart(d));
        this.schedulePump(employeeId, 2000);
      } else this.markFailed(d, (e as Error).message);
    }
  }

  /**
   * A person's words (the owner, a member): what is worth reading in the middle of a turn. Not a client of the Rent
   * portal's: their turn is theirs alone (which turn answers a client is how their conversation is kept apart, rent.ts).
   */
  private saidByPerson(d: Delivery): boolean {
    if (d.ref.kind !== 'message') return false;
    const m = this.core.messages.get(d.ref.id);
    return !!m && m.from.kind === 'owner' && m.kind !== 'system' && !m.routineId && m.channel !== 'rent';
  }

  /**
   * A colleague's request that somebody stands still for: one asked and is waiting for the answer (`waited`), or one
   * the office brings back after hours unanswered (`Mind.remindBusy`, threaded to its request). Seen live, 2026-12-17:
   * such a reminder waited over an hour behind one long turn. Shown in the middle of a turn like a person's words.
   */
  private holdsSomebody(d: Delivery): boolean {
    if (d.ref.kind !== 'message') return false;
    const m = this.core.messages.get(d.ref.id);
    const c = m?.threadId ? this.core.collabs.get(m.threadId) : undefined;
    if (!m || !c || c.status !== 'open' || c.toEmployeeId !== m.toEmployeeId) return false;
    return (m.kind === 'collab_request' && !!c.waited) || (m.kind === 'system' && m.from.kind === 'system');
  }

  /**
   * An employee is in the middle of a turn — a long review, a build — and a person writes to them. Typed into the
   * terminal it would wait for the turn to end, and so would the Stop hook: they would go on for half an hour doing what
   * they were just told not to (2026-11-30). Handed to the session's machine instead, it is put in front of the model
   * after its next tool call (PostToolUse `additionalContext`) and confirmed when it was. What a colleague or the office
   * says still waits for the turn's end: it is not worth breaking somebody's work for.
   */
  private async noteMidTurn(employeeId: string, session: AgentSession, list: Delivery[]): Promise<void> {
    if (session.mode !== 'interactive_cli' || !session.capabilities.hooks || this.noNotes.has(session.hostId)) return;
    // (A client's turn is theirs alone: somebody else's words wait for its end, or its answer would be theirs too.)
    if (this.turnPartyOf(employeeId)?.startsWith('rent:')) return;
    // (What asks nothing costs nothing here: it is read with the result of a tool they called anyway.)
    const picked = list.filter((d) => d.fyi || this.saidByPerson(d) || this.holdsSomebody(d));
    if (!picked.length) return;
    const held = this.notes.get(employeeId);
    if (held && held.sessionId !== session.id) this.takeBackNotes(employeeId);
    const notes = this.notes.get(employeeId) ?? { sessionId: session.id, hostId: session.hostId, list: [] };
    for (const d of picked) list.splice(list.indexOf(d), 1);
    notes.list.push(...picked);
    this.notes.set(employeeId, notes);
    for (const d of picked) {
      d.attempts++;
      d.via = 'tool_hook';
      d.sentAt = Date.now();
    }
    try {
      await this.core.agents.rpc(session.hostId, { method: 'session.notes', params: { sessionId: session.id, notes: notes.list.map((d) => ({ id: d.id, text: this.saidByPerson(d) ? `${d.text}${ANSWER_NOW}` : d.text })) } }, 8000);
    } catch (e) {
      // An agent that does not know notes, or a link that dropped: they wait for the end of the turn, as before.
      if (/unsupported rpc method/.test((e as Error).message)) this.noNotes.add(session.hostId);
      for (const d of picked) {
        const at = notes.list.indexOf(d);
        if (at >= 0) notes.list.splice(at, 1);
        d.via = null;
        d.sentAt = null;
      }
      if (!notes.list.length) this.notes.delete(employeeId);
      list.unshift(...picked);
      return;
    }
    // (Shown already, while the answer to the handing over was on its way? Then it is confirmed, not "sent" again.)
    for (const d of picked) if (notes.list.includes(d)) this.markSent(d, session);
    // Not shown soon — a long command, a long wait, a long think — then the employee is stopped for it.
    if (picked.some((d) => this.saidByPerson(d))) this.interruptLater(employeeId);
  }

  /**
   * A person said something and the employee, in the middle of a long step, has not seen it within
   * `personInterruptMs`: it is stopped (Claude Code's own Escape — nothing of the conversation is lost), and the words
   * are its next prompt, saying why it was stopped. The owner's word of 2026-12-18: "as soon as I say something it
   * interrupts the agent and tells it, so it can answer me right away — not that I wait two hours".
   */
  private interruptLater(employeeId: string): void {
    if (this.interrupts.has(employeeId)) return;
    const t = setTimeout(() => {
      this.interrupts.delete(employeeId);
      void this.interruptFor(employeeId).catch((e) => this.core.log('warn', `interrupt for a person's words: ${(e as Error).message}`));
    }, this.core.timings.personInterruptMs ?? 60_000);
    t.unref?.();
    this.interrupts.set(employeeId, t);
  }

  private interrupts = new Map<string, NodeJS.Timeout>();

  /** No person's words wait to be shown any more: nothing to stop the employee for. */
  private noInterrupt(employeeId: string): void {
    const t = this.interrupts.get(employeeId);
    if (t) clearTimeout(t);
    this.interrupts.delete(employeeId);
  }

  private async interruptFor(employeeId: string): Promise<void> {
    const notes = this.notes.get(employeeId);
    const sessionId = notes?.sessionId ?? '';
    const session = this.core.sessions.get(sessionId);
    const waiting = notes ? notes.list.filter((d) => this.saidByPerson(d)) : [];
    if (!waiting.length || !session || session.status !== 'running' || session.inTurn !== true || session.mode !== 'interactive_cli') return;
    if (this.turnPartyOf(employeeId)?.startsWith('rent:')) return;
    // (Waiting at a question or a permission prompt is not a long step: it is waiting for a person already.)
    if (this.core.questions.find((q) => q.sessionId === sessionId && standsStill(q))) return;
    await this.core.agents.rpc(session.hostId, { method: 'session.interrupt', params: { sessionId } }, 8000);
    session.inTurn = false;
    this.core.put('session', session);
    const who = waiting.map((d) => this.core.messages.get(d.ref.id)?.from.name.replace(/ \(.*\)$/, '') ?? 'a person');
    const names = [...new Set(who)].join(' and ');
    this.core.event({ type: 'terminal.interrupt', source: 'server', summary: `${this.core.employees.get(employeeId)?.name ?? 'Employee'} was stopped to hear ${names}`, sessionId, employeeId, data: { deliveries: waiting.map((d) => d.id) } });
    for (const d of waiting) d.text = `${STOPPED_FOR(names)}\n\n${d.text}`;
    this.takeBackNotes(employeeId);
    this.schedulePump(employeeId, 1500);
  }

  /** The machine showed these notes to the model, with a PostToolUse (`orch_notes`). */
  notesShown(sessionId: string, ids: string[]): void {
    const employeeId = this.core.sessions.get(sessionId)?.employeeId;
    const notes = employeeId ? this.notes.get(employeeId) : undefined;
    if (!employeeId || !notes || notes.sessionId !== sessionId) return;
    for (const id of ids) {
      const at = notes.list.findIndex((d) => d.id === id);
      if (at < 0) continue;
      const [d] = notes.list.splice(at, 1);
      this.markConfirmed(d!, 'Shown to the agent after a tool call, in the turn it was working on');
    }
    if (!notes.list.some((d) => this.saidByPerson(d))) this.noInterrupt(employeeId);
    if (!notes.list.length) this.notes.delete(employeeId);
  }

  /** Notes that were not shown in the turn they were handed over in: back to the front of the queue (and off the machine). */
  private takeBackNotes(employeeId: string): void {
    this.noInterrupt(employeeId);
    const notes = this.notes.get(employeeId);
    if (!notes) return;
    this.notes.delete(employeeId);
    if (!notes.list.length) return;
    void this.core.agents.rpc(notes.hostId, { method: 'session.notes', params: { sessionId: notes.sessionId, notes: [] } }, 8000).catch(() => undefined);
    let list = this.queue.get(employeeId);
    if (!list) this.queue.set(employeeId, (list = []));
    for (const d of [...notes.list].reverse()) {
      d.via = null;
      d.sentAt = null;
      list.unshift(d);
      this.applyState(d, 'queued', null, 'Not shown during the turn; it goes with the end of it');
    }
  }

  /**
   * A Stop hook is waiting on a host. If prompts are queued for this employee,
   * hand them over as the hook's "keep going" reason — a structured path that
   * needs no typing into the terminal.
   */
  takeForStopHook(employeeId: string, requestId: string): string | null {
    this.takeBackNotes(employeeId);
    const list = this.queue.get(employeeId);
    const session = this.core.runningSessionOf(employeeId);
    if (!list?.length || !session) return null;
    if (this.core.gateway.isHumanControlled(session.id) || this.core.gateway.isPaused(session.id)) return null;
    // One turn answers one party (rent.ts, "whose turn"): a client's or a website visitor's message is not handed over
    // in the same turn as somebody else's — the answer would go to only one of them. The rest waits for the next turn.
    // (What asks nothing does not keep a turn going by itself; where it cannot be shown in the middle of one, it goes now.)
    const shown = session.mode === 'interactive_cli' && !this.noNotes.has(session.hostId);
    const lead = list.find((d) => !d.fyi || !shown || d.holdUntil! <= Date.now());
    if (!lead) return null;
    const first = this.partyOf(lead);
    const batch = list.filter((d) => this.partyOf(d) === first);
    for (const d of batch) list.splice(list.indexOf(d), 1);
    // What is handed on makes the rest of the turn its party's: the office's work handed on in a client's or a Telegram
    // chat's turn (a task, a system message) is not their answer. (2026-12-07: a task's report went to the client who
    // had written last.)
    if (first === null) this.eng.rent.turnStarted(employeeId, null);
    const firstMessage = batch.find((d) => d.ref.kind === 'message');
    this.turnBegan(employeeId, first === null ? null : (firstMessage?.ref.id ?? null));
    for (const d of batch) {
      d.attempts++;
      d.sentAt = Date.now();
      d.via = 'stop_hook';
      d.stopRequestId = requestId;
      this.markSent(d, session);
    }
    this.stopBatches.set(requestId, batch);
    return batch.map((d) => d.text).join('\n\n---\n\n');
  }

  /** Whose answer a delivery asks for (`partyOfMessage`); null: the office's (a task, Talk, a colleague, the office itself). */
  private partyOf(d: Delivery): string | null {
    return d.ref.kind === 'message' ? this.partyOfMessage(this.core.messages.get(d.ref.id)) : null;
  }

  /**
   * Whose answer a message asks for, when it is somebody's who reads the answer elsewhere than the office: a client of
   * the Rent portal or a website's visitor (`rent:client[:visitor]`), a Telegram chat — a private one by its person, a
   * group by its name (`telegram:…`). One turn answers one of them (`takeForStopHook`), and its end says whose it was
   * (`turnPartyOf`), so that an answer goes to that one only. Null: the office's.
   */
  partyOfMessage(m: Message | undefined): string | null {
    if (!m) return null;
    if (m.channel === 'rent' && m.clientId) return `rent:${m.clientId}${m.visitorId ? `:${m.visitorId}` : ''}`;
    if (m.channel === 'telegram') return `telegram:${m.chat ? `group:${m.chat}` : `dm:${m.from.name}`}`;
    // Said out loud in the office (office-chat.ts): the answer is said back there.
    if (m.channel === 'office') return `office:${m.chat ?? ''}`;
    return null;
  }

  /** Whose the turn in hand is (`partyOfMessage`), kept across a restart. */
  private turnParty = new Map<string, string | null>();
  turnPartyOf(employeeId: string): string | null {
    if (!this.turnParty.size) for (const [e, p] of Object.entries(this.core.store.kvGet<Record<string, string | null>>('comms.turnParty', {}))) this.turnParty.set(e, p);
    return this.turnParty.get(employeeId) ?? null;
  }

  /** The turn goes on as this party's (a client's goal sends the employee on in the client's turn, `goals.ts`). */
  turnIs(employeeId: string, party: string | null): void {
    this.turnPartyOf(employeeId);
    if (this.turnParty.has(employeeId) && this.turnParty.get(employeeId) === party) return;
    this.turnParty.set(employeeId, party);
    this.core.store.kvSet('comms.turnParty', Object.fromEntries(this.turnParty));
  }

  /**
   * A turn began, with this message (null: a task, a person at the keyboard, the office's own work). A turn Claude Code
   * begins by itself when something sent off is done (`<task-notification>`) stays whoever's turn it was.
   */
  turnBegan(employeeId: string, messageId: string | null, prompt = ''): void {
    if (!messageId && /^\s*<task-notification>/.test(prompt)) return;
    const party = this.partyOfMessage(messageId ? this.core.messages.get(messageId) : undefined);
    this.turnPartyOf(employeeId);
    if (this.turnParty.get(employeeId) === party && this.turnParty.has(employeeId)) return;
    this.turnParty.set(employeeId, party);
    this.core.store.kvSet('comms.turnParty', Object.fromEntries(this.turnParty));
  }

  private requeue(d: Delivery): void {
    d.via = null;
    d.sentAt = null;
    d.stopRequestId = null;
    let list = this.queue.get(d.employeeId);
    if (!list) this.queue.set(d.employeeId, (list = []));
    list.unshift(d);
    this.applyState(d, 'queued', null, 'Delivery was not consumed; queued again');
    this.schedulePump(d.employeeId);
  }

  private applyState(d: Delivery, status: 'queued' | 'sent' | 'confirmed' | 'failed', via: Delivery['via'], detail: string): void {
    for (const r of d.riders ?? []) this.applyState(r, status, via, detail);
    const state = { status, via, ts: nowIso(), detail };
    if (d.ref.kind === 'message') {
      const m = this.core.messages.get(d.ref.id);
      if (m) {
        m.delivery = state;
        this.core.put('message', m);
        // Handed over as the Stop hook's feedback, it goes on the turn that was ending: that turn now answers it.
        if (status === 'sent' && via === 'stop_hook') this.eng.rent.turnStarted(m.toEmployeeId, m.id);
        // Read in the middle of a turn: the rest of that turn answers them (Telegram sends its end to them, and only to them).
        if (status === 'confirmed' && via === 'tool_hook') this.turnBegan(m.toEmployeeId, m.id);
        if (status === 'confirmed' || status === 'sent') {
          const to = this.core.employees.get(m.toEmployeeId);
          if (status === 'confirmed') {
            this.core.event({
              type: 'agent.message_delivered',
              source: 'server',
              summary: `Message delivered to ${to?.name ?? 'employee'}`,
              employeeId: m.toEmployeeId,
              correlationId: m.threadId ?? m.id,
              data: { messageId: m.id, via, quiet: true },
            });
          }
        }
      }
    } else if (d.ref.kind === 'task') {
      this.eng.tasks.onDeliveryState(d.ref.id, state);
    } else if (d.ref.kind === 'question') {
      const q = this.core.questions.get(d.ref.id);
      if (q) {
        if (status === 'sent' && q.status === 'answered') this.setStatus(q, 'delivered', via === 'stop_hook' ? 'Handed to the agent through the Stop hook' : via === 'codex' ? 'Handed to Codex' : via === 'sdk' ? 'Handed to the agent through the Agent SDK' : 'Typed into the terminal');
        else if (status === 'confirmed' && (q.status === 'answered' || q.status === 'delivered')) this.setStatus(q, 'confirmed', detail);
        else if (status === 'failed') this.setStatus(q, 'failed', detail);
      }
    } else if (d.ref.kind === 'meeting') {
      this.eng.meetings.onDeliveryState(d.ref.id, d.employeeId, state);
    }
  }

  private markSent(d: Delivery, session: AgentSession): void {
    const detail = d.via === 'stop_hook' ? 'Handed to Claude Code as Stop-hook feedback' : d.via === 'tool_hook' ? 'Handed to Claude Code; shown to the agent after its next tool call' : d.via === 'codex' ? 'Handed to Codex as structured input; waiting for turn acceptance' : d.via === 'sdk' ? 'Handed to the worker as structured input through the Agent SDK; waiting for it to acknowledge' : session.capabilities.hooks ? 'Typed into the terminal; waiting for Claude Code to acknowledge' : 'Typed into the terminal (this session has no hooks, so receipt cannot be confirmed)';
    this.applyState(d, 'sent', d.via, detail);
  }

  private markConfirmed(d: Delivery, detail: string): void {
    this.taken.add(d);
    this.applyState(d, 'confirmed', d.via, detail);
  }

  /**
   * A prompt was typed into a session and Claude Code never acknowledged it, and the session is between turns: it
   * did not take it. Where the office can see the terminal it looks: the text standing in the input box is
   * submitted (Enter); a box without it means the paste itself was lost, and it is typed again. Twice at most;
   * never at a dialog, never while a person holds the keyboard. Returns whether something was done.
   */
  private async recover(d: Delivery, session: AgentSession): Promise<boolean> {
    if (d.via !== 'terminal_paste' || !session.capabilities.hooks || session.mode !== 'interactive_cli' || session.status !== 'running' || session.inTurn !== false) return false;
    if (this.core.gateway.isHumanControlled(session.id) || this.core.gateway.isPaused(session.id) || !this.core.agents.isOnline(session.hostId)) return false;
    const screen = this.core.gateway.screens.get(session.id);
    const box = screen ? inputBox(screen.lines) : null;
    const name = this.core.employees.get(d.employeeId)?.name ?? 'employee';
    if (!box || (d.recovered ?? 0) >= 2) {
      // Nothing more the office can do from here: said where a person sees it, once.
      if ((d.recovered ?? 0) >= 2 || box === null) this.notify({ kind: 'info', severity: 'warning', title: `${name} has not taken what was typed to them`, body: `${this.whatFor(d)} was typed into ${name}'s terminal and Claude Code did not acknowledge it${(d.recovered ?? 0) ? `, also after ${d.recovered} more ${d.recovered === 1 ? 'try' : 'tries'}` : ''}. Open their terminal and look.`, employeeId: d.employeeId, sessionId: session.id, taskId: d.ref.kind === 'task' ? d.ref.id : null });
      return false;
    }
    d.recovered = (d.recovered ?? 0) + 1;
    if (boxHolds(box, typedText(d))) {
      try {
        await this.core.agents.rpc(session.hostId, { method: 'session.keys', params: { sessionId: session.id, keys: ['Enter'] } });
      } catch {
        return false;
      }
      d.sentAt = Date.now();
      this.inflight.set(d.employeeId, d);
      this.core.log('info', `delivery ${d.marker}:${d.markerId} to ${name} stood in the input box unsent: submitted`);
      this.core.event({ type: 'terminal.resubmitted', source: 'server', summary: `What was typed to ${name} stood in their terminal unsent: the office pressed Enter`, employeeId: d.employeeId, sessionId: session.id, taskId: d.ref.kind === 'task' ? d.ref.id : null, data: { marker: d.marker, quiet: true } });
      this.schedulePump(d.employeeId, this.core.timings.deliveryConfirmMs + 200);
      return true;
    }
    // Not in the box: it never arrived. Typed again, ahead of whatever else waits.
    this.queue.set(d.employeeId, [...apart(d), ...(this.queue.get(d.employeeId) ?? [])]);
    this.core.log('info', `delivery ${d.marker}:${d.markerId} to ${name} did not arrive: typed again`);
    this.schedulePump(d.employeeId, 300);
    return true;
  }

  private markUnconfirmed(d: Delivery): void {
    // Stays "sent": we will not claim a confirmation we did not get.
    this.core.log('info', `delivery ${d.marker}:${d.markerId} to ${d.employeeId} was sent but not confirmed by a hook`);
  }

  private markFailed(d: Delivery, reason: string): void {
    this.applyState(d, 'failed', d.via, reason);
    const emp = this.core.employees.get(d.employeeId);
    this.notify({ kind: 'info', severity: 'warning', title: `Could not deliver to ${emp?.name ?? 'employee'}`, body: reason, employeeId: d.employeeId });
  }

  /** A UserPromptSubmit hook carried one of our correlation markers. */
  confirmMarker(employeeId: string, kind: string, id: string): void {
    const flying = this.inflight.get(employeeId);
    if (flying && flying.marker === kind && flying.markerId === id) {
      this.inflight.delete(employeeId);
      this.markConfirmed(flying, 'The worker acknowledged the prompt');
      return;
    }
    // It rode with the one just confirmed (`riders`): said once.
    if (kind === 'MSG' && this.core.messages.get(id)?.delivery.status === 'confirmed') return;
    // Confirmation for something we no longer track in memory (e.g. after a restart).
    const mode = this.core.runningSessionOf(employeeId)?.mode;
    const ghost: Delivery = { id: newId(), employeeId, marker: kind as Delivery['marker'], markerId: id, ref: { kind: 'message', id }, text: '', createdAt: Date.now(), attempts: 1, sentAt: Date.now(), via: mode === 'codex_managed' ? 'codex' : mode === 'managed_sdk' ? 'sdk' : 'terminal_paste', stopRequestId: null };
    if (kind === 'TASK') ghost.ref = { kind: 'task', id };
    else if (kind === 'ANSWER') ghost.ref = { kind: 'question', id };
    else if (kind === 'MSG') ghost.ref = { kind: 'message', id };
    else return;
    this.markConfirmed(ghost, 'The worker acknowledged the prompt');
  }

  /**
   * The employee's session ended. What was handed to it and not taken yet goes back to the front of the queue, for the
   * next session — before, it was forgotten and stayed "sent" for ever (seen live, 2026-12-18: an owner's message handed
   * to a Codex session that ended 40 s later never reached the employee). Something already taken is done with.
   */
  employeeSessionGone(employeeId: string): void {
    const flying = this.inflight.get(employeeId);
    this.inflight.delete(employeeId);
    if (!flying || this.taken.has(flying)) return;
    // (Only words — a message, an answer. A task's prompt is not: the next session is told its task anyway, when it is
    // started again for it, and it would have it twice.)
    if (flying.marker !== 'MSG' && flying.marker !== 'ANSWER') return;
    const back = apart(flying);
    this.queue.set(employeeId, [...back, ...(this.queue.get(employeeId) ?? []).filter((d) => d !== flying)]);
    for (const d of back) this.applyState(d, 'queued', null, 'Its session ended before it was taken: it waits for the next one');
  }

  marker(kind: Delivery['marker'], id: string): string {
    return correlationMarker(kind, id);
  }
}
