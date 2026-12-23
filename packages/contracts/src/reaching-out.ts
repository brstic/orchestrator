/**
 * Tools of other MCP servers and connectors (an owner's mail, a chat, a shop) that by their name send something to
 * people or pay: like the commands of `OWNER_ONLY_PATTERNS`, an owner's alone to decide (docs/HELD-REQUESTS.md). The
 * machine holds the call by this, and the office says why by the same: one list, in one place.
 */
/** The office's own servers for an employee: never held here. */
export const OWN_SERVERS = ['orchestrator', 'men', 'browser'];
const LOOKS = new Set(['get', 'list', 'search', 'read', 'find', 'fetch', 'count', 'describe', 'view', 'check']);
const SENDS = new Set(['send', 'reply', 'forward', 'post', 'tweet', 'invite', 'dial', 'sms', 'sendmail', 'share', 'respond']);
const PAYS = new Set(['pay', 'payment', 'purchase', 'buy', 'charge', 'refund', 'checkout', 'payout']);

/** What a tool does that only an owner may decide, in words; null: nothing of the kind (or not another server's tool). */
export function reachesOut(tool: string): string | null {
  const m = /^mcp__(.+)__(.+?)$/.exec(tool);
  if (!m || OWN_SERVERS.includes(m[1]!)) return null;
  const words = m[2]!
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (LOOKS.has(words[0] ?? '')) return null;
  // (A draft stays in the owner's own mailbox: written, changed or thrown away, it reaches nobody until it is sent.)
  if (words.includes('draft') && !words.includes('send')) return null;
  if (words.some((w) => SENDS.has(w))) return 'messages or posts to people';
  const both = (a: string[], b: string[]) => words.some((w) => a.includes(w)) && words.some((w) => b.includes(w));
  if (both(['add', 'create', 'write'], ['comment']) || words[0] === 'comment' || both(['schedule'], ['message', 'mail', 'email'])) return 'messages or posts to people';
  if (words.some((w) => PAYS.has(w))) return 'spends money';
  return null;
}

const WHOM = /^(?:to|cc|bcc|(?:to_?|recipient_?|attendee_?|invitee_?)?(?:emails?|address(?:es)?)|recipients?|attendees|invitees|channel(?:_?id)?|chat_?id|phone(?:_?number)?|users?(?:_?ids?)?|username)$/i;

function namesSomebody(v: unknown, depth = 0): boolean {
  if (!v || typeof v !== 'object' || depth > 4) return false;
  return Object.entries(v).some(([k, x]) => (WHOM.test(k) && x !== null && x !== '' && !(Array.isArray(x) && !x.length)) || namesSomebody(x, depth + 1));
}

/**
 * A call that reaches out, but whose words are not all of it: a draft sent by its id (it can be written anew after the
 * question), a reply that names only the letter it answers. In words for the owner; null: whom it goes to is said.
 * Such a call gets no yes that holds for later (docs/HELD-REQUESTS.md).
 */
export function notAllSaid(tool: string, input: unknown): string | null {
  if (/draft/i.test(tool.slice(tool.lastIndexOf('__') + 2)) || (!!input && typeof input === 'object' && Object.keys(input).some((k) => /draft/i.test(k)))) return 'It sends a draft: what is in the draft, and whom it goes to, is not shown here.';
  return namesSomebody(input) ? null : 'It does not say whom it goes to.';
}
