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
