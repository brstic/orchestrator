import { mayOpenPanel } from '../lib/visitor-panels.ts';
import type { Appearance } from '@orchestrator/contracts';

/**
 * The team as the office's chat lists it (docs/CHAT-VIEW.md): everyone not archived, with their state. Nothing here touches
 * the page, so it is tested on its own.
 */
export interface ChatPerson<S> {
  id: string;
  name: string;
  title: string;
  project: string | null;
  appearance: Appearance;
  state: S;
}

export function chatTeam<S>(employees: ReadonlyArray<{ id: string; name: string; title: string; projectId?: string | null; appearance: Appearance; archived?: boolean }>, stateOf: (e: { id: string; hostId?: string | null }) => S): ChatPerson<S>[] {
  return employees.filter((e) => !e.archived).map((e) => ({ id: e.id, name: e.name, title: e.title, project: e.projectId ?? null, appearance: e.appearance, state: stateOf(e) }));
}

/** Folded for finding: lower case, without accents ("Čeda" is found by "ceda"). */
const fold = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'dj').toLowerCase();

/** Every word typed is somewhere in the text, in any order, ignoring case and accents. Nothing typed matches all. */
export function matchesWords(text: string, typed: string): boolean {
  const words = fold(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(text);
  return words.every((w) => hay.includes(w));
}

/**
 * What a colleague's name opens: the conversation, or — for a visitor, who may not talk to anybody — who they are,
 * instead of a conversation that never comes.
 */
export const opensOnTap = (role: string | null | undefined): 'talk' | 'person' => (mayOpenPanel(role, 'talk') ? 'talk' : 'person');
