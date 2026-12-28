import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { mayOpenPanel } from '../lib/visitor-panels.ts';
import type { AgentSession, CommandPlan, CommandResult, OrchestratorEvent, Question, Task } from '@orchffice/contracts';
import { ACTIVITY_LABEL, standsStill } from '@orchffice/contracts';
import { Avatar, Badge, Button, Markdown, Progress, clock, timeAgo } from '@orchffice/ui';
import { onAPhone } from '../phone/on-a-phone.ts';
import { TerminalKeys } from '../phone/TerminalKeys.tsx';
import { api, connection } from '../lib/api.ts';
import { setPrefs, usePrefs } from '../lib/prefs.ts';
import { Icon } from './menu.tsx';
import { ABOUT, GROUPS, LABEL, VIEWS, search, type Command, type Found, type SearchIn } from '../lib/menu.ts';
import { RadioPillButtons } from './radio-bits.tsx';
import { employeeLookedAt, employeesAwayNear } from '@orchffice/office-3d/room';
import { myPlace } from './people-acts.tsx';
import { activityOf, currentTaskOf, openQuestionsOf, sessionOfEmployee, useOffice, type Ask, type CameraMode, type PanelId, machineOffline } from '../lib/store.ts';
import { may, memberOfEmployee, whyNot } from '../lib/access.ts';
import { needsYou } from '../lib/attention.ts';
import { deliveryWord } from '../lib/inbox.ts';
import { useMineOnly } from './mine.tsx';
import { waitingForLines } from '../lib/views.ts';
import { arcadeStands } from '../arcade/stands.ts';
import { TerminalView } from '../terminal/TerminalView.tsx';
import { More } from './panels/kit.tsx';
import { Glyph, type GlyphName } from './glyph.tsx';
import { controlWords } from '../lib/control.ts';

/** Run an API call and surface failures as a toast instead of swallowing them. */
export async function act<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
  try {
    const res = await fn();
    if (ok) useOffice.getState().toast(ok, 'success');
    return res;
  } catch (e) {
    useOffice.getState().toast((e as Error).message, 'error');
    return undefined;
  }
}

const MODES: Array<{ id: CameraMode; label: string; hint: string; icon: GlyphName }> = [
  { id: 'ceo', label: 'CEO', hint: 'You walk the floor, seen from behind', icon: 'user' },
  { id: 'first', label: 'First person', hint: 'The same, through your own eyes', icon: 'eye' },
  { id: 'management', label: 'Management', hint: 'From above, moved with the walking keys', icon: 'pin' },
  { id: 'free', label: 'Free cam', hint: 'Fly anywhere', icon: 'camera' },
  { id: 'command', label: 'Command center', hint: 'The whole office from above, with a list of everyone', icon: 'monitor' },
];

/** The camera: one button that says which view is on, opening to the five of them. */
function CameraMenu() {
  const mode = useOffice((s) => s.cameraMode);
  const cameraKey = usePrefs((p) => (p.prefs.keybindings.camera ?? 'KeyC').replace(/^Key/, ''));
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (ev: MouseEvent) => !ref.current?.contains(ev.target as Node) && setOpen(false);
    const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  // At a workstation the camera is the terminal's: nothing to choose until one stands up.
  const current = MODES.find((m) => m.id === mode);
  return (
    <div ref={ref} className="menu-anchor">
      <div className="glass pillbar">
        <button className={`pill cam-btn ${open ? 'pill-on' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" title={`Camera (${cameraKey} switches to the next one)`}>
          <Glyph name="camera" className="faint" /> {current?.label ?? 'At a terminal'} <span className="faint">{open ? '▴' : '▾'}</span>
        </button>
      </div>
      {open && (
        <div className="glass dock cam-dock" role="menu">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="menuitem"
              className={`pill cam-item ${mode === m.id ? 'pill-on' : ''}`}
              data-camera={m.id}
              onClick={() => {
                setOpen(false);
                useOffice.getState().setCameraMode(m.id);
              }}
            >
              <span className="cam-icon">
                <Glyph name={m.icon} size={16} />
              </span>
              <span className="cam-words">
                <span className="cam-label">{m.label}</span>
                <span className="cam-hint">{m.hint}</span>
              </span>
            </button>
          ))}
          <div className="cam-foot">
            <kbd className="kbd">{cameraKey}</kbd> switches to the next view
          </div>
        </div>
      )}
    </div>
  );
}

/** The bar's views: the office, and the two workspaces. A side panel opened over the office leaves it the view. */
function viewOf(root: PanelId | null): 'office' | 'tasks' | 'team' {
  if (root === 'tasks' || root === 'task') return 'tasks';
  if (root === 'team' || root === 'employee') return 'team';
  return 'office';
}

/**
 * The one bar across the top (docs/UI-REDESIGN.md, "The bar"): the office's name, which opens the menu; the three
 * views; and at the right the Inbox — with a number only when something waits for a decision — and the one main
 * button, New task (Hire employee while there is nobody to give a task to). What the office is doing right now that
 * concerns everyone — music or the TV playing for all, others in the room, an update — stands quietly beside them.
 */
export function TopBar() {
  const s = useOffice();
  const employees = Object.values(s.employees).filter((e) => !e.archived);
  // The number on the Inbox button is the Inbox's own: one definition, the same scope (lib/attention.ts).
  const mineOnly = useMineOnly();
  const need = needsYou(s.questions, s.notifications, mineOnly, s.me).count;
  const kb = usePrefs((p) => p.prefs.keybindings);
  const key = (id: string) => (kb[id] ?? '').replace(/^Key/, '');
  const visitor = s.me?.role === 'visitor';
  const root = s.panelBack[0]?.panel ?? s.panel;
  const view = viewOf(root);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (ev: MouseEvent) => {
      if (!menuRef.current?.contains(ev.target as Node)) setMenu(false);
    };
    // Escape closes the menu before anything else, and the keyboard goes back to the name that opened it.
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      setMenu(false);
      nameRef.current?.focus();
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [menu]);
  const go = (to: 'office' | 'tasks' | 'team') => {
    if (to === 'office') s.openPanel(null);
    else s.openPanel(to, null, 'root');
  };
  const hire = !visitor && employees.length === 0;
  const inboxOpen = root === 'notifications';
  return (
    <header className="bar" data-bar>
      <div className="bar-left">
        <div ref={menuRef} className="menu-anchor" data-esc-first={menu || undefined}>
          <button ref={nameRef} className="bar-office brand-btn" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu" title="Menu — everything else, and search" data-top="menu">
            <b>{s.settings?.companyName || 'Orchffice'}</b>
            <svg className="bar-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={menu ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
            </svg>
          </button>
          {menu && <OfficeMenu onDone={() => setMenu(false)} view={view} />}
        </div>
        <BarState />
      </div>
      <nav className="bar-views" aria-label="Views">
        {(['office', 'tasks', 'team'] as const).map((v) => (
          <button key={v} className="bar-view" aria-current={view === v ? 'page' : undefined} onClick={() => go(v)} data-view={v} title={v === 'tasks' ? `Tasks (${key('tasks')})` : v === 'team' ? 'Team' : 'The office'}>
            {v === 'office' ? 'Office' : v === 'tasks' ? 'Tasks' : 'Team'}
          </button>
        ))}
      </nav>
      <div className="bar-right">
        {!visitor && (
          <button className={`bar-btn ${need ? '' : 'bar-quiet'}`} aria-pressed={inboxOpen} data-top="inbox" onClick={() => (inboxOpen ? s.openPanel(null) : s.openPanel('notifications', null, 'root'))} title={need ? `${need} waiting for your decision (${key('notifications')})` : `Nothing waits for you (${key('notifications')})`}>
            Inbox
            {need > 0 && (
              <span className="bar-count pill-count" aria-label={`${need} waiting`}>
                {need}
              </span>
            )}
          </button>
        )}
        {!visitor &&
          (hire ? (
            <button className="bar-btn bar-primary" data-top="hire" onClick={() => s.openPanel('team', 'hire', 'root')}>
              Hire employee
            </button>
          ) : (
            <button className="bar-btn bar-primary" data-top="new-task" onClick={() => s.openPanel('task', 'new', 'root')}>
              New task
            </button>
          ))}
      </div>
    </header>
  );
}

/**
 * The office's state at the bar, only while it holds and only what is everyone's: what plays for the whole office,
 * other people being here (and as what this person is here), a newer app waiting.
 */
function BarState() {
  const s = useOffice();
  const others = s.people.length > 1;
  const guest = s.me?.kind === 'guest';
  return (
    <>
      <UpdatePill />
      {(guest || others) && (
        <button className="bar-state" data-top="here" onClick={() => s.openPanel('people', null, 'root')} title={guest ? `You are here as a ${s.me!.role}. Click to see what that lets you do, and who else is here.` : 'Other people are in your office. Click to see who.'}>
          <Glyph name="users" size={14} />
          <span>
            {guest ? `${s.me!.role[0]!.toUpperCase()}${s.me!.role.slice(1)} · ` : ''}
            {Math.max(1, s.people.length)} here
          </span>
        </button>
      )}
      {s.radio.stationId && (
        <span className="bar-state" data-top="radio" title={`Playing for everyone in this office: ${s.radio.nowPlaying ? `${s.radio.name} — ${s.radio.nowPlaying}` : (s.radio.name ?? 'Radio')}`}>
          <button onClick={() => s.openPanel('radio', null, 'root')} aria-label="Hi-fi, playing for everyone">
            <span className={`radio-eq ${s.radio.status === 'playing' ? 'radio-eq-on' : ''}`} aria-hidden>
              <i />
              <i />
              <i />
            </span>
          </button>
          {/* What plays is everyone's (S13): said in words, not only in the tooltip. */}
          <span className="truncate">
            <span className="bar-scope">For everyone · </span>
            {s.radio.status === 'loading' ? 'Tuning in…' : s.radio.status === 'error' ? 'cannot play on this computer' : (s.radio.nowPlaying ?? s.radio.name)}
          </span>
          <RadioPillButtons />
        </span>
      )}
      {s.tv.on && s.panel !== 'tv' && (
        <span className="bar-state" data-top="tv" title={s.tv.page ? `On your TV, on this computer only: ${s.tv.page.title} — ${s.tv.page.url}` : 'The TV is on, on this computer only'}>
          <button onClick={() => s.openPanel('tv', null, 'root')} aria-label="Open the TV">
            <Glyph name="monitor" size={14} />
          </button>
          <span className="truncate">
            <span className="bar-scope">On this computer · </span>TV · {s.tv.page?.title || 'on'}
          </span>
          <button onClick={() => s.tvOff()} title="Turn the TV off (it is on this computer only)" aria-label="Turn the TV off">
            <Glyph name="stop" size={12} />
          </button>
        </span>
      )}
    </>
  );
}

/**
 * The menu (docs/UI-REDESIGN.md, "The menu"): a box that finds anything — a window, a command, a person, a project, a
 * task — and, while nothing is typed, the six groups of windows. Only what this person may open is in it.
 */
function OfficeMenu({ onDone, view }: { onDone: () => void; view: 'office' | 'tasks' | 'team' }) {
  const s = useOffice();
  const role = s.me?.role;
  const visitor = role === 'visitor';
  const hasRoom = !!s.me && !visitor && !!s.me.id && s.me.id !== 'owner';
  const there = (id: PanelId) => mayOpenPanel(role, id) && (id === 'mine' || id === 'myroom' ? hasRoom : id === 'arcade' ? arcadeStands(s.layout, s.milestones) : true);
  const mineCount = hasRoom ? Object.values(s.employees).filter((e) => !e.archived && !!e.hostId && s.hosts[e.hostId]?.memberId === s.me!.id).length : 0;
  const suggestions = Object.values(s.improvements).filter((i) => i.status === 'proposed').length + Object.values(s.lessons).filter((l) => l.status === 'proposed').length;
  const count: Partial<Record<PanelId, number>> = { myroom: mineCount, growth: suggestions, reports: Object.keys(s.artifacts).length, people: Math.max(0, s.people.length - 1) };
  const groups = GROUPS.map((g, order) => ({ title: g.title, col: g.col, order, ids: g.ids.filter(there) })).filter((g) => g.ids.length);
  const windows = [...VIEWS, ...GROUPS.flatMap((g) => g.ids)].filter(there).map((id) => ({ id, label: LABEL[id] ?? id }));
  if (!visitor) windows.push({ id: 'notifications', label: 'Inbox' });
  const commands: Array<Command & { run: () => void }> = [
    ...(!visitor
      ? [
          { id: 'new-task', label: 'New task', also: 'create assign give work', run: () => s.openPanel('task', 'new', 'root') },
          { id: 'hire', label: 'Hire employee', also: 'new employee add person', run: () => s.openPanel('team', 'hire', 'root') },
          { id: 'ai-providers', label: 'AI Providers', sub: 'Connect ChatGPT; Claude accounts', also: 'chatgpt openai codex claude account subscription connect sign in provider', run: () => s.openPanel('overview', 'usage', 'root') },
          { id: 'command', label: 'Tell the office what to do', sub: `Command (${(usePrefs.getState().prefs.keybindings.command ?? 'KeyG').replace(/^Key/, '')})`, also: 'command ask orchestrator', run: () => s.setCommandOpen(true) },
          { id: 'news', label: 'News', sub: 'What happened in the office', also: 'notifications feed activity history', run: () => s.openPanel('notifications', 'all', 'root') },
          { id: 'answered', label: 'Your answers', sub: 'What became of what you answered', also: 'answered decisions delivered confirmed', run: () => s.openPanel('notifications', 'answered', 'root') },
        ]
      : []),
    ...MODES.map((m) => ({ id: `camera-${m.id}`, label: m.id === 'command' ? 'Office from above' : `Camera: ${m.label}`, sub: m.hint, also: `camera view ${m.label}`, run: () => (s.openPanel(null), s.setCameraMode(m.id)) })),
    // The office without the 3D room (docs/CHAT-VIEW.md): the same windows, beside a side bar of the team.
    { id: 'chat-view', label: 'Chat view', sub: 'The office without the 3D room: the team in a side bar, a conversation beside it', also: 'chat view sidebar 2d flat list conversations no 3d', run: () => window.location.assign('/chat') },
    { id: 'chat', label: 'Office chat', sub: 'Say something to everyone here (Enter)', also: 'chat say talk message people', run: () => window.dispatchEvent(new Event('orch:chat')) },
    // The game's ways stay findable (docs/UI-REDESIGN.md, "First remove the excess"): the city past the terrace's edge.
    { id: 'city', label: 'Go out to the city', sub: 'Over the terrace with a parachute; back through the door', also: 'city outside parachute walk town', run: () => (s.openPanel(null), s.goOutside()) },
    { id: 'gestures', label: 'Gestures', sub: `Hold ${(usePrefs.getState().prefs.keybindings.emotes ?? 'KeyB').replace(/^Key/, '')} in the office: wave, dance, clap…`, also: 'emote wave dance clap gesture', run: () => s.openPanel('help', null, 'root') },
    { id: 'theme-system', label: 'Appearance: Match the system', also: 'theme auto', run: () => setPrefs({ theme: 'system' }) },
    { id: 'theme-light', label: 'Appearance: Light', also: 'theme', run: () => setPrefs({ theme: 'light' }) },
    { id: 'theme-dark', label: 'Appearance: Dark', also: 'theme', run: () => setPrefs({ theme: 'dark' }) },
  ];
  const projectName = (id: string | null | undefined) => (id ? s.projects[id]?.name : undefined);
  const from: SearchIn = {
    windows,
    commands,
    people: Object.values(s.employees)
      .filter((e) => !e.archived)
      .map((e) => ({ id: e.id, name: e.name, title: e.title, project: projectName(e.projectId) ?? null })),
    projects: visitor ? [] : Object.values(s.projects).filter((p) => p.status !== 'archived').map((p) => ({ id: p.id, name: p.name })),
    tasks: Object.values(s.tasks).map((t) => ({ id: t.id, key: t.key, title: t.title, status: t.status === 'IN_PROGRESS' ? 'In progress' : t.status[0] + t.status.slice(1).toLowerCase() })),
  };
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);
  const found = useMemo(() => search(typed, from), [typed, s.employees, s.projects, s.tasks, s.me]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (f: Found) => {
    onDone();
    if (f.kind === 'window') s.openPanel(f.id, null, 'root');
    else if (f.kind === 'command') commands.find((c) => c.id === f.id)?.run();
    else if (f.kind === 'person') s.openPanel('person', f.id, 'root');
    else if (f.kind === 'project') s.openPanel('projects', f.id, 'root');
    else s.openPanel('task', f.id, 'root');
  };
  const KIND: Record<Found['kind'], string> = { command: 'Commands', window: 'Windows', person: 'People', project: 'Projects', task: 'Tasks' };
  const row = (id: PanelId) => (
    <button key={id} role="menuitem" className={`mnu-item ${s.panel === id ? 'mnu-item-on' : ''}`} onClick={() => (onDone(), s.openPanel(id, null, 'root'))} title={ABOUT[id] ?? undefined} data-menu-item={id}>
      <Icon id={id} size={16} />
      <span className="mnu-label">{LABEL[id] ?? id}</span>
      {!!count[id] && <span className="mnu-count">{count[id]}</span>}
    </button>
  );
  return (
    <div className="mnu dock" role="menu" aria-label="Menu">
      <label className="mnu-find">
        <Glyph name="search" size={15} />
        <input
          ref={box}
          className="mn-find"
          value={typed}
          onChange={(ev) => {
            setTyped(ev.target.value);
            setAt(0);
          }}
          onKeyDown={(ev) => {
            if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
              ev.preventDefault();
              const n = found.length;
              if (n) setAt((i) => (i + (ev.key === 'ArrowDown' ? 1 : -1) + n) % n);
            } else if (ev.key === 'Enter' && found[at]) {
              ev.preventDefault();
              open(found[at]!);
            }
            // The office's own keys (walking, its shortcuts) are not for a box that is being typed into.
            if (ev.key !== 'Escape') ev.stopPropagation();
          }}
          placeholder="Search commands, people, projects, tasks"
          aria-label="Search commands, people, projects and tasks"
          spellCheck={false}
        />
      </label>
      {typed.trim() ? (
        found.length === 0 ? (
          <div className="mnu-none">Nothing matches “{typed.trim()}”.</div>
        ) : (
          <div className="mnu-found" role="listbox" aria-label="Results">
            {found.map((f, i) => (
              <div key={`${f.kind}:${f.id}`}>
                {(i === 0 || found[i - 1]!.kind !== f.kind) && <div className="mnu-title">{KIND[f.kind]}</div>}
                <button role="option" aria-selected={i === at} className={`mnu-item ${i === at ? 'mnu-item-at' : ''}`} onClick={() => open(f)} onMouseMove={() => setAt(i)} data-found={`${f.kind}:${f.id}`}>
                  {f.kind === 'window' ? <Icon id={f.id} size={16} /> : <Glyph name={f.kind === 'person' ? 'user' : f.kind === 'project' ? 'folder' : f.kind === 'task' ? 'check' : 'sparkle'} size={15} />}
                  <span className="mnu-label">{f.label}</span>
                  {f.sub && <span className="mnu-sub">{f.sub}</span>}
                </button>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="mnu-groups">
          {/* Where the bar has no room for its views, they stand first here. */}
          <div className="mnu-group mnu-views" role="group" aria-label="Views">
            <div className="mnu-title">Views</div>
            <button role="menuitem" className={`mnu-item ${view === 'office' ? 'mnu-item-on' : ''}`} onClick={() => (onDone(), s.openPanel(null))}>
              <Glyph name="pin" size={15} />
              <span className="mnu-label">Office</span>
            </button>
            {VIEWS.filter(there).map(row)}
          </div>
          {[0, 1].map((col) => (
            <div key={col} className="mnu-col">
              {groups
                .filter((g) => g.col === col)
                .map((g) => (
                  <div key={g.title} className="mnu-group" role="group" aria-label={g.title} style={{ order: g.order }}>
                    <div className="mnu-title">{g.title}</div>
                    {g.ids.map(row)}
                  </div>
                ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function eventTone(e: OrchestratorEvent): string {
  if (/completed|merged|answered|milestone|level_up|lesson|applied/.test(e.type)) return 'feed-good';
  if (/blocked|failed|conflict|lost|disconnected|revoked/.test(e.type)) return 'feed-bad';
  if (/question|permission_requested|review_requested|proposed/.test(e.type)) return 'feed-warn';
  return '';
}

/** The live office feed: every line is a recorded event; clicking one goes to where it happened. */
export function Feed() {
  const events = useOffice((s) => s.events);
  // A visitor is sent that things happen, not the lines about them: there is no feed to show.
  const visitor = useOffice((s) => s.me?.role === 'visitor');
  const [open, setOpen] = useState(false);
  const shown = useMemo(() => events.filter((e) => !(e.data as any)?.quiet && e.type !== 'session.activity').slice(-60).reverse(), [events]);
  const go = (e: OrchestratorEvent) => {
    const st = useOffice.getState();
    if (e.taskId && st.tasks[e.taskId]) st.openPanel('task', e.taskId);
    else if (e.employeeId && st.employees[e.employeeId]) st.focusEmployee(e.employeeId);
  };
  if (visitor) return null;
  if (!open) {
    const latest = shown[0];
    return (
      <button className="glass feed-pill" onClick={() => setOpen(true)} title="Show the live office feed">
        <Glyph name="list" size={14} className="faint" />
        <span className="feed-pill-label">Feed</span>
        {latest ? <span className={`feed-text truncate ${eventTone(latest)}`}>{latest.summary}</span> : <span className="muted">Nothing has happened yet.</span>}
      </button>
    );
  }
  return (
    <div className="glass feed">
      <div className="feed-head">
        <span>LIVE OFFICE FEED</span>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
          Hide
        </button>
      </div>
      {
        <div className="feed-list">
          {shown.length === 0 && <div className="feed-item muted">Nothing has happened yet.</div>}
          {shown.map((e) => (
            <button key={e.id} className="feed-item" onClick={() => go(e)} title={`${e.summary}\n${e.type} · source: ${e.source.kind}`}>
              <span className="feed-time">{clock(e.ts)}</span>
              <span className={`feed-text ${eventTone(e)}`}>{e.summary}</span>
            </button>
          ))}
        </div>
      }
    </div>
  );
}

/** Ask before something that cannot simply be undone. `await ask({ title, body, ok, danger })` → true or false. */
export const ask = (q: Ask): Promise<boolean> => useOffice.getState().ask(q);

/** The one confirmation dialog of the app: the question, what will happen, and two buttons. Enter goes ahead only when that is harmless. */
export function ConfirmDialog() {
  const a = useOffice((s) => s.asking);
  useEffect(() => {
    if (!a) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        // (Also for whoever else listens on the window itself: Escape here answers the question and nothing more.)
        e.stopImmediatePropagation();
        useOffice.getState().answer(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [a]);
  if (!a) return null;
  const answer = useOffice.getState().answer;
  return (
    <div className="confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && answer(false)}>
      <div className="glass confirm-dialog" role="alertdialog" aria-modal="true" aria-label={a.title}>
        <div className="confirm-title">{a.title}</div>
        {a.body && <div className="confirm-body">{a.body}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={() => answer(false)} autoFocus={!!a.danger}>
            Cancel
          </Button>
          <Button variant={a.danger ? 'danger' : 'primary'} onClick={() => answer(true)} autoFocus={!a.danger} data-confirm-ok>
            {a.ok ?? 'OK'}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useOffice((s) => s.toasts);
  const box = useRef<HTMLDivElement>(null);
  // On a phone they stand right under the header that is on the screen, however high it is: over it they would cover the way back.
  useLayoutEffect(() => {
    if (!toasts.length || !onAPhone()) return;
    const heads = [...document.querySelectorAll<HTMLElement>('.co-layer .win .win-head, .co-brand')].filter((e) => e.offsetHeight > 0);
    if (heads.length) box.current?.style.setProperty('--ph-under-head', `${Math.round(heads[0]!.getBoundingClientRect().bottom)}px`);
  }, [toasts]);
  return (
    <div className="toasts" ref={box}>
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

const ROOM_PANEL: Record<string, PanelId> = { tv: 'tv', hifi: 'radio', vault: 'vault', arcade: 'arcade', board: 'tasks', meeting: 'meetings', server: 'hosts', ops: 'wall', ceo: 'ceo', break: 'overview', reception: 'overview' };

/** What pressing the interact key does for whatever the owner is standing next to. */
export function interact(): void {
  const s = useOffice.getState();
  if (s.cameraMode === 'workstation') return;
  if (s.outside.on) return;
  const n = s.nearby;
  // The terrace's edge over the city: over the balustrade, with a parachute.
  if (n?.kind === 'edge') return s.goOutside();
  // Nothing to act on in front of them: the key is a jump.
  if (!n) return s.jump();
  // A place to sit: down, or up again.
  if (n.kind === 'seat') return s.sit(s.seatedAt === n.id ? null : n.id);
  const moving = s.movingEmployeeId ? s.employees[s.movingEmployeeId] : undefined;
  if (n.kind === 'desk') {
    // An empty desk: put down whoever is being moved, or choose someone to sit here.
    if (moving) void seatAt(moving.id, n.id);
    else s.openPanel('seat', n.id);
  } else if (n.kind === 'employee') {
    // While moving someone, another person's desk means "swap the two".
    const other = s.employees[n.id];
    if (moving && other && other.id !== moving.id && other.deskId) void seatAt(moving.id, other.deskId);
    else s.enterWorkstation(n.id);
  } else s.openPanel(ROOM_PANEL[n.kind] ?? 'overview');
}

/** Seat an employee at a desk (whoever sits there swaps with them). Only where they are shown changes. */
export async function seatAt(employeeId: string, deskId: string): Promise<void> {
  const s = useOffice.getState();
  const who = s.employees[employeeId];
  const there = Object.values(s.employees).find((e) => !e.archived && e.deskId === deskId && e.id !== employeeId);
  if (!who || who.deskId === deskId) return s.setMoving(null);
  const ok = await act(() => api('PATCH', `/employees/${employeeId}`, { deskId }), there ? `${who.name} and ${there.name} swapped desks` : `${who.name} moved to another desk`);
  if (ok) useOffice.getState().setMoving(null);
}

/** Walk up and talk: open a direct conversation with the employee next to you (or the selected one). */
export function talk(): void {
  const s = useOffice.getState();
  const id = s.nearby?.kind === 'employee' ? s.nearby.id : s.selectedEmployeeId;
  if (id) s.openPanel('talk', id);
}

/**
 * The door bell: who is at the office's door asking to be let in, and the answer. An owner lets
 * someone in as a visitor, a colleague or an owner; a colleague can let them in to look around.
 * Someone who came with a browser can only ever look. It stays until somebody answers or they leave.
 */
export function DoorBell() {
  const knocks = useOffice((s) => s.knocks);
  const me = useOffice((s) => s.me);
  const [busy, setBusy] = useState<string | null>(null);
  if (!knocks.length || !me || me.role === 'visitor') return null;
  const owner = me.kind === 'owner';
  const answer = async (id: string, what: 'refuse' | 'visitor' | 'colleague' | 'owner', name: string) => {
    setBusy(id);
    try {
      if (what === 'refuse') await api('POST', `/knocks/${id}/refuse`, {});
      else await api('POST', `/knocks/${id}/admit`, { role: what });
      useOffice.getState().toast(what === 'refuse' ? `${name} was not let in` : `${name} is let in${what === 'visitor' ? ' to look around' : ` as ${what === 'owner' ? 'an owner' : 'a colleague'}`}`, what === 'refuse' ? 'info' : 'success');
    } catch (e) {
      useOffice.getState().toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      {knocks.map((k) => (
        <div key={k.id} className="glass doorbell-card" role="alertdialog" aria-label={`${k.name} is at the door`}>
          <div className="doorbell-head">
            <span className="doorbell-icon" aria-hidden>
              🚪
            </span>
            <div className="grow">
              <div>
                <b>{k.name}</b> is at the door
              </div>
              <div className="small muted">
                {k.via === 'browser' ? 'from a browser — can only look around' : 'with the Orchffice app'} · code <span className="doorbell-code">{k.code}</span>
              </div>
            </div>
          </div>
          <div className="doorbell-actions">
            <Button small variant="primary" disabled={busy === k.id} onClick={() => void answer(k.id, 'visitor', k.name)} title="Read-only: they can watch what happens, not change anything">
              {k.via === 'browser' || !owner ? 'Let in to look around' : 'Visitor'}
            </Button>
            {owner && k.via === 'app' && (
              <>
                <Button small disabled={busy === k.id} onClick={() => void answer(k.id, 'colleague', k.name)} title="Works on everything shared, and has a room for their own computer">
                  Colleague
                </Button>
                <Button small disabled={busy === k.id} onClick={() => void answer(k.id, 'owner', k.name)} title="Everything, including other members' own employees and running the office">
                  Owner
                </Button>
              </>
            )}
            <Button small variant="ghost" disabled={busy === k.id} onClick={() => void answer(k.id, 'refuse', k.name)}>
              Not now
            </Button>
          </div>
          {owner && k.via === 'app' && <div className="small faint">Let in as… Anyone can type any name: if you are not expecting them, ask for the code.</div>}
        </div>
      ))}
    </>
  );
}

/**
 * Answers that are waiting for me: employees I said something to who have since finished their turn.
 * One card each, until I open the conversation (or wave it away). Only my own conversations.
 */
export function Replies() {
  const replies = useOffice((s) => s.replies);
  const employees = useOffice((s) => s.employees);
  const list = Object.entries(replies)
    .map(([id, r]) => ({ id, ...r, employee: employees[id] }))
    .filter((r) => r.employee && !r.employee.archived)
    .sort((a, b) => (a.ts < b.ts ? -1 : 1));
  if (!list.length) return null;
  return (
    <>
      {list.map((r) => (
        <div key={r.id} className="glass reply-card" role="status">
          <button type="button" className="reply-main" onClick={() => useOffice.getState().openPanel('talk', r.id)} title="Open the conversation">
            <Avatar appearance={r.employee!.appearance} size={30} />
            <span className="grow" style={{ minWidth: 0 }}>
              <span className="reply-head">
                <b>{r.employee!.name}</b> answered you <span className="faint">· {clock(r.ts)}</span>
              </span>
              <span className="reply-text">{r.text ? r.text.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').slice(0, 140) : 'Finished what you asked — open to see.'}</span>
            </span>
          </button>
          <button type="button" className="reply-x" onClick={() => useOffice.getState().readReply(r.id)} aria-label={`Dismiss ${r.employee!.name}'s answer`} title="Dismiss">
            ×
          </button>
        </div>
      ))}
    </>
  );
}

/** How long a new line keeps the chat box lit before it fades back (it stays readable on hover and while typing). */
const CHAT_FRESH_MS = 20_000;

/**
 * The office chat, bottom left, as in an online game: what people said and did, oldest at the top.
 * Enter opens the line to say something; Enter again says it. New lines light the box up for a
 * while, then it fades so the office stays in view — pointing at it brings it back to scroll.
 * `quiet` (at a workstation): only fresh lines, nothing to click.
 */
/** The button that opens the chat line, beside the feed in the bottom-left bar (App.tsx): one row, not two. */
export function ChatTab({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="glass chat-pill chatbox-tab" onClick={onOpen} title="Say something to the people in the office">
      <Glyph name="chat" size={14} className="faint" /> Chat <span className="kbd">Enter</span>
    </button>
  );
}

export function ChatBox({ open, onOpen, onClose, quiet, tab = true }: { open: boolean; onOpen: () => void; onClose: () => void; quiet?: boolean; /** false: the button to open it stands elsewhere (ChatTab). */ tab?: boolean }) {
  const all = useOffice((s) => s.chat);
  // Two channels, as in an MMO's chat (the owner, 2026-12-17: "let them talk, but in a channel of their own, as in WoW,
  // so it does not mix with our conversations"): Office — what people say, and employees' words with a person; and
  // Employees — what they say among themselves. Only the channel in view wakes the chat.
  const [channel, setChannelState] = useState<'office' | 'employees'>(() => {
    try {
      return localStorage.getItem('orch.chatChannel') === 'employees' ? 'employees' : 'office';
    } catch {
      return 'office';
    }
  });
  const setChannel = (c: 'office' | 'employees') => {
    setChannelState(c);
    try {
      localStorage.setItem('orch.chatChannel', c);
    } catch {
      /* not kept */
    }
  };
  const chat = all.filter((c) => !!c.among === (channel === 'employees'));
  const otherLast = all.filter((c) => !!c.among !== (channel === 'employees')).at(-1);
  // When each channel was last in view: a line said in the other one since marks its tab.
  const [seen, setSeen] = useState(() => ({ office: Date.now(), employees: Date.now() }));
  const otherNew = !!otherLast && otherLast.at > seen[channel === 'office' ? 'employees' : 'office'];
  const [text, setText] = useState('');
  const [hover, setHover] = useState(false);
  const [, tick] = useState(0);
  const log = useRef<HTMLDivElement>(null);
  const last = chat[chat.length - 1];
  useEffect(() => {
    if (!last) return;
    const t = window.setTimeout(() => tick((n) => n + 1), CHAT_FRESH_MS + 100);
    return () => window.clearTimeout(t);
  }, [last?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // The newest line is the one in view.
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last?.id, open, channel]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = !!last && Date.now() - last.at < CHAT_FRESH_MS;
  const held = open || hover;
  if (quiet && !fresh) return null;
  const tabOf = (c: 'office' | 'employees', label: string, title: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={channel === c}
      className={`chatbox-channel${channel === c ? ' on' : ''}${channel !== c && otherNew ? ' new' : ''}`}
      title={title}
      data-channel={c}
      // (Pressed while typing a line: the line stays open.)
      onMouseDown={(ev) => ev.preventDefault()}
      onClick={() => {
        const now = Date.now();
        setSeen((x) => ({ ...x, [channel]: now, [c]: now }));
        setChannel(c);
      }}
    >
      {label}
    </button>
  );
  return (
    <div className={`chatbox${held || fresh ? ' awake' : ''}${held ? ' held' : ''}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {!quiet && (
        <div className="chatbox-channels" role="tablist" aria-label="Chat channel">
          {tabOf('office', 'Office', 'What people say — and employees talking with a person')}
          {tabOf('employees', 'Employees', 'What employees say among themselves')}
        </div>
      )}
      <div ref={log} className="chatbox-log" role="log" aria-label={channel === 'employees' ? 'Employees chat' : 'Office chat'}>
        {chat.length === 0 &&
          (channel === 'employees' ? (
            <div className="chat-line chat-system">Nothing said among the employees yet. What they say to each other — on a break, at a colleague's desk — comes here.</div>
          ) : (
            <div className="chat-line chat-system">Nothing said yet. What you say here is heard by the people in the office — and by employees standing near you away from their desks, who answer.</div>
          ))}
        {chat.map((c) => (
          <div key={c.id} className={`chat-line${c.emote ? ' chat-emote' : ''}`}>
            <span className="chat-time">[{new Date(c.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}]</span>{' '}
            {c.emote ? (
              <>
                {c.name} {c.text}.
              </>
            ) : (
              <>
                <span className="chat-name" style={{ color: `hsl(${c.hue ?? 210} 75% 70%)` }}>
                  [{c.name}]
                </span>{' '}
                says: {c.text}
              </>
            )}
          </div>
        ))}
      </div>
      {!quiet &&
        (open ? (
          <form
            className="chatbox-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              // Employees near me, away from their desks, hear it too and answer (docs/OFFICE-CHAT.md).
              const me = myPlace();
              // …and the one I am looking at is the one I speak to, unless I name someone (docs/OFFICE-CHAT.md, "Whom you speak to").
              useOffice.getState().say(text, employeesAwayNear(me.x, me.z), employeeLookedAt(me.x, me.z, me.rot));
              setText('');
              onClose();
            }}
          >
            <span className="chat-say">Say:</span>
            <input
              autoFocus
              value={text}
              maxLength={300}
              placeholder="Enter to say, Esc to cancel"
              aria-label="Say something to the people here"
              onChange={(ev) => setText(ev.target.value)}
              onBlur={onClose}
              onKeyDown={(ev) => {
                if (ev.key === 'Escape') {
                  ev.stopPropagation();
                  setText('');
                  onClose();
                }
              }}
            />
          </form>
        ) : (
          tab && (
            <button type="button" className="chatbox-tab" onClick={onOpen} title="Say something to the people in the office">
              Chat <span className="kbd">Enter</span>
            </button>
          )
        ))}
    </div>
  );
}

type UpdateState = { state: 'none' | 'downloading' | 'ready' | 'error'; version: string | null; build: string | null; reason: string | null };
const updatesBridge = () => (window as unknown as { orchestrator?: { updates?: { get: () => Promise<UpdateState>; restart: () => Promise<boolean>; onState: (cb: (s: UpdateState) => void) => () => void } } }).orchestrator?.updates;

/**
 * A newer app downloaded from the office (electron/updater.cjs): it goes in place by itself when the app closes; this
 * puts it in place now. Shown only once it is ready (or cannot be), in the desktop app only — quietly, in the top bar.
 */
function UpdatePill() {
  const [u, setU] = useState<UpdateState | null>(null);
  useEffect(() => {
    const b = updatesBridge();
    if (!b) return;
    void b.get().then(setU, () => undefined);
    return b.onState(setU);
  }, []);
  if (!u || (u.state !== 'ready' && u.state !== 'error')) return null;
  if (u.state === 'error')
    return (
      <span className="pill" data-top="update" title={u.reason ?? ''}>
        <Glyph name="sparkle" className="faint" /> Newer app out
      </span>
    );
  return (
    <button className="pill pill-alert" data-top="update" title={`A newer Orchffice (${u.build ?? u.version ?? ''}) is downloaded. It goes in place by itself when you close the app, or after ten minutes nobody is at this computer; Restart puts it in place now.`} onClick={() => void updatesBridge()?.restart()}>
      <Glyph name="sparkle" /> Update ready · Restart
    </button>
  );
}

export function Prompt() {
  const nearby = useOffice((s) => s.nearby);
  const mode = useOffice((s) => s.cameraMode);
  const panel = useOffice((s) => s.panel);
  const key = usePrefs((p) => (p.prefs.keybindings.interact ?? 'Space').replace(/^Key/, ''));
  const talkKey = usePrefs((p) => (p.prefs.keybindings.talk ?? 'KeyF').replace(/^Key/, ''));
  const whipKey = usePrefs((p) => (p.prefs.keybindings.whip ?? 'KeyR').replace(/^Key/, ''));
  const moving = useOffice((s) => (s.movingEmployeeId ? s.employees[s.movingEmployeeId] : undefined));
  const outside = useOffice((s) => s.outside.on);
  const outsideHint = useOffice((s) => s.outsideHint);
  // The others out in the city too (docs/CITY.md, "Together"): one can go to each of them.
  // (As one string, so the prompt is drawn again only when who is out there changes, not as they move.)
  const alsoOut = useOffice((s) => (s.outside.on ? s.people.filter((p) => p.out && p.id !== s.clientId).map((p) => `${p.id}\u0000${p.name}`).join('\n') : ''));
  if (outside && !panel)
    // Out in the city: what the keys do just now, who else is out here, and the way back.
    return (
      <div className="glass prompt prompt-outside" data-outside>
        {outsideHint && <span>{outsideHint}</span>}
        {(alsoOut ? alsoOut.split('\n') : []).slice(0, 4).map((row) => {
          const [id, name] = row.split('\u0000') as [string, string];
          return (
            <button key={id} type="button" className="btn btn-sm" data-go-to={name} onClick={() => useOffice.getState().joinOutside(id)} title={`Go to where ${name} is out here`}>
              Go to {name}
            </button>
          );
        })}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => useOffice.getState().backToOffice()} title="Back to where you stood in the office">
          Back to Office
        </button>
      </div>
    );
  if (panel || mode === 'workstation') return null;
  if (moving) {
    // Carrying someone to another desk: say what the interact key will do here, and how to stop.
    const swap = nearby?.kind === 'employee' && nearby.id !== moving.id;
    return (
      <div className="glass prompt prompt-moving">
        <span className="strong">Moving {moving.name}</span>
        <span className="faint">·</span>
        {nearby?.kind === 'desk' ? (
          <>
            <span className="kbd">{key}</span> Seat {moving.name} here
          </>
        ) : swap ? (
          <>
            <span className="kbd">{key}</span> Swap seats with {nearby!.label}
          </>
        ) : (
          <span>Walk to a desk, or click a green ring</span>
        )}
        <span className="faint">·</span>
        <button className="fp-link" style={{ display: 'inline' }} onClick={() => useOffice.getState().setMoving(null)}>
          Cancel (Esc)
        </button>
      </div>
    );
  }
  if (!nearby) return null;
  // One hint, for what is in front of you now (docs/UI-REDESIGN.md, "The bottom"): every other key is in Help.
  void whipKey;
  return (
    <div className="glass prompt" data-prompt={nearby.kind}>
      {nearby.kind === 'desk' ? (
        <>
          <span className="kbd">{key}</span> Empty desk — hire, sit down or seat someone
        </>
      ) : nearby.kind === 'employee' ? (
        <>
          <span className="strong">{nearby.label}</span>
          <span className="faint">·</span>
          <span className="kbd">{talkKey}</span> Talk
          <span className="faint">·</span>
          <span className="kbd">{key}</span> Terminal
        </>
      ) : (
        <>
          <span className="kbd">{key}</span>
          {sentenceCase(nearby.label)}
        </>
      )}
    </div>
  );
}

/** A label written in capitals ("RECEPTION — COMPANY OVERVIEW") as a sentence: the hint does not shout. */
export function sentenceCase(label: string): string {
  if (label !== label.toUpperCase() || !/[A-Z]/.test(label)) return label;
  const low = label.toLowerCase();
  return low.charAt(0).toUpperCase() + low.slice(1);
}

/** Summary card for the employee the owner is standing next to or has selected. */
/**
 * Commands of a session that run in the background (`AgentSession.background`), one line each: what it is and for
 * how long. Under any state — while the employee does something else too.
 */
export function InBackground({ session }: { session: AgentSession | undefined }) {
  if (!session?.background?.length) return null;
  return (
    <div className="in-bg col" data-in-background>
      {session.background.map((b) => (
        <div key={`${b.since}:${b.what}`} className="small row in-bg-row" title={`Running in the background since ${new Date(b.since).toLocaleTimeString()}`}>
          <span aria-hidden>⏳</span>
          <span className="grow truncate mono">{b.what}</span>
          <span className="faint">{timeAgo(b.since).replace(' ago', '')}</span>
        </div>
      ))}
    </div>
  );
}

/** First run: an empty office says what to do next instead of looking broken. */
const NOT_WORKING_STATES = new Set(['offline', 'unknown', 'idle', 'waiting_input', 'waiting_command', 'paused']);

/**
 * Command center view: the whole company at a glance next to the top-down
 * office — what needs the owner, what everyone is really doing, and the
 * measured load of every machine. Everything listed is live state; rows open
 * the real thing they describe.
 */
export function CommandCenter() {
  const s = useOffice();
  const mineOnly = useMineOnly();
  if (s.cameraMode !== 'command' || s.panel) return null;
  const employees = Object.values(s.employees).filter((e) => !e.archived);
  const rows = employees
    .map((e) => {
      const session = sessionOfEmployee(s.sessions, e.id);
      const activity = activityOf(session);
      const questions = openQuestionsOf(s.questions, e.id);
      const live = !!session && (session.status === 'running' || session.status === 'starting');
      // Needs you → blocked → working → at the desk → not here.
      const rank = questions.some(standsStill) ? 0 : activity === 'blocked' ? 1 : live && !NOT_WORKING_STATES.has(activity) ? 2 : live ? 3 : 4;
      return { e, session, activity, questions, live, task: currentTaskOf(s.tasks, e.id), rank };
    })
    .sort((a, b) => a.rank - b.rank || a.e.name.localeCompare(b.e.name));
  // The same list as the Inbox and the number on its button — in the same scope (Mine or Everyone).
  const { questions: waiting, stuck, count: needs } = needsYou(s.questions, s.notifications, mineOnly, s.me);
  const hosts = Object.values(s.hosts)
    .filter((h) => h.status !== 'revoked')
    .sort((a, b) => a.name.localeCompare(b.name));
  // Same definition as the top bar: a live session that is not idle, paused or waiting for input.
  const working = rows.filter((r) => r.live && !NOT_WORKING_STATES.has(r.activity)).length;
  const pct = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n)}%`);
  return (
    <div className="glass cc col">
      <div className="cc-head">
        <div className="section-title" style={{ margin: 0 }}>
          Command center
        </div>
        <span className="small muted grow">
          {working}/{employees.length} working · {rows.filter((r) => r.live).length} at their desks
        </span>
        {s.overviewFrom && (
          <button type="button" className="k-quiet" data-overview-back onClick={() => s.leaveOverview()} title="Back to Team, with the camera as it was">
            ‹ Team
          </button>
        )}
      </div>
      <div className="cc-body col">
        <div className="col" style={{ gap: 4 }}>
          <div className="cc-label">
            Needs you <span className={needs ? 'cc-count cc-count-warn' : 'cc-count'}>{needs}</span>
          </div>
          {needs === 0 && <div className="small muted">Nothing is waiting on you.</div>}
          {waiting.slice(0, 6).map((q) => (
            <button key={q.id} className="cc-row" onClick={() => s.openPanel('question', q.id)} title="Open and answer">
              <Badge tone={q.kind === 'permission' ? 'warn' : 'accent'}>{q.kind === 'permission' ? 'approval' : q.kind === 'trust_prompt' ? 'trust' : 'question'}</Badge>
              <span className="small truncate grow">
                <span className="strong">{s.employees[q.employeeId ?? '']?.name ?? 'Session'}</span> {q.text}
              </span>
              <span className="small faint">{timeAgo(q.createdAt)}</span>
            </button>
          ))}
          {stuck.slice(0, Math.max(0, 6 - waiting.length)).map((n) => (
            <button key={n.id} className="cc-row" onClick={() => s.openPanel('notifications')} title="Open the inbox">
              <Badge tone="bad">{n.kind.replace(/_/g, ' ')}</Badge>
              <span className="small truncate grow">{n.title}</span>
              <span className="small faint">{timeAgo(n.createdAt)}</span>
            </button>
          ))}
          {needs > 6 && (
            <button className="cc-row" onClick={() => s.openPanel('notifications')}>
              <span className="small muted">…and {needs - 6} more in the inbox</span>
            </button>
          )}
        </div>
        <div className="col" style={{ gap: 4 }}>
          <div className="cc-label">
            People <span className="cc-count">{employees.length}</span>
          </div>
          {rows.length === 0 && <div className="small muted">Nobody works here yet.</div>}
          {rows.map(({ e, session, activity, questions, live, task }) => (
            <button key={e.id} className="cc-row" onClick={() => s.focusEmployee(e.id)} onDoubleClick={() => live && s.enterWorkstation(e.id)} title={live ? 'Click to find them in the office · double-click to sit at their terminal' : 'Click to find their desk'}>
              <Avatar appearance={e.appearance} size={22} offline={!live} />
              <span className="cc-who">
                <span className="small strong truncate">{e.name}</span>
                <span className="small muted truncate">{task ? `${task.key} ${task.title}` : live ? (session?.activityDetail ?? e.title) : e.title}</span>
              </span>
              <Badge tone={questions.some(standsStill) ? 'warn' : activity === 'blocked' ? 'bad' : live ? (NOT_WORKING_STATES.has(activity) ? 'neutral' : 'info') : 'muted'}>{questions.some(standsStill) ? 'NEEDS YOU' : (ACTIVITY_LABEL[activity] ?? activity)}</Badge>
            </button>
          ))}
        </div>
        <div className="col" style={{ gap: 4 }}>
          <div className="cc-label">
            Machines <span className="cc-count">{hosts.length}</span>
          </div>
          {hosts.length === 0 && <div className="small muted">No machine is enrolled.</div>}
          {hosts.map((h) => {
            const r = h.status === 'online' ? h.resources : null;
            const mem = r?.memUsedBytes != null && r.memTotalBytes ? (r.memUsedBytes / r.memTotalBytes) * 100 : null;
            return (
              <button key={h.id} className="cc-row" onClick={() => s.openPanel('hosts')} title="Open Machines">
                <span className={`dot ${h.status === 'online' ? 'dot-good' : 'dot-bad'}`} />
                <span className="small strong truncate grow">{h.name}</span>
                {r ? (
                  <span className="small mono muted" title="Measured on the machine by its host agent">
                    CPU {pct(r.cpuPercent)} · RAM {pct(mem)} · {r.sessionCount} session{r.sessionCount === 1 ? '' : 's'}
                  </span>
                ) : (
                  <span className="small muted">{h.status === 'online' ? 'no measurement yet' : h.status}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function Welcome() {
  const s = useOffice();
  const employees = Object.values(s.employees).filter((e) => !e.archived);
  const hosts = Object.values(s.hosts).filter((h) => h.status === 'online');
  // Empty, not unloaded: nothing is said before the office has answered with its state, nor while it is not reachable
  // (that is the connection banner's to say); and nothing an owner does is offered before it is known who is here.
  if (!s.ready || !s.me || s.conn !== 'online') return null;
  if (employees.length > 0 || s.panel || s.commandOpen || s.cameraMode === 'command') return null;
  if (s.me.role === 'visitor')
    return (
      <div className="glass welcome col" data-welcome="visitor">
        <div className="strong">Nobody works here yet.</div>
        <div className="small muted">When the office hires someone, they appear at a desk.</div>
      </div>
    );
  return (
    <div className="glass welcome col" data-welcome="owner">
      <div className="welcome-title">Hire your first employee</div>
      <div className="small muted">An employee is a real Claude Code session. It works in a folder you choose, on one of your machines.</div>
      <div className="row small">
        <span className={`dot ${hosts.length ? 'dot-good' : 'dot-bad'}`} />
        <span>{hosts.length ? `${hosts.length} machine${hosts.length === 1 ? '' : 's'} connected: ${hosts.map((h) => h.name).join(', ')}` : 'No machine is connected yet.'}</span>
      </div>
      <div className="row row-wrap" style={{ gap: 14 }}>
        <Button variant="primary" onClick={() => s.openPanel('team', 'hire', 'root')}>
          Hire employee
        </Button>
        {!hosts.length && (
          <button type="button" className="k-link" onClick={() => s.openPanel('hosts', null, 'root')}>
            Connect a machine
          </button>
        )}
        <button type="button" className="k-link" onClick={() => s.openPanel('help', null, 'root')}>
          How it works
        </button>
      </div>
    </div>
  );
}

export interface ContextMenuState {
  employeeId: string;
  x: number;
  y: number;
}

export function ContextMenu({ menu, onClose }: { menu: ContextMenuState; onClose: () => void }) {
  const s = useOffice();
  const e = s.employees[menu.employeeId];
  const docCount = s.docs[menu.employeeId]?.files.length ?? 0;
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [onClose]);
  if (!e) return null;
  const session = sessionOfEmployee(s.sessions, e.id);
  const live = !!session && session.status === 'running';
  const paused = session?.control === 'PAUSED';
  const q = openQuestionsOf(s.questions, e.id)[0];
  const member = memberOfEmployee(s.hosts, e);
  const work = may(s.me, 'work', member);
  const read = may(s.me, 'read', member);
  const admin = may(s.me, 'admin', null);
  // A line: a picture, the words. One that leads nowhere (no documents, no project) is not shown; one this person may
  // not use is shown greyed, and the line under the name says why.
  const item = (icon: GlyphName, label: string, fn: () => void, disabled = false, note?: string) => (
    <button
      disabled={disabled}
      onPointerDown={(ev) => ev.stopPropagation()}
      onClick={() => {
        onClose();
        fn();
      }}
    >
      <Glyph name={icon} />
      <span>{label}</span>
      {note && <span className="ctx-note">{note}</span>}
    </button>
  );
  const state = live ? (paused ? 'Paused' : 'Working') : session ? 'Session stopped' : 'No session';
  return (
    <div
      className="glass ctx"
      data-ctx={e.id}
      // Keep the whole menu on screen whatever its length: measured once it is laid out.
      ref={(el) => {
        if (!el) return;
        const h = el.offsetHeight;
        el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - h - 8))}px`;
      }}
      style={{ left: Math.min(menu.x, window.innerWidth - 250), top: Math.min(menu.y, window.innerHeight - 440), maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
    >
      <div className="ctx-head">
        <Avatar appearance={e.appearance} size={30} offline={!live} />
        <div className="ctx-who">
          <b className="truncate">{e.name}</b>
          <span className="truncate">
            {e.title} · {state}
          </span>
        </div>
      </div>
      {!work && <div className="small faint ctx-why">{whyNot(s.me, 'work', member)}</div>}
      {q && work && (
        <button className="ctx-ask" onPointerDown={(ev) => ev.stopPropagation()} onClick={() => (onClose(), s.openPanel('question', q.id))}>
          <Glyph name="bell" />
          <span>{q.kind === 'permission' ? 'Review approval request' : 'Answer their question'}</span>
        </button>
      )}
      {item('chat', 'Talk', () => s.openPanel('talk', e.id), !work)}
      {item('terminal', work ? 'Open terminal' : 'Watch terminal', () => s.enterWorkstation(e.id), !session || !read)}
      {item('plus', 'Assign task…', () => s.openPanel('task', `new:${e.id}`), !work)}
      <hr />
      {item('user', 'Profile', () => s.openPanel('employee', e.id))}
      {docCount > 0 && read && item('doc', `Documents (${docCount})`, () => s.openPanel('docs', e.id))}
      {e.projectId && item('folder', 'Their project', () => s.openPanel('projects', e.projectId))}
      {admin && !member && (
        <>
          {item('pin', 'Move to another desk…', () => {
            s.setMoving(e.id);
            if (s.cameraMode !== 'ceo' && s.cameraMode !== 'first') s.toast(`Click a green ring to seat ${e.name} there — or switch to CEO view and walk to a desk`, 'info');
          })}
          {item('clock', 'Desk and working hours…', () => s.openPanel('employee', `${e.id}:desk`))}
        </>
      )}
      {work && (
        <>
          <hr />
          {live && (paused ? item('play', 'Resume', () => void act(() => api('POST', `/employees/${e.id}/resume`, {}), `${e.name} resumed`)) : item('pause', 'Pause', () => void act(() => api('POST', `/employees/${e.id}/pause`, {}), `${e.name} paused`)))}
          {live && item('list', 'Ask for a report', () => void act(() => api('POST', `/employees/${e.id}/report`, {}), `${e.name} was asked for a report`))}
          {!live && item('play', 'Start session', () => void act(() => api('POST', `/employees/${e.id}/start`, {}), 'Session starting'), !e.hostId)}
        </>
      )}
      <hr />
      {item('bolt', 'Crack the whip', () => s.whip(e.id), false, !live && work ? 'gets them up' : 'for show')}
    </div>
  );
}

/** What the command bar can do, one line each, with the names of people who really work here. */
function examples(a: string, b: string): { icon: GlyphName; text: string }[] {
  return [
    { icon: 'check', text: `Assign ${a} to fix the authentication bug` },
    { icon: 'refresh', text: `Get ${b} to test everything ${a} changed` },
    { icon: 'users', text: 'Ask the whole team to review the architecture' },
    { icon: 'search', text: 'Find an available backend engineer' },
    { icon: 'bell', text: 'Show me everyone who needs my attention' },
    { icon: 'doc', text: 'Summarize what happened while I was away' },
  ];
}

/**
 * The global command bar. An instruction is first turned into an explicit plan
 * that the owner sees; nothing runs until they confirm it.
 */
export function CommandBar() {
  const open = useOffice((s) => s.commandOpen);
  const employees = useOffice((s) => s.employees);
  const shown = useMemo(() => {
    const names = Object.values(employees)
      .filter((e) => !e.archived)
      .sort((x, y) => x.name.localeCompare(y.name))
      .map((e) => e.name.split(/\s+/)[0]!)
      .filter(Boolean);
    return examples(names[0] ?? 'Alex', names[1] ?? names[0] ?? 'Mike');
  }, [employees]);
  const [input, setInput] = useState('');
  const [plan, setPlan] = useState<CommandPlan | null>(null);
  const [result, setResult] = useState<CommandResult | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setPlan(null);
      setResult(null);
      setTimeout(() => ref.current?.focus(), 20);
    }
  }, [open]);
  if (!open) return null;
  const close = () => useOffice.getState().setCommandOpen(false);
  const interpret = async () => {
    if (!input.trim()) return;
    setBusy(true);
    setResult(null);
    const p = await act(() => api<CommandPlan>('POST', '/commands/plan', { input }));
    setBusy(false);
    if (!p) return;
    setPlan(p);
    // Questions change nothing, so they need no confirmation.
    if (!p.problems.length && p.operations.length && p.operations.every((o) => o.operation.op.startsWith('query.') || o.operation.op === 'ui.focus')) void execute();
  };
  const execute = async () => {
    setBusy(true);
    const r = await act(() => api<CommandResult>('POST', '/commands/execute', { input }));
    setBusy(false);
    if (!r) return;
    setResult(r);
    const focus = r.answer?.title === 'Go to desk' ? r.answer.employeeIds?.[0] : undefined;
    if (focus) {
      useOffice.getState().focusEmployee(focus);
      close();
    }
  };
  const isQuery = !!plan && plan.operations.every((o) => o.operation.op.startsWith('query.') || o.operation.op === 'ui.focus');
  return (
    <div className="cmd-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="glass cmd">
        <div className="cmd-field">
        <Glyph name="bolt" size={18} />
        <input
          ref={ref}
          value={input}
          placeholder="Tell Orchffice what to do…"
          onChange={(e) => {
            setInput(e.target.value);
            setPlan(null);
            setResult(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            if (e.key === 'Enter') void (plan && !plan.problems.length && !result && !isQuery ? execute() : interpret());
          }}
        />
        </div>
        <div className="cmd-body">
          {!plan && !busy && (
            <div className="col">
              <div className="section-title">Examples</div>
              {shown.map((x) => (
                <button key={x.text} className="feed-item cmd-example" onClick={() => setInput(x.text)}>
                  <Glyph name={x.icon} size={14} />
                  <span className="feed-text muted">{x.text}</span>
                </button>
              ))}
              <div className="small faint">Press Enter to see exactly what will happen before anything runs.</div>
            </div>
          )}
          {busy && <div className="muted">Working…</div>}
          {plan && plan.problems.length > 0 && (
            <div className="col">
              <Badge tone="bad">Not understood — nothing was done</Badge>
              {plan.problems.map((p, i) => (
                <div key={i} className="small">
                  {p}
                </div>
              ))}
            </div>
          )}
          {plan && !plan.problems.length && !result && !isQuery && (
            <div className="col">
              <div className="row spread">
                <div className="section-title" style={{ margin: 0 }}>
                  This will happen
                </div>
                <Badge tone="muted" title={plan.interpretedBy === 'rules' ? 'Interpreted by deterministic rules' : 'Interpreted by a headless Claude run, then validated'}>
                  {plan.interpretedBy === 'rules' ? 'rules' : 'Claude (validated)'}
                </Badge>
              </div>
              {plan.operations.map((o, i) => (
                <div key={i} className="cmd-op">
                  <span className="cmd-op-n">{i + 1}</span>
                  <span>{o.description}</span>
                </div>
              ))}
              <div className="row">
                <Button variant="primary" onClick={execute} disabled={busy}>
                  Confirm <span className="kbd">Enter</span>
                </Button>
                <Button variant="ghost" onClick={() => setPlan(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {result && (
            <div className="col">
              {result.executed
                .filter((x) => !isQuery || !x.ok)
                .map((x, i) => (
                  <div key={i} className="cmd-op">
                    <Badge tone={x.ok ? 'good' : 'bad'}>{x.ok ? 'done' : 'failed'}</Badge>
                    <span>
                      {x.description}
                      <span className="muted"> — {x.detail}</span>
                    </span>
                  </div>
                ))}
              {result.answer && (
                <div className="col">
                  <div className="strong">{result.answer.title}</div>
                  {result.answer.lines.map((l, i) => (
                    <div key={i} className="small pre">
                      {l}
                    </div>
                  ))}
                  {!!result.answer.employeeIds?.length && (
                    <div className="row row-wrap">
                      {result.answer.employeeIds.map((id) => {
                        const emp = useOffice.getState().employees[id];
                        return (
                          emp && (
                            <Button
                              key={id}
                              small
                              onClick={() => {
                                useOffice.getState().focusEmployee(id);
                                close();
                              }}
                            >
                              Go to {emp.name}
                            </Button>
                          )
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Answer a question or decide an approval — without opening the terminal. */
/**
 * What a permission request would run, for whoever decides it: all of it. Long lines are wrapped (a command pushed
 * out of sight by spaces is still a command), its size is said when it is long, and whatever else the tool was given
 * besides the command is shown too — an option that switches a sandbox off is part of what is being allowed.
 */
function WhatWouldRun({ input, notShown }: { input: Record<string, unknown>; notShown: number }) {
  const command = typeof input.command === 'string' ? input.command : null;
  const text = command ?? JSON.stringify(input, null, 2);
  const rest = command === null ? [] : Object.entries(input).filter(([k, v]) => k !== 'command' && k !== 'description' && v !== undefined && v !== null && v !== false && v !== '');
  const lines = text.split('\n').length;
  const long = text.length > 600 || lines > 12;
  return (
    <>
      {long && (
        <div className="small warn" data-run-size>
          {text.length.toLocaleString('en-US')} characters, {lines} line{lines === 1 ? '' : 's'} — read to the end before you decide.
        </div>
      )}
      <div className="code code-wrap" data-run>
        {text}
      </div>
      {rest.length > 0 && (
        <>
          <div className="small muted">With these options:</div>
          <div className="code code-wrap" data-run-options>
            {JSON.stringify(Object.fromEntries(rest), null, 2)}
          </div>
        </>
      )}
      {notShown > 0 && (
        <div className="small bad" data-run-cut>
          {notShown.toLocaleString('en-US')} more characters are not shown: this request is longer than the office keeps. It cannot be allowed from here — deny it, or decide it at the terminal.
        </div>
      )}
    </>
  );
}

/** What has become of a request's ticket since it was asked, when it is no longer simply being worked on. */
const movedOn = (t: Task): string | null => (t.cancelled ? 'cancelled since' : t.status === 'DONE' ? 'done since' : t.release?.releasedAt ? 'released since' : t.status === 'REVIEW' ? 'handed in since' : null);

export function QuestionBody({ q, onDone }: { q: Question; onDone?: () => void }) {
  const s = useOffice();
  const e = q.employeeId ? s.employees[q.employeeId] : undefined;
  const host = e?.hostId ? s.hosts[e.hostId] : undefined;
  const task = q.taskId ? s.tasks[q.taskId] : undefined;
  // Where it would run: the task's own copy of the project, else the employee's folder, else the project's.
  const folder = task?.worktree ?? e?.workingDir ?? (q.projectId ? s.projects[q.projectId]?.repoPath : null) ?? null;
  const [text, setText] = useState('');
  const [also, setAlso] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    const res = await act(() => api<Question>('POST', `/questions/${q.id}/answer`, body));
    setBusy(false);
    if (res) {
      // Sent is not Confirmed: the Inbox's "Your answers" says when it is.
      s.toast(`Sent to ${e?.name ?? 'the session'}. ${res.goneOn ? 'They are told now.' : res.kind === 'permission' ? 'Confirmed once Claude Code acts on it.' : 'Confirmed once the session receives it.'}`, 'info');
      onDone?.();
    }
  };
  const open = q.status === 'open';
  const input: any = q.tool?.input ?? {};
  const fared = deliveryWord(q.status, q.notRun);
  return (
    <div className="col q-body" style={{ gap: 12 }} data-question={q.id} data-question-status={q.status}>
      <div className="row q-who">
        {e && <Avatar appearance={e.appearance} size={36} />}
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="strong">{e ? `${e.name} · ${e.title}` : 'Orchffice'}</div>
          <div className="small muted">asked {timeAgo(q.createdAt)}</div>
        </div>
      </div>
      {/* Where it would happen: the machine and the folder, before what. */}
      {(host || folder || task) && (
        <dl className="q-where">
          {host && (
            <>
              <dt>Machine</dt>
              <dd>
                {host.name}
                {host.status !== 'online' ? ' · Machine offline' : ''}
              </dd>
            </>
          )}
          {folder && (
            <>
              <dt>Folder</dt>
              <dd className="mono">{folder}</dd>
            </>
          )}
          {task && (
            <>
              <dt>Task</dt>
              <dd>
                {task.key} · {task.title}
                {open && movedOn(task) && <span className="warn-text" data-question-moved-on> · {movedOn(task)}</span>}
              </dd>
            </>
          )}
        </dl>
      )}
      {open && q.goneOn && (
        <div className="q-settled" role="status" data-question-gone-on>
          <b>Asked {timeAgo(q.createdAt)}, still waiting.</b> {e?.name ?? 'The session'} was told to go on with other work.
          <div className="small muted">If you allow it, exactly this may be run once, within an hour. They are asked to check first that it is still right.</div>
        </div>
      )}
      {open && !!q.filesChanged?.length && (
        <div className="q-settled" role="status" data-question-files-changed>
          <b className="warn-text">Changed since it was asked: {q.filesChanged.join(', ')}.</b>
          <div className="small muted">{q.goneOn ? 'A yes would not let it run any more: they have to ask again.' : 'It would run with the file as it is now.'}</div>
        </div>
      )}
      {open && q.goneOn && !!q.files?.unsure.length && <div className="small muted" data-question-files-unsure>The office cannot tell whether this changed: {q.files.unsure.join('; ')}.</div>}
      {!open && (
        <div className="q-settled" role="status" data-question-settled>
          <b>{q.kind === 'permission' ? (q.decision === 'allow' ? 'Allowed' : q.decision === 'deny' ? 'Denied' : 'Decided elsewhere') : q.status === 'superseded' ? 'Settled elsewhere' : 'Answered'}</b>
          {q.answeredBy?.name ? ` by ${q.answeredBy.name}` : ''}
          {q.answeredAt ? ` · ${timeAgo(q.answeredAt)}` : ''} · <span className={fared.tone === 'bad' ? 'bad' : undefined}>{fared.word}</span>
          {q.kind !== 'permission' && q.answer && <div className="small">Answer: {q.answer}</div>}
          {q.kind === 'permission' && q.answer && <div className="small">Note: {q.answer}</div>}
          {q.passed && q.answeredBy?.kind === 'manager' && <div className="small">{q.passed.by} lets Project Managers decide {q.passable?.script}.</div>}
          {q.passedOn && <div className="small">From then on a Project Manager decides {q.passable?.script}.</div>}
          {q.deliveryDetail && <div className="small muted">{q.deliveryDetail}</div>}
        </div>
      )}
      <div style={{ fontSize: 15, fontWeight: 650, lineHeight: 1.4 }}>
        <Markdown text={q.text} />
      </div>
      {q.kind === 'permission' && q.tool && (
        <div className="col" style={{ gap: 6 }}>
          <div className="section-title">{open ? 'Exactly what would run' : 'What it asked to run'} — {q.tool.name}</div>
          <WhatWouldRun input={input} notShown={q.tool.notShown ?? 0} />
        </div>
      )}
      {/* A question's context is part of it; a permission's (the command again, the folder, how it was asked) is detail. */}
      {q.context && q.kind !== 'permission' && (
        <div>
          <div className="section-title">Context</div>
          <Markdown className="small" text={q.context} />
        </div>
      )}
      {/* Asked about a task: its pictures and what was said on it are one click away. */}
      {q.kind !== 'permission' && q.taskId && s.tasks[q.taskId] && (
        <div>
          <Button small variant="ghost" onClick={() => s.openPanel('task', q.taskId!)} data-question-task>
            Open {s.tasks[q.taskId]!.key}
            {(s.tasks[q.taskId]!.attachments ?? []).length ? ` — ${(s.tasks[q.taskId]!.attachments ?? []).length} files, and the conversation` : ' — the conversation'}
          </Button>
        </div>
      )}
      {!!q.risks?.length && <div className="small warn-text">{q.ownerOnly ? 'Money or contact' : 'High-risk'}: {q.risks.map((r) => r.label).join(', ')}.</div>}
      {q.kind === 'permission' && (q.context || q.why) ? (
        <More summary="Details: where it runs, and why it asks">
          <div className="col" style={{ gap: 8, paddingTop: 8 }}>
            {q.context && <Markdown className="small" text={q.context} />}
            {q.why && <div className="small pre muted">{q.why}</div>}
          </div>
        </More>
      ) : (
        q.why && (
          <div>
            <div className="section-title">Why it matters</div>
            <div className="small pre">{q.why}</div>
          </div>
        )
      )}
      {open && q.kind === 'permission' && (
        <div className="col">
          <input placeholder="Optional note to them if you deny" value={text} onChange={(ev) => setText(ev.target.value)} />
          <div className="row row-wrap ask-decide">
            <Button variant="primary" disabled={busy || !!q.tool?.notShown} title={q.tool?.notShown ? 'Not all of it can be shown here, so it cannot be allowed from here' : undefined} onClick={() => send({ decision: 'allow' })}>
              Allow this once
            </Button>
            {/* A held high-risk command: an owner may allow its reasons for this employee from now on (docs/HELD-REQUESTS.md). */}
            {!!q.risks?.length && !q.ownerOnly && !q.tool?.notShown && s.me?.kind !== 'guest' && (
              <Button disabled={busy} data-always-allow title={`From now on ${e?.name ?? 'they'} run${e ? 's' : ''} commands that are high-risk only for this without asking you. Take it back in their window (Permissions).`} onClick={() => send({ decision: 'allow', always: true })}>
                Always allow {q.risks.length === 1 ? q.risks[0]!.label : 'these'} for {e?.name ?? 'them'}
              </Button>
            )}
            <Button disabled={busy} onClick={() => send({ decision: 'deny', answer: text || undefined })}>
              Deny
            </Button>
          </div>
          {/* Held only for one script it starts: an owner may let Project Managers decide that script (docs/HELD-REQUESTS.md, "One script passed on"). */}
          {q.ownerOnly && q.passable && !q.passed && !q.tool?.notShown && s.me?.kind !== 'guest' && (
            <More summary="Let a Project Manager decide this script from now on">
              <div className="col" style={{ gap: 10, paddingTop: 8 }} data-pass-on>
                <div className="small">
                  A Project Manager then allows or denies <span className="mono">{q.passable.script}</span> when {e?.name ?? 'they'} run{e ? 's' : ''} it like this. You are asked again as soon as the script changes, or something else that sends, pays or runs stands in the same command. What the script loads from other files the office does not see.
                </div>
                <label className="col" style={{ gap: 4 }}>
                  <span className="small">Also with these options (if any)</span>
                  <input value={also} onChange={(ev) => setAlso(ev.target.value)} placeholder="--rollback" spellCheck={false} />
                </label>
                <div className="row row-wrap">
                  <Button disabled={busy} onClick={() => send({ decision: 'allow', passOn: { also: also.trim() || null } })}>
                    Allow, and let them decide it
                  </Button>
                </div>
                <div className="small muted">Take it back in {e?.name ?? 'their'}{e ? "'s" : ''} window, under Settings.</div>
              </div>
            </More>
          )}
          {q.sessionId && e && (
            <button type="button" className="k-link" style={{ alignSelf: 'flex-start' }} onClick={() => s.enterWorkstation(e.id)}>
              Look at their terminal first
            </button>
          )}
        </div>
      )}
      {open && q.kind !== 'permission' && q.parts.length > 1 && (
        <div className="col">
          {q.parts.map((p) => (
            <div key={p.question} className="col" style={{ gap: 6 }}>
              <div className="strong small">{p.question}</div>
              <div className="row row-wrap">
                {p.options.map((o) => (
                  <Button key={o.label} small variant={answers[p.question] === o.label ? 'primary' : 'default'} title={o.description} onClick={() => setAnswers({ ...answers, [p.question]: o.label })}>
                    {o.label}
                  </Button>
                ))}
              </div>
            </div>
          ))}
          <Button variant="primary" disabled={busy || q.parts.some((p) => !answers[p.question])} onClick={() => send({ answers })}>
            Send answers
          </Button>
        </div>
      )}
      {open && q.kind !== 'permission' && q.parts.length <= 1 && (
        <div className="col">
          {q.options.length > 0 && (
            <div className="col" style={{ gap: 6 }}>
              <div className="section-title">Suggested options</div>
              {q.options.map((o) => (
                <button key={o.label} className="card card-click" style={{ textAlign: 'left' }} disabled={busy} onClick={() => send(q.parts.length === 1 ? { answers: { [q.parts[0]!.question]: o.label } } : { answer: o.label })}>
                  <div className="strong">{o.label}</div>
                  {o.description && <div className="small muted">{o.description}</div>}
                  {o.consequence && <div className="small">→ {o.consequence}</div>}
                </button>
              ))}
            </div>
          )}
          {q.channel !== 'ask_user_question_hook' && q.kind !== 'trust_prompt' && (
            <>
              <textarea placeholder="Or reply in your own words…" value={text} onChange={(ev) => setText(ev.target.value)} onKeyDown={(ev) => (ev.metaKey || ev.ctrlKey) && ev.key === 'Enter' && text.trim() && void send({ answer: text })} />
              <div className="row">
                <Button variant="primary" disabled={busy || !text.trim()} onClick={() => send({ answer: text })}>
                  Send reply
                </Button>
                <span className="small faint keys-hint">⌘/Ctrl + Enter</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** What the terminal's state means, in the words a person would use. */
const CONTROL_TIP: Record<string, string> = {
  AGENT_CONTROLLED: 'The session works by itself. You are watching; what you type here goes nowhere until you take the keyboard.',
  HUMAN_OBSERVING: 'The session works by itself while people watch.',
  HUMAN_CONTROLLED: 'A person is typing into this terminal. Orchffice sends the session nothing meanwhile.',
  PAUSED: 'Paused: they do nothing until resumed.',
  DISCONNECTED: 'No session is running.',
};

/**
 * Sitting at an employee's workstation: their real terminal, observed by
 * default, with an explicit switch to take the keyboard and hand it back.
 */
export function Workstation() {
  const s = useOffice();
  const phone = onAPhone();
  /** On a phone the terminal and what stands beside it elsewhere are two pages of the same place. */
  const [beside, setBeside] = useState(false);
  const [fit, setFit] = useState(false);
  const [msg, setMsg] = useState('');
  const e = s.workstationId ? s.employees[s.workstationId] : undefined;
  const session = e ? sessionOfEmployee(s.sessions, e.id) : undefined;
  const sessionId = session?.id ?? null;
  useEffect(() => {
    connection.send({ t: 'screens.focus', sessionId });
    return () => connection.send({ t: 'screens.focus', sessionId: null });
  }, [sessionId]);
  if (!e) return null;
  const ctl = session ? s.control[session.id] : undefined;
  const controlState = ctl?.control ?? session?.control ?? 'DISCONNECTED';
  const codex = session?.mode === 'codex_managed';
  const codexUnavailable = e.executionMode === 'codex_managed' && !s.hosts[e.hostId ?? '']?.info?.runtimes?.includes('codex_managed');
  const mine = !codex && ctl?.you === true;
  const mayTakeKeyboard = !codex && may(s.me, 'work', memberOfEmployee(s.hosts, e));
  const live = !!session && (session.status === 'running' || session.status === 'starting');
  const task = currentTaskOf(s.tasks, e.id);
  const questions = openQuestionsOf(s.questions, e.id);
  const activity = activityOf(session);
  const paused = controlState === 'PAUSED';
  const words = controlWords({ conn: s.conn, state: controlState, mine });
  const leave = () => {
    if (session && mine) connection.send({ t: 'control.release', sessionId: session.id });
    s.leaveWorkstation();
  };
  return (
    <div className={`ws ${beside ? 'ws-beside' : ''}`}>
      <div className="glass ws-term">
        <div className="ws-bar">
          {phone && (
            <button type="button" className="icon-btn" onClick={beside ? () => setBeside(false) : leave} aria-label="Back">
              <Glyph name="back" size={18} />
            </button>
          )}
          <Avatar appearance={e.appearance} size={28} offline={!live} />
          <div className="strong">{e.name}</div>
          {/* Where it runs: the machine, then the session's folder and branch. */}
          <span className="small ws-machine">{s.hosts[e.hostId ?? '']?.name ?? 'No machine'}{machineOffline(s.hosts, e) ? ' · Machine offline' : ''}</span>
          <span className="muted small truncate grow mono">{session ? `${session.cwd}${session.branch ? ` · ${session.branch}` : ''}` : 'no session'}</span>
          <span className={`ws-state ws-state-${controlState}`} title={codex ? undefined : CONTROL_TIP[controlState]}>
            {words.label}
          </span>
          {session && live && !mine && !mayTakeKeyboard && <span className="small muted">{codex ? 'Read-only transcript' : 'watching only'}</span>}
          {session && live && !mine && mayTakeKeyboard && words.mayTake && (
            <Button variant="primary" small onClick={() => connection.send({ t: 'control.acquire', sessionId: session.id })} title="Type into their terminal yourself. Orchffice sends them nothing while you do.">
              Take the keyboard
            </Button>
          )}
          {mine && (
            <>
              {!phone && <label className="check small" title="Resize their terminal to fill this window">
                <input type="checkbox" checked={fit} onChange={(ev) => setFit(ev.target.checked)} /> Fill the window
              </label>}
              <Button variant="success" small onClick={() => connection.send({ t: 'control.release', sessionId: session!.id })} title="Hand the terminal back to them">
                Give it back
              </Button>
            </>
          )}
          {phone ? (
            !beside && <Button variant="ghost" small onClick={() => setBeside(true)}>Details</Button>
          ) : (
            <Button variant="ghost" small onClick={leave} title="Stand up (Esc)">
              Leave
            </Button>
          )}
        </div>
        {session ? (
          <TerminalView key={session.id} sessionId={session.id} interactive={!codex && !phone} fitPane={!codex && !phone && fit} widen={!codex && !phone} letters={phone ? 12 : undefined} />
        ) : (
          <div className="term">
            <div className="term-overlay">
              {e.name} has no session yet.
              <br />
              Start one, or assign a task and Orchffice will start it.
            </div>
          </div>
        )}
        {phone && mine && live && session && <TerminalKeys sessionId={session.id} name={e.name} />}
      </div>
      <div className="glass ws-side">
        <div>
          <div className="section-title">Status</div>
          <div className="row">
            <Badge tone={questions.some(standsStill) ? 'warn' : activity === 'blocked' ? 'bad' : live ? 'info' : 'muted'}>{ACTIVITY_LABEL[activity] ?? activity}</Badge>
            {session && <span className="small muted">for {timeAgo(session.activitySince).replace(' ago', '')}</span>}
          </div>
          {session?.activityDetail && activity !== 'waiting_command' && <div className="small mono muted pre" style={{ marginTop: 4 }}>{session.activityDetail}</div>}
          {live && <InBackground session={session} />}
          {session && !session.capabilities.hooks && live && <div className="small" style={{ marginTop: 6, color: '#ffd27a' }}>This session has no hooks, so only its terminal can be observed — activity is not inferred.</div>}
        </div>
        {questions.map((q) => (
          <div key={q.id} className="card">
            <QuestionBody q={q} />
          </div>
        ))}
        <div>
          <div className="section-title">Current task</div>
          {task ? (
            <div className="col" style={{ gap: 4 }}>
              <button className="feed-item" style={{ padding: 0 }} onClick={() => s.openPanel('task', task.id)}>
                <span className="feed-text">
                  <span className="mono muted">{task.key}</span> {task.title}
                </span>
              </button>
              {task.progress.percent != null && <Progress value={task.progress.percent} />}
              {task.progress.note && <div className="small muted">{task.progress.note}</div>}
            </div>
          ) : (
            <div className="small muted">None.</div>
          )}
        </div>
        <div>
          <div className="section-title">Actions</div>
          <div className="ws-actions">
            <Button small onClick={() => s.openPanel('task', `new:${e.id}`)}>
              Assign task
            </Button>
            <Button small onClick={() => s.openPanel('task', task ? `${task.id}:diff` : `diff:${e.id}`)} disabled={!session}>
              View changes
            </Button>
            {paused ? (
              <Button small variant="success" onClick={() => act(() => api('POST', `/employees/${e.id}/resume`, {}), `${e.name} resumed`)}>
                Resume
              </Button>
            ) : (
              <Button small onClick={() => act(() => api('POST', `/employees/${e.id}/pause`, {}), `${e.name} paused`)} disabled={!live} title="Stops what they are doing right now. They do nothing more until you resume them.">
                Pause
              </Button>
            )}
            <Button small onClick={() => act(() => api('POST', `/employees/${e.id}/report`, {}), `${e.name} was asked for a report`)} disabled={!live} title="They write up what they did and hand it in under Reports">
              Ask for a report
            </Button>
            <Button small onClick={() => s.openPanel('projects', e.projectId)} disabled={!e.projectId} title={e.projectId ? 'Open the project this employee works on' : 'Not on a project'}>
              Their project
            </Button>
            <Button small onClick={() => s.openPanel('docs', e.id)} title="The Markdown documents in their folder">
              Documents
            </Button>
            <Button small onClick={() => s.openPanel('employee', e.id)}>
              Profile
            </Button>
            {live ? (
              <Button small variant="danger" onClick={() => void ask({ title: `Stop ${e.name}'s session?`, body: 'The session stops and can be resumed later.', ok: 'Stop session', danger: true }).then((yes) => { if (yes) void act(() => api('POST', `/employees/${e.id}/stop`, {}), `${e.name}'s session stopped`); })}>
                {session?.origin === 'attached' ? 'Detach' : 'Stop session'}
              </Button>
            ) : (
              <Button small variant="success" onClick={() => act(() => api('POST', `/employees/${e.id}/start`, {}), 'Session starting')} disabled={!e.hostId || codexUnavailable} title={codexUnavailable ? 'The machine does not report Codex support' : undefined}>
                {session?.lastEventAt ? 'Resume session' : 'Start session'}
              </Button>
            )}
          </div>
        </div>
        <div>
          <div className="section-title">Send a message</div>
          <textarea value={msg} placeholder={`Tell ${e.name} something. It is delivered into this session when it is between turns.`} onChange={(ev) => setMsg(ev.target.value)} style={{ minHeight: 56 }} />
          <Button small variant="primary" disabled={!msg.trim()} style={{ marginTop: 6 }} onClick={() => act(() => api('POST', `/employees/${e.id}/message`, { body: msg }), 'Message queued').then((r) => r && setMsg(''))}>
            Send message
          </Button>
        </div>
        {session && (
          <details className="ws-details">
            <summary className="section-title">Session details</summary>
            <dl className="kv small">
              <dt>Started by</dt>
              <dd>{session.origin === 'managed' ? 'the office' : 'attached: it was already running'}</dd>
              <dt>Asks permission</dt>
              <dd>{session.permissionMode ?? '—'}</dd>
              <dt>Tokens</dt>
              <dd>{session.usage ? `${session.usage.outputTokens.toLocaleString()} out / ${session.usage.inputTokens.toLocaleString()} in` : 'not reported'}</dd>
              <dt>tmux</dt>
              <dd className="mono">{session.tmuxSession}</dd>
            </dl>
          </details>
        )}
      </div>
    </div>
  );
}
