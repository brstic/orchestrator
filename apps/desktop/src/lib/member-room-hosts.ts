import type { Host } from '@orchestrator/contracts';

/**
 * The machine each member's room stands for. A room is a member's computer; servers they brought in and keep to
 * themselves have no room of their own — whoever works on one sits in that member's room: the first computer of
 * theirs that has a room, or, for a member whose computer is not in the office at all, their first server.
 * `shown` are the machines that get a room, `servers` the private servers, `anchor` member → the room's machine.
 */
export function memberRoomHosts(hosts: Host[], staffed: (hostId: string) => boolean, kept: Set<string> = new Set()): { shown: Host[]; servers: Host[]; anchor: Map<string, string> } {
  // (A colleague remembered in the office keeps their room after they are gone: their computer was let go with them.)
  const personal = hosts.filter((h) => !!h.memberId && (h.status !== 'revoked' || kept.has(h.memberId))).sort((a, b) => a.enrolledAt.localeCompare(b.enrolledAt) || a.id.localeCompare(b.id));
  const computers = personal.filter((h) => !h.ownerId);
  const servers = personal.filter((h) => !!h.ownerId);
  // (A computer of theirs that is away and has nobody on it gets no room when they have another: an old enrollment
  // would otherwise leave an empty room behind.)
  const shown = computers.filter((h) => h.status === 'online' || staffed(h.id) || !computers.some((o) => o.id !== h.id && o.memberId === h.memberId));
  const anchor = new Map<string, string>();
  for (const h of shown) if (!anchor.has(h.memberId!)) anchor.set(h.memberId!, h.id);
  for (const id of kept) {
    const h = computers.find((c) => c.memberId === id);
    if (h && !anchor.has(id)) {
      anchor.set(id, h.id);
      shown.push(h);
    }
  }
  for (const h of servers) {
    if (anchor.has(h.memberId!)) continue;
    anchor.set(h.memberId!, h.id);
    shown.push(h);
  }
  return { shown, servers, anchor };
}
