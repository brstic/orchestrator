/**
 * The windows a visitor can open. A visitor looks at the office — who is here, who works on what, how the shared work
 * stands, the shared terminals — and the office sends them nothing else (`shownTo` in the office's `access.ts`), so a
 * window about the rest would only be an empty one. The office decides; this keeps such windows off the menu and
 * out of reach of the keys.
 */
export const VISITOR_PANELS: ReadonlySet<string> = new Set(['tasks', 'team', 'employee', 'person', 'people', 'map', 'wall', 'radio', 'tv', 'arcade', 'character', 'settings', 'help']);

/** May someone here as `role` open this window? */
export const mayOpenPanel = (role: string | null | undefined, panel: string): boolean => role !== 'visitor' || VISITOR_PANELS.has(panel);

/**
 * The open windows that someone here as `role` may still see: when their role changes while windows are open (an
 * owner made a colleague a visitor), the ones they may no longer open close — the front one (what is under it comes
 * forward) and any under it.
 * Unchanged: the same object.
 */
export function panelsFor<P extends { panel: string | null; panelArg: string | null; panelBack: Array<{ panel: string; arg: string | null }> }>(role: string | null | undefined, s: P): P {
  const back = s.panelBack.filter((b) => mayOpenPanel(role, b.panel));
  const front = !s.panel || mayOpenPanel(role, s.panel);
  if (front && back.length === s.panelBack.length) return s;
  if (front) return { ...s, panelBack: back };
  const top = back[back.length - 1];
  return { ...s, panel: top?.panel ?? null, panelArg: top?.arg ?? null, panelBack: back.slice(0, -1) };
}

/**
 * What the floor plan shows to someone here as `role`. Changing it (tables, seats, labels, rooms, furniture) is an
 * owner's: the office's `/layout/...` routes need one, so to anybody else those controls would only be refused.
 */
export function floorPlanView(role: string | null | undefined, gamification: boolean): { tabs: Array<'seats' | 'plan' | 'earned'>; arrange: boolean } {
  const arrange = role === 'owner';
  return { tabs: ['seats', ...(arrange ? (['plan'] as const) : []), ...(gamification ? (['earned'] as const) : [])], arrange };
}
