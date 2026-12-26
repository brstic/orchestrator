import { useLayoutEffect } from 'react';

/**
 * What is seen while the office starts (docs/START.md) is in index.html, beside React's root: it plays before the app
 * has arrived, and nothing the app draws can begin it again. This is the app's side of it: which words are true now,
 * and when it goes. On a page it is not shown on (boot.js) all of this does nothing.
 */
export type StartStage = 'connect' | 'rooms' | 'offline';

const SAYS: Record<StartStage, string> = {
  connect: 'Connecting to the office',
  rooms: 'Setting up the rooms',
  offline: 'Cannot reach the Orchestrator server. Retrying…',
};

/** The way into the office (start.css, `data-start=out`; boot.js tells the canvas the same), ms. */
export const START_OUT_MS = 900;
/** The way out where nothing flies, ms. */
export const START_FADE_MS = 300;
/** The mark has come together by now, ms from the first paint: an office that is there sooner waits for it, unless somebody clicks or types. */
export const START_SHOW_MS = 2000;
/** The page has been free this long with the office mounted and never drawn (no WebGL, a hidden window): it goes anyway. */
export const START_GIVE_UP_MS = 4000;

let stage: StartStage | null = null;
let waiting: ReturnType<typeof setInterval> | undefined;

/** Is it in front of the page now? */
export const starting = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.start !== undefined;

const leaving = (): boolean => document.documentElement.dataset.start !== 'on';

/** Where it goes from `now` with this connection. Once out of reach it stays so until there is an answer: a new try is not one. */
export function nextStage(now: StartStage | null, conn: string, opened: boolean): StartStage | 'over' {
  if (conn === 'unauthorized') return 'over';
  if (opened) return 'rooms';
  if (conn === 'offline' || (conn === 'connecting' && now === 'offline')) return 'offline';
  return 'connect';
}

export function startStage(to: StartStage): void {
  if (!starting() || to === stage) return;
  stage = to;
  const box = document.getElementById('start')!;
  // The lights are down while there is no office to reach.
  if (to === 'offline') box.dataset.off = '';
  else delete box.dataset.off;
  document.getElementById('start-say')!.textContent = SAYS[to];
  if (to !== 'rooms' || waiting) return;
  let free = 0;
  // (Counted in turns the page really had: setting the rooms up can keep it busy for longer than this by itself.)
  waiting = setInterval(() => (free += 500) >= START_GIVE_UP_MS && startGone(), 500);
}

/** The office is drawn by this computer's processor: the picture stands still and leaves it all of that. */
export function startStill(): void {
  if (!starting()) return;
  document.getElementById('start')!.dataset.still = '';
  tell({ still: true });
}

/** The office is there and running: it comes up out of the picture. Clicks reach it from the beginning. */
export function startOver(): void {
  clearInterval(waiting);
  waiting = undefined;
  if (!starting() || leaving()) return;
  const box = document.getElementById('start')!;
  if (box.dataset.still !== undefined) return startGone();
  const go = (): void => {
    removeEventListener('pointerdown', go, true);
    removeEventListener('keydown', go, true);
    clearTimeout(early);
    if (leaving()) return;
    tell({ leave: true });
    leave('out', START_OUT_MS);
  };
  const early = setTimeout(go, Math.max(0, START_SHOW_MS - (Date.now() - Number(box.dataset.from))));
  addEventListener('pointerdown', go, true);
  addEventListener('keydown', go, true);
}

/** What is behind it is not the office (the sign-in page, a page that failed) or nothing may move: out of the way at once. */
export function startGone(): void {
  clearInterval(waiting);
  waiting = undefined;
  if (starting() && !leaving()) leave('fade', START_FADE_MS);
}

function leave(how: 'out' | 'fade', ms: number): void {
  document.documentElement.dataset.start = how;
  setTimeout(() => {
    tell({ over: true });
    document.getElementById('start')!.remove();
    delete document.documentElement.dataset.start;
    // Whatever measured itself while the page was small measures again.
    dispatchEvent(new Event('resize'));
  }, ms);
}

/** To the canvas (show.js). */
const tell = (say: { still?: true; leave?: true; over?: true }): void => void dispatchEvent(new CustomEvent('orch:start', { detail: say }));

/** A part of the app did not arrive (boot.js says it, and offers to try again). */
export function startFailed(error: unknown): void {
  console.error('[office] the app could not be loaded:', error);
  dispatchEvent(new Event('orch:start-failed'));
}

/** Follows the connection. `then`: the 3D room says itself when it is drawn (`startOver`); a page without it is there at once. */
export function useStart(conn: string, opened: boolean, then: 'rooms' | 'page'): void {
  useLayoutEffect(() => {
    const next = nextStage(stage, conn, opened);
    if (next === 'over') startGone();
    else if (next === 'rooms' && then === 'page') startOver();
    else startStage(next);
  }, [conn, opened, then]);
}
