/**
 * A terminal under a finger (a pane wider than the phone): the browser slides the panel both ways; this says how many
 * of the lines that left the pane come back (less than 0) or go (more) with a finger that moved from `from` to `to`.
 * Older lines come only when the panel has nothing more to give at its top; back down, the lines go first.
 */
export function linesUnderFinger(o: { from: number; to: number; lineHeight: number; panelTop: number; older: boolean }): { lines: number; from: number } {
  const moved = o.lineHeight > 0 ? Math.trunc((o.from - o.to) / o.lineHeight) : 0;
  if (!moved) return { lines: 0, from: o.from };
  const lines = (moved < 0 ? o.panelTop <= 0 : o.older) ? moved : 0;
  return { lines, from: o.from - moved * o.lineHeight };
}
