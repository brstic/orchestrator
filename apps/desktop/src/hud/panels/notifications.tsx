import { useEffect, useMemo, useState } from 'react';
import type { Notification, Question, QuestionStatus } from '@orchestrator/contracts';
import { Avatar, Button, Window, timeAgo } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { approvalLine, byDay, deliveryWord, newsPicture, oneLine } from '../../lib/inbox.ts';
import { Glyph } from '../glyph.tsx';
import { useOffice } from '../../lib/store.ts';
import { needsYou } from '../../lib/attention.ts';
import { ScopeSwitch, useMineOnly } from '../mine.tsx';
import { act } from '../core.tsx';
import { registerPanel } from './index.tsx';
import { More, EmptyArt } from './kit.tsx';
import { fmtDateTime, humanize, openNotificationTarget, type PanelProps } from './company-shared.tsx';

/**
 * The Inbox (docs/UI-REDESIGN.md, "Inbox"): a queue of what waits for this person's decision — permissions, questions,
 * whoever is stuck until somebody acts — oldest first, in the side panel. A click opens the request itself on top
 * (Back returns here); deciding happens there. What the office told this person (News) and what became of their
 * answers are two more views of the same window, a click away at its foot: they are not decisions, so not the queue.
 */

type TabId = 'needs' | 'all' | 'answered';

/** What a piece of news that waits for somebody is, in the words of the queue. */
const NEED_WORD: Record<string, string> = {
  permission: 'Permission',
  blocked: 'Blocked',
  review: 'Ready for review',
  merge_conflict: 'Merge conflict',
  session_lost: 'Session lost',
  host_disconnected: 'Machine offline',
  host_resources: 'Machine short of resources',
  security: 'Security',
  message: 'Message for you',
  task_assigned: 'Task for you',
};

const STATUS_TIP: Record<QuestionStatus, string> = {
  open: 'Waiting for you',
  answered: 'You replied; delivery to the session is in flight',
  delivered: 'Handed to the runtime (hook output written, tool result returned or keys sent) — not yet acknowledged',
  confirmed: 'The runtime acknowledged it: the answer really arrived',
  failed: 'The answer could not be delivered',
  superseded: 'Resolved elsewhere (for example answered directly in the terminal) or timed out',
};

/** How many lines of news stand in the window before "show more". */
const NEWS_STEP = 40;

/** A piece of news: one line. A small picture says what kind it is (coloured only when it is a warning); bold while it is new; a click goes to what it is about. */
function News({ n, onClose, need = false }: { n: Notification; onClose: () => void; need?: boolean }) {
  const tone = n.severity === 'critical' ? 'bad' : n.severity === 'warning' ? 'warn' : n.severity === 'success' ? 'good' : null;
  const body = oneLine(n.body, 120);
  return (
    <div className={`k-row k-row-sm k-row-click ${n.resolvedAt ? 'k-dim' : ''}`} role="button" tabIndex={0} onClick={() => openNotificationTarget(n) && onClose()} onKeyDown={(ev) => ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ') && openNotificationTarget(n) && onClose()} data-news={n.id} title={n.body || undefined}>
      <span className={`k-row-icon k-row-icon-sm ${tone ? `k-row-icon-${tone}` : ''}`} title={humanize(n.kind)} aria-hidden>
        <Glyph name={newsPicture(n.kind)} size={13} />
      </span>
      {need ? (
        // In the queue: what it is and who, then what it says — on two lines, nothing cut that is needed to decide.
        <span className="k-main">
          <span className="k-title k-title-sm">
            {n.title}
            <span className="k-title-note">{NEED_WORD[n.kind] ?? humanize(n.kind)}</span>
          </span>
          {body && <span className="k-sub ibx-two">{body}</span>}
        </span>
      ) : (
        <span className="k-main">
          <span className="k-title k-title-sm" style={n.readAt ? undefined : { fontWeight: 650 }}>
            {n.title}
            {body && <span className="k-title-note">{body}</span>}
          </span>
        </span>
      )}
      <span className="k-aside" title={fmtDateTime(n.createdAt)}>
        {need ? timeAgo(n.createdAt) : `${humanize(n.kind)} · ${timeAgo(n.createdAt)}`}
      </span>
      {!n.resolvedAt && (
        <button
          type="button"
          className="k-x"
          onClick={(ev) => {
            ev.stopPropagation();
            void act(() => api('POST', `/notifications/${n.id}/resolve`, {}));
          }}
          title="Dismiss: it is dealt with"
          aria-label={`Dismiss: ${n.title}`}
        >
          ✕
        </button>
      )}
    </div>
  );
}

/** Somebody asks, or asks to be allowed: who, what in one line, since when — and a click opens it, on top, to be decided. */
function Asking({ q }: { q: Question }) {
  const e = useOffice((s) => (q.employeeId ? s.employees[q.employeeId] : undefined));
  const task = useOffice((s) => (q.taskId ? s.tasks[q.taskId] : undefined));
  const approval = q.kind === 'permission';
  return (
    <button type="button" className="k-row ibx-row" onClick={() => useOffice.getState().openPanel('question', q.id)} data-asking={q.id} title={q.text}>
      {e ? <Avatar appearance={e.appearance} size={32} /> : <span className="k-dot k-dot-busy" aria-hidden />}
      <span className="k-main">
        <span className="k-title">
          {e ? e.name : 'The office'}
          <span className="k-title-note">
            {approval ? 'Permission requested' : q.kind === 'trust_prompt' ? 'Needs a decision' : 'Question'}
            {task ? ` · ${task.key}` : ''}
          </span>
        </span>
        <span className={`k-sub ${approval ? 'k-mono' : 'ibx-two'}`}>{approval ? approvalLine(q.tool, q.text) : oneLine(q.text, 200)}</span>
      </span>
      <span className="k-aside" title={`${fmtDateTime(q.createdAt)} · via ${humanize(q.channel)}`}>
        {timeAgo(q.createdAt)}
      </span>
    </button>
  );
}

function NotificationsPanel({ arg, onClose }: PanelProps) {
  const questionsById = useOffice((s) => s.questions);
  const notificationsById = useOffice((s) => s.notifications);
  const employees = useOffice((s) => s.employees);
  // `openPanel('notifications', 'all' | 'answered')` opens that view; without one it is the queue.
  const tab: TabId = arg === 'all' || arg === 'answered' ? arg : 'needs';
  const open_ = (view: TabId) => useOffice.getState().openPanel('notifications', view === 'needs' ? null : view);
  const [newsShown, setNewsShown] = useState(NEWS_STEP);

  // One's own first: on "Mine" the Inbox holds what waits for this person — their employees, their tasks, their
  // machines — and "Everyone" brings the rest of the office back. (The same switch as Team, Tasks and Projects.)
  const mineOnly = useMineOnly();
  const keep = mineOnly ?? (() => true);
  const scopeKey = mineOnly ? 'mine' : 'all';

  /** What "read" covers: what this Inbox shows — the whole office's only on "Everyone". */
  const shownIds = (): string[] | 'all' => (mineOnly ? Object.values(useOffice.getState().notifications).filter((n) => !n.readAt && mineOnly(n)).map((n) => n.id) : 'all');
  // Opening the inbox counts as reading it — but only once it has actually been looked at.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const ids = shownIds();
      const unread = ids === 'all' ? Object.values(useOffice.getState().notifications).some((n) => !n.readAt) : ids.length > 0;
      if (unread) void api('POST', '/notifications/read', { ids }).catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const questions = useMemo(() => Object.values(questionsById).filter(keep), [questionsById, scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const notifications = useMemo(() => Object.values(notificationsById).filter(keep).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), [notificationsById, scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { questions: open, stuck, count: needCount } = useMemo(() => needsYou(questionsById, notificationsById, mineOnly, useOffice.getState().me), [questionsById, notificationsById, scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Whoever asks to be allowed something stands still until told: those first, then the questions.
  const approvals = open.filter((q) => q.kind === 'permission');
  const asked = open.filter((q) => q.kind !== 'permission');
  const answered = questions
    .filter((q) => q.status !== 'open')
    .sort((a, b) => ((a.answeredAt ?? a.createdAt) < (b.answeredAt ?? b.createdAt) ? 1 : -1))
    .slice(0, 60);
  const live = notifications.filter((n) => !n.resolvedAt);
  const dismissed = notifications.filter((n) => !!n.resolvedAt);
  const unread = notifications.filter((n) => !n.readAt).length;
  // Oldest first in every group, so what is under the pointer does not move when something new comes in.
  const waiting = [...stuck].sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1));
  const kinds = [approvals.length > 0, asked.length > 0, waiting.length > 0].filter(Boolean).length;

  return (
    <Window kit title={tab === 'all' ? 'News' : tab === 'answered' ? 'Your answers' : 'Inbox'} onClose={onClose} width={400} flush>
      <div className="k-body" data-inbox={tab} data-inbox-scope={scopeKey}>
        <ScopeSwitch what="inbox" />
        {tab === 'needs' && (
          <div className="k-stack">
            {needCount === 0 && <div className="ibx-none">{mineOnly ? 'You’re all caught up — nothing of yours waits for you.' : 'You’re all caught up.'}</div>}
            {approvals.length > 0 && (
              <section className="k-section">
                {kinds > 1 && <div className="k-label">Permissions · {approvals.length}</div>}
                <div className="k-group">
                  {approvals.map((q) => (
                    <Asking key={q.id} q={q} />
                  ))}
                </div>
              </section>
            )}
            {asked.length > 0 && (
              <section className="k-section">
                {kinds > 1 && <div className="k-label">Questions · {asked.length}</div>}
                <div className="k-group">
                  {asked.map((q) => (
                    <Asking key={q.id} q={q} />
                  ))}
                </div>
              </section>
            )}
            {waiting.length > 0 && (
              <section className="k-section">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  {kinds > 1 ? <div className="k-label">Waiting for you to act · {waiting.length}</div> : <span />}
                  <Button small variant="ghost" className="k-quiet" title="Dismiss all of these; they stay under News → dismissed until you delete them" onClick={() => act(() => api('POST', '/notifications/resolve', { ids: waiting.map((n) => n.id) }), `${waiting.length} dismissed`)} data-inbox-dismiss-waiting>
                    Dismiss all
                  </Button>
                </div>
                <div className="k-group">
                  {waiting.map((n) => (
                    <News key={n.id} n={n} onClose={onClose} need />
                  ))}
                </div>
              </section>
            )}
            {/* Not decisions, so not in the queue: what the office told you, and what became of your answers. */}
            <div className="ibx-more">
              <button type="button" className="k-link" onClick={() => open_('all')} data-inbox-go="all">
                News{unread ? ` · ${unread} new` : ''}
              </button>
              {unread > 0 && (
                <button type="button" className="k-link" onClick={() => act(() => api('POST', '/notifications/read', { ids: shownIds() }), 'All marked read')} data-inbox-read-all>
                  Mark all read
                </button>
              )}
              <button type="button" className="k-link" onClick={() => open_('answered')} data-inbox-go="answered">
                Your answers
              </button>
            </div>
          </div>
        )}

        {tab === 'all' && (
          <div className="k-stack">
            {notifications.length === 0 ? (
              <div className="k-empty">
                <EmptyArt name="bell" />
                <div className="k-title">No news yet</div>
                <div className="k-text">A task finished, somebody blocked, a machine gone — newest first.</div>
              </div>
            ) : (
              <>
                <div className="k-head">
                  <div className="k-sub">
                    {unread > 0 ? `${unread} new · ` : ''}
                    {live.length} to look at{dismissed.length ? ` · ${dismissed.length} dismissed` : ''}
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <Button small variant="ghost" className="k-quiet" disabled={unread === 0} onClick={() => act(() => api('POST', '/notifications/read', { ids: shownIds() }), mineOnly ? 'Your notifications marked read' : 'All notifications marked read')} data-inbox-read-all>
                      Mark all read
                    </Button>
                    <Button small variant="ghost" className="k-quiet" disabled={live.length === 0} title="Dismiss everything shown here; it stays under “dismissed” until you delete it" onClick={() => act(() => api('POST', '/notifications/resolve', { ids: live.map((n) => n.id) }), `${live.length} dismissed`)} data-inbox-dismiss-all>
                      Dismiss all
                    </Button>
                  </div>
                </div>
                {live.length === 0 && <div className="k-sub">Everything has been dismissed.</div>}
                {byDay(live.slice(0, newsShown)).map((g) => (
                  <section key={g.day} className="k-section">
                    <div className="k-label">{g.day}</div>
                    <div className="k-group">
                      {g.rows.map((n) => (
                        <News key={n.id} n={n} onClose={onClose} />
                      ))}
                    </div>
                  </section>
                ))}
                {live.length > newsShown && (
                  <button type="button" className="k-link" style={{ alignSelf: 'flex-start' }} onClick={() => setNewsShown((n) => n + NEWS_STEP)}>
                    Show {Math.min(NEWS_STEP, live.length - newsShown)} more
                  </button>
                )}
                {dismissed.length > 0 && (
                  <More summary={`${dismissed.length} dismissed`}>
                    <Button small variant="ghost" className="k-quiet" style={{ alignSelf: 'flex-start' }} onClick={() => act(() => api('POST', '/notifications/delete', { ids: dismissed.map((n) => n.id) }), `${dismissed.length} deleted`)} data-inbox-delete-dismissed>
                      Delete all {dismissed.length} dismissed
                    </Button>
                    <div className="k-group">
                      {dismissed.slice(0, NEWS_STEP).map((n) => (
                        <News key={n.id} n={n} onClose={onClose} />
                      ))}
                    </div>
                  </More>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'answered' && (
          <div className="k-stack">
            {answered.length === 0 ? (
              <div className="k-empty">
                <EmptyArt name="chat" />
                <div className="k-title">Nothing answered yet</div>
                <div className="k-text">What you answered and decided is kept here, each with whether your answer reached the employee.</div>
              </div>
            ) : (
              <>
                <div className="k-text">Newest first. Queued, Sent, Confirmed: how far each answer got.</div>
                <div className="k-group">
                  {answered.map((q) => {
                    const e = q.employeeId ? employees[q.employeeId] : undefined;
                    const reply = q.kind === 'permission' ? (q.decision ? `${q.decision === 'allow' ? 'Allowed' : 'Denied'}${q.answer ? ` — ${q.answer}` : ''}` : null) : (q.answer ?? (q.answers ? Object.values(q.answers).join(' · ') : null));
                    const fared = deliveryWord(q.status, q.notRun);
                    return (
                      <button key={q.id} type="button" className="k-row ibx-row" onClick={() => useOffice.getState().openPanel('question', q.id)} data-answered={q.id} title={q.text}>
                        {e ? <Avatar appearance={e.appearance} size={32} /> : <span className="k-dot k-dot-off" aria-hidden />}
                        <span className="k-main">
                          <span className="k-title k-title-sm">
                            {e?.name ?? 'The office'}
                            <span className="k-title-note">{timeAgo(q.confirmedAt ?? q.deliveredAt ?? q.answeredAt ?? q.createdAt)}</span>
                          </span>
                          <span className="k-sub">{q.kind === 'permission' ? approvalLine(q.tool, q.text) : oneLine(q.text, 90)}</span>
                          <span className="k-sub">
                            {reply ? `You: ${oneLine(reply, 80)}` : 'No reply from you was recorded.'} ·{' '}
                            <span className={fared.tone === 'bad' ? 'bad' : undefined} title={q.deliveryDetail ?? STATUS_TIP[q.status]} data-delivery={q.status}>
                              {fared.word}
                            </span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </Window>
  );
}
registerPanel('notifications', NotificationsPanel);
