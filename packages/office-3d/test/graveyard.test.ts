/** The graveyard outside the office (docs/MEMORIAL.md): on free ground round the building, never in it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout } from '@orchestrator/contracts';
import { buildWorld, type Box } from '../src/world.ts';
import { plateOf } from '../src/surroundings/windows.ts';
import { graveyardSite } from '../src/graveyard.ts';
import { withMemberRooms, type MemberHost } from '../src/member-rooms.ts';

const overlaps = (a: Box, b: Box) => a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
const inside = (a: Box, b: Box) => a.minX >= b.minX && a.maxX <= b.maxX && a.minZ >= b.minZ && a.maxZ <= b.maxZ;

test('outside the building and its rooms, on the floor round it, the graves in a row facing the office', () => {
  const plain = buildWorld(defaultLayout(), new Set());
  const host = (i: number): MemberHost => ({ hostId: `h${i}`, memberId: `m${i}`, memberName: `M${i}`, employeeIds: [`e${i}`, `f${i}`] });
  const withRooms = buildWorld(withMemberRooms(defaultLayout(), Array.from({ length: 5 }, (_, i) => host(i))).layout, new Set());
  for (const world of [plain, withRooms]) {
    for (const n of [1, 3, 6]) {
      const site = graveyardSite(world, n);
      assert.equal(overlaps(site.area, world.bounds), false, 'not in the building nor in a room');
      assert.ok(inside(site.area, plateOf(world)), 'on the floor round it');
      assert.equal(site.graves.length, n);
      const xs = site.graves.map((g) => g.x);
      for (let i = 1; i < n; i++) assert.ok(xs[i]! - xs[i - 1]! >= 0.9, 'graves do not stand on each other');
      assert.ok(Math.max(...xs.map(Math.abs)) + 0.45 <= site.width / 2, 'inside its fence');
    }
  }
});
