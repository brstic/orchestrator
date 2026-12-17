/**
 * The chat keeps the last 50 lines of each channel: what employees say among themselves (`among`) does not push the
 * people's conversation out (docs/OFFICE-CHAT.md, "Channels").
 */
export function keepChat<T extends { among?: boolean }>(chat: T[], each = 50): T[] {
  const among = chat.filter((c) => c.among).length;
  let dropAmong = Math.max(0, among - each);
  let dropPeople = Math.max(0, chat.length - among - each);
  if (!dropAmong && !dropPeople) return chat;
  return chat.filter((c) => (c.among ? !(dropAmong-- > 0) : !(dropPeople-- > 0)));
}
