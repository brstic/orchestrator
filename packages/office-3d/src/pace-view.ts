/**
 * When, and how often, the office may be drawn: the rules, without the loop that draws it (`pace.ts`) — read by pages
 * that have no 3D room (docs/PHONE.md).
 */

/** Why the office is drawn at the saving pace: the computer runs on its battery, it runs warm, or its person chose it. */
export type PowerSaving = 'battery' | 'warm' | 'chosen' | null;

/**
 * Whether the window can be seen at all, as the app tells it (`shown`); whether a window of the app's own covers most
 * of the office (`covered`, `App.tsx`); why it is drawn at the saving pace (`saving`); how many turns to leave to the page before the next
 * drawing (`hold`, `OfficeScene`).
 * Electron's window keeps running in the background (the
 * terminals need it), and then the page is never told it was minimized or hidden — the app is (`main.cjs`).
 */
export const paceView: { shown: boolean; covered: boolean; saving: PowerSaving; hold: number } = { shown: true, covered: false, saving: null, hold: 0 };

/** Without a touch of the mouse or the keyboard for this long, a window in front is drawn as one in the background. */
export const IDLE_AFTER = 90_000;
/** Behind another window, a touch (the mouse over it) brings it to the working pace for this long. */
export const HOVER_FOR = 5_000;
/**
 * The most it is drawn at while somebody works in it, on every setting (High is more detail, not more frames). A 144 Hz
 * display drew it 144 times a second — a whole core of the computer, for motion nobody tells from 72. Drawn on every
 * second refresh there (72), every second on 120 Hz (60), every one on 60 Hz: always an even rhythm.
 */
export const WORKING_FPS = 75;
/** Frames a second for an office nobody is working in: still smooth to watch, a third to a quarter of the work. */
export const RESTING_FPS = 30;
/**
 * On battery, on a computer that runs warm, or when its person chose it (`paceView.saving`): half of each. A fanless
 * laptop (a MacBook Air) drawing the office 60 times a second all day got hot; what the office costs follows how
 * often it is drawn almost one for one (measured 2026-11-20: the app's own processes ~66 % of a core at 72 a second,
 * ~44 % at 36, ~13 % not drawn at all).
 */
export const SAVING_FPS = 30;
export const SAVING_RESTING_FPS = 15;

/**
 * How fast the office may be drawn now (frames a second): not at all while it
 * cannot be seen (minimized, hidden, a tab in the background); at a resting pace while another window has the focus
 * (unless the mouse moves over it) or nobody has touched it for a while; at the working pace while somebody works in it.
 */
export function drawCap(v: { shown: boolean; focused: boolean; idleMs: number; covered?: boolean; saving?: PowerSaving }): number {
  if (!v.shown) return 0;
  // (The mouse moving over it, or a key, counts even without the focus: somebody is looking at it. Not while a window
  // of the app covers it — Tasks, a terminal: then they work in that window, and the office is a dim edge around it.)
  const working = !v.covered && v.idleMs < (v.focused ? IDLE_AFTER : HOVER_FOR);
  if (v.saving) return working ? SAVING_FPS : SAVING_RESTING_FPS;
  return working ? WORKING_FPS : RESTING_FPS;
}

/** Thermal states of the computer (as macOS names them) at which it runs warm enough to save. */
const WARM = new Set(['fair', 'serious', 'critical']);
/** After the computer has cooled down, it is still drawn at the saving pace for this long: no going back and forth. */
export const COOL_FOR = 120_000;

/**
 * Whether, and why, the office is drawn at the saving pace now. `power` is what the computer says (on battery, its
 * thermal state); `warmAt` when it was last warm (ms, or -Infinity). 'auto' saves on battery and while warm; 'save'
 * always; 'full' never.
 */
export function powerSaving(pref: 'auto' | 'save' | 'full', power: { battery: boolean; thermal: string | null }, warmAt: number, now: number): PowerSaving {
  if (pref === 'save') return 'chosen';
  if (pref === 'full') return null;
  if ((power.thermal && WARM.has(power.thermal)) || now - warmAt < COOL_FOR) return 'warm';
  if (power.battery) return 'battery';
  return null;
}

/** Whether a thermal state counts as warm (for `powerSaving`'s `warmAt`). */
export const isWarm = (thermal: string | null): boolean => !!thermal && WARM.has(thermal);
