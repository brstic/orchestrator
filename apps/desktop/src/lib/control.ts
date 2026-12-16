/**
 * Who holds a terminal's keyboard is the office's to say (`control` messages). When the connection to the office goes,
 * nothing here may go on believing it holds one: the terminal stops taking keys at once and says it is only watched;
 * after reconnecting, the office says again who holds what (and keys typed meanwhile were never queued: `Connection.send`).
 */
export function controlOnConn<T>(conn: string, control: Record<string, T>): Record<string, T> {
  return conn === 'online' ? control : {};
}
