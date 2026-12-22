import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { connection } from '../lib/api.ts';
import { needsYou } from '../lib/attention.ts';
import { useOffice, type PanelId } from '../lib/store.ts';
import { Glyph } from '../hud/glyph.tsx';
import { Icon } from '../hud/menu.tsx';
import { phonePage } from './page.ts';
import './phone.css';

/**
 * The office on a phone (docs/PHONE.md): the chat view, one thing at a time. The people, the Inbox, the tasks and
 * everything else are a tap away at the bottom; whatever is opened from there takes the whole screen and has Back.
 */
export type PhoneView = 'team' | 'more';

/** The windows that are a place of the bar at the bottom: it stays under them. */
const PLACES = new Set<PanelId>(['notifications', 'tasks']);

export function usePhoneOffice(on: boolean): { view: PhoneView; setView: (v: PhoneView) => void; back: () => void } {
  const [view, setView] = useState<PhoneView>('team');
  const office = useOffice((s) => s.settings?.companyName ?? '');
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.classList.add('co-phone');
    const off = phonePage({ title: office || 'Office', manifest: '/office.webmanifest', icons: '/office/icon', vars: 'co', onKeyboard: (up) => root.classList.toggle('co-typing', up) });
    return () => {
      off();
      root.classList.remove('co-phone', 'co-typing');
    };
  }, [on, office]);
  // A tab half past the edge comes into sight when it is chosen.
  useEffect(() => {
    if (!on) return;
    const chosen = (e: MouseEvent) => {
      if (e.target instanceof Element) e.target.closest('.tabs > .tab')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    };
    document.addEventListener('click', chosen);
    return () => document.removeEventListener('click', chosen);
  }, [on]);
  // Unlocked, or back from another app: live again at once.
  useEffect(() => {
    if (!on) return;
    const seen = () => document.visibilityState === 'visible' && connection.wake();
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('pageshow', seen);
    window.addEventListener('online', seen);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('pageshow', seen);
      window.removeEventListener('online', seen);
    };
  }, [on]);

  const back = useCallback(() => useOffice.getState().backPanel(), []);
  // The phone's own Back (a swipe from the edge, Android's button) does what the window's does, and never leaves the office
  // while something is open: one step is kept in the browser's history for as long as there is something to go back from.
  const away = useOffice((s) => !!s.panel || s.cameraMode === 'workstation') || view !== 'team';
  const kept = useRef(false);
  const viewNow = useRef(view);
  viewNow.current = view;
  useEffect(() => {
    if (!on) return;
    if (away && !kept.current) {
      kept.current = true;
      window.history.pushState({ office: 'open' }, '');
    } else if (!away && kept.current) {
      kept.current = false;
      window.history.back();
    }
  }, [on, away]);
  useEffect(() => {
    if (!on) return;
    const pop = () => {
      if (!kept.current) return;
      const st = useOffice.getState();
      if (st.cameraMode === 'workstation') st.leaveWorkstation();
      else if (st.panel) st.backPanel();
      else setView('team');
      const now = useOffice.getState();
      const still = !!now.panel || now.cameraMode === 'workstation' || (viewNow.current !== 'team' && !!st.panel);
      kept.current = still;
      if (still) window.history.pushState({ office: 'open' }, '');
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [on]);
  return { view, setView, back };
}

const MoreDots = () => (
  <svg viewBox="0 0 24 24" width={22} height={22} fill="currentColor" aria-hidden>
    <circle cx="5.5" cy="12" r="1.8" />
    <circle cx="12" cy="12" r="1.8" />
    <circle cx="18.5" cy="12" r="1.8" />
  </svg>
);

/** The bar in thumb's reach. */
export function PhoneTabs({ view, onView }: { view: PhoneView; onView: (v: PhoneView) => void }) {
  const panel = useOffice((s) => s.panel);
  const depth = useOffice((s) => s.panelBack.length);
  const terminal = useOffice((s) => s.cameraMode === 'workstation' && !!s.workstationId);
  const need = useOffice((s) => (s.me?.role === 'visitor' ? 0 : needsYou(s.questions, s.notifications, undefined, s.me).count));
  const visitor = useOffice((s) => s.me?.role === 'visitor');
  const shown = !terminal && (!panel || (!depth && PLACES.has(panel)));
  useEffect(() => {
    document.documentElement.classList.toggle('co-tabs-on', shown);
    return () => document.documentElement.classList.remove('co-tabs-on');
  }, [shown]);
  if (!shown) return null;
  const open = (id: PanelId, arg: string | null = null) => useOffice.getState().openPanel(id, arg, 'root');
  const home = (v: PhoneView) => {
    useOffice.getState().openPanel(null);
    onView(v);
  };
  const tab = (key: string, label: string, icon: ReactNode, on: boolean, go: () => void, count = 0) => (
    <button key={key} type="button" className={`ph-tab ${on ? 'ph-on' : ''}`} aria-current={on ? 'page' : undefined} onClick={go} data-phone-tab={key}>
      <span className="ph-ico">
        {icon}
        {count > 0 && <i className="ph-count" aria-label={`${count} waiting for you`}>{count > 99 ? '99+' : count}</i>}
      </span>
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="ph-tabs" aria-label="The office">
      {tab('team', 'Team', <Icon id="team" size={22} />, !panel && view === 'team', () => home('team'))}
      {!visitor && tab('inbox', 'Inbox', <Icon id="notifications" size={22} />, panel === 'notifications', () => open('notifications'), need)}
      {!visitor && tab('new', 'New task', <Glyph name="plus" size={22} />, false, () => open('task', 'new'))}
      {tab('tasks', 'Tasks', <Icon id="tasks" size={22} />, panel === 'tasks', () => open('tasks'))}
      {tab('more', 'More', <MoreDots />, !panel && view === 'more', () => home('more'))}
    </nav>
  );
}
