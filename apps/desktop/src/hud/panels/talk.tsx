import { cloneElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { Message, OrchestratorEvent, SaidFile, SessionPulse } from '@orchestrator/contracts';
import { ACTIVITY_LABEL, ROUTINE_LIMITS, isTalkEvent, isTalkMessage, releaseRulesOf, talkReply } from '@orchestrator/contracts';
import { useFoundMarks, useSettled } from '../../lib/found.tsx';
import { Avatar, Badge, Button, Markdown, Window, clock } from '@orchestrator/ui';
import { api, serverBase } from '../../lib/api.ts';
import { draftKey, useDraft } from '../../lib/draft.ts';
import { activityOf, currentTaskOf, openQuestionsOf, sessionOfEmployee, useOffice, machineOffline } from '../../lib/store.ts';
import { NO_TRAIL, stepInto, toneOf, took, withKeys } from '../../lib/live-line.ts';
import { waitingForLines } from '../../lib/views.ts';
import { QuestionBody, act } from '../core.tsx';
import { registerPanel } from './index.tsx';
import { RepeatHint, RoutineList, createRoutine } from './routines.tsx';
import { GoalStrip, clearGoal, goalNow, setGoal } from './goal.tsx';
import { goalCommand } from '../../lib/goal.ts';
import { GivenFile, PendingStrip, SaidFilesOf, usePendingFiles } from './said-files.tsx';
import { FileLinks, Pictures, isPicture } from './task-files.tsx';
import { uploadFile } from './task-files.tsx';
import { Glyph } from '../glyph.tsx';
import { State } from './kit.tsx';
import { employeeState } from '../../lib/my-work.ts';

type Line =
  | { kind: 'boss'; id: string; ts: string; text: string; delivery: string; via: string | null; files: SaidFile[]; telegram?: boolean }
  /** What was said in a Telegram group they are in, and handed to them. */
  | { kind: 'group'; id: string; ts: string; text: string; chat: string }
  /** `to`: where the answer went, when not here (Telegram). */
  | { kind: 'reply'; id: string; ts: string; text: string; to?: string }
  /** A file the employee gave: in the conversation itself, or left on a task (`taskId`). */
  | { kind: 'file'; id: string; ts: string; file: SaidFile; caption: string | null; taskId: string | null }
  | { kind: 'note'; id: string; ts: string; text: string; tone: 'good' | 'bad' | 'info' | 'start' | 'ask' | 'report' };

/** A file the employee left on a task, shown where they were asked for it: the picture, or the name to download. */
function TaskFileGiven({ taskId, file, caption }: { taskId: string; file: SaidFile; caption: string | null }) {
  const a = useOffice((s) => s.tasks[taskId]?.attachments?.find((x) => x.id === file.id));
  if (!a) return <div className="small muted">{file.name} — no longer on the task</div>;
  return (
    <div className="said-given">
      {isPicture(a) ? <Pictures taskId={taskId} list={[a]} /> : <FileLinks taskId={taskId} list={[a]} />}
      {caption && !isPicture(a) && <div className="small">{caption}</div>}
    </div>
  );
}

const G = { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const ClipGlyph = () => (
  <svg {...G}>
    <path d="M21 11.5 12.6 19.9a5.2 5.2 0 0 1-7.4-7.4l8.5-8.5a3.5 3.5 0 0 1 4.9 4.9l-8.5 8.5a1.7 1.7 0 0 1-2.5-2.5l7.8-7.8" />
  </svg>
);
const TaskGlyph = () => (
  <svg {...G}>
    <rect x="4.5" y="4" width="15" height="17" rx="2.5" />
    <path d="M9 3v2.5h6V3M8.5 13l2.5 2.5 4.5-5" />
  </svg>
);
const RepeatGlyph = () => (
  <svg {...G}>
    <path d="M17 2.5 20.5 6 17 9.5" />
    <path d="M3.5 12V10a4 4 0 0 1 4-4h13" />
    <path d="M7 21.5 3.5 18 7 14.5" />
    <path d="M20.5 12v2a4 4 0 0 1-4 4h-13" />
  </svg>
);
const SendGlyph = () => (
  <svg {...G} strokeWidth={2.2}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);
const StopGlyph = () => (
  <svg {...G} fill="currentColor" stroke="none">
    <rect x="7" y="7" width="10" height="10" rx="1.8" />
  </svg>
);

const WORKING = new Set(['thinking', 'reading', 'coding', 'testing', 'debugging', 'running_command', 'researching', 'planning', 'reviewing', 'delegating']);

/** What each kind of line in the feed is called, in the small label in front of it. */
const NOTE_WORD: Record<string, string> = { good: 'done', bad: 'stuck', start: 'started', ask: 'asks', report: 'report', info: 'note' };

/**
 * What they are doing right now, in one line that changes as it happens: the activity, what it is at (a file, a
 * command), for how long, the step before while they are back to thinking, and the note of the task in progress.
 * All of it is already in this window (`lib/live-line.ts`); nothing is asked for and nothing is kept.
 */
function LiveLine({ name, activity, detail, saying, since, working, task, pulse }: { name: string; activity: string; detail: string | null; saying: string | null; since: string | null; working: boolean; task: { key: string; progress: { percent: number | null; note: string | null } } | undefined; /** The turn as it goes, from the office (docs/LIVE.md): its steps, its newest thought, the tokens, an API failing. */ pulse: SessionPulse | null }) {
  const [trail, setTrail] = useState(NO_TRAIL);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setTrail((t) => stepInto(t, working, detail, since));
  }, [working, detail, since]);
  // (A clock only while there is something to time.)
  useEffect(() => {
    if (!working) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [working, since]);
  const tone = toneOf(activity);
  const at = detail?.trim() || null;
  // (The turn's own clock and steps when the office has them — they outlive this window — else what this window saw.)
  const turn = working ? pulse : null;
  const sinceMs = turn ? Date.parse(turn.since) : since ? Date.parse(since) : NaN;
  const steps = turn ? turn.steps : trail.steps;
  const tokens = turn?.line?.tokens ?? null;
  const phase = turn?.line?.phase && !/^(thinking|(ran|running) tool .*)$/.test(turn.line.phase) ? turn.line.phase : null;
  return (
    <>
      {turn && (turn.trouble || turn.thought) && (
        <div className={`talk-mind ${turn.trouble ? 'talk-mind-bad' : ''}`} data-talk-mind={turn.trouble ? 'trouble' : 'thought'} title={turn.trouble ? 'Claude Code cannot reach the API and tries again' : `What ${name} last thought, read from their session`}>
          <Glyph name={turn.trouble ? 'warn' : 'sparkle'} size={12} />
          <span className="truncate">{turn.trouble ? `The API is failing: ${turn.trouble}` : turn.thought}</span>
        </div>
      )}
      <div className={`talk-live talk-live-${tone}`} data-talk-live={activity} title={`What ${name} is doing right now, as their Claude Code session reports it`}>
        <span className="talk-live-dot" />
        <span className="talk-live-state">{ACTIVITY_LABEL[activity as keyof typeof ACTIVITY_LABEL] ?? activity}</span>
        {/* Their own sentence first — what the terminal shows above the tool — then what the tool is at. */}
        {working && saying && (
          <span className="talk-live-said truncate" title={saying}>
            {saying}
          </span>
        )}
        {at ? (
          <span className={`talk-live-at truncate ${working && saying ? 'talk-live-under' : ''}`} title={at}>
            {at}
          </span>
        ) : working && trail.last ? (
          <span className={`talk-live-at talk-live-before truncate ${saying ? 'talk-live-under' : ''}`}>after: {trail.last}</span>
        ) : null}
        <span className="talk-live-rest">
          {task && (task.progress.note || task.progress.percent != null) && (
            <span className="truncate" title={task.progress.note ?? undefined}>
              <span className="talk-key">{task.key}</span>
              {task.progress.percent != null ? ` ${task.progress.percent}%` : ''}
              {task.progress.note ? ` · ${task.progress.note}` : ''}
            </span>
          )}
          {phase && <span data-talk-phase>{phase}</span>}
          {working && steps > 0 && <span>{steps} {steps === 1 ? 'step' : 'steps'}</span>}
          {tokens != null && tokens > 0 && <span className="mono" title="Tokens Claude Code has received in this turn, as its working line shows them">{tokens >= 1000 ? `${(tokens / 1000).toFixed(1).replace(/\.0$/, '')}k` : tokens} tok</span>}
          {working && !Number.isNaN(sinceMs) && <span className="mono" title={turn ? 'How long this turn has been going' : undefined}>{took(now - sinceMs)}</span>}
        </span>
      </div>
    </>
  );
}

/**
 * Talking to an employee at their desk.
 *
 * What you type is delivered into their real Claude Code session; what comes
 * back is the final message of that turn as Claude Code reported it. Nothing
 * in this thread is generated by Orchestrator.
 */
/** What was read back of the conversation, older than what the office's state carries. */
interface Older {
  messages: Map<string, Message>;
  events: Map<string, OrchestratorEvent>;
  /** The moment the oldest line read back stands at (null: nothing read yet). */
  from: string | null;
  more: boolean;
  loading: boolean;
}
const NO_OLDER: Older = { messages: new Map(), events: new Map(), from: null, more: false, loading: true };
function mergeOlder(o: Older, page: { messages: Message[]; events: OrchestratorEvent[]; from: string | null; more: boolean }): Older {
  const messages = new Map(o.messages);
  const events = new Map(o.events);
  for (const m of page.messages) messages.set(m.id, m);
  for (const ev of page.events) events.set(ev.id, ev);
  // (A page that reaches further back moves the beginning; one that does not leaves it, and whether there is more.)
  const further = !o.from || (page.from !== null && page.from < o.from);
  return { messages, events, from: further ? page.from : o.from, more: further ? page.more : o.more, loading: false };
}
const dayOf = (iso: string) => new Date(iso).toDateString();
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}
/** A line with its id on it (to go to it from a search), outlined when it is the one found. */
function marked(id: string, found: boolean, el: ReactElement<{ className?: string }>) {
  return cloneElement(el as ReactElement<Record<string, unknown>>, { 'data-line-id': id, className: `${el.props.className ?? ''}${found ? ' talk-found-line' : ''}` });
}

/**
 * The release gate, by hand (docs/RELEASE-GATE.md): an owner lets this employee release for an hour — a fix that cannot
 * wait for a ticket — and sees, while it stands open, until when; a click closes it again. Owners only, gate on only.
 */
function LetRelease({ employeeId, name }: { employeeId: string; name: string }) {
  const s = useOffice();
  const owner = s.me?.role === 'owner';
  const on = releaseRulesOf(s.settings ?? {}).on;
  const [until, setUntil] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!owner || !on) return;
    api<{ passes: Array<{ employeeId: string; until: string }> }>('GET', '/release').then(
      (r) => setUntil(r.passes.filter((p) => p.employeeId === employeeId).map((p) => p.until).sort().at(-1) ?? null),
      () => undefined,
    );
  }, [employeeId, owner, on]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [load]);
  if (!owner || !on) return null;
  const time = until ? new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  return until ? (
    <Button small variant="ghost" title={`${name} may push to the protected branches and change production until ${time}. Click to close it now.`} onClick={() => void act(() => api('DELETE', `/employees/${employeeId}/release`), `${name} may not release any more`).then(() => setUntil(null))} data-talk-release="open">
      Release open · {time}
    </Button>
  ) : (
    <Button small title={`Let ${name} push to the protected branches and change production for an hour, without an approved ticket — for a fix that cannot wait. Everything they release is on the record.`} onClick={() => void act(() => api<{ until: string }>('POST', `/employees/${employeeId}/release`, { minutes: 60 }), `${name} may release for an hour`).then((r) => r && setUntil(r.until))} data-talk-release="closed">
      Let release
    </Button>
  );
}

/**
 * The owner lets this employee approve on the board in their place for four hours (the owner, 2026-11-30: "approve for
 * me whatever is needed on the board" was refused). Owners only; a click again takes it back.
 */
function StandIn({ employeeId, name }: { employeeId: string; name: string }) {
  const s = useOffice();
  const owner = s.me?.role === 'owner';
  const [until, setUntil] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!owner) return;
    api<{ until: string | null }>('GET', `/employees/${employeeId}/stand-in`).then(
      (r) => setUntil(r.until),
      () => undefined,
    );
  }, [employeeId, owner]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [load]);
  if (!owner) return null;
  const time = until ? new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  return until ? (
    <Button small variant="ghost" title={`${name} approves on the board in your place until ${time}. Click to take it back now.`} onClick={() => void act(() => api('DELETE', `/employees/${employeeId}/stand-in`), `${name} no longer approves for you`).then(() => setUntil(null))} data-talk-stand-in="on">
      Approves for you · {time}
    </Button>
  ) : (
    <Button small title={`Let ${name} approve work on the board in your place for 4 hours — your verdicts, releases included; never on work they did. On the record as theirs, in your place.`} onClick={() => void act(() => api<{ until: string }>('POST', `/employees/${employeeId}/stand-in`, { hours: 4 }), `${name} approves for you for 4 hours`).then((r) => r && setUntil(r.until))} data-talk-stand-in="off">
      Approve for me
    </Button>
  );
}

function TalkPanel({ arg, onClose }: { arg: string | null; onClose: () => void }) {
  const s = useOffice();
  const e = arg ? s.employees[arg] : undefined;
  // What is being written stays with this person in this office, as this person — a draft never goes to somebody else.
  const [text, setText] = useDraft(draftKey(serverBase, s.me?.id ?? s.me?.name ?? 'me', arg ?? ''));
  const [asTask, setAsTask] = useState(false);
  // Say it once, or have the office repeat it every so many minutes (a routine).
  const [repeat, setRepeat] = useState({ on: false, minutes: 5 });
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // A pasted screenshot, a dropped or chosen file: they go with the next message.
  const pending = usePendingFiles(arg, (why) => useOffice.getState().toast(why, 'error'));
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // The whole conversation, not only what the office's state still carries (its newest 300 messages of the whole office):
  // read from the server a page at a time going back (`GET /employees/:id/talk`), as the thread is scrolled up.
  const [older, setOlder] = useState<Older>(NO_OLDER);
  const loading = useRef(false);
  const thread = useRef<HTMLDivElement>(null);
  /** Where the thread stood before a page was put in above it: kept there, not thrown to the bottom. */
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const stick = useRef(true);
  const fetchPage = useCallback(
    async (query: string, keepPlace: boolean) => {
      if (!arg || loading.current) return;
      loading.current = true;
      setOlder((o) => ({ ...o, loading: true }));
      try {
        const page = await api<{ messages: Message[]; events: OrchestratorEvent[]; from: string | null; more: boolean }>('GET', `/employees/${arg}/talk?${query}`);
        const el = thread.current;
        if (keepPlace && el) anchor.current = { height: el.scrollHeight, top: el.scrollTop };
        setOlder((o) => mergeOlder(o, page));
      } catch {
        setOlder((o) => ({ ...o, loading: false }));
      } finally {
        loading.current = false;
      }
    },
    [arg],
  );
  useEffect(() => {
    setOlder(NO_OLDER);
    stick.current = true;
    loading.current = false;
    void fetchPage('limit=200', false);
  }, [arg, fetchPage]);
  const earlier = () => older.more && older.from && void fetchPage(`before=${encodeURIComponent(older.from)}&limit=200`, true);

  const lines = useMemo(() => {
    if (!e) return [];
    const out: Line[] = [];
    // (What the office's state has is the newer word on a message — how far it got; what was read back fills in the rest.)
    const msgs = new Map<string, Message>(older.messages);
    for (const m of Object.values(s.messages)) msgs.set(m.id, m);
    for (const m of msgs.values()) {
      // A client of the Rent portal and the employee: their conversation, not this one (Access → Rent shows it).
      if (!isTalkMessage(m, e.id)) continue;
      if (m.channel === 'telegram' && m.chat) out.push({ kind: 'group', id: m.id, ts: m.createdAt, text: m.said ?? m.body, chat: m.chat });
      else out.push({ kind: 'boss', id: m.id, ts: m.createdAt, text: m.said ?? m.body, delivery: m.delivery.status, via: m.delivery.via, files: m.files ?? [], telegram: m.channel === 'telegram' });
    }
    const seen = new Set<string>();
    for (const ev of [...older.events.values(), ...s.events]) {
      if (ev.employeeId !== e.id || seen.has(ev.id) || !isTalkEvent(ev)) continue;
      seen.add(ev.id);
      const d = ev.data as Record<string, any>;
      // (In a group they may choose to stay quiet — nothing to show — or to answer one message: the mark is for Telegram.)
      if (ev.type === 'agent.turn_finished') out.push({ kind: 'reply', id: ev.id, ts: ev.ts, text: talkReply(ev)! });
      else if (ev.type === 'agent.file_given' && d.file?.id && d.file?.name) out.push({ kind: 'file', id: ev.id, ts: ev.ts, file: d.file as SaidFile, caption: typeof d.caption === 'string' ? d.caption : null, taskId: typeof d.taskId === 'string' ? d.taskId : null });
      else if (ev.type === 'task.completed') out.push({ kind: 'note', id: ev.id, ts: ev.ts, text: ev.summary, tone: 'good' });
      else if (ev.type === 'agent.goal' && (d.phase === 'set' || d.phase === 'met' || d.phase === 'stopped')) out.push({ kind: 'note', id: ev.id, ts: ev.ts, text: ev.summary, tone: d.phase === 'met' ? 'good' : d.phase === 'set' ? 'start' : 'bad' });
      else if (ev.type === 'task.blocked' || ev.type === 'task.verification_failed') out.push({ kind: 'note', id: ev.id, ts: ev.ts, text: ev.summary, tone: 'bad' });
      else if (ev.type === 'task.started' || ev.type === 'agent.question' || ev.type === 'agent.status_report') out.push({ kind: 'note', id: ev.id, ts: ev.ts, text: ev.summary, tone: ev.type === 'task.started' ? 'start' : ev.type === 'agent.question' ? 'ask' : 'report' });
    }
    out.sort((a, b) => (a.ts < b.ts ? -1 : 1));
    // An answer to something from Telegram went back there: said under it, so the conversation here reads right.
    let from: string | null = null;
    for (const l of out) {
      if (l.kind === 'group') from = `Telegram · ${l.chat}`;
      else if (l.kind === 'boss') from = l.telegram ? 'Telegram' : null;
      else if (l.kind === 'reply' && from) {
        l.to = from;
        from = null;
      }
    }
    // What a group said, one hand-over after another with no answer between (they stayed quiet): one block, not many.
    const merged: Line[] = [];
    for (const l of out) {
      const prev = merged[merged.length - 1];
      if (l.kind === 'group' && prev?.kind === 'group' && prev.chat === l.chat) merged[merged.length - 1] = { ...prev, text: `${prev.text}\n${l.text}`, ts: l.ts };
      else merged.push(l);
    }
    return merged;
  }, [e, s.messages, s.events, older]);

  // Searching the whole conversation (the button, or Ctrl/⌘ F): on the server; Enter older, Shift+Enter newer.
  const [finding, setFinding] = useState(false);
  const [fq, setFq] = useState('');
  const fSettled = useSettled(fq.trim());
  const [hits, setHits] = useState<{ q: string; list: Array<{ id: string; ts: string }>; words: string[]; more: boolean } | null>(null);
  const [hitAt, setHitAt] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);
  const findBox = useRef<HTMLInputElement>(null);
  const closeFind = () => (setFinding(false), setFq(''), setHits(null), setFocus(null));
  useEffect(() => closeFind(), [arg]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!finding || !fSettled || !arg) return setHits(null);
    let gone = false;
    api<{ hits: Array<{ id: string; ts: string }>; words: string[]; more: boolean }>('POST', `/employees/${arg}/talk/search`, { q: fSettled, limit: 500 }).then(
      (r) => {
        if (gone) return;
        setHits({ q: fSettled, list: r.hits, words: r.words, more: r.more });
        setHitAt(0);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [finding, fSettled, arg]);
  const hit = hits?.list[hitAt] ?? null;
  // The line a hit is (a group's lines one after another are one block: the block it fell into).
  const lineOf = (h: { id: string; ts: string }) => lines.find((l) => l.id === h.id) ?? lines.find((l) => l.ts >= h.ts) ?? null;
  useEffect(() => {
    if (!hit) return setFocus(null);
    stick.current = false;
    // Older than what is read back: everything from it on is read, so it and all after it are there.
    if (!older.from || hit.ts < older.from) void fetchPage(`since=${encodeURIComponent(hit.ts)}`, false);
  }, [hit?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusLine = hit && (!older.from || hit.ts >= older.from) ? lineOf(hit) : null;
  useEffect(() => setFocus(focusLine?.id ?? null), [focusLine?.id]);
  useLayoutEffect(() => {
    if (focus) thread.current?.querySelector(`[data-line-id="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'center' });
  }, [focus]);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        setFinding(true);
        window.setTimeout(() => findBox.current?.select(), 0);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useFoundMarks(thread, finding ? (hits?.words ?? []) : [], 'talk-found', [lines, finding, hits]);

  // New lines at the bottom keep the thread there — unless you scrolled up to read; a page put in above keeps your place.
  const lastId = lines[lines.length - 1]?.id;
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    if (anchor.current) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height);
      anchor.current = null;
      return;
    }
    if (stick.current && !focus) bottom.current?.scrollIntoView({ block: 'end' });
  }, [lines.length, lastId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setTimeout(() => input.current?.focus(), 30);
  }, [arg]);
  // The box grows with what is written, up to a few lines, then scrolls.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  if (!e) return null;
  const session = sessionOfEmployee(s.sessions, e.id);
  const live = !!session && (session.status === 'running' || session.status === 'starting');
  const activity = activityOf(session);
  const project = s.projects[e.projectId ?? ''];
  const task = currentTaskOf(s.tasks, e.id);
  const questions = openQuestionsOf(s.questions, e.id);
  const folder = project?.workspace === 'in_place' ? project.repoPath : (session?.cwd ?? e.workingDir ?? project?.repoPath ?? null);
  const hooks = !session || session.capabilities.hooks;
  // While they are at something, an empty box offers to stop them where Send stands (as a chat's stop button).
  const working = live && (session?.inTurn === true || WORKING.has(activity));

  const send = async () => {
    const body = text.trim();
    const withFiles = pending.files.length > 0;
    if ((!body && !withFiles) || busy) return;
    // `/goal …`, as in Claude Code: a goal they keep working toward until it holds (`/goal clear` takes it away).
    const goal = withFiles ? null : goalCommand(body);
    if (goal?.kind === 'show') return s.toast(goalNow(e), 'info');
    if (goal) {
      setBusy(true);
      const done = await act(() => (goal.kind === 'set' ? setGoal(e.id, goal.condition, null) : clearGoal(e.id)), goal.kind === 'set' ? `${e.name} has the goal: they keep at it until it holds` : `${e.name}'s goal is cleared`);
      setBusy(false);
      if (done !== undefined) setText('');
      return;
    }
    if (repeat.on && withFiles) return s.toast('A repeated instruction is words only. Take the files out, or send this once.', 'error');
    if (asTask && !body) return s.toast('A task needs a line that says what to do.', 'error');
    setBusy(true);
    try {
      // Repeated by the office from now on: the first run is now, and the office starts their session for it itself.
      if (repeat.on) {
        if (await createRoutine(e.id, e.name, body, repeat.minutes)) {
          setText('');
          setRepeat({ on: false, minutes: repeat.minutes });
        }
        return;
      }
      // Talking to someone who is not at their desk yet brings them in.
      if (!live && e.hostId) await api('POST', `/employees/${e.id}/start`, {});
      if (asTask && e.projectId) {
        const first = body.split('\n')[0]!;
        const made = await api<{ id: string }>('POST', '/tasks', { projectId: e.projectId, title: first.length > 90 ? `${first.slice(0, 87)}…` : first, description: body, assigneeId: e.id });
        // On a task the files are the task's: kept with it, and handed over with it.
        for (const f of pending.files) await uploadFile(made.id, f.file);
        s.toast(`Task created for ${e.name}; it is handed over as soon as they are between turns.`, 'success');
      } else {
        const fileIds = withFiles ? await pending.ready() : [];
        const sent = await api<{ id?: string }>('POST', `/employees/${e.id}/message`, { body, fileIds });
        // I am waiting for what they say back: their answer is announced if I have walked away by then.
        s.asked(e.id, sent?.id ?? null);
      }
      setText('');
      pending.clear();
    } catch (err) {
      s.toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const docCount = s.docs[e.id]?.files.length ?? 0;
  return (
    <Window
      kit
      title={
        <button type="button" className="talk-who" onClick={() => s.openPanel('employee', e.id)} title={`Open ${e.name}'s profile`}>
          <Avatar appearance={e.appearance} size={30} offline={!live} />
          <span>
            {e.name} <span className="muted" style={{ fontWeight: 500 }}>· {e.title}</span>
          </span>
        </button>
      }
      // Under the name: how they are — the same word as in their window and every list — then their folder.
      subtitle={
        <span className="k-line talk-sub" data-talk-state>
          <State {...employeeState(activity, questions.length > 0, machineOffline(s.hosts, e))} />
          {folder ? <span className="mono truncate">{folder}</span> : <span>No folder yet — give them a project or a working directory in their profile.</span>}
        </span>
      }
      onClose={onClose}
      width="min(1180px, 94vw)"
      flush
      actions={
        <>
          {docCount > 0 && (
            <Button small onClick={() => s.openPanel('docs', e.id)} title="The Markdown files in their folder">
              Documents ({docCount})
            </Button>
          )}
          <LetRelease employeeId={e.id} name={e.name} />
          <StandIn employeeId={e.id} name={e.name} />
          {/* Searching what was said and sitting at their terminal: one small group. (Their profile is their name.) */}
          <span className="talk-head-tools">
            <button type="button" className="icon-btn" onClick={() => (finding ? closeFind() : (setFinding(true), window.setTimeout(() => findBox.current?.focus(), 0)))} title="Search the whole conversation (Ctrl/⌘ F)" data-talk-search-open aria-pressed={finding}>
              <Glyph name="search" size={16} />
              <span className="sr-only">Search</span>
            </button>
            <button type="button" className="icon-btn" onClick={() => s.enterWorkstation(e.id)} disabled={!session} title={session ? 'Open terminal: sit at their workstation' : 'No session is running'}>
              <Glyph name="terminal" size={16} />
              <span className="sr-only">Open terminal</span>
            </button>
          </span>
        </>
      }
    >
      <RoutineList employeeId={e.id} />
      <GoalStrip employee={e} />
      {finding && (
        <div className="talk-find" role="search">
          <input
            ref={findBox}
            type="search"
            autoFocus
            value={fq}
            onChange={(ev) => setFq(ev.target.value)}
            onKeyDown={(ev) => {
              const n = hits?.list.length ?? 0;
              if (ev.key === 'Escape') (ev.preventDefault(), ev.stopPropagation(), closeFind());
              else if ((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'ArrowUp') (ev.preventDefault(), n && setHitAt((x) => Math.min(n - 1, x + 1)));
              else if ((ev.key === 'Enter' && ev.shiftKey) || ev.key === 'ArrowDown') (ev.preventDefault(), n && setHitAt((x) => Math.max(0, x - 1)));
            }}
            placeholder={`Search the whole conversation with ${e.name}`}
            aria-label={`Search the whole conversation with ${e.name}`}
            data-talk-find
          />
          <span className="talk-find-count" aria-live="polite" data-talk-find-count>
            {!fq.trim() ? 'Enter: older · Shift+Enter: newer' : !hits || hits.q !== fSettled ? '…' : hits.list.length === 0 ? 'Nothing found' : `${hitAt + 1} of ${hits.list.length}${hits.more ? '+' : ''}`}
          </span>
          <Button small variant="ghost" disabled={!hits || hitAt >= hits.list.length - 1} onClick={() => setHitAt((x) => x + 1)} title="Older (Enter)" data-talk-find-older>
            ↑
          </Button>
          <Button small variant="ghost" disabled={!hits || hitAt <= 0} onClick={() => setHitAt((x) => x - 1)} title="Newer (Shift+Enter)" data-talk-find-newer>
            ↓
          </Button>
          <Button small variant="ghost" onClick={closeFind} aria-label="Close the search">
            ×
          </Button>
        </div>
      )}
      <div
        className="talk-thread"
        ref={thread}
        onScroll={(ev) => {
          const el = ev.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          if (el.scrollTop < 120) earlier();
        }}
        data-talk-thread
      >
        {lines.length === 0 && (
          <div className="empty">
            <strong>Say what you need.</strong>
            <p>
              {e.name} works in {folder ? 'the folder above' : 'their folder'}. Your words go into their real {e.executionMode === 'codex_managed' ? 'Codex' : 'Claude Code'} session; their answer appears here when the turn ends.
            </p>
          </div>
        )}
        {lines.length > 0 && (
          <div className="talk-start" data-talk-start>
            {older.more ? (
              <button type="button" className="k-link" onClick={earlier} disabled={older.loading} data-talk-earlier>
                {older.loading ? 'Reading earlier…' : 'Earlier'}
              </button>
            ) : older.loading ? (
              'Reading…'
            ) : (
              `The beginning of your conversation with ${e.name}`
            )}
          </div>
        )}
        {lines.map((l, i) => [
          dayOf(l.ts) !== (i ? dayOf(lines[i - 1]!.ts) : '') && (
            <div key={`day-${l.id}`} className="talk-day" data-found-skip>
              <span>{dayLabel(l.ts)}</span>
            </div>
          ),
          marked(l.id, focus === l.id, l.kind === 'boss' ? (
            <div key={l.id} className="talk-row talk-row-me">
              <div className="talk-bubble talk-me">
                <SaidFilesOf employeeId={e.id} files={l.files} />
                <div className="pre">{l.text}</div>
                <div className="talk-meta">
                  {clock(l.ts)} ·{' '}
                  {l.telegram && <span className="talk-via" title="Written in Telegram, to their bot">via Telegram · </span>}
                  <span title={l.delivery === 'confirmed' ? 'Claude Code acknowledged receiving it' : l.delivery === 'sent' ? 'Typed into the terminal; not acknowledged (yet)' : l.delivery === 'queued' ? 'Waiting until the session is between turns' : 'Could not be delivered'}>
                    {l.delivery === 'confirmed' ? '✓ received' : l.delivery === 'sent' ? 'sent' : l.delivery === 'queued' ? 'waiting for a free moment…' : l.delivery}
                  </span>
                </div>
              </div>
            </div>
          ) : l.kind === 'group' ? (
            <div key={l.id} className="talk-group" data-talk-group={l.chat}>
              <div className="talk-group-head">
                <span className="talk-group-chat">{l.chat}</span>
                <span className="talk-group-time">Telegram group · {clock(l.ts)}</span>
              </div>
              <div className="pre">{l.text}</div>
            </div>
          ) : l.kind === 'file' ? (
            <div key={l.id} className="talk-row" data-talk-file={l.file.name}>
              <Avatar appearance={e.appearance} size={26} />
              <div className="talk-bubble talk-them">
                {l.taskId ? <TaskFileGiven taskId={l.taskId} file={l.file} caption={l.caption} /> : <GivenFile employeeId={e.id} file={l.file} caption={l.caption} onError={(why) => s.toast(why, 'error')} />}
                <div className="talk-meta">
                  {clock(l.ts)} · {l.taskId && s.tasks[l.taskId] ? `left on ${s.tasks[l.taskId]!.key}` : 'a file from them'}
                </div>
              </div>
            </div>
          ) : l.kind === 'reply' ? (
            <div key={l.id} className="talk-row">
              <Avatar appearance={e.appearance} size={26} />
              <div className="talk-bubble talk-them">
                <Markdown text={l.text} />
                <div className="talk-meta">
                  {clock(l.ts)} · {l.to ? <span className="talk-via">sent to {l.to}</span> : 'from their session'}
                </div>
              </div>
            </div>
          ) : (
            <div key={l.id} className={`talk-note talk-note-${l.tone}`}>
              <span className="talk-note-word">{NOTE_WORD[l.tone]}</span>
              <span className="talk-note-time">{clock(l.ts)}</span>
              <span>{withKeys(l.text).map((p, i) => (p.key ? <span key={i} className="talk-key">{p.text}</span> : p.text))}</span>
            </div>
          )),
        ])}
        {questions.map((q) => (
          <div key={q.id} className="card" style={{ margin: '4px 0' }}>
            <QuestionBody q={q} />
          </div>
        ))}
        {waitingForLines(s, e.id).map((line) => (
          <div key={line} className="talk-note talk-note-info">{line}</div>
        ))}
        {!hooks && live && <div className="talk-note talk-note-info">This session has no hooks, so replies cannot be captured here — open the terminal to read them.</div>}
        <div ref={bottom} />
      </div>
      {live && <LiveLine name={e.name} activity={activity} detail={session?.activityDetail ?? null} saying={session?.saying ?? null} since={session?.activitySince ?? null} working={WORKING.has(activity)} task={task} pulse={session?.pulse ?? null} />}
      <div
        className={`talk-compose ${over ? 'talk-compose-over' : ''}`}
        onDragOver={(ev) => {
          if (![...ev.dataTransfer.types].includes('Files')) return;
          ev.preventDefault();
          if (!over) setOver(true);
        }}
        onDragLeave={(ev) => !ev.currentTarget.contains(ev.relatedTarget as Node | null) && setOver(false)}
        onDrop={(ev) => (setOver(false), pending.onDrop(ev))}
      >
        {/* One box, as in a chat: what goes with the message on top, the words, and under them the few things a message can be. */}
        <div className="talk-box" onMouseDown={(ev) => ev.target === ev.currentTarget && (ev.preventDefault(), input.current?.focus())}>
          <PendingStrip files={pending.files} onRemove={pending.remove} onRetry={pending.retry} />
          {(asTask || repeat.on) && (
            <div className="talk-modes">
              {asTask && !repeat.on && (
                <span className="talk-mode" data-talk-mode="task" title="A task is tracked on the board and only counts as done after Orchestrator verifies it">
                  <TaskGlyph />
                  Tracked as a task in {s.projects[e.projectId ?? '']?.name ?? 'their project'}
                  {task ? ` after ${task.key}` : ''} · {e.name} does it · done only once it is checked
                  <button type="button" className="talk-mode-x" aria-label="Send it as a message instead" onClick={() => setAsTask(false)}>
                    ×
                  </button>
                </span>
              )}
              {repeat.on && (
                <span className="talk-mode" data-talk-mode="repeat" title={`The office hands this to ${e.name} again and again, each time they are between turns. A run that finds them busy is skipped.`}>
                  <RepeatGlyph />
                  Repeat every
                  <input
                    className="routine-minutes"
                    type="number"
                    min={ROUTINE_LIMITS.minMinutes}
                    max={ROUTINE_LIMITS.maxMinutes}
                    step={1}
                    value={repeat.minutes}
                    aria-label="Minutes between runs"
                    onChange={(ev) => setRepeat({ on: true, minutes: Math.max(ROUTINE_LIMITS.minMinutes, Math.min(ROUTINE_LIMITS.maxMinutes, Math.round(Number(ev.target.value)) || ROUTINE_LIMITS.defaultMinutes)) })}
                  />
                  min
                  <button type="button" className="talk-mode-x" aria-label="Say it once instead" onClick={() => setRepeat({ on: false, minutes: repeat.minutes })}>
                    ×
                  </button>
                </span>
              )}
            </div>
          )}
          <textarea
            ref={input}
            value={text}
            rows={1}
            aria-label={`Message ${e.name}`}
            title="Enter sends · Shift+Enter for a new line · paste a screenshot with Ctrl+V · /goal … keeps them at it until it holds"
            placeholder={live ? `Message ${e.name}…` : `${e.name} is not at their desk — a message starts their session`}
            onChange={(ev) => setText(ev.target.value)}
            onPaste={pending.onPaste}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && !ev.shiftKey) {
                ev.preventDefault();
                void send();
              }
            }}
          />
          <div className="talk-tools">
            <input ref={picker} type="file" multiple hidden onChange={(ev) => (pending.add([...(ev.target.files ?? [])]), (ev.target.value = ''))} />
            <button type="button" className="talk-tool" data-talk-tool="attach" aria-label="Attach files" title="Attach a picture or a document. A screenshot can simply be pasted (Ctrl+V), and files dropped here." onClick={() => picker.current?.click()}>
              <ClipGlyph />
            </button>
            <button
              type="button"
              className="talk-tool"
              data-talk-tool="task"
              aria-pressed={asTask && !repeat.on}
              aria-label="Track as a task"
              disabled={!e.projectId || repeat.on}
              title={e.projectId ? `Track as a task${task ? ` (after ${task.key})` : ''}: on the board, and only done after Orchestrator verifies it` : 'A task needs a project: give them one in their profile'}
              onClick={() => setAsTask(!asTask)}
            >
              <TaskGlyph />
            </button>
            <button type="button" className="talk-tool" data-talk-tool="repeat" aria-pressed={repeat.on} aria-label="Repeat every few minutes" title={`Repeat: the office hands this to ${e.name} every few minutes (a routine)`} onClick={() => setRepeat({ on: !repeat.on, minutes: repeat.minutes })}>
              <RepeatGlyph />
            </button>
            <span className="talk-tools-gap" />
            {working && !text.trim() && !pending.files.length ? (
              <button type="button" className="talk-send talk-stop" data-talk-tool="pause" title="Stops what they are doing right now. They do nothing more until you resume them." onClick={() => act(() => api('POST', `/employees/${e.id}/pause`, {}), `${e.name} paused`)}>
                <StopGlyph />
                <span className="talk-sr">Pause {e.name}</span>
              </button>
            ) : (
              <button type="button" className="talk-send" data-talk-tool="send" disabled={(!text.trim() && !pending.files.length) || busy || (!live && !e.hostId)} title={repeat.on ? 'Make it a routine (Enter)' : asTask ? 'Create the task (Enter)' : 'Send (Enter)'} onClick={send}>
                <SendGlyph />
                <span className="talk-sr">{repeat.on ? 'Repeat' : asTask ? 'Assign' : 'Send'}</span>
              </button>
            )}
          </div>
        </div>
        {repeat.on && <RepeatHint name={e.name} />}
      </div>
    </Window>
  );
}

registerPanel('talk', TalkPanel);
