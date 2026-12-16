/**
 * Which name tags over people's heads are shown when they cover each other (docs/UI-REDESIGN.md, flow E): the person
 * in focus first, then whoever waits for a decision, then the nearest. A tag of the last kind that is covered by one
 * already shown is hidden; one that waits for a decision or is in focus never is (the Inbox has the request anyway,
 * and a hidden tag never takes a request from it). Against flicker: a tag that is shown keeps its place unless the
 * other one is a clear metre nearer, and a hidden one comes back only when it is nearly clear — so two tags close in
 * distance and overlapping do not take turns.
 */
export interface LabelBox {
  id: string;
  /** 0 in focus (selected), 1 waits for a decision, 2 anyone else. */
  tier: number;
  /** From the camera, metres. */
  dist: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A shown tag counts as this much nearer than it is when the order is decided. */
export const KEEP_M = 1;
/** Hidden when more of it than this is covered; shown again only below `BACK`. */
export const HIDE = 0.3;
export const BACK = 0.08;

function covered(a: LabelBox, b: LabelBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0 || a.w <= 0 || a.h <= 0) return 0;
  return (w * h) / (a.w * a.h);
}

/** The ids to hide this time, given the ones hidden last time. */
export function hiddenLabels(boxes: readonly LabelBox[], wasHidden: ReadonlySet<string>): Set<string> {
  const key = (b: LabelBox) => b.dist - (wasHidden.has(b.id) ? 0 : KEEP_M);
  const order = [...boxes].sort((a, b) => a.tier - b.tier || key(a) - key(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const shown: LabelBox[] = [];
  const hidden = new Set<string>();
  for (const b of order) {
    if (b.w <= 0 || b.h <= 0) continue;
    if (b.tier < 2) {
      shown.push(b);
      continue;
    }
    const limit = wasHidden.has(b.id) ? BACK : HIDE;
    if (shown.some((s) => covered(b, s) > limit)) hidden.add(b.id);
    else shown.push(b);
  }
  return hidden;
}

/** The tags in the scene right now: each with how to find its element, where its person stands, and its tier. */
export interface LabelEntry {
  el: () => HTMLElement | null;
  at: () => { x: number; y: number; z: number } | null;
  tier: () => number;
}
export const labelRegistry = new Map<string, LabelEntry>();
