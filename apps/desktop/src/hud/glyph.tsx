import type { ReactNode } from 'react';

/**
 * Small pictures for buttons, sections and lists (docs/UI.md, "Pictures"): 24 by 24, one line weight, drawn here —
 * the same hand as the menu's. A picture says what a thing is before its word is read; it never replaces the word.
 */
const P: Record<string, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  back: <path d="M14.5 6L8.5 12l6 6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4 4" />
    </>
  ),
  edit: <path d="M14.5 5.5l4 4L9 19H5v-4zM12.5 7.5l4 4" />,
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5" />,
  play: <path d="M8 5.5v13l10-6.5z" />,
  pause: <path d="M8.5 5.5v13M15.5 5.5v13" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />,
  terminal: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M7.5 10l3 2.3-3 2.3M12.5 15h4" />
    </>
  ),
  chat: <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V16A2.5 2.5 0 0 1 4 13.5z" />,
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5.5 20c.8-3.8 3.3-6 6.5-6s5.7 2.2 6.5 6" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.3" r="3" />
      <path d="M3.5 19c.5-3 2.7-4.9 5.5-4.9s5 1.9 5.5 4.9" />
      <circle cx="17" cy="9.3" r="2.3" />
      <path d="M16.3 14.3c2.3.2 3.8 1.7 4.2 4.2" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8.5-8.5M16 7l2.5 2.5M13.5 9.5l2 2" />
    </>
  ),
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </>
  ),
  refresh: <path d="M19 12a7 7 0 1 1-2.1-5M19 4.5V9h-4.5" />,
  shield: <path d="M12 3.5l7 3v5.5c0 4.2-3 7.4-7 8.5-4-1.1-7-4.3-7-8.5V6.5z" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  folder: <path d="M3.5 7.5a2 2 0 0 1 2-2H9l2 2.3h7.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  machine: (
    <>
      <rect x="4" y="4.5" width="16" height="6.5" rx="1.5" />
      <rect x="4" y="13" width="16" height="6.5" rx="1.5" />
      <path d="M7.5 7.8h.01M7.5 16.3h.01" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="3.5" width="10" height="17" rx="2.2" />
      <path d="M11 17.8h2" />
    </>
  ),
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="11.5" rx="2" />
      <path d="M8.5 20h7M12 16v4" />
    </>
  ),
  keyboard: (
    <>
      <rect x="3" y="6.5" width="18" height="11" rx="2" />
      <path d="M7 10.5h.01M10.5 10.5h.01M14 10.5h.01M17.5 10.5h.01M8 14h8" />
    </>
  ),
  sound: <path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />,
  building: (
    <>
      <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
      <path d="M9 8h2M13 8h2M9 12h2M13 12h2M10.5 20.5v-4h3v4" />
    </>
  ),
  tree: <path d="M12 3.5l5 7h-2.5l3.5 5h-12l3.5-5H7zM12 15.5V20.5" />,
  sprout: <path d="M12 20.5v-8M12 12.5C12 8.5 9 6 5 6c0 4 3 6.5 7 6.5zM12 10.5c0-3.5 2.5-6 6.5-6 0 3.5-2.5 6-6.5 6z" />,
  list: <path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" />,
  bolt: <path d="M13 3.5L5.5 13.5H12l-1 7 7.5-10H12z" />,
  camera: (
    <>
      <path d="M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5l1.5 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="13" r="3.3" />
    </>
  ),
  sparkle: <path d="M12 3.5l1.9 5.2 5.1 1.8-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.8zM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />,
  flag: <path d="M6 20.5v-16M6 4.5h10l-1.5 3.5L16 11.5H6" />,
  // A face, a head of hair and a shirt: My character's tabs.
  face: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M9 10.5h.01M15 10.5h.01M9 14.5c1.6 1.6 4.4 1.6 6 0" />
    </>
  ),
  hair: <path d="M5.5 15c-1-6 2.2-10.5 6.5-10.5S19.5 9 18.5 15M5.5 15c1.2-3.2 3.6-5 6.5-5.5 2.9.5 5.3 2.3 6.5 5.5M9 19.5c-1.5-1-2.5-2.6-3-4.5M15 19.5c1.5-1 2.5-2.6 3-4.5" />,
  shirt: <path d="M9 4.5L4 7l1.8 4 2.2-1v9.5h8V10l2.2 1L20 7l-5-2.5c-.5 1.4-1.6 2.2-3 2.2s-2.5-.8-3-2.2z" />,
  bell: (
    <>
      <path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5h-14z" />
      <path d="M10 20.2a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  door: <path d="M6 20.5V4.5h9v16M4 20.5h16M12.5 12.5h.01M15 6.5l3 1v13" />,
  upload: <path d="M12 15.5V4.5M7.5 9L12 4.5 16.5 9M5 15v3.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V15" />,
  download: <path d="M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5M5 15v3.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V15" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  rocket: <path d="M12 15.5l-3.5-3.5C10 7 13.5 4 19.5 4.5 20 10.5 17 14 12 15.5zM8.5 12l-3 .5-1 2.5 3.5.5M12 15.5l-.5 3 2.5-1 .5-3.5M14.5 9.5h.01" />,
  branch: (
    <>
      <circle cx="7" cy="6" r="2" />
      <circle cx="7" cy="18" r="2" />
      <circle cx="17" cy="8" r="2" />
      <path d="M7 8v8M17 10c0 4-4 4-8.5 6.5" />
    </>
  ),
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  repeat: <path d="M17 4.5l2.5 2.5L17 9.5M19.5 7H8a3.5 3.5 0 0 0-3.5 3.5V12M7 19.5L4.5 17 7 14.5M4.5 17H16a3.5 3.5 0 0 0 3.5-3.5V12" />,
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.2-1-1.6-1-2.6 0-.9.7-1.7 1.7-1.7H17a3.5 3.5 0 0 0 3.5-3.5c0-4.2-3.8-7.5-8.5-7.5z" />
      <path d="M7.5 11h.01M10 7.5h.01M14.5 7.5h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  warn: <path d="M12 4l9 15.5H3zM12 10v4M12 17h.01" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" />,
  doc: <path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M9.5 12h6M9.5 15.5h6" />,
  inbox: <path d="M4 13.5l2.5-8h11l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM4 13.5h4.5l1 2h5l1-2H20" />,
  meeting: (
    <>
      <path d="M3.5 6.5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H9l-3 2.5v-2.5h-.5a2 2 0 0 1-2-2z" />
      <path d="M18 9h.5a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H18v2.5L15 17h-3.5a2 2 0 0 1-1.6-.8" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2" />
    </>
  ),
  pin: <path d="M9 3.5h6l-1 5.5 3.5 3.5h-11L10 9zM12 12.5v8" />,
  expand: <path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5l-6 6M4.5 19.5l6-6" />,
  shrink: <path d="M19.5 4.5l-6 6M13.5 5.5v5h5M4.5 19.5l6-6M10.5 18.5v-5h-5" />,
  clip: <path d="M15.5 7.5l-6.8 6.8a1.8 1.8 0 0 0 2.5 2.5l7.1-7.1a3.5 3.5 0 0 0-5-5L6.2 11.8a5.2 5.2 0 0 0 7.4 7.4l5.4-5.4" />,
  out: <path d="M14 4.5h4.5a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H14M10 16.5L5.5 12 10 7.5M5.5 12H15" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16M12 4c2.2 2.3 3.3 5 3.3 8s-1.1 5.7-3.3 8c-2.2-2.3-3.3-5-3.3-8s1.1-5.7 3.3-8z" />
    </>
  ),
  code: <path d="M9 7.5L4.5 12 9 16.5M15 7.5l4.5 4.5-4.5 4.5M13.2 5.5l-2.4 13" />,
};

export type GlyphName = keyof typeof P;

export function Glyph({ name, size = 15, className }: { name: GlyphName; size?: number; className?: string }) {
  return (
    <svg className={`glyph ${className ?? ''}`} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {P[name] ?? <circle cx="12" cy="12" r="3" />}
    </svg>
  );
}
