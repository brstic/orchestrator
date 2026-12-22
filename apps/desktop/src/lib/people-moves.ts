import type { PersonPresence } from '@orchestrator/contracts';

/** What of a person changes with every step they take — and changes nothing on screen but where their character is. */
const PLACE = new Set(['x', 'y', 'z', 'rot', 'at', 'moving', 'chute', 'speed', 'steer']);
const still = (p: PersonPresence): string => JSON.stringify(p, (key, value) => (PLACE.has(key) ? undefined : value));

/**
 * Whether the new list says nothing but that people have moved. Then their characters are moved and the rest of the
 * window is left alone: it was drawn anew ten times a second for as long as anybody in the office walked (2026-12-22).
 */
export function onlyMoved(before: PersonPresence[], after: PersonPresence[]): boolean {
  return before.length === after.length && before.every((p, i) => p.id === after[i]!.id && still(p) === still(after[i]!));
}
