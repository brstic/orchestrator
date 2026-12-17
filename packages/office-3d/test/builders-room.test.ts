import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout } from '@orchestrator/contracts';
import { withMemberRooms, type MemberHost } from '../src/member-rooms.ts';
import { buildWorld, type Box } from '../src/world.ts';

/**
 * The Builders' room (docs/plans/BUILDERS.md; the owner, 2026-12-17: "a room like the CEO's, wholly separate and always
 * there"): its own place beside the CEO's office, its door through that office's wall — never one of the members'
 * places along the walls, and no member's room or wing ever stands on it, however many members there are.
 */
const builders = (ids: string[]): MemberHost => ({ hostId: 'builders-room', memberId: 'builders-room', memberName: 'Builders', builders: true, employeeIds: ids, prefs: { title: 'BUILDERS', desks: 6, extraDepth: 2 } });
const member = (n: number, employees = 2): MemberHost => ({ hostId: `host-${n}`, memberId: `member-${n}`, memberName: `Member ${n}`, employeeIds: Array.from({ length: employees }, (_x, i) => `emp-${n}-${i}`) });
const overlap = (a: Box, b: Box) => a.minX < b.maxX - 0.01 && b.minX < a.maxX - 0.01 && a.minZ < b.maxZ - 0.01 && b.minZ < a.maxZ - 0.01;
const box = (r: { x: number; z: number; w: number; d: number }): Box => ({ minX: r.x, maxX: r.x + r.w, minZ: r.z, maxZ: r.z + r.d });

test('the Builders\' room stands west of the CEO\'s office, its door in that office\'s wall, there with no Builder too', () => {
  const layout = defaultLayout();
  const ceo = layout.rooms.find((r) => r.kind === 'ceo')!;
  for (const ids of [[], ['b1']]) {
    const office = withMemberRooms(layout, [builders(ids)]);
    const room = office.rooms.find((r) => r.builders)!;
    assert.ok(room, 'always there');
    assert.equal(room.side, 'w');
    assert.equal(room.x + room.w, ceo.x, 'against the CEO office\'s west wall');
    assert.ok(room.z >= ceo.z - 0.01 && room.z + room.d <= ceo.z + ceo.d + 0.01, 'alongside the CEO\'s office');
    assert.ok(room.door.z > ceo.z && room.door.z < ceo.z + ceo.d, 'the door opens into the CEO\'s office');
    assert.equal(room.title, 'BUILDERS');
    if (ids.length) assert.equal(office.deskOf.get('b1'), room.desks[0], 'the Builder at its first desk');
  }
  // Walkable: from the CEO's office through the door to a desk of the room.
  const office = withMemberRooms(layout, [builders(['b1'])]);
  const world = buildWorld(office.layout, new Set());
  const room = office.rooms[0]!;
  const reach = world.nav.reach(world.spawn.x, world.spawn.z);
  assert.ok(reach(room.x + room.w / 2, room.z + room.d / 2), 'one can walk in');
});

test('no member\'s room, nor the wing\'s corridor or rooms, ever stands on the Builders\' room', () => {
  const layout = defaultLayout();
  for (const n of [1, 3, 6, 10, 16]) {
    const office = withMemberRooms(layout, [builders(['b1']), ...Array.from({ length: n }, (_x, i) => member(i, 1 + (i % 5)))]);
    const b = box(office.rooms.find((r) => r.builders)!);
    for (const r of office.rooms.filter((x) => !x.builders)) assert.ok(!overlap(b, box(r)), `${n} members: ${r.memberName} on the Builders' room`);
    for (const h of office.halls) assert.ok(!overlap(b, box(h)), `${n} members: the wing's corridor on the Builders' room`);
    assert.equal(office.rooms.filter((r) => !r.builders).length, n, `${n} members: every member has a room`);
  }
});
