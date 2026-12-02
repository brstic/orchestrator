/** A colleague remembered in the office keeps their room after they are gone (docs/MEMORIAL.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memberRoomHosts } from '../src/lib/member-room-hosts.ts';

const host = (id: string, memberId: string, status: string, enrolledAt = '2026-11-01T00:00:00Z') => ({ id, memberId, status, enrolledAt, ownerId: null }) as any;

test('their computer was let go with them: remembered, their room still stands; not remembered, it goes', () => {
  const hosts = [host('h-a', 'a', 'online'), host('h-gone', 'gone', 'revoked'), host('h-gone-old', 'gone', 'revoked', '2026-10-01T00:00:00Z')];
  assert.deepEqual(memberRoomHosts(hosts, () => false).shown.map((h) => h.id), ['h-a']);
  const kept = memberRoomHosts(hosts, () => false, new Set(['gone']));
  assert.equal(kept.anchor.get('gone') !== undefined, true, 'one room for them');
  assert.equal(kept.shown.filter((h) => h.memberId === 'gone').length, 1, 'only one, of their two computers');
});
