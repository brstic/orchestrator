import { useEffect } from 'react';

/**
 * Light or dark windows (docs/UI-REDESIGN.md, "Visual system"). The office's page is marked `r-ui` (the workspace look
 * of `redesign.css`) and carries the theme in effect as `data-theme`: the person's own choice, or — until they make
 * one — the computer's. The 3D office is drawn the same in both.
 */
export type ThemeChoice = 'system' | 'light' | 'dark';

export function themeOf(choice: ThemeChoice, systemDark: boolean): 'light' | 'dark' {
  return choice === 'system' ? (systemDark ? 'dark' : 'light') : choice;
}

export function useTheme(choice: ThemeChoice): void {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('r-ui');
    const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    const apply = () => {
      root.dataset.theme = themeOf(choice, media ? media.matches : true);
    };
    apply();
    media?.addEventListener('change', apply);
    return () => media?.removeEventListener('change', apply);
  }, [choice]);
}

/** The side panel's width dragged on this computer (`orch.sideWidth`, kept by the panel's edge), within 360–520. */
export function sideWidthFrom(stored: string | null): string | null {
  const n = stored ? Number.parseFloat(stored) : Number.NaN;
  if (!Number.isFinite(n)) return null;
  return `${Math.round(Math.min(520, Math.max(360, n)))}px`;
}

/** Once, as the page starts: the width the person gave the side panel last time. */
export function useSideWidth(): void {
  useEffect(() => {
    try {
      const w = sideWidthFrom(localStorage.getItem('orch.sideWidth'));
      if (w) document.documentElement.style.setProperty('--side-w', w);
    } catch {
      /* nothing kept: the default */
    }
  }, []);
}
