/**
 * Who holds a terminal's keyboard is the office's to say (`control` messages). When the connection to the office goes,
 * nothing here may go on believing it holds one: the terminal stops taking keys at once and says it is only watched;
 * after reconnecting, the office says again who holds what (and keys typed meanwhile were never queued: `Connection.send`).
 */
export function controlOnConn<T>(conn: string, control: Record<string, T>): Record<string, T> {
  return conn === 'online' ? control : {};
}

const CONTROL_LABEL: Record<string, string> = { AGENT_CONTROLLED: 'working on their own', HUMAN_OBSERVING: 'someone is watching', HUMAN_CONTROLLED: 'someone else is typing', PAUSED: 'paused', DISCONNECTED: 'not running' };

/**
 * What a terminal's bar says about its keyboard, and whether "Take the keyboard" is offered. Without a connection the
 * page knows nothing about who types, and nothing typed is sent: it says that — not the session's last record, which
 * read "someone else is typing" for the keyboard this very window held a moment before (S09).
 */
export function controlWords(at: { conn: string; state: string; mine: boolean }): { label: string; mayTake: boolean } {
  if (at.conn !== 'online') return { label: 'No connection — nothing you type is sent', mayTake: false };
  if (at.mine) return { label: 'You are typing', mayTake: false };
  return { label: CONTROL_LABEL[at.state] ?? at.state.replace(/_/g, ' ').toLowerCase(), mayTake: true };
}
