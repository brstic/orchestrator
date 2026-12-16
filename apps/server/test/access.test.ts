import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowed, closedTo, eventFor, shownTo, mayCall, mayDrive, mayReadMessage, mayReadQuestion, maySee, memberOf, outcomesScopeFor, stateFor, type Who, mayReadRoutine } from '../src/access.ts';

/** An office with one shared machine and Jovan's own computer, and one employee, session, project, task and question on each. */
const table = <T extends { id: string }>(rows: T[]) => ({ get: (id: string) => rows.find((r) => r.id === id) });
/** Members who have closed their room (a test closes and opens it). */
const closed = new Set<string>();
/** Jovan's servers: one he keeps to himself, one he shares with the office (`memberId` null, his by `ownerId`). */
const engine = {
  hosts: { isClosed: (id: string | null | undefined) => !!id && closed.has(id), closedMembers: () => [...closed] },
  core: {
    hosts: table([{ id: 'h-shared', memberId: null }, { id: 'h-jovan', memberId: 'jovan' }, { id: 'h-jovan-server', memberId: 'jovan', ownerId: 'jovan' }, { id: 'h-jovan-lent', memberId: null, ownerId: 'jovan' }]),
    employees: table([{ id: 'e-builder', hostId: 'h-shared', roleKey: 'builder' }, { id: 'e-shared', hostId: 'h-shared' }, { id: 'e-jovan', hostId: 'h-jovan' }, { id: 'e-on-server', hostId: 'h-jovan-server' }, { id: 'e-on-lent', hostId: 'h-jovan-lent' }]),
    sessions: table([{ id: 's-builder', hostId: 'h-shared', employeeId: 'e-builder' }, { id: 's-shared', hostId: 'h-shared', employeeId: 'e-shared' }, { id: 's-jovan', hostId: 'h-jovan', employeeId: 'e-jovan' }]),
    projects: table([{ id: 'p-shared', hostId: 'h-shared' }, { id: 'p-jovan', hostId: 'h-jovan' }, { id: 'p-nohost', hostId: null }]),
    tasks: table([{ id: 't-shared', projectId: 'p-shared', assigneeId: null }, { id: 't-jovan', projectId: 'p-jovan', assigneeId: 'e-jovan' }, { id: 't-loose', projectId: 'p-nohost', assigneeId: 'e-jovan' }]),
    questions: table([{ id: 'q-shared', employeeId: 'e-shared' }, { id: 'q-jovan', employeeId: 'e-jovan' }]),
    routines: table([{ id: 'r-shared', employeeId: 'e-shared' }, { id: 'r-jovan', employeeId: 'e-jovan' }]),
  },
} as any;

const root: Who = { kind: 'owner', id: 'owner', name: 'Root', role: 'owner' };
const vera: Who = { kind: 'owner', id: 'vera', name: 'Vera', role: 'owner' };
const jovan: Who = { kind: 'guest', id: 'jovan', name: 'Jovan', role: 'colleague' };
const ana: Who = { kind: 'guest', id: 'ana', name: 'Ana', role: 'colleague' };
const mila: Who = { kind: 'guest', id: 'mila', name: 'Mila', role: 'visitor' };
const call = (who: Who, method: string, route: string, body?: Record<string, unknown>) => mayCall(engine, who, method, route, body ?? null).ok;

test('whose a thing is follows the machine it lives on', () => {
  assert.equal(memberOf(engine, 'employee', 'e-shared'), null);
  for (const [thing, id] of [['host', 'h-jovan'], ['employee', 'e-jovan'], ['session', 's-jovan'], ['project', 'p-jovan'], ['task', 't-jovan'], ['question', 'q-jovan']] as const) assert.equal(memberOf(engine, thing, id), 'jovan', thing);
  assert.equal(memberOf(engine, 'task', 't-loose'), 'jovan', 'a task with no project machine follows its assignee');
  assert.equal(memberOf(engine, 'employee', 'nobody'), null, 'unknown things are left to the route (404)');
});

test('the three roles', () => {
  for (const who of [root, vera]) for (const need of ['read', 'work', 'admin'] as const) for (const member of [null, 'jovan']) assert.equal(allowed(who, need, member), true);
  assert.deepEqual([allowed(mila, 'read', null), allowed(mila, 'work', null), allowed(mila, 'admin', null), allowed(mila, 'read', 'jovan')], [true, false, false, false]);
  assert.deepEqual([allowed(ana, 'read', null), allowed(ana, 'work', null), allowed(ana, 'admin', null), allowed(ana, 'read', 'jovan'), allowed(ana, 'work', 'jovan')], [true, true, false, false, false]);
  assert.deepEqual([allowed(jovan, 'read', 'jovan'), allowed(jovan, 'work', 'jovan'), allowed(jovan, 'admin', 'jovan')], [true, true, false]);
});

test('requests: shared work for colleagues, a member’s computer for that member, the office for owners', () => {
  assert.ok(call(mila, 'GET', '/state') && call(mila, 'GET', '/sessions/s-shared/history'));
  // Documents, code and the accounts are for those who work here (what a visitor is sent: visitor.test.ts).
  assert.ok(!call(mila, 'GET', '/employees/e-shared/docs') && !call(mila, 'GET', '/usage') && call(ana, 'GET', '/employees/e-shared/docs') && call(ana, 'GET', '/usage'));
  assert.ok(!call(mila, 'POST', '/employees/e-shared/message') && !call(mila, 'GET', '/employees/e-jovan/docs') && !call(mila, 'POST', '/me/host'));
  // Talk's whole conversation and its search: for those who work here, not a visitor.
  assert.ok(!call(mila, 'GET', '/employees/e-shared/talk') && !call(mila, 'POST', '/employees/e-shared/talk/search') && call(ana, 'GET', '/employees/e-shared/talk') && call(ana, 'POST', '/employees/e-shared/talk/search'));
  assert.ok(call(ana, 'POST', '/employees/e-shared/stop') && call(ana, 'POST', '/questions/q-shared/answer') && call(ana, 'PATCH', '/tasks/t-shared'));
  for (const [m, r, b] of [
    ['GET', '/employees/e-jovan/docs'],
    ['GET', '/employees/e-jovan/talk'],
    ['POST', '/employees/e-jovan/talk/search'],
    ['POST', '/employees/e-jovan/message'],
    ['POST', '/questions/q-jovan/answer'],
    ['PATCH', '/tasks/t-jovan'],
    ['GET', '/tasks/t-loose/git'],
    ['GET', '/sessions/s-jovan/history'],
    ['GET', '/hosts/h-jovan/browse'],
    ['POST', '/employees', { hostId: 'h-jovan' }],
    ['POST', '/projects', { hostId: 'h-jovan' }],
    ['POST', '/tasks', { projectId: 'p-jovan' }],
    ['PATCH', '/employees/e-shared', { hostId: 'h-jovan' }],
    ['PATCH', '/tasks/t-shared', { assigneeId: 'e-jovan' }],
    ['POST', '/sessions/s-shared/bind', { employeeId: 'e-jovan' }],
  ] as Array<[string, string, Record<string, unknown>?]>) {
    assert.equal(call(ana, m, r, b), false, `Ana: ${m} ${r}`);
    assert.equal(call(jovan, m, r, b), true, `Jovan: ${m} ${r}`);
    assert.equal(call(vera, m, r, b), true, `Vera: ${m} ${r}`);
  }
  for (const [m, r] of [['PATCH', '/settings'], ['PUT', '/layout'], ['POST', '/guests'], ['GET', '/audit'], ['POST', '/ssh-links'], ['POST', '/hosts/enroll-token'], ['POST', '/hosts/h-jovan/revoke'], ['POST', '/commands/execute'], ['POST', '/projects/p-shared/promote']] as const) {
    assert.equal(call(jovan, m, r), false, `${m} ${r} needs an owner`);
    assert.equal(call(vera, m, r), true);
  }
  // Undoing an applied improvement needs what applying one needs: an owner.
  for (const r of ['/improvements/i1/apply', '/improvements/i1/revert']) assert.deepEqual([call(jovan, 'POST', r), call(mila, 'POST', r), call(vera, 'POST', r)], [false, false, true], r);
  // A route nobody listed needs an owner: forgetting to list one fails closed.
  assert.equal(call(jovan, 'POST', '/something/new'), false);
  assert.equal(call(jovan, 'GET', '/something/new'), false);
  assert.match(mayCall(engine, mila, 'POST', '/tasks', {}).reason!, /visiting/);
  assert.match(mayCall(engine, ana, 'POST', '/employees/e-jovan/stop', {}).reason!, /another member's own computer/);
  // Hiring and changing a shared employee's role is a colleague's to do.
  assert.ok(call(ana, 'POST', '/employees', { roleKey: 'backend', hostId: 'h-shared' }) && call(ana, 'PATCH', '/employees/e-shared', { roleKey: 'frontend' }));
});

test('terminals', () => {
  assert.deepEqual([maySee(engine, mila, 's-shared'), mayDrive(engine, mila, 's-shared'), maySee(engine, mila, 's-jovan')], [true, false, false]);
  assert.deepEqual([maySee(engine, ana, 's-shared'), mayDrive(engine, ana, 's-shared'), maySee(engine, ana, 's-jovan'), mayDrive(engine, ana, 's-jovan')], [true, true, false, false]);
  assert.deepEqual([maySee(engine, jovan, 's-jovan'), mayDrive(engine, jovan, 's-jovan'), mayDrive(engine, vera, 's-jovan')], [true, true, true]);
});

test('what is said on a member’s own computer is theirs and the owners’', () => {
  const ev = (type: string, employeeId: string, data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id: `${type}-${employeeId}`, seq: 1, ts: '2026-11-10T10:00:00.000Z', type, source: { kind: 'server' }, correlationId: null, hostId: null, sessionId: null, employeeId, taskId: null, projectId: null, summary: `about ${employeeId}`, data, ...extra }) as any;
  const turn = (id: string) => ev('agent.turn_finished', id, { lastMessage: 'secret reply' });
  assert.deepEqual([root, vera, jovan, ana, mila].map((who) => !!eventFor(engine, who, turn('e-jovan'))), [true, true, true, false, false]);
  assert.deepEqual([jovan, ana, mila].map((who) => !!eventFor(engine, who, turn('e-shared'))), [true, true, true]);
  assert.equal(eventFor(engine, ana, ev('host.offline', 'x', {}, { employeeId: null, hostId: 'h-jovan' })), null, 'also by machine');
  // Messages and questions.
  const msg = (to: string, from: { kind: string; id: string | null }) => ({ id: 'm', toEmployeeId: to, from: { ...from, name: 'x' } }) as any;
  const reads = (m: any) => [vera, jovan, ana, mila].map((who) => mayReadMessage(engine, who, m));
  assert.deepEqual(reads(msg('e-jovan', { kind: 'owner', id: null })), [true, true, false, false], 'to a member’s employee');
  assert.deepEqual(reads(msg('e-shared', { kind: 'employee', id: 'e-jovan' })), [true, true, false, false], 'a member’s employee writing to a shared one');
  assert.deepEqual([vera, jovan, ana].map((who) => mayReadQuestion(engine, who, { employeeId: 'e-jovan' } as any)), [true, true, false]);
  const state = { events: [turn('e-jovan'), turn('e-shared')], messages: [msg('e-jovan', { kind: 'owner', id: null }), msg('e-shared', { kind: 'owner', id: null })], questions: [{ employeeId: 'e-jovan' }, { employeeId: 'e-shared' }], employees: ['kept'] } as any;
  const forAna = stateFor(engine, ana, state);
  assert.deepEqual([forAna.events.length, forAna.messages.length, forAna.questions.length, forAna.employees], [1, 1, 1, ['kept']]);
  assert.equal(stateFor(engine, vera, state), state);
});

test('what a member’s employee is saying and thinking in the turn in hand is that member’s and the owners’ (docs/LIVE.md)', () => {
  const pulse = { since: '2026-12-07T10:00:00.000Z', steps: 3, recent: [{ text: 'Edit src/secret.ts', at: '2026-12-07T10:01:00.000Z' }], thought: 'the private plan', thoughtAt: '2026-12-07T10:01:00.000Z', line: { verb: 'Cogitating', seconds: 70, tokens: 3400, phase: 'thinking', at: '2026-12-07T10:01:10.000Z' }, movedAt: null, trouble: null };
  const session = (id: string) => ({ id, hostId: id === 's-jovan' ? 'h-jovan' : 'h-shared', employeeId: id === 's-jovan' ? 'e-jovan' : 'e-shared', saying: 'what they write', pulse }) as any;
  const seen = (who: Who, id: string) => shownTo(engine, who, 'session', session(id)) as any;
  // Theirs and the owners': as it is.
  for (const who of [root, vera, jovan]) assert.deepEqual([seen(who, 's-jovan').saying, seen(who, 's-jovan').pulse.thought, seen(who, 's-jovan').pulse.recent.length], ['what they write', 'the private plan', 1]);
  // Another colleague: that they are at it and for how long, not what they think, do or say.
  const ana1 = seen(ana, 's-jovan');
  assert.deepEqual([ana1.saying, ana1.pulse.thought, ana1.pulse.recent, ana1.pulse.steps, ana1.pulse.line.verb, ana1.pulse.since], [null, null, [], 3, 'Cogitating', pulse.since]);
  assert.equal(seen(ana, 's-shared').pulse.thought, 'the private plan', 'a shared employee: whoever works here');
  // A visitor: nothing of it.
  assert.deepEqual([seen(mila, 's-shared').pulse, seen(mila, 's-shared').saying], [null, null]);
  // The same in the whole state.
  const forAna = stateFor(engine, ana, { events: [], messages: [], questions: [], routines: [], sessions: [session('s-jovan'), session('s-shared')] } as any);
  assert.deepEqual(forAna.sessions.map((s: any) => s.pulse.thought), [null, 'the private plan']);
});

test('the hi-fi plays for the whole office: everyone is told what is on, owners and colleagues switch it, the list of stations is the owners’', () => {
  for (const who of [root, vera, jovan, ana, mila]) assert.ok(call(who, 'GET', '/radio') && call(who, 'GET', '/radio/now'), `${who.name} may know what is playing`);
  for (const route of ['/radio/play', '/radio/stop']) assert.deepEqual([root, vera, jovan, ana, mila].map((who) => call(who, 'POST', route, { stationId: 'jazz' })), [true, true, true, true, false], route);
  assert.match(mayCall(engine, mila, 'POST', '/radio/play', { stationId: 'jazz' }).reason ?? '', /You are visiting this office/);
  // Stations are kept in the settings: adding one (an address every window will load) stays an owner's act.
  assert.deepEqual([vera, jovan, mila].map((who) => call(who, 'PATCH', '/settings', { radio: { stations: [] } })), [true, false, false]);
});

test('measured outcomes: everyone may ask, and what is on a member’s own computer is counted only for that member and the owners', async () => {
  const { outcomesReport } = await import('@orchestrator/orchestration');
  for (const who of [root, vera, jovan, ana]) assert.ok(call(who, 'GET', '/growth/outcomes'), who.name);
  assert.ok(!call(mila, 'GET', '/growth/outcomes'), 'what the office learned is for those who work here');
  assert.ok(!call(mila, 'POST', '/growth/outcomes') && !call(ana, 'POST', '/growth/outcomes'));
  // Finished tasks as the office keeps them: one shared, two of Jovan's (one in his project, one that follows him by its assignee).
  const done = (id: string, projectId: string, assigneeId: string, day: number, failed = 0) => ({
    id, key: id.toUpperCase(), projectId, assigneeId, kind: 'bug', status: 'DONE', nudges: 0, attempts: failed, title: `Private title of ${id}`,
    friction: { failedVerifications: failed, reviewRejections: 0, mergeConflicts: 0, blockers: 0, questions: 0, denials: 0 },
    evidence: { summary: 'done', verification: null }, startedAt: `2026-11-0${day}T09:00:00.000Z`, completedAt: `2026-11-0${day}T11:00:00.000Z`, updatedAt: `2026-11-0${day}T11:00:00.000Z`,
  }) as any;
  const tasks = [done('t-shared', 'p-shared', 'e-shared', 2), done('t-jovan', 'p-jovan', 'e-jovan', 3, 2), done('t-loose', 'p-nohost', 'e-jovan', 4, 1)];
  const lesson = (id: string, scope: string, employeeId: string | null, projectId: string | null) => ({ id, scope, employeeId, projectId, text: employeeId || projectId === 'p-jovan' ? `Use the staging key from the vault (${id})` : `Run the tests before completing (${id})`, appliesWhen: '', source: 'retrospective', evidence: [], status: 'active', authoredBy: { kind: 'employee', id: employeeId, name: 'x' }, appliedCount: 0, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }) as any;
  const lessons = [lesson('l-company', 'company', null, null), lesson('l-shared', 'project', null, 'p-shared'), lesson('l-jovan-project', 'project', null, 'p-jovan'), lesson('l-jovan-own', 'employee', 'e-jovan', null)];
  const applied = (id: string, projectId: string | null, employeeId: string | null, action: any) => ({ id, kind: 'allow_rule', title: `Change ${id}`, rationale: '', evidence: [], projectId, employeeId, action, status: 'applied', dedupeKey: id, createdAt: '2026-11-01T00:00:00.000Z', decidedAt: '2026-11-01T12:00:00.000Z' }) as any;
  const improvements = [applied('i-shared', 'p-shared', null, { type: 'project.policy.allow', projectId: 'p-shared', rule: 'Bash(ls:*)' }), applied('i-jovan', 'p-jovan', null, { type: 'project.policy.allow', projectId: 'p-jovan', rule: 'Bash(ls:*)' }), applied('i-jovan-autonomy', null, 'e-jovan', { type: 'employee.autonomy', employeeId: 'e-jovan', level: 'standard' })];
  const names = { project: (id: string) => id, employee: (id: string) => id };
  const reportFor = (who: Who) => outcomesReport({ tasks, questions: [], lessons, improvements, names, scope: outcomesScopeFor(engine, who), now: Date.parse('2026-11-10T00:00:00.000Z') });
  const seen = (who: Who) => {
    const r = reportFor(who);
    return { tasks: r.tasks, employees: r.trends.byEmployee.map((x) => x.key).sort(), projects: r.trends.byProject.map((x) => x.key).sort(), lessons: r.lessons.map((l) => l.lessonId), improvements: r.improvements.map((i) => i.improvementId), firstPassRate: r.trends.overall.firstPassRate };
  };
  const everything = { tasks: 3, employees: ['e-jovan', 'e-shared'], projects: ['p-jovan', 'p-nohost', 'p-shared'], lessons: ['l-company', 'l-shared', 'l-jovan-project', 'l-jovan-own'], improvements: ['i-shared', 'i-jovan', 'i-jovan-autonomy'], firstPassRate: 0.333 };
  assert.equal(outcomesScopeFor(engine, root), null);
  assert.equal(outcomesScopeFor(engine, vera), null);
  assert.deepEqual(seen(vera), everything);
  // Jovan sees the office's and his own — everything here.
  assert.deepEqual(seen(jovan), everything);
  // A colleague and a visitor: only what is shared. Jovan's failures are not in their figures, his lessons and changes not in their lists.
  for (const who of [ana, mila]) {
    assert.deepEqual(seen(who), { tasks: 1, employees: ['e-shared'], projects: ['p-shared'], lessons: ['l-company', 'l-shared'], improvements: ['i-shared'], firstPassRate: 1 }, who.name);
    const text = JSON.stringify(reportFor(who));
    assert.ok(!/e-jovan|p-jovan|p-nohost|t-jovan|t-loose|l-jovan|i-jovan|vault|Private title/i.test(text), `${who.name}: nothing of Jovan's computer leaks`);
  }
  // The company lesson is judged, for Ana, from the one task she may see.
  assert.deepEqual([reportFor(ana).lessons[0]!.given, reportFor(vera).lessons[0]!.given], [1, 3]);
});

test('deleting a project: a shared one is for owners alone; one on a member’s own computer also for that member', () => {
  for (const who of [mila, ana, jovan]) assert.equal(call(who, 'DELETE', '/projects/p-shared'), false, `${who.name} may not delete a shared project`);
  assert.match(mayCall(engine, ana, 'DELETE', '/projects/p-shared', null).reason!, /owner/i);
  assert.match(mayCall(engine, jovan, 'DELETE', '/projects/p-shared', null).reason!, /owner/i);
  // A project with no machine is not anybody's own.
  for (const who of [mila, ana, jovan]) assert.equal(call(who, 'DELETE', '/projects/p-nohost'), false);
  // Jovan's own project: Jovan, and the owners. Not another colleague, not a visitor.
  assert.equal(call(jovan, 'DELETE', '/projects/p-jovan'), true);
  for (const who of [mila, ana]) assert.equal(call(who, 'DELETE', '/projects/p-jovan'), false, `${who.name} may not delete Jovan's project`);
  assert.match(mayCall(engine, ana, 'DELETE', '/projects/p-jovan', null).reason!, /another member/);
  for (const who of [vera, root]) for (const p of ['p-shared', 'p-jovan', 'p-nohost']) assert.equal(call(who, 'DELETE', `/projects/${p}`), true);
});

test('the vault: whoever works here sees what it holds and may add; a value, a change and a removal are an owner\u2019s; a visitor gets nothing', () => {
  for (const [m, r] of [['GET', '/vault'], ['POST', '/vault'], ['PATCH', '/vault/v1'], ['PUT', '/vault/v1/value'], ['DELETE', '/vault/v1'], ['POST', '/vault/v1/reveal']] as const) {
    assert.equal(call(mila, m, r), false, `Mila (a visitor): ${m} ${r}`);
    assert.equal(call(vera, m, r) && call(root, m, r), true, `owners: ${m} ${r}`);
  }
  for (const who of [ana, jovan]) {
    assert.equal(call(who, 'GET', '/vault') && call(who, 'POST', '/vault'), true, `${who.name} sees the names and may add`);
    for (const [m, r] of [['PATCH', '/vault/v1'], ['PUT', '/vault/v1/value'], ['DELETE', '/vault/v1'], ['POST', '/vault/v1/reveal']] as const) assert.equal(call(who, m, r), false, `${who.name}: ${m} ${r}`);
  }
  assert.match(mayCall(engine, ana, 'POST', '/vault/v1/reveal', null).reason!, /owner/i);
});

test('the long memory: everyone may see whether there is one; asking it is for those who work here', () => {
  for (const who of [mila, ana, jovan, vera, root]) assert.equal(call(who, 'GET', '/memory'), true);
  assert.equal(call(mila, 'POST', '/memory/recall'), false, 'a visitor does not search what was said and done');
  for (const who of [ana, jovan, vera, root]) assert.equal(call(who, 'POST', '/memory/recall'), true);
});

test('routines: set by whoever may work with the employee, read by whoever may read them', () => {
  // A visitor reads the shared ones and changes none.
  assert.ok(!call(mila, 'GET', '/routines') && call(ana, 'GET', '/routines'));
  for (const [m, r, b] of [['POST', '/routines', { employeeId: 'e-shared' }], ['PATCH', '/routines/r-shared'], ['DELETE', '/routines/r-shared'], ['POST', '/routines/r-shared/run']] as Array<[string, string, Record<string, unknown>?]>) {
    assert.equal(call(mila, m, r, b), false, `Mila: ${m} ${r}`);
    assert.equal(call(ana, m, r, b), true, `Ana: ${m} ${r}`);
  }
  assert.match(mayCall(engine, mila, 'POST', '/routines', { employeeId: 'e-shared' }).reason!, /visiting/);
  // On a member's own computer: that member and the owners.
  for (const [m, r, b] of [['POST', '/routines', { employeeId: 'e-jovan' }], ['PATCH', '/routines/r-jovan'], ['DELETE', '/routines/r-jovan'], ['POST', '/routines/r-jovan/run']] as Array<[string, string, Record<string, unknown>?]>) {
    assert.equal(call(ana, m, r, b), false, `Ana: ${m} ${r}`);
    assert.equal(call(jovan, m, r, b), true, `Jovan: ${m} ${r}`);
    assert.equal(call(vera, m, r, b), true, `Vera: ${m} ${r}`);
  }
  assert.equal(memberOf(engine, 'routine', 'r-jovan'), 'jovan');
  // What an employee on a member's computer is told to repeat is content of that computer.
  const routines = [{ id: 'r-shared', employeeId: 'e-shared' }, { id: 'r-jovan', employeeId: 'e-jovan' }];
  const seen = (who: Who) => routines.filter((r) => mayReadRoutine(engine, who, r)).map((r) => r.id);
  assert.deepEqual(seen(mila), ['r-shared']);
  assert.deepEqual(seen(ana), ['r-shared']);
  assert.deepEqual(seen(jovan), ['r-shared', 'r-jovan']);
  assert.deepEqual(seen(vera), ['r-shared', 'r-jovan']);
  const state = { events: [], messages: [], questions: [], routines } as any;
  assert.deepEqual(stateFor(engine, ana, state).routines.map((r: any) => r.id), ['r-shared']);
  assert.equal(stateFor(engine, root, state), state);
});

test('a server a member brings in is theirs like their own computer; once they share it, it is the office\'s to work on', () => {
  // Private: Jovan's alone (and the owners'), exactly like his computer.
  assert.equal(memberOf(engine, 'host', 'h-jovan-server'), 'jovan');
  assert.equal(memberOf(engine, 'employee', 'e-on-server'), 'jovan');
  assert.deepEqual([jovan, vera, ana, mila].map((who) => call(who, 'POST', '/employees/e-on-server/message')), [true, true, false, false]);
  assert.deepEqual([jovan, ana].map((who) => call(who, 'POST', '/employees', { hostId: 'h-jovan-server' })), [true, false], 'hiring onto it');
  // Shared: a machine like the office's own — colleagues work on it, visitors look.
  assert.equal(memberOf(engine, 'host', 'h-jovan-lent'), null);
  assert.deepEqual([jovan, vera, ana, mila].map((who) => call(who, 'POST', '/employees/e-on-lent/message')), [true, true, true, false]);
  assert.deepEqual([ana, mila].map((who) => call(who, 'POST', '/employees', { hostId: 'h-jovan-lent' })), [true, false]);
  assert.deepEqual([ana, mila].map((who) => call(who, 'GET', '/employees/e-on-lent/docs')), [true, false]);
  // Bringing servers in, sharing and removing them is for those who have a computer of their own here: not for visitors.
  for (const [m, r] of [['GET', '/me/servers'], ['POST', '/me/servers'], ['PATCH', '/me/servers/h-jovan-server'], ['DELETE', '/me/servers/h-jovan-server']] as const) {
    assert.deepEqual([root, vera, jovan, ana, mila].map((who) => call(who, m, r)), [true, true, true, true, false], `${m} ${r}`);
  }
});

test('a closed room: what is on the member\'s own computers is theirs alone — owners and the root owner are kept out too', () => {
  const ev = (type: string, employeeId: string | null, extra: Record<string, unknown> = {}) => ({ id: `${type}-${employeeId}`, seq: 1, ts: '2026-11-11T10:00:00.000Z', type, source: { kind: 'server' }, correlationId: null, hostId: null, sessionId: null, employeeId, taskId: null, projectId: null, summary: 'x', data: { lastMessage: 'secret reply' }, ...extra }) as any;
  const msg = (to: string, from: { kind: string; id: string | null }) => ({ id: 'm', toEmployeeId: to, from: { ...from, name: 'x' } }) as any;
  const state = { events: [ev('agent.turn_finished', 'e-jovan'), ev('agent.turn_finished', 'e-shared')], messages: [msg('e-jovan', { kind: 'owner', id: null }), msg('e-shared', { kind: 'owner', id: null })], questions: [{ employeeId: 'e-jovan' }, { employeeId: 'e-shared' }], routines: [{ id: 'r-jovan', employeeId: 'e-jovan' }, { id: 'r-shared', employeeId: 'e-shared' }] } as any;
  const others = [root, vera, ana, mila];
  closed.add('jovan');
  try {
    assert.deepEqual([root, vera, jovan].map((who) => closedTo(engine, who, 'jovan')), [true, true, false]);
    assert.equal(closedTo(engine, vera, null), false, 'what is shared is never closed');
    // Terminals: nobody but Jovan watches or types — on his computer and on a server he keeps to himself.
    for (const sid of ['s-jovan']) assert.deepEqual(others.map((who) => maySee(engine, who, sid) || mayDrive(engine, who, sid)), [false, false, false, false]);
    assert.deepEqual([maySee(engine, jovan, 's-jovan'), mayDrive(engine, jovan, 's-jovan')], [true, true]);
    // Requests that reach into his computers: refused for owners, in words.
    for (const [m, r, b] of [['POST', '/employees/e-jovan/message'], ['POST', '/employees/e-jovan/start'], ['GET', '/employees/e-jovan/docs'], ['GET', '/employees/e-jovan/talk'], ['PATCH', '/employees/e-on-server'], ['GET', '/sessions/s-jovan/history'], ['POST', '/tasks', { projectId: 'p-jovan' }], ['DELETE', '/projects/p-jovan'], ['POST', '/questions/q-jovan/answer'], ['POST', '/routines', { employeeId: 'e-jovan' }], ['GET', '/hosts/h-jovan/browse']] as Array<[string, string, Record<string, unknown>?]>) {
      assert.deepEqual([call(root, m, r, b), call(vera, m, r, b)], [false, false], `the owners: ${m} ${r}`);
      assert.equal(call(jovan, m, r, b), true, `Jovan: ${m} ${r}`);
    }
    assert.match(mayCall(engine, vera, 'POST', '/employees/e-jovan/message', null).reason!, /room is closed/);
    // What is shared is untouched — a server he shared included — and so is running the office.
    for (const who of [root, vera]) assert.ok(call(who, 'POST', '/employees/e-shared/message') && call(who, 'POST', '/employees/e-on-lent/message') && call(who, 'DELETE', '/guests/jovan') && call(who, 'POST', '/hosts/h-jovan/revoke') && call(who, 'PATCH', '/settings'), who.name);
    assert.ok(call(ana, 'POST', '/employees/e-on-lent/message'));
    // What is said there reaches nobody else: feed, messages, questions, routines — live and in the state.
    assert.deepEqual([root, vera, jovan, ana].map((who) => !!eventFor(engine, who, ev('agent.turn_finished', 'e-jovan'))), [false, false, true, false]);
    assert.deepEqual([root, vera].map((who) => !!eventFor(engine, who, ev('host.offline', null, { hostId: 'h-jovan-server' }))), [false, false], 'also by machine');
    assert.ok(eventFor(engine, vera, ev('agent.turn_finished', 'e-shared')) && eventFor(engine, vera, ev('agent.turn_finished', 'e-on-lent')));
    assert.deepEqual([vera, jovan].map((who) => mayReadMessage(engine, who, msg('e-jovan', { kind: 'owner', id: null }))), [false, true]);
    assert.deepEqual([vera, jovan].map((who) => mayReadMessage(engine, who, msg('e-shared', { kind: 'employee', id: 'e-jovan' }))), [false, true], 'what his employee wrote to a shared one');
    assert.deepEqual([vera, jovan].map((who) => mayReadQuestion(engine, who, { employeeId: 'e-jovan' } as any)), [false, true]);
    assert.deepEqual([vera, jovan].map((who) => mayReadRoutine(engine, who, { employeeId: 'e-jovan' })), [false, true]);
    const forVera = stateFor(engine, vera, state);
    assert.deepEqual([forVera.events.length, forVera.messages.length, forVera.questions.length, forVera.routines!.length], [1, 1, 1, 1]);
    assert.deepEqual(stateFor(engine, jovan, state).events.length, 2);
    // Figures: an owner's are counted without his computers while the room is closed.
    const scope = outcomesScopeFor(engine, vera)!;
    assert.ok(scope && scope.employee('e-shared') && !scope.employee('e-jovan') && !scope.project('p-jovan'));
  } finally {
    closed.delete('jovan');
  }
  // Open again: as it was.
  assert.ok(call(vera, 'POST', '/employees/e-jovan/message') && maySee(engine, root, 's-jovan') && eventFor(engine, vera, ev('agent.turn_finished', 'e-jovan')));
  assert.equal(stateFor(engine, vera, state), state);
  assert.equal(outcomesScopeFor(engine, vera), null);
});

test('what a shared project lets its employees run unasked is the owners\' to change; a member\'s own project is theirs', () => {
  const same = { autoAssign: false, allow: [], deny: [], highRiskPatterns: [] };
  // The project window sends the whole policy with every save: a colleague who changes something else is not refused.
  assert.equal(call(ana, 'PATCH', '/projects/p-shared', { name: 'Shop', policy: same }), true);
  for (const policy of [{ allow: ['Bash(*)'] }, { deny: ['WebFetch'] }, { highRiskPatterns: ['(a+)+$'] }, { ...same, allow: ['Bash(rm:*)'] }]) {
    assert.equal(call(ana, 'PATCH', '/projects/p-shared', { policy }), false, JSON.stringify(policy));
    assert.equal(call(jovan, 'PATCH', '/projects/p-shared', { policy }), false, 'not his either');
    assert.equal(call(vera, 'PATCH', '/projects/p-shared', { policy }), true, 'an owner');
    assert.equal(call(jovan, 'PATCH', '/projects/p-jovan', { policy }), true, 'on his own computer');
  }
  assert.equal(call(ana, 'POST', '/projects', { name: 'New', hostId: 'h-shared', policy: { allow: ['Bash(*)'] } }), false);
  assert.equal(call(ana, 'POST', '/projects', { name: 'New', hostId: 'h-shared', policy: { autoAssign: true, allow: [] } }), true);
  assert.equal(call(jovan, 'POST', '/projects', { name: 'Mine', hostId: 'h-jovan', policy: { allow: ['Bash(ls:*)'] } }), true);
});

test('the Rent portal is the owners\': what a client writes, what is said back, and the record of clients — never a colleague\'s or a visitor\'s', () => {
  const ev = (type: string, data: Record<string, unknown>) => ({ id: type, seq: 1, ts: '2026-11-16T10:00:00.000Z', type, source: { kind: 'server' }, correlationId: null, hostId: null, sessionId: null, employeeId: 'e-shared', taskId: null, projectId: null, summary: 'x', data }) as any;
  const forClient = ev('agent.turn_finished', { lastMessage: 'the answer for the client', rentClientId: 'c-1' });
  const ownTurn = ev('agent.turn_finished', { lastMessage: 'for the office' });
  assert.deepEqual([root, vera, jovan, mila].map((who) => !!eventFor(engine, who, forClient)), [true, true, false, false]);
  assert.deepEqual([vera, jovan, mila].map((who) => !!eventFor(engine, who, ev('rent.changed', { clientId: 'c-1' }))), [true, false, false]);
  assert.deepEqual([vera, jovan, mila].map((who) => !!eventFor(engine, who, ownTurn)), [true, true, true]);
  const fromClient = { id: 'm', toEmployeeId: 'e-shared', from: { kind: 'owner', id: null, name: 'Ana (a client who rents you)' }, channel: 'rent', clientId: 'c-1' } as any;
  assert.deepEqual([vera, jovan, ana, mila].map((who) => mayReadMessage(engine, who, fromClient)), [true, false, false, false]);
  // The owners' routes for it are listed nowhere for members: an owner's.
  assert.deepEqual([vera, jovan, mila].map((who) => call(who, 'GET', '/rent')), [true, false, false]);
  assert.equal(call(jovan, 'POST', '/rent/clients', { name: 'x' }), false);
  assert.equal(call(jovan, 'GET', '/rent/clients/c-1/chats/e-shared'), false);
  // Websites (External Rent, docs/EMBED.md): the owners' too — making one, changing it, its key, who came and what they said.
  for (const who of [jovan, ana, mila]) {
    assert.equal(call(who, 'POST', '/rent/sites', { name: 'x' }), false, who.name);
    assert.equal(call(who, 'PATCH', '/rent/sites/s-1', { paused: true }), false, who.name);
    assert.equal(call(who, 'POST', '/rent/sites/s-1/key', {}), false, who.name);
    assert.equal(call(who, 'GET', '/rent/sites/s-1/visitors'), false, who.name);
    assert.equal(call(who, 'GET', '/rent/sites/s-1/visitors/v-1'), false, who.name);
  }
  assert.equal(call(vera, 'GET', '/rent/sites/s-1/visitors'), true);
  // What a website's visitor writes, and its answer, are the owners' as a client's are.
  const visitorTurn = ev('agent.turn_finished', { lastMessage: 'for a visitor', rentClientId: 's-1', rentVisitorId: 'v-1' });
  assert.deepEqual([vera, jovan, mila].map((who) => !!eventFor(engine, who, visitorTurn)), [true, false, false]);
});

test('a colleague remembered in the office: everybody sees it; only an owner puts it up, changes it or takes it down (docs/MEMORIAL.md)', () => {
  for (const who of [root, vera, ana, mila]) {
    assert.equal(call(who, 'GET', '/memorials'), true, who.name);
    assert.equal(call(who, 'GET', '/memorials/m1/photo'), true, who.name);
  }
  for (const [method, route] of [['POST', '/memorials'], ['PATCH', '/memorials/m1'], ['PUT', '/memorials/m1/photo'], ['DELETE', '/memorials/m1']] as const) {
    assert.equal(call(vera, method, route, {}), true, `${method} ${route} as an owner`);
    assert.equal(call(ana, method, route, {}), false, `${method} ${route} as a colleague`);
    assert.equal(call(mila, method, route, {}), false, `${method} ${route} as a visitor`);
  }
});

test('Builders develop the office itself: only an owner hires one, makes someone one, or reaches one (docs/plans/BUILDERS.md)', () => {
  assert.equal(call(ana, 'POST', '/employees', { name: 'B', roleKey: 'builder', hostId: 'h-shared' }), false);
  assert.equal(call(ana, 'PATCH', '/employees/e-shared', { roleKey: 'builder' }), false);
  assert.equal(call(ana, 'POST', '/employees/e-builder/message', { body: 'hi' }), false);
  assert.equal(call(ana, 'GET', '/sessions/s-builder/history'), false);
  assert.equal(call(mila, 'GET', '/sessions/s-builder/history'), false);
  assert.equal(call(ana, 'POST', '/tasks', { title: 'x', projectId: 'p-shared', assigneeId: 'e-builder' }), false);
  for (const who of [root, vera]) assert.ok(call(who, 'POST', '/employees', { name: 'B', roleKey: 'builder', hostId: 'h-shared' }) && call(who, 'POST', '/employees/e-builder/message', { body: 'hi' }));
  assert.ok(call(ana, 'POST', '/employees/e-shared/message', { body: 'hi' }), 'everyone else as before');
  // A folder's conversations and going on with one: whoever works with that employee (phase 4); a Builder's, owners.
  assert.ok(call(ana, 'GET', '/employees/e-shared/conversations') && call(ana, 'POST', '/employees/e-shared/conversations/33333333-3333-4333-8333-333333333333/adopt'));
  assert.ok(!call(mila, 'POST', '/employees/e-shared/conversations/33333333-3333-4333-8333-333333333333/adopt') && !call(ana, 'POST', '/employees/e-builder/conversations/x/adopt'));
  // Put live (phase 5): the owners' alone.
  assert.ok(!call(ana, 'POST', '/builders/release', { employeeId: 'e-builder' }) && !call(ana, 'GET', '/builders/release') && call(vera, 'POST', '/builders/release', { employeeId: 'e-builder' }) && call(root, 'GET', '/builders/release'));
  // What it says and is told is the owners' (as a member's own computer is that member's).
  const m = { id: 'm1', channel: 'direct', toEmployeeId: 'e-builder', from: { kind: 'owner', id: 'owner' } } as any;
  assert.deepEqual([mayReadMessage(engine, ana, m), mayReadMessage(engine, root, m), mayDrive(engine, ana, 's-builder'), mayDrive(engine, vera, 's-builder')], [false, true, false, true]);
});
