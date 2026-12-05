import { Children, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SelectHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';

/**
 * A choice of one among many, that can be searched (docs/UI.md, "Choosing one"): written as a `<select>` is — the
 * same `value`, `onChange` and `<option>`/`<optgroup>` children — so a window changes `<select` to `<Select` and
 * nothing else. What shows is a button with the chosen thing; a click opens the list under it, with a box to find
 * by a word when there are more than a handful. A real `<select>` stays underneath, hidden, with the same name and
 * options: the form, the keyboard's tab order and anything that sets its value (the UI suite) work as before —
 * a value set on it is what the button shows, and a choice in the list is made on it.
 */

interface Opt {
  value: string;
  label: string;
  disabled: boolean;
  group: string | null;
}

/** The words of an option, as the list shows and finds them. */
function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return '';
}

function optionsOf(children: ReactNode, group: string | null = null, out: Opt[] = []): Opt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const p = c.props as { value?: unknown; children?: ReactNode; disabled?: boolean; label?: string };
    if (c.type === 'option') {
      const label = textOf(p.children).trim();
      out.push({ value: p.value === undefined ? label : String(p.value), label, disabled: !!p.disabled, group });
    } else if (c.type === 'optgroup') optionsOf(p.children, p.label ?? null, out);
    else optionsOf(p.children, group, out);
  });
  return out;
}

/** Above this many, the list has a box to find one by a word. */
const FIND_FROM = 6;

export function Select({ value, defaultValue, onChange, children, className, style, disabled, title, placeholder, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { placeholder?: string }) {
  const native = useRef<HTMLSelectElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);
  // What the hidden select holds (also when something set it from outside: a test, a form reset).
  const [, redraw] = useState(0);
  const options = useMemo(() => optionsOf(children), [children]);
  const current = value !== undefined ? String(value) : (native.current?.value ?? (defaultValue !== undefined ? String(defaultValue) : options[0]?.value));
  const chosen = options.find((o) => o.value === current);
  const words = typed.trim().toLowerCase();
  const shown = useMemo(() => (words ? options.filter((o) => `${o.label} ${o.group ?? ''}`.toLowerCase().includes(words)) : options), [options, words]);
  const choosable = shown.filter((o) => !o.disabled);
  const close = (focus = false) => {
    setOpen(false);
    setTyped('');
    if (focus) button.current?.focus();
  };

  const locate = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r || r.bottom < 0 || r.top > window.innerHeight) return close();
    const width = Math.min(Math.max(r.width, 220), 420, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    const under = window.innerHeight - r.bottom - 14;
    const over = r.top - 14;
    setPlace(under >= 220 || under >= over ? { left, top: r.bottom + 4, width, maxHeight: Math.max(140, Math.min(360, under)) } : { left, bottom: window.innerHeight - r.top + 4, width, maxHeight: Math.max(140, Math.min(360, over)) });
  };
  useLayoutEffect(() => {
    if (open) locate();
    else setPlace(null);
  }, [open]);
  const placed = !!place;
  useEffect(() => {
    if (!open || !placed) return;
    (find.current ?? pop.current)?.focus();
    // The chosen one in sight and under the hand.
    const i = choosable.findIndex((o) => o.value === current);
    setAt(Math.max(0, i));
    pop.current?.querySelector('.k-pop-item-on')?.scrollIntoView({ block: 'nearest' });
  }, [open, placed]);
  useEffect(() => {
    if (!open) return;
    const away = (ev: Event) => {
      const t = ev.target as Node | null;
      if (t && (pop.current?.contains(t) || button.current?.contains(t))) return;
      close();
    };
    const moved = (ev: Event) => {
      if (ev.target instanceof Node && pop.current?.contains(ev.target)) return;
      locate();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // Escape is the list's, not the window's under it (see PickMany).
      ev.stopImmediatePropagation();
      close(true);
    };
    window.addEventListener('mousedown', away, true);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousedown', away, true);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  /** Made on the hidden select, so that its `onChange` is the one that hears it — as a person's choice there would be. */
  const pick = (v: string) => {
    const sel = native.current;
    close(true);
    if (!sel || v === current) return;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, v);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    redraw((n) => n + 1);
  };
  const active = choosable[Math.min(at, choosable.length - 1)];
  let lastGroup: string | null = null;

  return (
    <span className="k-select-wrap" style={style?.width === 'auto' && style.minWidth === undefined ? { ...style, minWidth: 'max-content' } : style}>
      <select
        ref={native}
        {...rest}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        className={`k-select-native ${className ?? ''}`}
        tabIndex={-1}
        aria-hidden
        onChange={(ev) => {
          onChange?.(ev);
          redraw((n) => n + 1);
        }}
      >
        {children}
      </select>
      <button
        ref={button}
        type="button"
        className={`k-select ${open ? 'k-select-open' : ''} ${className ?? ''}`}
        disabled={disabled}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={rest['aria-label']}
        data-select={rest['aria-label'] ?? rest.name ?? ''}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(ev) => {
          if (!open && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ')) {
            ev.preventDefault();
            setOpen(true);
          } else if (!open && ev.key.length === 1 && /\S/.test(ev.key) && options.length > FIND_FROM) {
            // Typing on the closed box opens it with the first letter already in the search.
            ev.preventDefault();
            setTyped(ev.key);
            setOpen(true);
          }
        }}
      >
        <span className={`k-select-text ${chosen ? '' : 'k-select-none'}`}>{chosen?.label || placeholder || '—'}</span>
        <svg className="k-select-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M7 10l5 5 5-5" />
        </svg>
      </button>
      {open &&
        place &&
        createPortal(
          <div
            ref={pop}
            className="k-pop k-select-pop"
            style={{ left: place.left, top: place.top, bottom: place.bottom, width: place.width, maxHeight: place.maxHeight }}
            role="listbox"
            aria-label={rest['aria-label'] ?? 'Choose'}
            tabIndex={-1}
            data-esc-first
            data-select-list={rest['aria-label'] ?? rest.name ?? ''}
            onKeyDown={(ev) => {
              if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
                ev.preventDefault();
                setAt((i) => (choosable.length ? (Math.min(i, choosable.length - 1) + (ev.key === 'ArrowDown' ? 1 : choosable.length - 1)) % choosable.length : 0));
              } else if (ev.key === 'Enter' && active) {
                ev.preventDefault();
                pick(active.value);
              } else if (ev.key === 'Tab') close();
              if (ev.key !== 'Escape') ev.stopPropagation();
            }}
          >
            {options.length > FIND_FROM && (
              <div className="k-pop-findrow">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                  <circle cx="11" cy="11" r="6.5" />
                  <path d="M16 16l4 4" />
                </svg>
                <input
                  ref={find}
                  className="k-pop-find"
                  value={typed}
                  placeholder="Search…"
                  aria-label="Search the list"
                  onChange={(ev) => {
                    setTyped(ev.target.value);
                    setAt(0);
                  }}
                />
              </div>
            )}
            <div className="k-pop-list">
              {shown.map((o) => {
                const head = o.group !== lastGroup && o.group ? <div key={`g:${o.group}`} className="k-pop-group">{o.group}</div> : null;
                lastGroup = o.group;
                const on = o.value === current;
                return [
                  head,
                  <button
                    key={`o:${o.value}`}
                    type="button"
                    role="option"
                    aria-selected={on}
                    disabled={o.disabled}
                    className={`k-pop-item ${o === active ? 'k-pop-item-at' : ''} ${on ? 'k-pop-item-on' : ''}`}
                    onMouseEnter={() => !o.disabled && setAt(choosable.indexOf(o))}
                    onClick={() => pick(o.value)}
                  >
                    <span className="k-pop-name">{o.label || '—'}</span>
                    {on && (
                      <svg className="k-pop-check" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    )}
                  </button>,
                ];
              })}
              {!shown.length && <div className="k-pop-empty">Nothing matches “{typed.trim()}”</div>}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
