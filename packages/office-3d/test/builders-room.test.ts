import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, deskSeat } from '@orchestrator/contracts';
import { withMemberRooms, type MemberHost } from '../src/member-rooms.ts';
import { BENCH_SEATS, siteLayout, siteSolids } from '../src/builders-site.ts';
import { buildWorld, deskBox, type Box } from '../src/world.ts';

/**
 * The Builders' room (docs/plans/BUILDERS.md; the owner, 2026-12-17): the office's own room, always there, at the
 * opposite end of the building from the CEO's office — out from the east wall where the hall past the CEO's office
 * ends, its door at the hall's end. The Builder sits alone; a bench for the crew; never a member's place.
 */
const builders = (ids: string[]): MemberHost => ({ hostId: 'builders-room', memberId: 'builders-room', memberName: 'Builders', builders: true, employeeIds: ids, prefs: { title: 'BUILDERS' } });
const member = (n: number, employees = 2): MemberHost => ({ hostId: `host-${n}`, memberId: `member-${n}`, memberName: `Member ${n}`, employeeIds: Array.from({ length: employees }, (_x, i) => `emp-${n}-${i}`) });
const overlap = (a: Box, b: Box) => a.minX < b.maxX - 0.01 && b.minX < a.maxX - 0.01 && a.minZ < b.maxZ - 0.01 && b.minZ < a.maxZ - 0.01;
const box = (r: { x: number; z: number; w: number; d: number }): Box => ({ minX: r.x, maxX: r.x + r.w, minZ: r.z, maxZ: r.z + r.d });

test('the Builders\' room stands at the east end of the hall, opposite the CEO\'s office, there with no Builder too; the Builder sits alone', () => {
  const layout = defaultLayout();
  const hall = layout.rooms.find((r) => r.kind === 'hall')!;
  const ceo = layout.rooms.find((r) => r.kind === 'ceo')!;
  for (const ids of [[], ['b1']]) {
    const office = withMemberRooms(layout, [builders(ids)]);
    const room = office.rooms.find((r) => r.builders)!;
    assert.ok(room, 'always there');
    assert.equal(room.side, 'e');
    assert.equal(room.x, hall.x + hall.w, 'out from the east wall');
    assert.ok(room.door.z > hall.z + 0.79 && room.door.z < hall.z + hall.d - 0.79, 'its door at the end of the hall');
    assert.ok(ceo.x < hall.x + 0.01 && ceo.z + ceo.d <= hall.z + 0.01, 'the CEO\'s office at the other end of that hall');
    assert.equal(room.desks.length, 1, 'one desk: the Builder sits alone');
    if (ids.length) assert.equal(office.deskOf.get('b1'), room.desks[0]);
  }
});

test('the site: everything inside the room, nothing on the desk, the doorway or the way to the chair and to the bench', () => {
  const layout = defaultLayout();
  const office = withMemberRooms(layout, [builders(['b1'])]);
  const room = office.rooms[0]!;
  const world = buildWorld(office.layout, new Set());
  const desk = office.layout.desks.find((d) => d.id === room.desks[0])!;
  const inside = box(room);
  for (const s of siteSolids(room)) {
    assert.ok(s.minX >= inside.minX - 0.01 && s.maxX <= inside.maxX + 0.01 && s.minZ >= inside.minZ - 0.01 && s.maxZ <= inside.maxZ + 0.01, `inside the room: ${JSON.stringify(s)}`);
    assert.ok(!overlap(s, deskBox(desk, 0.3)), `clear of the desk: ${JSON.stringify(s)}`);
  }
  const { seats } = siteLayout(room);
  assert.equal(seats.length, BENCH_SEATS);
  const reach = world.nav.reach(world.spawn.x, world.spawn.z);
  const chair = deskSeat(desk);
  assert.ok(reach(chair.x, chair.z) || world.nav.nearestWalkable(chair.x, chair.z) && reach(...world.nav.nearestWalkable(chair.x, chair.z)!), 'one can walk to the Builder\'s chair');
  // In front of each seat of the bench (a step toward the room) one can stand: the crew gets up and walks out.
  for (const s of seats) {
    const fx = s.x + Math.sin(s.rot) * 0.6;
    const fz = s.z + Math.cos(s.rot) * 0.6;
    assert.ok(reach(fx, fz), `a step in front of the seat at ${s.x},${s.z}`);
  }
  assert.ok(reach(room.door.x + 0.6, room.door.z) && reach(room.door.x - 0.6, room.door.z), 'through the door both ways');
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
