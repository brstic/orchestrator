import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout } from '@orchestrator/contracts';
import { withMemberRooms } from '../src/member-rooms.ts';
import { siteLayout } from '../src/builders-site.ts';
import { buildWorld } from '../src/world.ts';
import { CREW_SPEED, MIN_WORK_S, PACK_UP_S, RISE_S, craftOf, alongPath, crewAt, crewDestination, crewSpots, pathLength } from '../src/crew.ts';

/**
 * The Builder's crew (docs/plans/BUILDERS.md): each subagent is a worker from the bench who walks out of the Builders'
 * room to where its job is about, works there, and walks back when it is done — on foot, through the door.
 */
const office = withMemberRooms(defaultLayout(), [{ hostId: 'builders-room', memberId: 'builders-room', memberName: 'Builders', builders: true, employeeIds: ['b1'] }]);
const world = buildWorld(office.layout, new Set());
const room = office.rooms[0]!;
const spots = crewSpots(world);

test('a job goes to the room its words name, else to one chosen by its id — the same everywhere, and on foot from the bench', () => {
  const kindAt = ([x, z]: [number, number]) => world.base.rooms.find((r) => r.kind !== 'hall' && x >= r.x && x <= r.x + r.w && z >= r.z && z <= r.z + r.d)?.kind;
  assert.equal(kindAt(crewDestination(world, spots, { id: 'a1', type: 'general-purpose', description: 'Check the server backup script' })!), 'server');
  assert.equal(kindAt(crewDestination(world, spots, { id: 'a2', type: 'Explore', description: 'Find the reception sign-in page' })!), 'reception');
  const any = crewDestination(world, spots, { id: 'a3', type: 'Explore', description: 'Survey the code' });
  assert.deepEqual(any, crewDestination(world, spots, { id: 'a3', type: 'Explore', description: 'Survey the code' }));
  const seat = siteLayout(room).seats[0]!;
  const front: [number, number] = [seat.x + Math.sin(seat.rot) * 0.6, seat.z + Math.cos(seat.rot) * 0.6];
  for (const id of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']) {
    const to = crewDestination(world, spots, { id, type: null, description: null })!;
    const path = world.nav.path(front[0], front[1], to[0], to[1]);
    assert.ok(path.length > 1, `${id}: a way there`);
    const end = path[path.length - 1]!;
    assert.ok(Math.hypot(end[0] - to[0], end[1] - to[1]) < 0.5, `${id}: it gets there`);
    // It leaves through the door of the room.
    assert.ok(path.some(([x, z]) => Math.hypot(x - room.door.x, z - room.door.z) < 1.0), `${id}: through the door`);
  }
});

test('a round: up from the bench, out, at work until done, packs up, back the same way, and sits down', () => {
  const L = 20;
  assert.equal(crewAt(L, 0.1, null).phase, 'rising');
  const out = crewAt(L, RISE_S + 4, null);
  assert.equal(out.phase, 'out');
  assert.ok(Math.abs(out.s - 4 * CREW_SPEED) < 1e-9);
  assert.equal(crewAt(L, RISE_S + L / CREW_SPEED + 30, null).phase, 'working');
  const done = RISE_S + L / CREW_SPEED + 30;
  assert.equal(crewAt(L, done + PACK_UP_S / 2, done).phase, 'packing-up');
  const back = crewAt(L, done + PACK_UP_S + 2, done);
  assert.equal(back.phase, 'back');
  assert.ok(Math.abs(back.s - (L - 2 * CREW_SPEED)) < 1e-9);
  assert.equal(crewAt(L, done + PACK_UP_S + L / CREW_SPEED + RISE_S / 2, done).phase, 'sitting');
  assert.equal(crewAt(L, done + PACK_UP_S + L / CREW_SPEED + RISE_S + 0.1, done).phase, 'gone');
  // Done while still on its way out: it goes on all the same, works there a while (`MIN_WORK_S`), then comes back —
  // a worker sent off is always seen doing the job, however quick the subagent was.
  const arrive = RISE_S + L / CREW_SPEED;
  const quick = RISE_S + 2;
  assert.equal(crewAt(L, quick + 1, quick).phase, 'out');
  assert.equal(crewAt(L, arrive + MIN_WORK_S / 2, quick).phase, 'working');
  assert.equal(crewAt(L, arrive + MIN_WORK_S + PACK_UP_S / 2, quick).phase, 'packing-up');
  const home = crewAt(L, arrive + MIN_WORK_S + PACK_UP_S + 1, quick);
  assert.equal(home.phase, 'back');
  assert.ok(Math.abs(home.s - (L - CREW_SPEED)) < 1e-9);
  // Along a path.
  const p: Array<[number, number]> = [[0, 0], [3, 0], [3, 4]];
  assert.equal(pathLength(p), 7);
  const m = alongPath(p, 5);
  assert.deepEqual([m.x, m.z], [3, 2]);
});

test('what a worker does at its place follows its job: looking into something, putting something up, fixing', () => {
  assert.equal(craftOf({ id: 'a', type: 'Explore', description: 'Find where the fence is checked' }), 'inspect');
  assert.equal(craftOf({ id: 'b', type: 'general-purpose', description: 'Review the release script' }), 'inspect');
  assert.equal(craftOf({ id: 'c', type: 'general-purpose', description: 'Build the new board' }), 'hammer');
  assert.equal(craftOf({ id: 'd', type: 'general-purpose', description: 'Fix the server deploy' }), 'drill');
  // Anything else: chosen by its id, the same in every window.
  const k = craftOf({ id: 'zz9', type: null, description: 'Something' });
  assert.equal(craftOf({ id: 'zz9', type: null, description: 'Something' }), k);
});
