/**
 * A window's key (T, N, M, P, Tab…) opens its window from the office. Tab is also how the keyboard goes from one
 * control to the next: inside an open window, or with the focus on a control (the bar, the menu), it keeps that
 * meaning; only in the office itself — no window open, nothing focused — it opens the overview as it always did
 * (docs/UI-REDESIGN.md, S11).
 */
export function windowKeyApplies(code: string, at: { panelOpen: boolean; onControl: boolean }): boolean {
  if (code !== 'Tab') return true;
  return !at.panelOpen && !at.onControl;
}

/** Is the focus on something the keyboard works (a button, a link, a field), not on the page or the scene? */
export function focusOnControl(el: Element | null): boolean {
  return !!el && el !== document.body && !!el.closest('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role=button], [role=tab], [role=option]');
}
