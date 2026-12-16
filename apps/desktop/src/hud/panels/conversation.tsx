/**
 * The conversation tab of an employee's window — the Builder window (docs/plans/BUILDERS.md, phase 3): the employee's
 * Claude Code conversation as it reads in Claude Code itself. What the person wrote, what the agent said, its thinking
 * folded, every tool call as one line that opens to its input and result, the todo list, what its helpers did marked
 * as theirs — and a box to write in, with Esc to interrupt the turn under way. Read from the transcript on the
 * employee's machine, a piece at a time (`GET /sessions/:id/chat`); secrets are redacted there.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Employee } from '@orchestrator/contracts';
import { Button, Markdown } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { sessionOfEmployee, useOffice } from '../../lib/store.ts';
import { act } from '../core.tsx';
import { chatRows, type ChatEntryView } from '../../lib/conversation.ts';

/** How often a window asks for what is new (ms). */
const EVERY_MS = 2000;
/** At most this many entries are kept in a window: the newest. */
const KEEP = 1500;

export function ConversationTab({ e }: { e: Employee }) {
  const sessions = useOffice((s) => s.sessions);
  // (Only a session that runs: an ended one's conversation is picked up again from the list of their folder's.)
  const found = sessionOfEmployee(sessions, e.id);
  const session = found && (found.status === 'running' || found.status === 'starting') ? found : null;
  const sid = session?.id ?? null;
  const [entries, setEntries] = useState<ChatEntryView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const next = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    setEntries([]);
    next.current = null;
    if (!sid) return;
    let stop = false;
    const pull = async () => {
      try {
        const r = await api<{ entries: ChatEntryView[]; next: number; none?: boolean }>('GET', `/sessions/${sid}/chat${next.current != null ? `?from=${next.current}` : ''}`);
        if (stop) return;
        setError(r.none ? 'No conversation to show yet: it begins with their first turn.' : null);
        next.current = r.next;
        if (r.entries.length) setEntries((prev) => [...prev, ...r.entries].slice(-KEEP));
      } catch (err) {
        if (!stop) setError((err as Error).message);
      }
    };
    void pull();
    const t = setInterval(() => void pull(), EVERY_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [sid]);

  // Follow the newest, unless the person scrolled up to read.
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries]);

  const rows = useMemo(() => chatRows(entries), [entries]);
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    const ok = await act(() => api('POST', `/employees/${e.id}/message`, { body }));
    if (ok !== undefined) setText('');
  };
  const interrupt = () => void act(() => api('POST', `/employees/${e.id}/interrupt`, {}), `${e.name} interrupted`);

  const owner = useOffice((s) => s.me?.role === 'owner');
  return (
    <div className="conv" data-conversation>
      {e.roleKey === 'builder' && owner && <PutLive e={e} />}
      <div
        className="conv-list"
        ref={list}
        onScroll={(ev) => {
          const el = ev.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {!sid && <FolderConversations e={e} />}
        {error && <div className="conv-empty">{error}</div>}
        {rows.map((r) => {
          switch (r.kind) {
            case 'user':
              return (
                <div key={r.key} className={`conv-user${r.side ? ' conv-side' : ''}`} data-entry="user">
                  <span className="conv-caret">&gt;</span>
                  <div className="conv-user-text">{r.text}</div>
                </div>
              );
            case 'assistant':
              return (
                <div key={r.key} className={`conv-said${r.side ? ' conv-side' : ''}`} data-entry="assistant">
                  <span className="conv-dot" />
                  <div className="conv-md">
                    <Markdown text={r.text} />
                  </div>
                </div>
              );
            case 'thinking':
              return (
                <details key={r.key} className={`conv-think${r.side ? ' conv-side' : ''}`} data-entry="thinking">
                  <summary>Thinking…</summary>
                  <pre>{r.text}</pre>
                </details>
              );
            case 'tool':
              return (
                <details key={r.key} className={`conv-tool${r.error ? ' conv-tool-error' : ''}${r.side ? ' conv-side' : ''}`} data-entry="tool">
                  <summary>
                    <span className={`conv-dot ${r.result == null ? 'conv-running' : r.error ? 'conv-err' : 'conv-ok'}`} />
                    <b>{r.name}</b>
                    {r.summary && <span className="conv-arg">({r.summary})</span>}
                    {r.firstLine && <span className="conv-first">⎿ {r.firstLine}</span>}
                  </summary>
                  <pre className="conv-in">{r.input}</pre>
                  {r.result != null && <pre className="conv-out">{r.result}</pre>}
                </details>
              );
            case 'todos':
              return (
                <div key={r.key} className="conv-todos" data-entry="todos">
                  {r.todos.map((t, i) => (
                    <div key={i} className={`conv-todo conv-todo-${t.status}`}>
                      <span>{t.status === 'completed' ? '☒' : t.status === 'in_progress' ? '◐' : '☐'}</span> {t.content}
                    </div>
                  ))}
                </div>
              );
          }
        })}
      </div>
      <div className="conv-box">
        <textarea
          value={text}
          placeholder={sid ? `Write to ${e.name}… (Enter sends, Shift+Enter a new line, Esc interrupts)` : 'Not running'}
          disabled={!sid}
          rows={2}
          onChange={(ev) => setText(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter' && !ev.shiftKey) {
              ev.preventDefault();
              void send();
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              ev.stopPropagation();
              interrupt();
            }
          }}
          data-conversation-input
        />
        <div className="conv-actions">
          <Button small variant="ghost" onClick={interrupt} disabled={!session?.inTurn} title="Stop the turn under way (Esc), as in Claude Code">
            Interrupt
          </Button>
          <Button small onClick={() => void send()} disabled={!sid || !text.trim()}>
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Not running: the Claude Code conversations of their folder, newest first — go on with one (docs/plans/BUILDERS.md,
 * phase 4): it becomes theirs and their session starts with it. A chat somebody had with Claude Code in that folder
 * becomes this employee's.
 */
function FolderConversations({ e }: { e: Employee }) {
  const [list, setList] = useState<Array<{ id: string; at: string; bytes: number; title: string | null; current: boolean }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    api<typeof list>('GET', `/employees/${e.id}/conversations`).then(setList, (err: Error) => setError(err.message));
  }, [e.id]);
  const goOn = async (id: string | null) => {
    setBusy(id ?? 'new');
    if (id) await act(() => api('POST', `/employees/${e.id}/conversations/${id}/adopt`, {}));
    await act(() => api('POST', `/employees/${e.id}/start`, id ? {} : { resume: false }), id ? `${e.name} goes on with that conversation` : `${e.name} started`);
    setBusy(null);
  };
  return (
    <div className="conv-folder" data-folder-conversations>
      <div className="conv-empty">Not running. Start them, or go on with a Claude Code conversation of their folder — it becomes theirs.</div>
      {error && <div className="conv-empty">{error}</div>}
      {list && !list.length && <div className="conv-empty">No Claude Code conversation in their folder yet.</div>}
      {list?.map((c) => (
        <div key={c.id} className="conv-pick" data-conversation-id={c.id}>
          <div className="conv-pick-text">
            <div className="conv-pick-title">{c.title ?? 'A conversation'}{c.current ? ' · theirs' : ''}</div>
            <div className="conv-pick-meta">
              {new Date(c.at).toLocaleString()} · {c.bytes > 1e6 ? `${(c.bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(c.bytes / 1e3))} kB`}
            </div>
          </div>
          <Button small onClick={() => void goOn(c.id)} disabled={!!busy}>
            {busy === c.id ? 'Starting…' : 'Go on with this'}
          </Button>
        </div>
      ))}
      <div className="conv-actions">
        <Button small variant="ghost" onClick={() => void goOn(null)} disabled={!!busy}>
          Start a new conversation
        </Button>
      </div>
    </div>
  );
}

type Release = { phase: string; step: string; version: string; build: string; startedAt: string; endedAt: string | null };
const PHASE: Record<string, string> = { building: 'Building', swapping: 'Swapping in', checking: 'Checking', live: 'Live', 'rolled-back': 'Taken back', failed: 'Failed' };

/**
 * Put live (docs/plans/BUILDERS.md, phase 5): the version the office runs, how the last release went, and the button
 * that builds the Builder's clone on the server and swaps it in — the old version comes back if the new one does not
 * answer. The owners' alone.
 */
function PutLive({ e }: { e: Employee }) {
  const [r, setR] = useState<{ live: { version: string | null; build: string | null }; status: Release | null; log: string[]; cannot: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    let stop = false;
    const pull = () =>
      api<NonNullable<typeof r>>('GET', `/builders/release?employeeId=${e.id}`).then(
        (x) => !stop && setR(x),
        () => undefined,
      );
    void pull();
    const t = setInterval(pull, 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [e.id]);
  if (!r) return null;
  const going = !!r.status && !r.status.endedAt;
  const go = async () => {
    setAsking(false);
    await act(() => api('POST', '/builders/release', { employeeId: e.id }), 'Putting a new version live: the office restarts when it is built');
  };
  return (
    <div className="conv-live" data-put-live>
      <div className="conv-live-row">
        <span className="conv-live-label">Live</span>
        <b>{r.live.version ?? 'from source'}</b>
        {r.live.build && <span className="conv-live-meta">{r.live.build}</span>}
        <span className="conv-live-gap" />
        {r.status && (
          <span className={`conv-live-phase conv-live-${r.status.phase}`} title={r.status.step}>
            {PHASE[r.status.phase] ?? r.status.phase} · {r.status.step}
          </span>
        )}
        {asking ? (
          <>
            <span className="conv-live-meta">Build {e.name}'s clone and restart the office with it?</span>
            <Button small onClick={() => void go()}>
              Yes, put it live
            </Button>
            <Button small variant="ghost" onClick={() => setAsking(false)}>
              No
            </Button>
          </>
        ) : (
          <Button small onClick={() => setAsking(true)} disabled={going || !!r.cannot} title={r.cannot ?? 'Build this clone on the server and swap it in; the version before comes back if it does not answer'}>
            {going ? 'Putting live…' : 'Put live'}
          </Button>
        )}
      </div>
      {r.cannot && !going && <div className="conv-live-meta">{r.cannot}</div>}
      {r.log.length > 0 && (
        <details className="conv-live-log">
          <summary>What it did</summary>
          <pre>{r.log.join('\n')}</pre>
        </details>
      )}
    </div>
  );
}
