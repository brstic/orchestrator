import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Drafts (docs/UI-REDESIGN.md, flow B): what is written to somebody stays with that office, that person writing and
 * that recipient (and task) — so switching to somebody else never carries a half-written message to them. Kept for
 * the browser tab's life (sessionStorage), not on the office.
 */
export function draftKey(office: string, who: string, to: string, task: string | null = null): string {
  return `orch.draft:${encodeURIComponent(office)}:${encodeURIComponent(who)}:${encodeURIComponent(to)}${task ? `:${encodeURIComponent(task)}` : ''}`;
}

export interface DraftStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function store(): DraftStore | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function readDraft(key: string, at: DraftStore | null = store()): string {
  try {
    return at?.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function writeDraft(key: string, text: string, at: DraftStore | null = store()): void {
  try {
    if (text) at?.setItem(key, text);
    else at?.removeItem(key);
  } catch {
    /* full or blocked: the draft lives only in the box */
  }
}

/** A text box's value, kept as a draft under `key`; another key reads its own draft, never this one. */
export function useDraft(key: string): [string, (v: string) => void] {
  const [text, setTextState] = useState(() => readDraft(key));
  const keyNow = useRef(key);
  useEffect(() => {
    if (keyNow.current === key) return;
    keyNow.current = key;
    setTextState(readDraft(key));
  }, [key]);
  const setText = useCallback(
    (v: string) => {
      setTextState(v);
      writeDraft(keyNow.current, v);
    },
    [],
  );
  return [text, setText];
}
