import { createContext, useContext, useEffect, type CSSProperties, type ReactNode } from 'react';
import type { Appearance } from '@orchestrator/contracts';

/** Small, dependency-free UI primitives shared by every panel. Styling lives in the app stylesheet. */

/** The picture of the window that is open (the menu's, given by whoever opens it): before its title when it has no face of its own. */
export const WindowIcon = createContext<ReactNode>(null);

/**
 * The side panel a window is drawn in (docs/UI-REDESIGN.md, "One side panel, with Back"), given by the app's panel host.
 * `active`: it is the one in front (those under it stay mounted for Back, hidden); `onBack`: there is something to go
 * back to. A window with no frame — one opened over a panel, a dialog — is a window over the office, as before.
 */
export interface PanelFrameValue {
  active: boolean;
  onBack?: () => void;
}
export const PanelFrame = createContext<PanelFrameValue | null>(null);

/** A side panel's width: the person's own, between these, for a narrow one. */
export const SIDE_MIN = 360;
export const SIDE_MAX = 520;

/** Panels asked for wider than this are drawn wide (a board, a library); the rest at the side panel's width. */
const NARROW_UP_TO = 640;

function SideResize() {
  // Dragging the panel's left edge sets its width for every narrow panel, kept on this computer.
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const root = document.documentElement;
    const move = (ev: PointerEvent) => {
      const w = Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, window.innerWidth - ev.clientX)));
      root.style.setProperty('--side-w', `${w}px`);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      try {
        localStorage.setItem('orch.sideWidth', getComputedStyle(root).getPropertyValue('--side-w').trim());
      } catch {
        /* not kept: fine */
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return <div className="side-resize" onPointerDown={start} role="separator" aria-orientation="vertical" aria-label="Panel width" title="Drag to make the panel wider or narrower" />;
}

/**
 * A window. Inside the panel host it is the side panel: docked at the right under the bar, the office still in view
 * and still usable, Back in its head when there is something to go back to, Escape going back first. Elsewhere it
 * is a window over the office. `kit`: the calm look of docs/UI.md.
 */
export function Window({ title, subtitle, onClose, children, width = 980, actions, flush = false, kit = false, lead }: { title: ReactNode; subtitle?: ReactNode; onClose?: () => void; children: ReactNode; width?: number | string; actions?: ReactNode; flush?: boolean; kit?: boolean; /** What stands before the title: a face, a picture of the thing. */ lead?: ReactNode }) {
  const frame = useContext(PanelFrame);
  const active = frame ? frame.active : true;
  const onBack = frame?.onBack;
  useEffect(() => {
    if (!onClose || !active) return;
    const onKey = (e: KeyboardEvent) => {
      // (Something that lies over the window — a picture enlarged, a menu — takes Escape first: `data-esc-first`.)
      if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.xterm') && !document.querySelector('[data-esc-first]')) {
        // (A window opened over this one takes its own Escape: only the innermost answers.)
        if (frame && document.querySelector('.win-backdrop')) return;
        // (An open select or popover inside takes it first too.)
        if (document.querySelector('[data-esc-first]')) return;
        e.stopPropagation();
        if (onBack) onBack();
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, onBack, active, frame]);
  const icon = useContext(WindowIcon);
  const head = (
    <header className="win-head">
      {onBack && (
        <button className="btn btn-ghost btn-icon win-back" onClick={onBack} aria-label="Back" title="Back (Esc)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      )}
      {/* (A side panel's title stands alone: no tile behind a picture. A face — who it is about — stays.) */}
      {lead ? <div className="win-lead">{lead}</div> : icon && !frame ? <div className="win-icon" aria-hidden>{icon}</div> : null}
      <div className="win-titles">
        <h2 tabIndex={-1} data-panel-title>
          {title}
        </h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="win-actions">
        {actions}
        {onClose && (
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close" title={onBack ? 'Close the panel' : 'Close (Esc)'}>
            ✕
          </button>
        )}
      </div>
    </header>
  );
  const body = <div className={`win-body ${flush ? 'win-body-flush' : ''}`}>{children}</div>;
  if (frame) {
    const wide = typeof width === 'string' || width > NARROW_UP_TO;
    return (
      // (One under the front stays laid out, only unseen and out of reach: its scroll is where it was when Back returns to it.)
      <div className={`side ${wide ? 'side-wide' : 'side-narrow'} ${active ? '' : 'side-under'}`} inert={!active} aria-hidden={!active || undefined} style={wide ? ({ ['--want' as string]: typeof width === 'number' ? `${width}px` : width } as CSSProperties) : undefined}>
        {!wide && <SideResize />}
        <div className={`win win-side ${kit ? 'win-kit' : ''}`} role="complementary" aria-label={typeof title === 'string' ? title : undefined}>
          {head}
          {/* A window opened from inside this one is a window over the office, not another side panel. */}
          <PanelFrame.Provider value={null}>{body}</PanelFrame.Provider>
        </div>
      </div>
    );
  }
  return (
    <div className="win-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={kit ? 'win win-kit' : 'win'} style={{ width, maxWidth: 'calc(100vw - 48px)' }} role="dialog" aria-label={typeof title === 'string' ? title : undefined}>
        {head}
        {body}
      </div>
    </div>
  );
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'default' | 'ghost' | 'danger' | 'success'; small?: boolean };

export function Button({ variant = 'default', small, className, ...rest }: ButtonProps) {
  return <button className={`btn btn-${variant} ${small ? 'btn-sm' : ''} ${className ?? ''}`} {...rest} />;
}

export type Tone = 'neutral' | 'info' | 'good' | 'warn' | 'bad' | 'muted' | 'accent';

export function Badge({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function Field({ label, hint, children, wide }: { label: ReactNode; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field ${wide ? 'field-wide' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/**
 * A row of tabs. A tab may have a picture before its words; `apart` starts a second group at the right end of the row
 * (an employee's window: what they do at the left, how they are set up at the right).
 */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: ReactNode; count?: number; icon?: ReactNode; apart?: boolean }>; value: T; onChange: (id: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={`tab ${value === t.id ? 'tab-on' : ''} ${t.apart ? 'tab-apart' : ''}`} onClick={() => onChange(t.id)}>
          {t.icon && <span className="tab-icon">{t.icon}</span>}
          {t.label}
          {t.count != null && t.count > 0 && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  );
}

export function Progress({ value, tone = 'info' }: { value: number; tone?: Tone }) {
  return (
    <span className={`progress progress-${tone}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </span>
  );
}

/** A flat portrait built from the employee's real appearance settings. */
export function Avatar({ appearance, size = 34, offline }: { appearance: Appearance; size?: number; offline?: boolean }) {
  const style: CSSProperties = { width: size, height: size, filter: offline ? 'grayscale(0.85) opacity(0.7)' : undefined };
  return (
    <span className="avatar" style={style} aria-hidden>
      <i className="avatar-shirt" style={{ background: appearance.shirt }} />
      <i className="avatar-head" style={{ background: appearance.skin }} />
      {appearance.hairStyle !== 'bald' && <i className={`avatar-hair avatar-hair-${appearance.hairStyle}`} style={{ background: appearance.hair }} />}
    </span>
  );
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** How a number was obtained. The UI always says which. */
export function Provenance({ kind }: { kind: 'measured' | 'reported' | 'unavailable' | 'estimate' }) {
  const tone: Tone = kind === 'measured' ? 'good' : kind === 'reported' ? 'warn' : 'muted';
  const tip = kind === 'measured' ? 'Measured by Orchestrator on the host' : kind === 'reported' ? "Reported by the agent; not independently verified" : kind === 'estimate' ? 'An estimate, not a measurement' : 'Not available for this session';
  return (
    <Badge tone={tone} title={tip}>
      {kind}
    </Badge>
  );
}

export { Markdown } from './markdown.tsx';
