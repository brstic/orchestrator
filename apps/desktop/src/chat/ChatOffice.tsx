import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from '@orchestrator/ui';
import { api, connection, serverBase, setToken } from '../lib/api.ts';
import { activityOf, loadAccounts, machineOffline, openQuestionsOf, sessionOfEmployee, startConnection, useOffice, type PanelId } from '../lib/store.ts';
import { loadPrefs, usePrefs } from '../lib/prefs.ts';
import { useTheme } from '../lib/theme.ts';
import { startHere } from '../lib/here.ts';
import { needsYou } from '../lib/attention.ts';
import { employeeState, byAttention } from '../lib/my-work.ts';
import { mayOpenPanel } from '../lib/visitor-panels.ts';
import { GROUPS, LABEL, VIEWS } from '../lib/menu.ts';
import { leaveHere, startPush } from '../lib/push.ts';
import { chatTeam, matchesWords, opensOnTap } from './chat-team.ts';
import { CommandBar, ConfirmDialog, DoorBell, Toasts, Workstation } from '../hud/core.tsx';
import { Icon } from '../hud/menu.tsx';
import { arcadeStands } from '../arcade/stands.ts';
import { PanelHost } from '../hud/panels/index.tsx';
import '../hud/panels/all.ts';
import '../redesign.css';
import { PhoneTabs, usePhoneOffice, type PhoneView } from '../phone/PhoneOffice.tsx';
import { starting, useStart } from '../start/start.ts';
import './chat.css';

/**
 * The office as a chat (docs/CHAT-VIEW.md): the same office, the same sign-in and the same windows — every setting there is —
 * without the 3D room. A side bar like the Rent portal's (the team, each with their state and a new answer marked; the
 * office's windows under it); beside it, the conversation with whoever is chosen, or the window that is open.
 */

const EntrancePage = lazy(() => import('../entrance/EntrancePage.tsx'));

/** Nobody is signed in: the office's own door (its sign-in), here at /chat — signed in, this page is the chat. */
function ChatEntrance() {
  const [door, setDoor] = useState<{ office: string; showcase?: boolean } | null>(null);
  const [ownToken, setOwnToken] = useState(false);
  const [token, setTokenText] = useState('');
  useEffect(() => {
    let live = true;
    fetch(`${serverBase}/knock`, { cache: 'no-store' })
      .then(async (r) => (r.ok ? await r.json() : null))
      .then((j) => {
        if (!live) return;
        // No door here (the office's own computer, or a server without one): the owner token is asked for, as in the office.
        if (!j?.orchestrator) setOwnToken(true);
        setDoor({ office: String(j?.office || 'The office'), showcase: j?.showcase === true });
      })
      .catch(() => {
        if (!live) return;
        setOwnToken(true);
        setDoor({ office: 'The office' });
      });
    return () => void (live = false);
  }, []);
  if (!door) return <div className="login" />;
  if (ownToken)
    return (
      <div className="login">
        <div className="glass login-card col" style={{ gap: 14 }}>
          <h1>{door.office}</h1>
          <p className="small">Enter the owner token to open the office as a chat.</p>
          <input type="password" placeholder="orch_owner_…" value={token} onChange={(e) => setTokenText(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && token.trim() && (setToken(token.trim()), connection.connect())} />
        </div>
      </div>
    );
  return (
    <Suspense fallback={<div className="login" />}>
      <EntrancePage office={door.office} onOwnToken={() => setOwnToken(true)} showcase={door.showcase} />
    </Suspense>
  );
}

/** What draws in 3D or is played with keys, and the TV (a layer of the 3D office): the 3D is never loaded on a phone (docs/PHONE.md). */
const NOT_ON_A_PHONE = new Set<PanelId>(['character', 'arcade', 'tv']);

/** The windows of the office, in the menu's groups, as this person may open them. */
function useWindows(phone = false): Array<{ title: string; items: Array<{ id: PanelId; label: string }> }> {
  const role = useOffice((s) => s.me?.role);
  const me = useOffice((s) => s.me);
  const arcade = useOffice((s) => arcadeStands(s.layout, s.milestones));
  const visitor = role === 'visitor';
  const hasRoom = !!me && !visitor && !!me.id && me.id !== 'owner';
  const there = (id: PanelId) => mayOpenPanel(role, id) && !(phone && NOT_ON_A_PHONE.has(id)) && (id === 'mine' || id === 'myroom' ? hasRoom : id === 'arcade' ? arcade : true);
  const work: PanelId[] = [...VIEWS, ...(visitor ? [] : (['notifications'] as PanelId[]))];
  return [{ title: 'Work', ids: work }, ...GROUPS.map((g) => ({ title: g.title, ids: g.ids }))]
    .map((g) => ({ title: g.title, items: g.ids.filter(there).map((id) => ({ id, label: id === 'notifications' ? 'Inbox' : (LABEL[id] ?? id) })) }))
    .filter((g) => g.items.length);
}

/** `phone`: the page itself there, and which of its two halves — the people, or everything else (docs/PHONE.md). */
function Sidebar({ phone }: { phone?: PhoneView }) {
  const s = useOffice();
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState(false);
  const windows = useWindows(!!phone);
  const visitor = s.me?.role === 'visitor';
  const opens: PanelId = opensOnTap(s.me?.role);
  const open = s.panel === opens ? s.panelArg : null;
  const team = useMemo(
    () =>
      byAttention(
        chatTeam(Object.values(s.employees), (e) => {
          const session = sessionOfEmployee(s.sessions, e.id);
          const asks = openQuestionsOf(s.questions, e.id);
          return employeeState(activityOf(session), asks, machineOffline(s.hosts, e));
        }),
      ),
    [s.employees, s.sessions, s.questions, s.hosts],
  );
  const shown = team.filter((p) => matchesWords(`${p.name} ${p.title} ${p.project ? (s.projects[p.project]?.name ?? '') : ''}`, q));
  const foundWindows = q.trim() ? windows.flatMap((g) => g.items).filter((w) => matchesWords(w.label, q)) : [];
  const need = visitor ? 0 : needsYou(s.questions, s.notifications, undefined, s.me).count;
  const office = s.settings?.companyName ?? 'The office';
  const go = (panel: PanelId, arg: string | null = null) => {
    s.openPanel(panel, arg, 'root');
    setQ('');
  };
  return (
    <aside className="co-side" aria-label="The office">
      <header className="co-brand">
        <div className="co-brand-text">
          <b className="truncate">{office}</b>
          <span>{phone === 'more' ? 'Everything else' : phone ? 'Your team' : 'Chat view'}</span>
        </div>
        {!phone && (
          <a className="co-3d" href="/" title="Open the office in 3D">
            3D
          </a>
        )}
      </header>
      {!visitor && !phone && (
        <div className="co-quick">
          <button type="button" className="co-btn co-btn-primary" onClick={() => go('task', 'new')}>
            New task
          </button>
          <button type="button" className={`co-btn ${s.panel === 'notifications' ? 'co-on' : ''}`} onClick={() => go('notifications')} title={need ? `${need} waiting for your decision` : 'Nothing waits for you'}>
            Inbox{need > 0 && <span className="co-count">{need}</span>}
          </button>
        </div>
      )}
      <div className="co-search">
        <input type="search" placeholder="Search people and settings" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people and settings" />
      </div>
      <div className="co-scroll">
        {foundWindows.length > 0 && (
          <section className="co-group">
            <h3>Windows</h3>
            {foundWindows.map((w) => (
              <button key={w.id} type="button" className={`co-win ${s.panel === w.id ? 'co-on' : ''}`} onClick={() => go(w.id)}>
                <Icon id={w.id} size={16} />
                <span>{w.label}</span>
              </button>
            ))}
          </section>
        )}
        {phone !== 'more' && (<section className="co-group" aria-label="Your team">
          <h3>Team · {team.length}</h3>
          {shown.map((p) => {
            const reply = s.replies[p.id];
            return (
              <button key={p.id} type="button" className={`co-person ${open === p.id ? 'co-on' : ''}`} onClick={() => go(opens, p.id)} data-employee={p.id}>
                <span className="co-face">
                  <Avatar appearance={p.appearance} size={34} offline={p.state.dot === 'off'} />
                  <i className={`co-dot co-dot-${p.state.dot}`} aria-hidden />
                </span>
                <span className="co-who">
                  <span className="co-name">
                    <b className="truncate">{p.name}</b>
                    {reply && <i className="co-new" title="A new answer" aria-label="new answer" />}
                  </span>
                  <span className={`co-line truncate ${p.state.tone === 'calm' ? '' : `co-${p.state.tone}`}`}>{reply ? reply.text.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').slice(0, 90) || 'answered' : `${p.state.word}${p.state.waits ? ' · waits for an owner' : ''} · ${p.title}`}</span>
                </span>
              </button>
            );
          })}
          {!shown.length && <p className="co-empty">{q.trim() ? 'Nobody matches.' : 'Nobody works here yet.'}</p>}
        </section>)}
        {!q.trim() && phone !== 'team' &&
          windows.map((g) => (
            <section className="co-group" key={g.title}>
              <h3>{g.title}</h3>
              {g.items.map((w) => (
                <button key={w.id} type="button" className={`co-win ${s.panel === w.id ? 'co-on' : ''}`} onClick={() => go(w.id)}>
                  <Icon id={w.id} size={16} />
                  <span>{w.label}</span>
                  {w.id === 'notifications' && need > 0 && <span className="co-count">{need}</span>}
                </button>
              ))}
            </section>
          ))}
      </div>
      {phone !== 'team' && (<footer className="co-me">
        <button type="button" className="co-me-btn" onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
          <span className="co-me-face" aria-hidden>{(s.me?.name ?? '?').slice(0, 1).toUpperCase()}</span>
          <span className="co-who">
            <b className="truncate">{s.me?.name}</b>
            <span className="co-line">{s.me?.role}</span>
          </span>
        </button>
        {menu && (
          <div className="co-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => (setMenu(false), go('settings'))}>
              Settings
            </button>
            {!phone && (
              <a role="menuitem" href="/">
                Open the office in 3D
              </a>
            )}
            {s.me?.id !== 'owner' && (
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  await api('POST', '/logout').catch(() => undefined);
                  await leaveHere();
                }}
              >
                Sign out
              </button>
            )}
          </div>
        )}
      </footer>)}
    </aside>
  );
}

function Empty() {
  const name = useOffice((s) => s.me?.name);
  return (
    <div className="co-blank">
      <h2>Hi{name ? `, ${name.split(' ')[0]}` : ''}</h2>
      <p>Choose someone on the left to talk to them, or a window — Tasks, Projects, Access, Settings — to work with the office. Everything the office has is here, without the 3D room.</p>
    </div>
  );
}

export function ChatOffice({ phone = false }: { phone?: boolean } = {}) {
  const hand = usePhoneOffice(phone);
  const conn = useOffice((s) => s.conn);
  const ready = useOffice((s) => s.ready && !!s.settings);
  const panel = useOffice((s) => s.panel);
  const workstation = useOffice((s) => s.cameraMode === 'workstation' && !!s.workstationId);
  const prefs = usePrefs((p) => p.prefs);
  const prefsReady = usePrefs((p) => p.ready);
  const started = useRef(false);
  useTheme(prefs.theme);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    document.documentElement.classList.add('co-page');
    loadPrefs();
    startConnection();
  }, []);
  // In front of the window and using it: what employees send stays off this person's Telegram (lib/here.ts).
  useEffect(startPush, []);
  useEffect(() => startHere((msg) => connection.send(msg), () => useOffice.getState().conn === 'online'), []);
  useEffect(() => {
    if (!ready) return;
    void loadAccounts();
    const leave = () => void api('POST', '/seen', {}).catch(() => undefined);
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [ready]);
  // Escape: out of a terminal, or Back / close the window in front (as in the office).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement)?.closest?.('.xterm') || document.querySelector('[data-esc-first]')) return;
      const st = useOffice.getState();
      if (st.commandOpen) st.setCommandOpen(false);
      else if (st.cameraMode === 'workstation') st.leaveWorkstation();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useStart(conn, ready && prefsReady, 'page');
  if (conn === 'unauthorized') return <ChatEntrance />;
  if (!ready || !prefsReady)
    return (
      <div className="login">
        <div className="glass login-card col" style={{ visibility: starting() ? 'hidden' : undefined }}>
          <h1>ORCHESTRATOR</h1>
          <p className="muted">{conn === 'offline' ? 'Cannot reach the office. Retrying…' : 'Opening the office…'}</p>
        </div>
      </div>
    );
  return (
    <div className="co" data-chat-office>
      <Sidebar phone={phone ? hand.view : undefined} />
      <main className="co-main">
        {conn !== 'online' && <div className="co-banner">Connection to the office lost — reconnecting…</div>}
        {!panel && !workstation && !phone && <Empty />}
      </main>
      <div className="co-layer">
        <PanelHost rootBack={phone ? hand.back : undefined} />
        {workstation && <Workstation />}
        <div className="notice-stack">
          <DoorBell />
        </div>
        <CommandBar />
        <Toasts />
        <ConfirmDialog />
      </div>
      {phone && <PhoneTabs view={hand.view} onView={hand.setView} />}
    </div>
  );
}
