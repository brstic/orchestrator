import { useRef } from 'react';

/**
 * What the room is shown is worked out anew at every change in the office, and mostly comes out the same: somebody's
 * record was written again, and nothing of it shows. The same answer is the same object then, person by person, so that
 * what is drawn from it is not drawn again (compared by what it says; it is all plain data).
 */
export function steady<T>(before: T | undefined, now: T): T {
  if (before === undefined || Object.is(before, now) || typeof now !== 'object' || now === null || typeof before !== 'object' || before === null) return now;
  if (Array.isArray(now)) {
    if (!Array.isArray(before)) return now;
    // By who it is where they have an id: one more person at the front is not everybody being new.
    const known = new Map<unknown, unknown>(before.map((x, i) => [idOf(x) ?? i, x]));
    const list = now.map((x, i) => steady(known.get(idOf(x) ?? i), x));
    return list.length === before.length && list.every((x, i) => Object.is(x, before[i])) ? before : (list as T);
  }
  if (Object.getPrototypeOf(now) !== Object.prototype || Object.getPrototypeOf(before) !== Object.prototype) return now;
  const a = before as Record<string, unknown>;
  const b = now as Record<string, unknown>;
  const keys = Object.keys(b);
  let same = keys.length === Object.keys(a).length;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    out[k] = k in a ? steady(a[k], b[k]) : b[k];
    if (!(k in a) || !Object.is(out[k], a[k])) same = false;
  }
  return same ? before : (out as T);
}

const idOf = (x: unknown): string | undefined => {
  const id = x && typeof x === 'object' ? (x as { id?: unknown }).id : undefined;
  return typeof id === 'string' ? id : undefined;
};

export function useSteady<T>(value: T): T {
  const ref = useRef<T | undefined>(undefined);
  return (ref.current = steady(ref.current, value));
}
