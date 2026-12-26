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

/** The longest way out (start.css, `data-out`), ms. */
export const START_OUT_MS = 400;
/** The page has been free this long with the office mounted and never drawn (no WebGL, a hidden window): it goes anyway. */
export const START_GIVE_UP_MS = 4000;

let stage: StartStage | null = null;
let waiting: ReturnType<typeof setInterval> | undefined;

/** Is it in front of the page now? */
export const starting = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.start !== undefined;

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
  // The lights are on while there is an office to reach.
  if (to === 'offline') delete box.dataset.lit;
  else box.dataset.lit = '';
  document.getElementById('start-say')!.textContent = SAYS[to];
  if (to !== 'rooms' || waiting) return;
  let free = 0;
  // (Counted in turns the page really had: setting the rooms up can keep it busy for longer than this by itself.)
  waiting = setInterval(() => (free += 500) >= START_GIVE_UP_MS && startOver(), 500);
}

/** The office is drawn by this computer's processor: the picture stands still and leaves it all of that. */
export function startStill(): void {
  if (starting()) document.getElementById('start')!.dataset.still = '';
}

/** The office is there: out of its way. It lets every click through from the beginning, and is gone from the page after. */
export function startOver(): void {
  clearInterval(waiting);
  waiting = undefined;
  if (!starting()) return;
  const box = document.getElementById('start')!;
  if (box.dataset.out !== undefined) return;
  box.dataset.out = '';
  setTimeout(() => {
    box.remove();
    delete document.documentElement.dataset.start;
  }, START_OUT_MS);
}

/** A part of the app did not arrive (boot.js says it, and offers to try again). */
export function startFailed(error: unknown): void {
  console.error('[office] the app could not be loaded:', error);
  dispatchEvent(new Event('orch:start-failed'));
}

/** Follows the connection. `then`: the 3D room says itself when it is drawn (`startOver`); a page without it is there at once. */
export function useStart(conn: string, opened: boolean, then: 'rooms' | 'page'): void {
  useLayoutEffect(() => {
    const next = nextStage(stage, conn, opened);
    if (next === 'over' || (next === 'rooms' && then === 'page')) startOver();
    else startStage(next);
  }, [conn, opened, then]);
}
