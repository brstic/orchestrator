/**
 * What a page of the office does to be used on a phone (the Rent portal since 2026-11-20, the office itself since
 * docs/PHONE.md):
 * - it can be put on the home screen as an app of its own (its manifest and icons): opened from there it has no browser
 *   bar, and it starts where the manifest says;
 * - it fills the screen to its edges (`viewport-fit=cover`; the safe areas are padded in the page's own CSS);
 * - it stays above the keyboard: a phone's keyboard covers the bottom of a page fixed to the screen without making it
 *   smaller (iOS), so the page is sized to what can be seen (`window.visualViewport`): `--<vars>-vvh`, `--<vars>-vvtop`.
 */
export interface PhonePage {
  /** What it is called under its icon. */
  title: string;
  manifest: string;
  /** Icons of 180 and 192 px, as `<icons>-180.png`. */
  icons: string;
  vars: string;
  /** Told whenever what can be seen changes: does the keyboard cover a part of the page? */
  onKeyboard?: (up: boolean) => void;
}

export function phonePage(p: PhonePage): () => void {
  const head = document.head;
  const meta = (name: string, content: string) => {
    let el = head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.name = name;
      head.appendChild(el);
    }
    el.content = content;
  };
  const link = (rel: string, href: string, extra: Record<string, string> = {}) => {
    if (head.querySelector(`link[rel="${rel}"]`)) return;
    const el = document.createElement('link');
    el.rel = rel;
    el.href = href;
    for (const [k, v] of Object.entries(extra)) el.setAttribute(k, v);
    head.appendChild(el);
  };
  meta('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content');
  meta('theme-color', '#0b0f17');
  meta('apple-mobile-web-app-capable', 'yes');
  meta('mobile-web-app-capable', 'yes');
  meta('apple-mobile-web-app-status-bar-style', 'black-translucent');
  meta('apple-mobile-web-app-title', p.title);
  link('manifest', p.manifest);
  link('apple-touch-icon', `${p.icons}-180.png`, { sizes: '180x180' });
  link('icon', `${p.icons}-192.png`, { sizes: '192x192', type: 'image/png' });

  const vv = window.visualViewport;
  if (!vv) return () => undefined;
  const root = document.documentElement;
  let covered = false;
  const fit = () => {
    root.style.setProperty(`--${p.vars}-vvh`, `${Math.round(vv.height)}px`);
    root.style.setProperty(`--${p.vars}-vvtop`, `${Math.round(vv.offsetTop)}px`);
    // (iOS leaves the page's own height as it was, Android shrinks it: measured against the screen, both show.)
    const typing = document.activeElement?.matches('input, textarea, [contenteditable]') ? document.activeElement : null;
    const keyboard = vv.scale < 1.05 && screen.height - vv.height > 260 && !!typing;
    p.onKeyboard?.(keyboard);
    // The page has just become shorter: the field that brought the keyboard up may have been left under it.
    if (keyboard && !covered) requestAnimationFrame(() => void typing!.scrollIntoView({ block: 'nearest' }));
    covered = keyboard;
  };
  fit();
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  return () => {
    vv.removeEventListener('resize', fit);
    vv.removeEventListener('scroll', fit);
  };
}
