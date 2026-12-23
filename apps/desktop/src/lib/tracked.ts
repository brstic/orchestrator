import { useRef } from 'react';

/**
 * `useOffice()` with no selector used to mean "draw me again at every change of anything in the office", and some fifty
 * parts of the window say it — the whole app among them. It means "at every change of what I read" now: what a component
 * reads of the state is noted as it reads it, and only a change of one of those draws it again.
 */
export interface Reader<S extends object> {
  /** The view for this state: the same object as before while nothing that was read of it has changed. */
  view: (state: S) => S;
}

export function reader<S extends object>(current: () => S): Reader<S> {
  const read = new Set<PropertyKey>();
  let everything = false;
  let last: { state: S; view: S } | null = null;
  const make = (state: S): S =>
    new Proxy(state, {
      get(_t, key) {
        // Read for the first time: nobody watched it until now, so it is taken as it is this moment, not as it was when
        // this was last drawn (a handler may be the one that asks).
        if (!read.has(key)) {
          read.add(key);
          return Reflect.get(current(), key);
        }
        return Reflect.get(state, key);
      },
      // (Spread or listed: it is about all of it.)
      ownKeys(t) {
        everything = true;
        return Reflect.ownKeys(t);
      },
    });
  const same = (a: S, b: S): boolean => {
    if (a === b) return true;
    if (everything) return false;
    for (const key of read) if (!Object.is(Reflect.get(a, key), Reflect.get(b, key))) return false;
    return true;
  };
  return {
    view(state) {
      if (last && same(last.state, state)) return last.view;
      last = { state, view: make(state) };
      return last.view;
    },
  };
}

interface Bound<S> {
  (): S;
  <R>(selector: (s: S) => R): R;
  getState: () => S;
}

/** The store's hook, with the plain `useStore()` following only what is read of it. */
export function tracked<S extends object, H extends Bound<S>>(hook: H): H {
  const useTracked = (selector?: (s: S) => unknown): unknown => {
    // (Which of the two a call is never changes: it is written in the code.)
    if (selector) return hook(selector);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const ref = useRef<Reader<S> | null>(null);
    ref.current ??= reader(() => hook.getState());
    return hook(ref.current.view);
  };
  return Object.assign(useTracked, hook) as unknown as H;
}
