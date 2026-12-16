import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BREAK_TURN_MS, DARTS_ROUND, DART_FLIGHT, DART_RELEASE, DART_THROWS, PLANT_CYCLE, WATER_CYCLE, breakPlan, dartSpot, dartsAt, plantAt, waterAt, type BreakPlace } from '../src/break-room.ts';

/** Who is at which place of the break room (`break-room.ts`): everybody somewhere of their own, talking only in twos, and on to something else in time. */
const places: BreakPlace[] = [
  { x: 0, z: 0, rot: 0, sit: true, act: 'tv' },
  { x: 1, z: 0, rot: 0, sit: true, act: 'tv' },
  { x: 2, z: 0, rot: 0, sit: false, act: 'coffee' },
  { x: 3, z: 0, rot: 0, sit: false, act: 'sink' },
  { x: 4, z: 0, rot: 0, sit: false, act: 'fridge' },
  { x: 5, z: 0, rot: 0, sit: false, act: 'chat' },
  { x: 6, z: 0, rot: 0, sit: false, act: 'chat' },
];

test('nobody shares a place, and nobody talks alone', () => {
  for (const who of [['a'], ['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']]) {
    for (let k = 0; k < 40; k++) {
      const plan = breakPlan(who, places, k * 7_919 * 13);
      const at = [...plan.values()].filter((i) => i >= 0);
      assert.equal(new Set(at).size, at.length, 'one person a place');
      const talking = at.filter((i) => places[i]!.act === 'chat').length;
      assert.ok(talking === 0 || talking === 2, `talking in twos, not ${talking}`);
      if (who.length === 1) assert.equal(talking, 0);
    }
  }
});

test('two on a break do talk sometimes, and everybody moves on to something else in time', () => {
  let talked = 0;
  const seen = new Set<string>();
  for (let k = 0; k < 30; k++) {
    const plan = breakPlan(['a', 'b'], places, k * BREAK_TURN_MS);
    if ([...plan.values()].some((i) => places[i]?.act === 'chat')) talked++;
    seen.add(places[plan.get('a')!]!.act);
  }
  assert.ok(talked >= 10 && talked < 30, `talked in ${talked} of 30 turns`);
  assert.ok(seen.size >= 4, `a did ${[...seen].join(', ')}`);
});

test('two who really talk in the office chat stand at the places to talk, whatever the clock says (docs/OFFICE-CHAT.md)', () => {
  const chat = places.map((p, i) => (p.act === 'chat' ? i : -1)).filter((i) => i >= 0);
  for (let k = 0; k < 40; k++) {
    const plan = breakPlan(['a', 'b', 'c', 'd'], places, k * 7_919 * 13, ['d', 'b']);
    assert.deepEqual([plan.get('b'), plan.get('d')].sort(), [...chat].sort());
    const at = [...plan.values()].filter((i) => i >= 0);
    assert.equal(new Set(at).size, at.length, 'nobody shares a place');
  }
  // One of them not on the break: the clock decides, as before.
  assert.deepEqual(breakPlan(['a', 'b', 'c'], places, 5, ['b', 'z']), breakPlan(['a', 'b', 'c'], places, 5));
});

test('whoever went to the break room for something of their own choosing gets a place for that first', () => {
  const more: BreakPlace[] = [...places, { x: 7, z: 0, rot: 0, sit: false, act: 'darts' }, { x: 8, z: 0, rot: 0, sit: false, act: 'darts' }];
  for (let now = 0; now < 10 * BREAK_TURN_MS; now += BREAK_TURN_MS / 3) {
    const plan = breakPlan(['ana', 'bo', 'cy'], more, now, [], new Map([['ana', 'darts'], ['bo', 'darts'], ['cy', 'coffee']]));
    assert.equal(more[plan.get('ana')!]!.act, 'darts');
    assert.equal(more[plan.get('bo')!]!.act, 'darts');
    assert.notEqual(plan.get('ana'), plan.get('bo'), 'the two at the line stand at its two places');
    assert.equal(more[plan.get('cy')!]!.act, 'coffee');
  }
  // A third who wants darts too, with both places at the line taken, does something else rather than share a place.
  const plan = breakPlan(['ana', 'bo', 'cy'], more, 0, [], new Map([['ana', 'darts'], ['bo', 'darts'], ['cy', 'darts']]));
  assert.equal(new Set(plan.values()).size, 3);
});

test('darts: the two at the line take turns, three darts each; each dart is in the board only after it flies', () => {
  for (const t of [0, 1, 3.3, 5.9, 6.1, 9, 11.9, 12.1, 100.4]) {
    const a = dartsAt(t, 0);
    const b = dartsAt(t, 1);
    assert.notEqual(a.mine, b.mine, `${t}: exactly one of them throws`);
  }
  const at = (t: number) => dartsAt(t, 0);
  assert.equal(at(0.1).landed, 0);
  assert.equal(at(0.1).holding, true);
  const firstOut = DART_THROWS[0] + DART_RELEASE;
  assert.equal(at(firstOut + 0.01).landed, 0, 'thrown, still in the air');
  assert.equal(at(firstOut + DART_FLIGHT + 0.01).landed, 1, 'in the board');
  assert.equal(at(DARTS_ROUND / 2 - 0.01).landed, 3);
  assert.equal(at(DARTS_ROUND / 2 - 0.01).holding, false, 'all three thrown');
  assert.equal(at(DARTS_ROUND + 0.01).landed, 0, 'a new turn: pulled out again');
  // Where they land: on the board's face, and not all in the same hole.
  const spots = [0, 1, 2].map((i) => dartSpot(0, 7, i));
  for (const [x, y] of spots) assert.ok(Math.hypot(x, y) <= 0.2);
  assert.equal(new Set(spots.map((p) => p.join())).size, 3);
});

test('the water cooler and the plant: a cycle of things to do, the same for the same person at the same time', () => {
  const phases = new Set<string>();
  for (let t = 0; t < WATER_CYCLE; t += 0.25) phases.add(waterAt(t, 0).phase);
  assert.deepEqual([...phases].sort(), ['drink', 'fill', 'hold']);
  assert.deepEqual(waterAt(5, 1.3), waterAt(5, 1.3));
  let poured = 0;
  for (let t = 0; t < PLANT_CYCLE; t += 0.25) if (plantAt(t, 0).pouring) poured++;
  assert.ok(poured > 8 && poured < (PLANT_CYCLE / 0.25) * 0.6, 'pours for a while, not all the time');
});
