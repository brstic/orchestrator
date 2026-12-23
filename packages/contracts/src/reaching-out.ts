/**
 * Tools of other MCP servers and connectors (an owner's mail, a chat, a shop) that by their name send something to
 * people or pay: like the commands of `OWNER_ONLY_PATTERNS`, an owner's alone to decide (docs/HELD-REQUESTS.md). The
 * machine holds the call by this, and the office says why by the same: one list, in one place.
 */
const OWN = new Set(['orchestrator', 'men', 'browser']);
const LOOKS = new Set(['get', 'list', 'search', 'read', 'find', 'fetch', 'count', 'describe', 'view', 'check']);
const SENDS = new Set(['send', 'reply', 'forward', 'post', 'tweet', 'invite', 'dial', 'sms']);
const PAYS = new Set(['pay', 'payment', 'purchase', 'buy', 'charge', 'refund', 'checkout', 'payout']);

/** What a tool does that only an owner may decide, in words; null: nothing of the kind (or not another server's tool). */
export function reachesOut(tool: string): string | null {
  const m = /^mcp__(.+)__(.+?)$/.exec(tool);
  if (!m || OWN.has(m[1]!)) return null;
  const words = m[2]!
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (LOOKS.has(words[0] ?? '')) return null;
  // (A draft stays in the owner's own mailbox: written, changed or thrown away, it reaches nobody until it is sent.)
  if (words.includes('draft') && !words.includes('send')) return null;
  if (words.some((w) => SENDS.has(w))) return 'messages or posts to people';
  if (words.some((w) => PAYS.has(w))) return 'spends money';
  return null;
}
