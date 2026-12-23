import type { OrchestratorEvent } from '@orchestrator/contracts';

/**
 * What the office says happened, put into the window's state together. A busy office says something many times a second;
 * each word used to be a state of its own — a copy of the whole map it belongs to, and every list on the screen drawn
 * again. What comes within a moment (`TOGETHER_MS`) is one change now.
 */
export const TOGETHER_MS = 100;
const EVENTS_MOST = 700;
const EVENTS_KEPT = 500;

export type EntityChange = { t: 'entity'; kind: string; op?: string; data: any };
export type EventChange = { t: 'event'; event: OrchestratorEvent };
export type Change = EntityChange | EventChange;

type State = Record<string, any>;

/** The parts of the state that are new after these changes, in the order they came. `keys`: which map a kind lives in. */
export function together(s: State, changes: readonly Change[], keys: Record<string, string>): State {
  const out: State = {};
  const now = (key: string) => (key in out ? out[key] : s[key]);
  // Copied once, however many of its entries changed.
  const own = (key: string) => (key in out ? out[key] : (out[key] = Array.isArray(s[key]) ? [...s[key]] : { ...s[key] }));
  for (const c of changes) {
    if (c.t === 'event') {
      own('events').push(c.event);
      if (out.events.length > EVENTS_MOST) out.events = out.events.slice(-EVENTS_KEPT);
      continue;
    }
    const { kind, op, data } = c;
    const key = keys[kind];
    if (key) {
      if (op === 'remove') delete own(key)[data.id];
      else own(key)[data.id] = data;
      // The session record is the authority on who controls a terminal. The per-viewer control messages only arrive
      // while this window has that terminal open, so a remembered one must not outlive a change it never heard about
      // (e.g. a pause made from a panel).
      const seen = kind === 'session' && op !== 'remove' ? now('control')[data.id] : undefined;
      if (seen && seen.control !== data.control) own('control')[data.id] = { control: data.control, you: data.control === 'HUMAN_CONTROLLED' && data.controllerId === s.clientId };
    } else if (kind === 'settings' || kind === 'layout' || kind === 'company' || kind === 'performance') out[kind] = data;
    else if (kind === 'milestone') {
      const list = own('milestones') as Array<{ key: string }>;
      const at = list.findIndex((m) => m.key === data.key);
      if (at < 0) list.push(data);
      else list[at] = data;
    }
  }
  return out;
}
