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
  const session = sessionOfEmployee(sessions, e.id);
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

  return (
    <div className="conv" data-conversation>
      <div
        className="conv-list"
        ref={list}
        onScroll={(ev) => {
          const el = ev.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {!sid && <div className="conv-empty">Not running: start their session to talk with them here.</div>}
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
