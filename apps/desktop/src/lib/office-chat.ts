import type { OfficeState } from './store.ts';

/** How long an employee counts as in a conversation of the office chat after its last line (office-chat.ts, `CHATTING_MS`). */
const CHATTING_MS = 90_000;

/** What an employee said lately in the office chat, and whether it is in a conversation there (docs/OFFICE-CHAT.md). */
export function chatOf(chat: Pick<OfficeState['chat'][number], 'at' | 'text' | 'employeeId' | 'heard' | 'fromId'>[], employeeId: string, me: string | null = null, now = Date.now()): { says: { text: string; at: number } | null; chatting: boolean; facesYou: boolean } {
  let says: { text: string; at: number } | null = null;
  let chatting = false;
  // `me` (this window's person) spoke to it lately: it faces them while they talk.
  let facesYou = false;
  for (let i = chat.length - 1; i >= 0; i--) {
    const c = chat[i]!;
    if (!c.at || now - c.at > CHATTING_MS) break;
    if (c.employeeId === employeeId) {
      says ??= { text: c.text, at: c.at };
      chatting = true;
    } else if (c.heard?.includes(employeeId)) {
      chatting = true;
      if (me && c.fromId === me) facesYou = true;
    }
  }
  return { says, chatting, facesYou };
}

