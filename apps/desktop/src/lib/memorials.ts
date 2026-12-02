import { useEffect, useMemo, useState } from 'react';
import type { MemorialView } from '@orchestrator/office-3d';
import { apiBlob } from './api.ts';
import { useOffice } from './store.ts';

/** Pictures fetched once per memorial and version: the address a window loads them from. */
const pictures = new Map<string, string>();

/**
 * The colleagues remembered in the office, as the scene draws them (docs/MEMORIAL.md): their picture fetched with this
 * window's credential (the scene cannot send one) and handed over as a local address.
 */
export function useMemorialViews(): MemorialView[] {
  const memorials = useOffice((s) => s.memorials);
  const [, bump] = useState(0);
  useEffect(() => {
    let gone = false;
    for (const m of memorials) {
      const key = `${m.id}:${m.photo}`;
      if (!m.photo || pictures.has(key)) continue;
      pictures.set(key, '');
      void apiBlob(`/memorials/${m.id}/photo?v=${m.photo}`)
        .then((blob) => {
          pictures.set(key, URL.createObjectURL(blob));
          if (!gone) bump((n) => n + 1);
        })
        .catch(() => pictures.delete(key));
    }
    return () => {
      gone = true;
    };
  }, [memorials]);
  const ready = memorials.map((m) => pictures.get(`${m.id}:${m.photo}`) ?? '').join('|');
  return useMemo(() => memorials.map((m) => ({ memberId: m.memberId, name: m.name, words: m.words, photoUrl: (m.photo && pictures.get(`${m.id}:${m.photo}`)) || null })), [memorials, ready]); // eslint-disable-line react-hooks/exhaustive-deps
}
