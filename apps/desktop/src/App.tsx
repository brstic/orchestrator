import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { surroundingsOf, unlockedUpgrades, type OutsideAt } from '@orchestrator/contracts';
import { defaultLook, employeesAwayNear, OfficeScene, ownerOutside, ownerPosition, paceView, useSteady } from '@orchestrator/office-3d';
import { PeopleActs, myPlace, personInReach } from './hud/people-acts.tsx';
import { Button } from '@orchestrator/ui';
import { api, connection, serverBase, setToken } from './lib/api.ts';
import { askStateOf, loadAccounts, loadDocs, onScreen, sessionOfEmployee, startConnection, useOffice, type PanelId } from './lib/store.ts';
import { loadPrefs, usePrefs } from './lib/prefs.ts';
import { useCoveredOffice, usePowerSaving } from './lib/power.ts';
import { startHere } from './lib/here.ts';
import { startPush } from './lib/push.ts';
import { awardView } from './lib/award.ts';
import { boardView, buildersBoardView, ceoView, leadViews, memberClocks, hostViews, officeWithRooms, personViews, walkRequests, wallView, whiteboardView, zoneViews } from './lib/views.ts';
import { ChatBox, CommandBar, ConfirmDialog, DoorBell, Replies, CommandCenter, ContextMenu, Prompt, Toasts, TopBar, Welcome, Workstation, interact, seatAt, talk, type ContextMenuState } from './hud/core.tsx';
import { onTvFrame } from './lib/tv.ts';
import { startRadio } from './lib/radio.ts';
import { RadioNotice } from './hud/radio-bits.tsx';
import { TvLayer } from './hud/tv.tsx';
import { PanelHost } from './hud/panels/index.tsx';
import './hud/panels/all.ts';
// The workspace look (docs/UI-REDESIGN.md): after every other stylesheet, so its tokens and the bar win.
import './redesign.css';
import { useTheme } from './lib/theme.ts';
import { focusOnControl, windowKeyApplies } from './lib/window-keys.ts';
import { useMemorialViews } from './lib/memorials.ts';
import { starting, startOver, startStill, useStart } from './start/start.ts';

function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || !!el.closest?.('.xterm'));
}

function Login() {
  const [value, setValue] = useState('');
  return (
    <div className="login">
      <div className="glass login-card col" style={{ gap: 14 }}>
        <h1>ORCHESTRATOR</h1>
        <p className="muted">Your code. Your company. Your world.</p>
        <p className="small">
          Enter the owner token to open your office. The server prints a link containing it at startup, and stores it in <span className="mono">~/.orchestrator/server/owner-token</span>.
        </p>
        <input type="password" placeholder="orch_owner_…" value={value} onChange={(e) => setValue(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && value.trim() && (setToken(value), connection.connect())} />
        <Button
          variant="primary"
          disabled={!value.trim()}
          onClick={() => {
            setToken(value);
            connection.connect();
          }}
        >
          Enter the office
        </Button>
      </div>
    </div>
  );
}

/**
 * Nobody is signed in. In the desktop app, or at an office's own address on its own computer, that
 * means the owner token is asked for. At an office's door on the network (a browser at its public
 * address) it is the place to knock.
 */
// The page somebody sees at the office's address before they are signed in: its own chunk, fetched only then.
const EntrancePage = lazy(() => import('./entrance/EntrancePage.tsx'));

function Entrance() {
  const [door, setDoor] = useState<{ office: string; showcase?: boolean } | null | 'none'>(window.orchestrator ? 'none' : null);
  const [ownToken, setOwnToken] = useState(false);
  useEffect(() => {
    if (window.orchestrator) return;
    let live = true;
    fetch(`${serverBase}/knock`, { cache: 'no-store' })
      .then(async (r) => (r.ok ? await r.json() : null))
      .then((j) => live && setDoor(j?.orchestrator ? { office: String(j.office || 'An office'), showcase: j.showcase === true } : 'none'))
      .catch(() => live && setDoor('none'));
    return () => void (live = false);
  }, []);
  if (door === null) return <div className="login" />;
  if (door === 'none' || ownToken) return <Login />;
  return (
    <Suspense fallback={<div className="login" />}>
      <EntrancePage office={door.office} onOwnToken={() => setOwnToken(true)} showcase={door.showcase} />
    </Suspense>
  );
}


/** Across the top of the demo office: what this is, said plainly. */
function ShowcaseBanner() {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <div className="glass showcase-banner" data-showcase>
      <span>
        <b>Live demo — try everything.</b> Walk up to someone and press <span className="kbd">F</span> to talk, give tasks, answer the hands that go up, open the menu. The employees are scripted stand-ins (no Claude runs, nothing is spent); what would spoil it for the others is switched off.
      </span>
      <a href="https://github.com/brstic/orchestrator" target="_blank" rel="noreferrer">
        Orchestrator on GitHub
      </a>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHidden(true)} aria-label="Hide">
        ✕
      </button>
    </div>
  );
}

const PANEL_KEYS: Array<[string, PanelId]> = [
  ['overview', 'overview'],
  ['map', 'map'],
  ['tasks', 'tasks'],
  ['projects', 'projects'],
  ['notifications', 'notifications'],
];

/** Project areas are marked on the floor only when that is switched on for this computer. */
const NO_ZONES: never[] = [];

/** Tell the others in the office where this person's character is: when it moved, at most ten times a second. */
/** How much of each Claude account is used: for the clocks in the CEO room (the office's accounts) and in each member's room (theirs). */
function useAccounts(): void {
  const owner = useOffice((s) => !!s.me);
  // Asked again when someone starts or stops working, and every minute.
  const live = useOffice((s) => Object.values(s.sessions).filter((x) => x.status === 'running').length);
  useEffect(() => {
    if (!owner) return;
    const load = () => void loadAccounts();
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [owner, live]);
}

/**
 * The same function objects on every render, always calling the latest version. The 3D scene is redrawn by React
 * only when its inputs change; handlers written inline would look new each time and defeat that.
 */
function useStable<T extends Record<string, (...args: any[]) => any>>(fns: T): T {
  const latest = useRef(fns);
  latest.current = fns;
  return useMemo(() => Object.fromEntries(Object.keys(fns).map((k) => [k, (...args: any[]) => latest.current[k]!(...args)])) as T, []); // eslint-disable-line react-hooks/exhaustive-deps
}

function usePresence(): void {
  // In front of the window and using it: what employees send stays off this person's Telegram (lib/here.ts).
  useEffect(startPush, []);
  useEffect(() => startHere((msg) => connection.send(msg), () => useOffice.getState().conn === 'online'), []);
  useEffect(() => {
    let last = { x: NaN, z: NaN, rot: NaN, moving: false, sit: false, out: '', at: null as OutsideAt | null };
    let still = 0;
    const timer = window.setInterval(() => {
      const st = useOffice.getState();
      if (st.conn !== 'online') return;
      const { x, z, rot, sit } = ownerPosition;
      // Out in the city (docs/CITY.md, "Together"): where this one is there, and with what. `x` and `z` stay where they jumped from.
      const out = ownerOutside.at;
      const outNow = out ? JSON.stringify(out) : '';
      const was = last.at;
      const outMoved = out && was ? Math.hypot(out.x - was.x, out.y - was.y, out.z - was.z) > 0.01 : !!out !== !!was;
      // Under way means going somewhere: looking around on the spot is reported (the others see the turn), but it is not walking.
      const went = Math.abs(x - last.x) > 0.01 || Math.abs(z - last.z) > 0.01 || outMoved;
      const turned = Math.abs(rot - last.rot) > 0.01;
      still = went ? 0 : still + 1;
      const moving = still < 3 && !Number.isNaN(last.x);
      // Also say so once when coming to a stop, and every few seconds so newcomers see everyone.
      if (!went && !turned && moving === last.moving && sit === last.sit && outNow === last.out && still % 30 !== 3) return;
      last = { x, z, rot, moving, sit, out: outNow, at: out };
      // With this window's own clock: the others move the character evenly by it, however unevenly the reports reach them.
      connection.send({ t: 'presence', x, z, rot, moving, at: Date.now(), ...(sit ? { sit: true } : {}), ...(out ? { out } : {}) });
    }, 100);
    return () => window.clearInterval(timer);
  }, []);
}

export function App() {
  const s = useOffice();
  // Graphics, keys and extras are this computer's own, not the office's.
  const prefs = usePrefs((p) => p.prefs);
  const prefsReady = usePrefs((p) => p.ready);
  usePresence();
  useAccounts();
  // The office's hi-fi is heard in this window too, from where this person's character stands.
  useEffect(() => startRadio(), []);
  // Minimized or hidden, the office is not drawn (the app says so: the page itself is not told).
  useEffect(() => (window as unknown as { orchestrator?: { onShown?: (cb: (shown: boolean) => void) => () => void } }).orchestrator?.onShown?.((shown) => void (paceView.shown = shown)), []);
  // On battery, or while the computer runs warm, the office is drawn at the saving pace (Settings → Graphics, “Power”).
  usePowerSaving(prefs.power);
  useTheme(prefs.theme);
  // Behind a window of the app's own (Tasks, a terminal at a desk) the office is drawn at the resting pace.
  useCoveredOffice(`${s.panel}:${s.cameraMode}`);
  const [saying, setSaying] = useState(false);
  // Speech bubbles fade on their own: look again a moment after someone spoke.
  const [sayTick, setSayTick] = useState(0);
  useEffect(() => {
    if (!s.chat.length) return;
    const t = window.setTimeout(() => setSayTick((n) => n + 1), 7200);
    return () => window.clearTimeout(t);
  }, [s.chat[s.chat.length - 1]?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  // The menu's "Office chat" opens the line to say something (as Enter does).
  useEffect(() => {
    const open = () => setSaying(true);
    window.addEventListener('orch:chat', open);
    return () => window.removeEventListener('orch:chat', open);
  }, []);
  // What the 3D office calls back with.
  const on = useStable({
    openDocs: (id: string) => useOffice.getState().openPanel('docs', id, 'root'),
    openTalk: (id: string) => useOffice.getState().openPanel('talk', id, 'root'),
    openRadio: () => useOffice.getState().openPanel('radio', null, 'root'),
    openTv: () => useOffice.getState().openPanel('tv', null, 'root'),
    openVault: () => useOffice.getState().openPanel('vault', null, 'root'),
    openArcade: () => useOffice.getState().openPanel('arcade', null, 'root'),
    openAward: (employeeId: string) => useOffice.getState().openPanel('employee', employeeId, 'root'),
    seated: (seatId: string | null) => useOffice.setState({ seatedAt: seatId }),
    // The others see the jump once it has really begun.
    jumped: () => connection.send({ t: 'jump' }),
    outside: (on: boolean) => useOffice.getState().setOutside(on),
    outsideHint: (hint: string | null) => useOffice.getState().setOutsideHint(hint),
    pickSeat: (deskId: string) => {
      const moving = useOffice.getState().movingEmployeeId;
      if (moving) void seatAt(moving, deskId);
    },
    openMeeting: (id: string | null) => useOffice.getState().openPanel('meetings', id, 'root'),
    openProject: (id: string) => useOffice.getState().openPanel('projects', id, 'root'),
    // A click on somebody in the office opens the same detail as their row in Team (docs/UI-REDESIGN.md, flow E).
    select: (id: string | null) => {
      const st = useOffice.getState();
      st.selectEmployee(id);
      if (id) st.openPanel('person', id, 'root');
    },
    context: (employeeId: string, x: number, y: number) => setMenu({ employeeId, x, y }),
  });
  // (For the UI suite and screenshots, as `window.__office` is: opens an employee's right-click menu at a point.)
  (window as any).__officeContext = on.context;
  const [tick, setTick] = useState(0);

  useEffect(() => {
    loadPrefs();
    startConnection();
  }, []);

  // Walk animations expire with time, so re-derive them on a slow clock.
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 2500);
    return () => window.clearInterval(t);
  }, []);

  // Tell the server the owner is here (drives "what happened while I was away").
  useEffect(() => {
    if (!s.ready) return;
    const leave = () => void api('POST', '/seen', {}).catch(() => undefined);
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [s.ready]);

  useEffect(() => {
    const kb = prefs.keybindings;
    const onKey = (e: KeyboardEvent) => {
      const st = useOffice.getState();
      // Nobody is in the office: its keys are not in use, and the page shown instead keeps its own (Tab, Space, Enter).
      if (st.conn === 'unauthorized') return;
      if (e.code === (kb.exit ?? 'Escape')) {
        if (typing(e) && !(e.target as HTMLElement).closest?.('.xterm')) (e.target as HTMLElement).blur();
        // In a terminal, Escape belongs to the terminal (it is Claude Code's interrupt key).
        if ((e.target as HTMLElement)?.closest?.('.xterm')) return;
        // Something that lies over the rest (the menu, a picture enlarged) closes itself first.
        if (document.querySelector('[data-esc-first]')) return;
        if (st.commandOpen) st.setCommandOpen(false);
        else if (st.panel) st.backPanel();
        else if (st.movingEmployeeId) st.setMoving(null);
        else if (st.cameraMode === 'workstation') {
          const emp = st.workstationId;
          const session = emp ? Object.values(st.sessions).find((x) => x.employeeId === emp && st.control[x.id]?.you) : undefined;
          if (session) connection.send({ t: 'control.release', sessionId: session.id });
          st.leaveWorkstation();
        } else if (st.selectedEmployeeId) st.selectEmployee(null);
        // Came from Team → Overview: Escape is Back — the camera as it was, and Team.
        else if (st.cameraMode === 'command' && st.overviewFrom) st.leaveOverview();
        return;
      }
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === (kb.command ?? 'KeyG')) {
        e.preventDefault();
        st.setCommandOpen(true);
        return;
      }
      if (st.commandOpen) return;
      // Out in the city the keys are the character's (walk, jump, the parachute, F for a car): the office's own
      // meanings of Space, F, R and C wait until they are back.
      if (st.outside.on && !st.panel && [kb.interact ?? 'Space', kb.talk ?? 'KeyF', kb.whip ?? 'KeyR', kb.camera ?? 'KeyC', 'KeyF', 'Space'].includes(e.code)) {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        return;
      }
      if (e.code === (kb.interact ?? 'Space') && !st.panel && st.cameraMode !== 'free') {
        // Space would otherwise also "click" whatever HUD button was used last.
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        interact();
        return;
      }
      // Enter: say something out loud — the chat box opens its line.
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !st.panel && !st.commandOpen && st.cameraMode !== 'workstation') {
        e.preventDefault();
        setSaying(true);
        return;
      }
      // The whip: a sound and an animation. Only at someone this person is standing next to: an employee — where the
      // office's owners switched it on, that also approves what the employee is waiting for permission to do — or,
      // with no employee there, another person.
      if (e.code === (kb.whip ?? 'KeyR') && !st.panel && (st.cameraMode === 'ceo' || st.cameraMode === 'first')) {
        const person = st.nearby?.kind === 'employee' ? null : personInReach(st.people, myPlace(), st.clientId);
        if (st.nearby?.kind === 'employee' || person) {
          e.preventDefault();
          if (person) st.whipPerson(person);
          else st.whip(st.nearby!.id);
          return;
        }
      }
      if (e.code === (kb.talk ?? 'KeyF') && !st.panel && st.cameraMode !== 'free' && st.cameraMode !== 'workstation') {
        e.preventDefault();
        talk();
        return;
      }
      if (e.code === (kb.camera ?? 'KeyC') && !st.panel) {
        const order = ['ceo', 'first', 'management', 'free', 'command'] as const;
        const i = order.indexOf(st.cameraMode as any);
        st.setCameraMode(order[(i + 1) % order.length]!);
        return;
      }
      for (const [bind, panel] of PANEL_KEYS) {
        if (e.code === kb[bind] && windowKeyApplies(e.code, { panelOpen: !!st.panel, onControl: focusOnControl(document.activeElement) })) {
          e.preventDefault();
          // (A window's key starts the side panel over; the same key again closes it.)
          st.openPanel(st.panel === panel && !st.panelBack.length ? null : panel, null, 'root');
          return;
        }
      }
      if (e.key === '?') st.openPanel('help', null, 'root');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prefs.keybindings]);

  const unlocked = useMemo(() => unlockedUpgrades(s.milestones), [s.milestones]);
  // Two employees standing to talk on a break: the office decides whether they really talk (docs/OFFICE-CHAT.md).
  const breakPair = useCallback((a: string, b: string) => connection.send({ t: 'breakChat', a, b }), []);
  const aliveArrived = useCallback((intentId: string, revision: number, leaseId: string) => connection.send({ t: 'alive.arrived', intentId, revision, leaseId }), []);
  // Walking up to an employee who stands away from its desk: it is told, and reacts as it likes (docs/ALIVE.md). Once
  // when you come within reach and stop — not again until you have stepped away.
  useEffect(() => {
    if (s.me?.role === 'visitor') return;
    let near = new Set<string>();
    const t = setInterval(() => {
      if (document.hidden) return;
      const at = myPlace();
      const now = new Set(employeesAwayNear(at.x, at.z, 1.9));
      for (const id of now) if (!near.has(id)) connection.send({ t: 'approach', employeeId: id });
      // (Stepped away: a little further than the reach, so standing on its edge does not count twice.)
      near = new Set([...near].filter((id) => employeesAwayNear(at.x, at.z, 3).includes(id)).concat([...now]));
    }, 1200);
    return () => clearInterval(t);
  }, [s.me?.role]);
  // The office as it is drawn: the stored layout plus a room for each member whose own computer is connected.
  const office = useMemo(() => officeWithRooms(s, unlocked), [s.layout, s.hosts, s.employees, unlocked]); // eslint-disable-line react-hooks/exhaustive-deps
  // The My room panel tells a member when the shared floor had no place left for their room.
  const roomless = (office?.unplaced ?? []).join(',');
  useEffect(() => {
    useOffice.setState({ roomless: roomless ? roomless.split(',') : [] });
  }, [roomless]);
  const people = useSteady(useMemo(() => personViews(s, office), [s.employees, s.sessions, s.tasks, s.questions, s.meetings, s.projects, s.filter, s.control, s.chat, s.employeeSwings, s.me, office])); // eslint-disable-line react-hooks/exhaustive-deps
  // The newest gesture somebody made (mine where I stand, or another person's): employees standing near answer it.
  const lastGesture = useMemo(() => {
    const all = [...(s.emote ? [{ ...s.emote, x: ownerPosition.x, z: ownerPosition.z }] : []), ...s.people.filter((p) => p.id !== s.clientId && s.peopleEmotes[p.id]).map((p) => ({ ...s.peopleEmotes[p.id]!, x: p.x, z: p.z }))];
    return all.sort((a, b) => b.at - a.at)[0] ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.emote, s.peopleEmotes]);
  // Employees on their way to a person of the office (docs/OFFICE-CHAT.md, "Coming to you"): where that person stands, to the metre.
  const calls = useMemo(() => {
    const out: Record<string, { x: number; z: number; walk?: boolean }> = {};
    for (const e of Object.values(s.employees)) {
      const c = e.callingOn;
      const p = c ? s.people.find((x) => x.memberId === c.personId && !x.out) : undefined;
      if (p) out[e.id] = { x: Math.round(p.x), z: Math.round(p.z) };
      // Gone over to a person on its own free time (mind.ts): at a walk, not hurrying.
      const d = !p && e.doing?.kind === 'person' ? s.people.find((x) => x.memberId === e.doing!.targetId && !x.out) : undefined;
      if (d) out[e.id] = { x: Math.round(d.x), z: Math.round(d.z), walk: true };
    }
    return out;
  }, [s.employees, s.people]);
  const walks = useMemo(() => walkRequests(s, Date.now()), [s.events, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  // Members' team leads have no desk: they walk, each among its own team.
  const leads = useSteady(leadViews(s, office, Date.now()));
  const hosts = useSteady(useMemo(() => hostViews(s), [s.hosts, s.sessions])); // eslint-disable-line react-hooks/exhaustive-deps
  const board = useSteady(useMemo(() => boardView(s), [s.tasks, s.projects, s.employees, s.filter])); // eslint-disable-line react-hooks/exhaustive-deps
  const wall = useSteady(useMemo(() => wallView(s, people), [people, s.hosts, s.tasks, s.questions])); // eslint-disable-line react-hooks/exhaustive-deps
  const whiteboard = useSteady(useMemo(() => whiteboardView(s), [s.meetings, s.employees])); // eslint-disable-line react-hooks/exhaustive-deps
  const award = useMemo(() => awardView(s.company, s.employees), [s.company?.employeeOfMonth, s.employees]); // eslint-disable-line react-hooks/exhaustive-deps
  const zones = useSteady(useMemo(() => zoneViews(s, office), [s.layout, s.employees, s.projects, s.tasks, office])); // eslint-disable-line react-hooks/exhaustive-deps
  const clocks = useSteady(useMemo(() => memberClocks(s), [s.accounts, s.hosts])); // eslint-disable-line react-hooks/exhaustive-deps
  const buildersBoard = useSteady(useMemo(() => buildersBoardView(s, people), [people, s.tasks, s.me?.role])); // eslint-disable-line react-hooks/exhaustive-deps
  const memorials = useMemorialViews();
  const ceo = useSteady(useMemo(() => ceoView(s), [s.company, s.projects, s.tasks, s.questions, s.employees, s.accounts, s.hosts, s.settings?.companyName])); // eslint-disable-line react-hooks/exhaustive-deps
  // The folders on a desk stand for real files: one stack per employee whose folder has Markdown documents.
  const docViews = useMemo(
    () => people.filter((p) => p.deskId && (s.docs[p.id]?.files.length ?? 0) > 0).map((p) => ({ employeeId: p.id, name: p.name, deskId: p.deskId!, count: s.docs[p.id]!.files.length })),
    [people, s.docs],
  );
  // Look into everyone's folder when they appear, when their session changes, and every minute.
  const docKey = Object.values(s.employees)
    .filter((e) => !e.archived)
    .map((e) => `${e.id}:${e.workingDir ?? ''}:${e.projectId ?? ''}:${sessionOfEmployee(s.sessions, e.id)?.cwd ?? ''}:${e.hostId ? s.hosts[e.hostId]?.status : ''}`)
    .join('|');
  useEffect(() => {
    if (!s.ready) return;
    const ids = Object.values(useOffice.getState().employees).filter((e) => !e.archived).map((e) => e.id);
    const read = () => ids.forEach((id) => void loadDocs(id));
    read();
    const timer = setInterval(read, 60_000);
    return () => clearInterval(timer);
  }, [docKey, s.ready]);
  // The hi-fi in the 3D office shows the office's state, the same in every window — also in one that has muted its copy.
  const radioView = useMemo(() => ({ playing: !!s.hifi, station: s.hifi?.station.name ?? null }), [s.hifi]);
  // My own character: what I made in the character creator, or the look the office gives me (the same one the others
  // see — docs/CHARACTER.md).
  const selfLook = useMemo(() => s.me?.look ?? defaultLook(s.me?.hue ?? 0, s.me?.role, s.me?.id ?? (s.me?.kind === 'owner' ? 'owner' : null)), [s.me?.look, s.me?.hue, s.me?.role, s.me?.id, s.me?.kind]);
  // The other people in the office (not this window), each with what they last said for a few seconds.
  const humans = useMemo(() => {
    const now = Date.now();
    return s.people
      .filter((p) => p.id !== s.clientId)
      .map((p) => {
        const last = [...s.chat].reverse().find((c) => c.fromId === p.id && !c.emote);
        return { ...p, saying: last && now - last.at < 7000 ? last.text : null, whipAt: s.peopleWhips[p.id], ouchAt: s.peopleOuch[p.id], emote: s.peopleEmotes[p.id] ?? null, jumpAt: s.peopleJumps[p.id], speaking: !!s.speaking[p.id] };
      });
  }, [s.people, s.clientId, s.chat, s.peopleWhips, s.peopleOuch, s.peopleEmotes, s.peopleJumps, s.speaking, sayTick]);
  // My own conversations: dots over whoever is working on what I said, a bubble over whoever has answered. Only
  // over somebody who is drawn (not one who was let go, or whose member is away), and dots only while they can
  // really be working on it — a wait whose turn ended some other way shows nothing and is ended (`lib/asks.ts`).
  const talkMarks = useMemo(() => {
    const drawn = new Set(people.map((p) => p.id));
    for (const l of leads) drawn.add(l.id);
    return [
      ...Object.keys(s.replies)
        .filter((id) => drawn.has(id))
        .map((id) => ({ id, kind: 'answered' as const })),
      ...Object.keys(s.asks)
        .filter((id) => !s.replies[id] && drawn.has(id) && askStateOf(s, id) === 'working')
        .map((id) => ({ id, kind: 'waiting' as const })),
    ];
  }, [s.asks, s.replies, s.sessions, s.messages, s.employees, people, leads]); // eslint-disable-line react-hooks/exhaustive-deps
  // What I said myself: the same bubble, over my own character.
  const selfSaying = useMemo(() => {
    const last = [...s.chat].reverse().find((c) => c.fromId === s.clientId && !c.emote);
    return last && Date.now() - last.at < 7000 ? last.text : null;
  }, [s.chat, s.clientId, sayTick]);
  const tvView = useMemo(() => ({ on: s.tv.on, title: s.tv.page?.title ?? null, audible: !!s.tv.page?.audible }), [s.tv.on, s.tv.page?.title, s.tv.page?.audible]);
  // While someone is being moved: the desks nobody sits at.
  const freeSeats = useMemo(() => {
    if (!s.movingEmployeeId) return null;
    const taken = new Set(Object.values(s.employees).filter((e) => !e.archived && e.deskId).map((e) => e.deskId));
    return (s.layout?.desks ?? []).filter((d) => !taken.has(d.id) && d.kind !== 'executive').map((d) => d.id);
  }, [s.movingEmployeeId, s.employees, s.layout]);
  const keymap = useMemo(() => {
    const kb = prefs.keybindings;
    return { forward: kb.forward ?? 'KeyW', back: kb.back ?? 'KeyS', left: kb.left ?? 'KeyA', right: kb.right ?? 'KeyD', strafeLeft: kb.strafeLeft ?? 'KeyQ', strafeRight: kb.strafeRight ?? 'KeyE' };
  }, [prefs.keybindings]);

  const opened = s.ready && !!s.layout && !!s.settings && prefsReady;
  useStart(s.conn, opened, 'rooms');

  if (s.conn === 'unauthorized') return <Entrance />;
  if (!s.ready || !s.layout || !s.settings || !prefsReady) {
    return (
      <div className="login">
        {/* (While the picture of the start is in front it says the same: docs/START.md.) */}
        <div className="glass login-card col" style={{ visibility: starting() ? 'hidden' : undefined }}>
          <h1>ORCHESTRATOR</h1>
          <p className="muted">{s.conn === 'offline' ? 'Cannot reach the Orchestrator server. Retrying…' : 'Opening your office…'}</p>
        </div>
      </div>
    );
  }

  const inWorkstation = s.cameraMode === 'workstation';
  return (
    <div className="app">
      <div className="scene">
        <OfficeScene
          onFirstFrame={startOver}
          onSoftware={startStill}
          onBreakPair={s.me?.role === 'visitor' ? undefined : breakPair}
          clientId={s.clientId}
          onAliveArrived={aliveArrived}
          calls={calls}
          lastGesture={lastGesture}
          music={s.radio.status === 'playing'}
          selfLook={selfLook}
          layout={office?.layout ?? s.layout}
          unlocked={unlocked}
          people={people}
          humans={humans}
          leads={leads}
          selfSaying={selfSaying}
          talkMarks={talkMarks}
          onOpenTalk={on.openTalk}
          docs={docViews}
          onOpenDocs={on.openDocs}
          radio={radioView}
          onOpenRadio={on.openRadio}
          tv={tvView}
          tvFrames={onTvFrame}
          onOpenTv={on.openTv}
          onOpenVault={on.openVault}
          onOpenArcade={on.openArcade}
          award={award}
          onOpenAward={on.openAward}
          freeSeats={freeSeats}
          onPickSeat={on.pickSeat}
          whips={s.whips}
          whipAt={s.whipAt}
          ouchAt={s.ouchAt}
          emote={s.emote}
          seatAsk={s.seatAsk}
          jumpAsk={s.jumpAsk}
          onSeated={on.seated}
          onJumped={on.jumped}
          outside={s.outside}
          cityJoin={s.cityJoin}
          onOutside={on.outside}
          onOutsideHint={on.outsideHint}
          walks={walks}
          hosts={hosts}
          board={board}
          wall={wall}
          ceo={ceo}
          memberClocks={clocks}
          buildersBoard={buildersBoard}
          memorials={memorials}
          whiteboard={whiteboard}
          onOpenMeeting={on.openMeeting}
          surroundings={surroundingsOf(s.settings.surroundings)}
          zones={prefs.projectZones ? zones : NO_ZONES}
          approachZoom={prefs.approachZoom}
          onOpenProject={on.openProject}
          cameraMode={s.cameraMode}
          quality={prefs.quality}
          keymap={keymap}
          selectedId={s.selectedEmployeeId}
          workstationId={s.workstationId}
          focus={s.focusRequest}
          subscribeScreen={onScreen}
          onNearby={s.setNearby}
          onSelect={on.select}
          onContext={on.context}
          onLeaveWorkstation={s.leaveWorkstation}
        />
      </div>
      <div className="hud">
        <TopBar />
        <PeopleActs />
        {s.conn !== 'online' && <div className="glass banner">Connection to the server lost — the office is frozen at its last known state. Reconnecting…</div>}
        {s.showcase && <ShowcaseBanner />}
        {inWorkstation ? (
          // At a terminal the chat stands behind it: what is said in the office does not lie over what the employee
          // writes. It comes forward only while this person is typing a line of their own.
          <div className={`left-dock ${saying ? '' : 'left-dock-behind'}`}>
            <ChatBox open={saying} onOpen={() => setSaying(true)} onClose={() => setSaying(false)} quiet />
          </div>
        ) : (
          // The bottom holds only what is for now (docs/UI-REDESIGN.md): what people say comes and goes here, Enter
          // (or "Office chat" in the menu) opens the line; what happened in the office is the Inbox's News.
          <div className="left-dock">
            <ChatBox open={saying} onOpen={() => setSaying(true)} onClose={() => setSaying(false)} tab={false} />
          </div>
        )}
        {inWorkstation ? (
          <Workstation />
        ) : (
          <>
            <Prompt />
            <CommandCenter />
            <Welcome />
          </>
        )}
        <PanelHost />
        <TvLayer />
        <div className="notice-stack">
          <DoorBell />
          <RadioNotice />
          <Replies />
        </div>
        <CommandBar />
        {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
        <Toasts />
        <ConfirmDialog />
      </div>
    </div>
  );
}
