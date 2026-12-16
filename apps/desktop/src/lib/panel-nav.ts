import type { PanelId } from './store.ts';

/**
 * The side panel's way back (docs/UI-REDESIGN.md, "One side panel, with Back"). What is open, and what was open
 * before it inside the same panel: opening a request from the Inbox, a person from a task, puts the new one on top,
 * and Back returns to what was there — the same list, its filter and its scroll, because what is underneath stays
 * mounted (`PanelHost`). The bar, the menu and the window keys start over (`root`).
 */
export interface PanelEntry {
  panel: PanelId;
  arg: string | null;
}

export interface PanelNav {
  cur: PanelEntry | null;
  back: PanelEntry[];
}

/** How many steps back are kept: each is a window kept mounted. */
export const BACK_LIMIT = 8;

const same = (a: PanelEntry | null, b: PanelEntry | null) => !!a && !!b && a.panel === b.panel && (a.arg ?? null) === (b.arg ?? null);

/**
 * `push`: on top, Back returns. `root`: start over. `replace`: in the place of what is open — a form that has done its
 * work (New task → the task made) is not somewhere Back should lead.
 */
export function navigate(s: PanelNav, to: PanelEntry | null, how: 'push' | 'root' | 'replace'): PanelNav {
  if (!to) return { cur: null, back: [] };
  const next = { panel: to.panel, arg: to.arg ?? null };
  if (how === 'root' || !s.cur) return { cur: next, back: [] };
  if (how === 'replace') return { cur: next, back: s.back.filter((b) => !same(b, next)) };
  if (same(s.cur, next)) return s;
  // Going to one that is already on the way back is going back to it.
  const i = s.back.findIndex((b) => same(b, next));
  if (i >= 0) return { cur: next, back: s.back.slice(0, i) };
  return { cur: next, back: [...s.back, s.cur].slice(-BACK_LIMIT) };
}

export function goBack(s: PanelNav): PanelNav {
  if (!s.back.length) return { cur: null, back: [] };
  return { cur: s.back.at(-1)!, back: s.back.slice(0, -1) };
}

/**
 * What a mounted window is known by (`PanelHost`'s key). A window is the same window while it stays in the stack, so a
 * list keeps its filter and scroll. New task is a form: opened again (the bar's button, the menu), it is a new, empty
 * one — not the old one still saying "It was created: T-12" (S03). `formSeq` counts how often it was opened.
 */
export function entryKey(en: PanelEntry, formSeq: number): string {
  const base = `${en.panel}:${en.arg ?? ''}`;
  return en.panel === 'task' && en.arg === 'new' ? `${base}#${formSeq}` : base;
}
