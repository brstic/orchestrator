/**
 * This browser's notifications (docs/PUSH.md): turned on and off here, kept right when the browser changes its
 * address, and what a tap on one opens. The office's side is apps/server/src/push.ts; what shows them, public/office-sw.js.
 */
import { api, ApiError, forgetToken } from './api.ts';
import { parseOpen, pushHurdle } from './push-open.ts';
import { useOffice } from './store.ts';
import { opensOnTap } from '../chat/chat-team.ts';

export interface PushDevice {
  id: string;
  device: string;
  kinds: { question: boolean; answer: boolean; task: boolean };
  addedAt: string;
  sentAt: string | null;
  problem: string | null;
}
export interface PushState {
  key: string;
  devices: PushDevice[];
  where: 'both' | 'phone' | 'telegram';
  telegram: boolean;
}

/** Which of the person's devices this browser is, and the push address it was turned on with. */
const HERE = 'orch.push';
const here = (): { id: string; endpoint: string } | null => {
  try {
    return JSON.parse(localStorage.getItem(HERE) ?? 'null');
  } catch {
    return null;
  }
};
const keep = (v: { id: string; endpoint: string } | null) => {
  try {
    if (v) localStorage.setItem(HERE, JSON.stringify(v));
    else localStorage.removeItem(HERE);
  } catch {
    /* kept nowhere: it is turned on again by hand */
  }
};
export const thisDevice = (): string | null => here()?.id ?? null;

const iphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const hurdle = () =>
  pushHurdle({
    app: !!window.orchestrator,
    iphone: iphone(),
    homeScreen: window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true,
    supported: supported(),
    permission: 'Notification' in window ? Notification.permission : 'default',
  });

const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function subscribed(key: string): Promise<PushSubscription> {
  await navigator.serviceWorker.register('/office-sw.js');
  const reg = await navigator.serviceWorker.ready;
  const now = await reg.pushManager.getSubscription();
  const its = now?.options.applicationServerKey;
  if (now && its && btoa(String.fromCharCode(...new Uint8Array(its))) === btoa(String.fromCharCode(...bytes(key)))) return now;
  // (Made for another office at this address, or before its keys were made anew.)
  await now?.unsubscribe();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
}

async function tell(key: string, replaces?: string): Promise<void> {
  const sub = await subscribed(key);
  const d = await api<PushDevice>('POST', '/me/push', { subscription: sub.toJSON(), replaces });
  keep({ id: d.id, endpoint: sub.endpoint });
}

/** Turned on by the person. Must be called from their tap: the browser asks them right then. */
export async function turnOn(key: string): Promise<void> {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') throw new Error(answer === 'denied' ? 'Notifications are blocked for this address in the phone’s or browser’s settings.' : 'The browser was not given permission.');
  await tell(key);
}

export async function turnOff(id: string): Promise<void> {
  await api('DELETE', `/me/push/${id}`);
  if (id === thisDevice()) await unsubscribe();
}

async function unsubscribe(): Promise<void> {
  keep(null);
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration('/office-sw.js');
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
}

/** What the phone still shows of the office's: seen now, or not to be seen by whoever is next. */
async function clearShown(): Promise<void> {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration('/office-sw.js');
  for (const n of (await reg?.getNotifications()) ?? []) n.close();
}

/** Out of the office in this browser: the credential is forgotten, and nothing of the office stays on the screen. */
export async function leaveHere(): Promise<void> {
  // (Never longer than a moment: signing out must not hang on the phone's notifications.)
  await Promise.race([clearShown().catch(() => undefined), new Promise((r) => setTimeout(r, 1000))]);
  forgetToken();
  window.location.reload();
}

/** Turned on here before: still so? The browser may have changed its address, or the person signed out and in again. */
async function sync(): Promise<void> {
  const was = here();
  if (!was || !supported() || Notification.permission !== 'granted') return;
  const state = await api<PushState>('GET', '/me/push');
  const reg = await navigator.serviceWorker.getRegistration('/office-sw.js');
  const sub = await reg?.pushManager.getSubscription();
  if (sub?.endpoint === was.endpoint && state.devices.some((d) => d.id === was.id)) {
    void reg?.update().catch(() => undefined);
    return;
  }
  try {
    await tell(state.key, was.id);
  } catch (e) {
    // Turned off from another device, or somebody else is signed in here now: off here too.
    if (e instanceof ApiError && e.status === 404) await unsubscribe();
  }
}

function open(given: unknown): void {
  const what = parseOpen(given);
  if (!what) return;
  const go = () => {
    const s = useOffice.getState();
    if (!s.ready || !s.me || s.conn !== 'online') return false;
    s.openPanel(what.kind === 'talk' ? opensOnTap(s.me.role) : what.kind, what.id, 'root');
    return true;
  };
  if (go()) return;
  // Not signed in yet, or the office's state is on its way.
  const stop = useOffice.subscribe(() => {
    if (go()) stop();
  });
}

/** What a tap left for this page, when the page did not hear it. */
async function left(): Promise<void> {
  if (!('caches' in window) || !(await caches.has('office-open'))) return;
  const box = await caches.open('office-open');
  const note = await box.match('/office-open');
  if (!note) return;
  await box.delete('/office-open');
  const { open: what, at } = (await note.json()) as { open: string; at: number };
  if (Date.now() - at < 60_000) open(what);
}

let started = false;
/** Once per page, by the office and by its chat view. */
export function startPush(): void {
  if (started || window.orchestrator) return;
  started = true;
  const url = new URL(window.location.href);
  const asked = url.searchParams.get('open');
  if (asked !== null) {
    url.searchParams.delete('open');
    window.history.replaceState(window.history.state, '', url.toString());
    open(asked);
  }
  if (!supported()) return;
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'office-open') return;
    void caches.delete('office-open').catch(() => undefined);
    open(e.data.open);
  });
  if (asked !== null) void caches.delete('office-open').catch(() => undefined);
  const seen = () => {
    if (document.visibilityState !== 'visible') return;
    void left().catch(() => undefined);
    if (useOffice.getState().me) void clearShown().catch(() => undefined);
  };
  document.addEventListener('visibilitychange', seen);
  if (asked === null) seen();
  let synced = false;
  const signedIn = () => {
    const s = useOffice.getState();
    if (synced || !s.ready || !s.me) return;
    synced = true;
    void clearShown().catch(() => undefined);
    if (s.me.role !== 'visitor') void sync().catch(() => undefined);
  };
  useOffice.subscribe(signedIn);
  signedIn();
}
