import { test } from 'node:test';
import assert from 'node:assert/strict';
import { together } from '../src/lib/changes.ts';
import { steady } from '../../../packages/office-3d/src/steady.ts';
import { reader } from '../src/lib/tracked.ts';
import { allTasks, partsOf, questionsFrom, sessionFor, tasksIn, tasksOf } from '../src/lib/lookup.ts';

// (The store looks at the window it is in when it is loaded.)
Object.assign(globalThis, { window: Object.assign(globalThis, { addEventListener() {} }), location: { search: '', hash: '', pathname: '/', href: 'http://x/', host: 'x', origin: 'http://x', protocol: 'http:' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
const { currentTaskOf, useOffice } = await import('../src/lib/store.ts');
const { personViews } = await import('../src/lib/views.ts');

const KEYS = { task: 'tasks', session: 'sessions' };

test('what comes together is one change: each map copied once, the last word of each thing kept', () => {
  const s = { tasks: { a: { id: 'a', n: 1 }, b: { id: 'b' } }, sessions: { s1: { id: 's1' } }, control: {}, events: [], milestones: [{ key: 'm', n: 1 }], clientId: 'me' };
  const out = together(s, [
    { t: 'entity', kind: 'task', data: { id: 'a', n: 2 } },
    { t: 'entity', kind: 'task', data: { id: 'a', n: 3 } },
    { t: 'entity', kind: 'task', op: 'remove', data: { id: 'b' } },
    { t: 'event', event: { id: 'e1' } as any },
    { t: 'entity', kind: 'settings', data: { x: 1 } },
    { t: 'entity', kind: 'milestone', data: { key: 'm', n: 2 } },
  ], KEYS);
  assert.deepEqual(out, { tasks: { a: { id: 'a', n: 3 } }, events: [{ id: 'e1' }], settings: { x: 1 }, milestones: [{ key: 'm', n: 2 }] });
  // What was there is not touched, and what did not change is not in the answer.
  assert.deepEqual(s.tasks, { a: { id: 'a', n: 1 }, b: { id: 'b' } });
  assert.equal(s.events.length, 0);
  assert.equal(s.milestones[0]!.n, 1);
});

test('a session record corrects who holds a terminal, as it did one by one', () => {
  const s = { sessions: {}, control: { s1: { control: 'HUMAN_CONTROLLED', you: true } }, events: [], clientId: 'me' };
  assert.deepEqual(together(s, [{ t: 'entity', kind: 'session', data: { id: 's1', control: 'PAUSED' } }], KEYS).control, { s1: { control: 'PAUSED', you: false } });
  assert.equal('control' in together(s, [{ t: 'entity', kind: 'session', data: { id: 's1', control: 'HUMAN_CONTROLLED' } }], KEYS), false);
});

test('the events kept have a limit', () => {
  const s = { events: Array.from({ length: 700 }, (_, i) => ({ id: `e${i}` })), control: {} };
  const out = together(s, [{ t: 'event', event: { id: 'new' } as any }], KEYS);
  assert.equal(out.events.length, 500);
  assert.equal(out.events.at(-1).id, 'new');
});

test('a component is drawn again only for what it read', () => {
  let state: any = { a: 1, b: 1, c: 1 };
  const r = reader(() => state);
  const first = r.view(state);
  assert.equal(first.a, 1);
  state = { ...state, b: 2 };
  assert.equal(r.view(state), first, 'b was not read');
  // Read for the first time later, in a handler: as it is now, and followed from then on.
  assert.equal(first.b, 2);
  state = { ...state, b: 3 };
  assert.notEqual(r.view(state), first);
  assert.equal(r.view(state).b, 3);
  const second = r.view(state);
  state = { ...state, a: 5 };
  assert.notEqual(r.view(state), second);
  assert.equal(r.view(state).a, 5);
  // Spread: about everything.
  assert.deepEqual({ ...r.view(state) }, state);
  const all = r.view(state);
  state = { ...state, c: 9 };
  assert.notEqual(r.view(state), all);
});

test('looked up is what a search would have found', () => {
  const tasks: any = {
    a: { id: 'a', assigneeId: 'e1', projectId: 'p', status: 'IN_PROGRESS', startedAt: '1' },
    b: { id: 'b', assigneeId: 'e1', projectId: 'q', status: 'IN_PROGRESS', startedAt: '2', parentId: 'a' },
    c: { id: 'c', assigneeId: null, projectId: 'p', status: 'DONE', parentId: 'a' },
  };
  assert.deepEqual(tasksOf(tasks, 'e1').map((t) => t.id), ['a', 'b']);
  assert.deepEqual(tasksIn(tasks, 'p').map((t) => t.id), ['a', 'c']);
  assert.deepEqual(partsOf(tasks, 'a').map((t) => t.id), ['b', 'c']);
  assert.deepEqual(tasksOf(tasks, 'nobody'), []);
  assert.equal(allTasks(tasks), allTasks(tasks), 'the same list while nothing changed');
  assert.equal(currentTaskOf(tasks, 'e1')?.id, 'b');
  const sessions: any = {
    old: { id: 'old', employeeId: 'e1', status: 'ended', startedAt: '1' },
    newer: { id: 'newer', employeeId: 'e1', status: 'ended', startedAt: '3' },
    x: { id: 'x', employeeId: 'e2', status: 'ended', startedAt: '9' },
    live: { id: 'live', employeeId: 'e2', status: 'running', startedAt: '2' },
    later: { id: 'later', employeeId: 'e2', status: 'running', startedAt: '5' },
  };
  assert.equal(sessionFor(sessions, 'e1')?.id, 'newer');
  assert.equal(sessionFor(sessions, 'e2')?.id, 'live');
  assert.deepEqual(questionsFrom({ q: { id: 'q', employeeId: 'e1' } } as any, 'e1').map((q) => q.id), ['q']);
});

/** How many times the tasks are gone through: what the window did for each of forty people, at every change. */
test('the people of the room are worked out in a pass or two over the tasks, not one for each of them', () => {
  let passes = 0;
  const raw: any = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`t${i}`, { id: `t${i}`, assigneeId: `e${i % 40}`, projectId: 'p', status: 'DONE', updatedAt: '2026-01-01T00:00:00Z', evidence: {} }]));
  const tasks = new Proxy(raw, { ownKeys: (t) => (passes++, Reflect.ownKeys(t)) });
  const employees = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`e${i}`, { id: `e${i}`, name: `E${i}`, archived: false, roleKey: 'dev', projectId: 'p', hostId: null, deskId: null, level: 1 }]));
  const sessions = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`s${i}`, { id: `s${i}`, employeeId: `e${i}`, status: 'running', activity: 'working', activitySince: '2026-01-01T00:00:00Z', startedAt: '1', helpers: [] }]));
  const views = personViews({ ...useOffice.getState(), employees, sessions, tasks } as any);
  assert.equal(views.length, 40);
  assert.ok(passes <= 2, `${passes} passes over all the tasks`);
});

test('what comes out the same is the same object, person by person', () => {
  const was = [{ id: 'a', tools: ['x'], at: { n: 1 } }, { id: 'b', tools: [], at: { n: 1 } }];
  assert.equal(steady(was, structuredClone(was)), was);
  const now: any = steady(was, [{ id: 'a', tools: ['x'], at: { n: 2 } }, { id: 'b', tools: [], at: { n: 1 } }] as any);
  assert.notEqual(now, was);
  assert.equal(now[0].at.n, 2);
  assert.equal(now[0].tools, was[0]!.tools);
  assert.equal(now[1], was[1]);
  // Somebody came, somebody left: the rest are who they were. A field that went is gone.
  const more: any = steady(was, [{ id: 'c', tools: [], at: { n: 1 } }, ...structuredClone(was)]);
  assert.equal(more[2], was[1]);
  assert.deepEqual(steady<any>(was, [{ id: 'b' }]), [{ id: 'b' }]);
  assert.equal(steady<any>({ a: 1 }, null), null);
  assert.deepEqual(steady<any>({ a: undefined }, { b: undefined }), { b: undefined });
});
