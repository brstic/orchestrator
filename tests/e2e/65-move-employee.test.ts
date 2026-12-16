import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Employee } from '@orchestrator/contracts';
import { memberSeatOf } from '@orchestrator/contracts';
import { createHarness, startedWith, waitFor, type Harness } from './harness.ts';

/**
 * Moving an employee to another machine with everything that is theirs (docs/MOVE.md): their folder (git history,
 * `.md` files, all of it but what an install makes again), their Claude conversation and its memory — their next
 * session there continues it — or, on a project others work in too, a copy of it; and back again, their branches
 * into the project they came from.
 */
let h: Harness;
type Box = Awaited<ReturnType<Harness['addHost']>>;
let a: Box;
let b: Box;
const claudeOf = (box: Box) => path.join(box.root, '.claude-home');
const convoDir = (base: string, cwd: string) => path.join(base, 'projects', fs.realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, '-'));

before(async () => {
  h = await createHarness({ timings: { moveStatusMs: 50 } });
  a = await h.addHost('office-box', { claudeHome: path.join(h.tmp, 'a-claude') });
  b = await h.addHost('my-laptop', { claudeHome: path.join(h.tmp, 'b-claude') });
  fs.mkdirSync(a.cfg.claudeHome!, { recursive: true });
  fs.mkdirSync(b.cfg.claudeHome!, { recursive: true });
  void claudeOf;
});
after(async () => h?.cleanup());

/** They have worked on that machine: a session that started, had a conversation, and was stopped. */
async function worked(e: Employee): Promise<{ claudeSessionId: string; cwd: string }> {
  await h.api('POST', `/employees/${e.id}/start`, {});
  const s = await waitFor(async () => {
    const x = await h.session(e.id);
    return x?.status === 'running' && x.lastEventAt ? x : null;
  }, { label: 'their session is up' });
  await h.api('POST', `/employees/${e.id}/stop`, {});
  await waitFor(async () => (['exited', 'lost'].includes((await h.session(e.id))?.status ?? '') ? true : null), { label: 'stopped' }).catch(async (err) => {
    throw new Error(`${err.message}: ${JSON.stringify((await h.state()).sessions.filter((x) => x.employeeId === e.id).map((x) => [x.status, x.activityDetail, x.exitReason]))}`);
  });
  return { claudeSessionId: s.claudeSessionId!, cwd: s.cwd };
}

async function moved(e: Employee): Promise<Employee> {
  return waitFor(async () => {
    const now = (await h.state()).employees.find((x) => x.id === e.id)!;
    if (now.moving?.phase === 'failed') throw new Error(`the move failed: ${now.moving.error}`);
    return !now.moving ? now : null;
  }, { label: 'moved', timeout: 60_000 });
}

test('their own folder goes whole, and their next session there continues their conversation', async () => {
  const folder = path.join(a.root, 'shop');
  fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'README.md'), '# Shop\n');
  fs.writeFileSync(path.join(folder, 'NOTES.md'), 'What Ana decided.\n');
  fs.writeFileSync(path.join(folder, '.env'), 'KEY=1\n');
  fs.mkdirSync(path.join(folder, 'node_modules', 'left'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'node_modules', 'left', 'x.js'), 'x');
  h.git(path.dirname(folder), 'init', '-q', folder);
  h.git(folder, 'add', 'README.md', 'NOTES.md');
  h.git(folder, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'start');
  const ana = await h.employee('Ana', 'backend', { hostId: a.hostId, workingDir: folder });
  const { claudeSessionId, cwd } = await worked(ana);
  // Their conversation, as Claude Code keeps it on the first machine.
  const there = convoDir(a.cfg.claudeHome!, cwd);
  fs.mkdirSync(path.join(there, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(there, `${claudeSessionId}.jsonl`), `${JSON.stringify({ cwd, text: `read ${cwd}/NOTES.md` })}\n`);
  fs.writeFileSync(path.join(there, 'memory', 'MEMORY.md'), '- the shop uses pnpm\n');

  const plan = await h.api('POST', `/employees/${ana.id}/move/plan`, { to: b.hostId });
  assert.equal(plan.why, null, plan.why);
  assert.equal(plan.kind, 'own');
  assert.equal(plan.conversation, true);
  // The desk she will sit at there, chosen with the move.
  const engine = h.server.engine;
  const taken = new Set(engine.core.employees.filter((x) => !x.archived).map((x) => x.deskId));
  const desk = engine.core.layout.desks.find((d) => !taken.has(d.id) && d.kind !== 'executive')!.id;
  await assert.rejects(h.api('POST', `/employees/${ana.id}/move`, { to: b.hostId, parent: b.root, deskId: 'no-such-desk' }), /not a desk/);
  await h.api('POST', `/employees/${ana.id}/move`, { to: b.hostId, parent: b.root, deskId: desk });
  const now = await moved(ana);
  assert.equal(now.deskId, desk, 'she sits at the desk chosen for her');

  assert.equal(now.hostId, b.hostId);
  const project = (await h.state()).projects.find((p) => p.id === now.projectId)!;
  assert.equal(project.hostId, b.hostId, 'her project moved with her');
  const dest = fs.realpathSync(path.join(b.root, 'shop'));
  assert.equal(project.repoPath, dest);
  for (const f of ['README.md', 'NOTES.md', '.env', 'src']) assert.ok(fs.existsSync(path.join(dest, f)), f);
  assert.ok(!fs.existsSync(path.join(dest, 'node_modules')), 'what an install makes again stays behind');
  assert.equal(h.git(dest, 'log', '--format=%s').trim(), 'start');
  assert.ok(fs.existsSync(path.join(folder, 'README.md')), 'the old folder stays, to fall back on');
  const convo = convoDir(b.cfg.claudeHome!, dest);
  assert.equal(JSON.parse(fs.readFileSync(path.join(convo, `${claudeSessionId}.jsonl`), 'utf8')).text, `read ${dest}/NOTES.md`);
  assert.equal(fs.readFileSync(path.join(convo, 'memory', 'MEMORY.md'), 'utf8'), '- the shop uses pnpm\n');
  assert.deepEqual(fs.readdirSync(path.join(b.cfg.claudeHome!, '..')).includes('b-claude'), true);
  assert.equal(fs.existsSync(path.join(b.agent.home, 'moves')) ? fs.readdirSync(path.join(b.agent.home, 'moves')).length : 0, 0, 'nothing of the move is left in the agent');

  // Started there: it is the same conversation, continued.
  await h.api('POST', `/employees/${ana.id}/start`, {});
  const s = await waitFor(async () => {
    const x = await h.session(ana.id);
    return x?.status === 'running' && x.hostId === b.hostId ? x : null;
  }, { label: 'her session on the new machine' });
  assert.equal(s.claudeSessionId, claudeSessionId);
  assert.equal(s.cwd, dest);
  assert.match(startedWith(b.tmux, s.tmuxPane!), new RegExp(`--resume ${claudeSessionId}`));
  await h.api('POST', `/employees/${ana.id}/stop`, {});
});

test('from a project others work in, they take a copy; their open tasks stay on its board; back, their branches land in it', async () => {
  const repo = path.join(a.root, 'platform');
  fs.mkdirSync(repo);
  h.git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'README.md'), '# Platform\n');
  h.git(repo, 'add', '-A');
  h.git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  const platform = await h.project('Platform', repo, { hostId: a.hostId });
  const bo = await h.employee('Bo', 'backend', { hostId: a.hostId, projectId: platform.id });
  const cy = await h.employee('Cy', 'frontend', { hostId: a.hostId, projectId: platform.id });
  const open = await h.task({ projectId: platform.id, title: 'Later work', assigneeId: bo.id, status: 'BACKLOG' });

  const plan = await h.api('POST', `/employees/${bo.id}/move/plan`, { to: b.hostId });
  assert.equal(plan.why, null, plan.why);
  assert.equal(plan.kind, 'copy');
  assert.deepEqual(plan.released.map((t: any) => t.key), [open.key]);
  await h.api('POST', `/employees/${bo.id}/move`, { to: b.hostId, parent: b.root });
  const now = await moved(bo);
  const state = await h.state();
  const copy = state.projects.find((p) => p.id === now.projectId)!;
  assert.equal(copy.hostId, b.hostId);
  assert.deepEqual(copy.copiedFrom, { projectId: platform.id, hostId: a.hostId });
  assert.equal(h.git(copy.repoPath!, 'log', '--format=%s').trim(), 'base');
  assert.equal(state.employees.find((e) => e.id === cy.id)!.projectId, platform.id, 'the others stay on the project');
  assert.equal(state.tasks.find((t) => t.id === open.id)!.assigneeId, null, 'their open task went back on the board');

  // Bo works on the copy; moved back, his branch is in the project — the project's own branches untouched.
  fs.writeFileSync(path.join(copy.repoPath!, 'bo.md'), 'from the laptop\n');
  h.git(copy.repoPath!, 'add', '-A');
  h.git(copy.repoPath!, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'bo');
  const mainBefore = h.git(repo, 'rev-parse', 'main').trim();
  const back = await h.api('POST', `/employees/${bo.id}/move/plan`, { to: a.hostId });
  assert.equal(back.why, null, back.why);
  assert.equal(back.kind, 'back');
  await h.api('POST', `/employees/${bo.id}/move`, { to: a.hostId });
  const home = await moved(bo);
  assert.equal(home.hostId, a.hostId);
  assert.equal(home.projectId, platform.id);
  const branches = h.git(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/moved').trim().split('\n');
  assert.ok(branches.length >= 1, branches.join());
  assert.equal(h.git(repo, 'show', `${branches.find((x) => x.endsWith('/main') || x.includes('home')) ?? branches[0]}:bo.md`).trim(), 'from the laptop');
  assert.equal(h.git(repo, 'rev-parse', 'main').trim(), mainBefore);
});

test('a Builder takes up a conversation of its folder, then moves with the repository — not the builds — and that conversation (docs/plans/BUILDERS.md, phase 4)', async () => {
  const repo = path.join(a.root, 'office-src');
  fs.mkdirSync(repo);
  h.git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'README.md'), '# The office\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'release/\n');
  h.git(repo, 'add', '-A');
  h.git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'office');
  fs.mkdirSync(path.join(repo, 'release'));
  fs.writeFileSync(path.join(repo, 'release', 'big.dmg'), 'a build');
  fs.writeFileSync(path.join(repo, 'README.md'), '# The office, half edited\n');
  const project = await h.project('Office source', repo, { hostId: a.hostId });
  const iris = await h.employee('Iris', 'builder', { hostId: a.hostId, projectId: project.id });
  // A conversation somebody had with Claude Code in that folder, before there was a Builder.
  const chat = '55555555-5555-4555-8555-555555555555';
  const there = convoDir(a.cfg.claudeHome!, repo);
  fs.mkdirSync(path.join(there, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(there, `${chat}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo, message: { content: `Build the office in ${repo}` } })}\n`);
  fs.writeFileSync(path.join(there, 'memory', 'MEMORY.md'), '- the owner writes Serbian\n');
  const list = await h.api('GET', `/employees/${iris.id}/conversations`);
  assert.deepEqual(list.map((c: any) => [c.id, c.title, c.current]), [[chat, `Build the office in ${repo}`, false]]);
  await h.api('POST', `/employees/${iris.id}/conversations/${chat}/adopt`, {});

  const plan = await h.api('POST', `/employees/${iris.id}/move/plan`, { to: b.hostId });
  assert.equal(plan.why, null, plan.why);
  assert.equal(plan.kind, 'copy', 'the repository, not the folder');
  assert.equal(plan.conversation, true, 'the conversation taken up goes along');
  await h.api('POST', `/employees/${iris.id}/move`, { to: b.hostId, parent: b.root });
  const now = await moved(iris);
  const copy = (await h.state()).projects.find((p) => p.id === now.projectId)!;
  assert.equal(copy.hostId, b.hostId);
  assert.equal(h.git(copy.repoPath!, 'log', '--format=%s').trim(), 'office');
  assert.equal(fs.readFileSync(path.join(copy.repoPath!, 'README.md'), 'utf8'), '# The office\n', 'what was committed, not the half edit');
  assert.ok(!fs.existsSync(path.join(copy.repoPath!, 'release')), 'the builds stay behind');
  assert.equal(fs.readFileSync(path.join(repo, 'README.md'), 'utf8'), '# The office, half edited\n', 'their uncommitted change is left alone');
  assert.equal(h.git(repo, 'log', '--format=%s').trim(), 'office', 'nothing committed for them');
  const convo = convoDir(b.cfg.claudeHome!, copy.repoPath!);
  assert.match(fs.readFileSync(path.join(convo, `${chat}.jsonl`), 'utf8'), new RegExp(`Build the office in ${fs.realpathSync(copy.repoPath!).replace(/[/\\]/g, '.')}`));
  assert.equal(fs.readFileSync(path.join(convo, 'memory', 'MEMORY.md'), 'utf8'), '- the owner writes Serbian\n');

  await h.api('POST', `/employees/${iris.id}/start`, {});
  const s = await waitFor(async () => {
    const x = await h.session(iris.id);
    return x?.status === 'running' && x.hostId === b.hostId ? x : null;
  }, { label: 'the Builder on the new machine' });
  assert.equal(s.claudeSessionId, chat, 'it goes on with that conversation');
  assert.match(startedWith(b.tmux, s.tmuxPane!), new RegExp(`--resume ${chat}`));
  await h.api('POST', `/employees/${iris.id}/stop`, {});
});


test('one whose session was running goes on there by itself, in the same conversation', async () => {
  const folder = path.join(a.root, 'live-one');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'NOTES.md'), 'live\n');
  const eve = await h.employee('Eve', 'backend', { hostId: a.hostId, workingDir: folder });
  await h.api('POST', `/employees/${eve.id}/start`, {});
  const before = await waitFor(async () => {
    const x = await h.session(eve.id);
    return x?.status === 'running' && x.lastEventAt && x.inTurn !== true ? x : null;
  }, { label: 'her session is up' });
  const there = convoDir(a.cfg.claudeHome!, before.cwd);
  fs.mkdirSync(there, { recursive: true });
  fs.writeFileSync(path.join(there, `${before.claudeSessionId}.jsonl`), '{}\n');
  const plan = await h.api('POST', `/employees/${eve.id}/move/plan`, { to: b.hostId });
  assert.equal(plan.stopsSession, true);
  await h.api('POST', `/employees/${eve.id}/move`, { to: b.hostId, parent: b.root });
  await moved(eve);
  const after = await waitFor(async () => {
    const x = await h.session(eve.id);
    return x?.status === 'running' && x.hostId === b.hostId ? x : null;
  }, { label: 'her session goes on on the new machine' });
  assert.equal(after.claudeSessionId, before.claudeSessionId);
  assert.match(startedWith(b.tmux, after.tmuxPane!), new RegExp(`--resume ${before.claudeSessionId}`));
  await h.api('POST', `/employees/${eve.id}/stop`, {});
});

test("onto a member's own computer they get a seat in that member's room, never no desk", async () => {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const port = await new Promise<number>((resolve) => {
    const l = net.createServer();
    l.listen(0, '127.0.0.1', () => {
      const p = (l.address() as net.AddressInfo).port;
      l.close(() => resolve(p));
    });
  });
  await h.api('POST', '/sharing', { open: true, port });
  const door = `https://127.0.0.1:${port}`;
  const invitation = await h.api('POST', '/guests', { name: 'A Colleague', role: 'colleague' });
  const { t } = JSON.parse(Buffer.from(invitation.invite.replace(/^orch-invite-v1\./, ''), 'base64url').toString('utf8'));
  const enrollment = (await (await fetch(`${door}/api/me/host`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: "{}" })).json()) as { token: string };
  const theirs = await h.addHost('colleague-laptop', { claudeHome: path.join(h.tmp, 'c-claude') }, { serverUrl: door, enrollToken: enrollment.token });
  const folder = path.join(a.root, 'roomward');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), '# r\n');
  const fay = await h.employee('Fay', 'backend', { hostId: a.hostId, workingDir: folder });
  assert.ok((await h.state()).employees.find((e) => e.id === fay.id)!.deskId, 'she has an office desk now');
  await h.api('POST', `/employees/${fay.id}/move`, { to: theirs.hostId, parent: theirs.root });
  const now = await moved(fay);
  assert.equal(now.hostId, theirs.hostId);
  const seat = memberSeatOf(now.deskId);
  assert.ok(seat, `a seat of the room, not ${now.deskId}`);
  assert.equal(seat!.n, 1);
  assert.ok(fs.existsSync(path.join(theirs.root, 'roomward', 'README.md')));
});

test('every session the office still holds as running is stopped first, not only one', async () => {
  // (As on a member's computer where earlier sessions of theirs were never seen to end: the office held six as running.)
  const folder = path.join(a.root, 'many-sessions');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), '# m\n');
  const gus = await h.employee('Gus', 'backend', { hostId: a.hostId, workingDir: folder });
  await h.api('POST', `/employees/${gus.id}/start`, {});
  const live = await waitFor(async () => {
    const x = await h.session(gus.id);
    return x?.status === 'running' && x.lastEventAt && x.inTurn !== true ? x : null;
  }, { label: 'his session is up' });
  const core = h.server.engine.core;
  for (const n of [1, 2]) core.put('session', { ...live, id: `stale-${n}-${live.id}`, tmuxSession: `orch-stale-${n}`, tmuxPane: null, startedAt: new Date(Date.parse(live.startedAt) - n * 86_400_000).toISOString() });
  await h.api('POST', `/employees/${gus.id}/move`, { to: b.hostId, parent: b.root });
  const now = await moved(gus);
  assert.equal(now.hostId, b.hostId);
  assert.ok(!core.sessions.find((x) => x.employeeId === gus.id && x.hostId === a.hostId && (x.status === 'running' || x.status === 'starting')), 'none of them is held as running on the old machine');
});

test('a move that fails at the very end leaves everything as it was, and nothing half made on the other machine', async () => {
  const folder = path.join(a.root, 'undone');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), '# u\n');
  const hal = await h.employee('Hal', 'backend', { hostId: a.hostId, workingDir: folder });
  const engine = h.server.engine;
  const before = structuredClone(engine.core.projects.require(engine.core.employees.require(hal.id).projectId!));
  const update = engine.employees.update.bind(engine.employees);
  engine.employees.update = ((id: string, patch: any, actor?: string) => {
    if (id === hal.id && patch.hostId) throw new Error('refused at the end, for the test');
    return update(id, patch, actor);
  }) as typeof engine.employees.update;
  try {
    await h.api('POST', `/employees/${hal.id}/move`, { to: b.hostId, parent: b.root });
    const failed = await waitFor(async () => {
      const x = (await h.state()).employees.find((e) => e.id === hal.id)!;
      return x.moving?.phase === 'failed' ? x : null;
    }, { label: 'the move failed', timeout: 60_000 });
    assert.match(failed.moving!.error!, /refused at the end/);
    assert.equal(failed.hostId, a.hostId, 'he is where he was');
    const project = engine.core.projects.require(failed.projectId!);
    assert.deepEqual([project.hostId, project.repoPath], [before.hostId, before.repoPath], 'his project too');
    assert.ok(!fs.existsSync(path.join(b.root, 'undone')), 'the folder made on the other machine is gone again');
    assert.ok(fs.existsSync(path.join(folder, 'README.md')));
  } finally {
    engine.employees.update = update;
  }
  // And it can be done again, from where he is.
  assert.equal((await h.api('POST', `/employees/${hal.id}/move/plan`, { to: b.hostId })).why, null);
});

test('a project left on the other machine by a move that went half way (before moves were undone) is put back where they work', () => {
  const engine = h.server.engine;
  const core = engine.core;
  const folder = path.join(a.root, 'half-way');
  fs.mkdirSync(folder);
  const ivy = engine.employees.create({ name: 'Ivy', roleKey: 'backend', hostId: a.hostId, workingDir: folder } as any);
  const project = engine.tasks.createProject({ name: 'half-way', repoPath: folder, hostId: a.hostId, workspace: 'in_place', ownerEmployeeId: ivy.id } as any, 'owner');
  return Promise.resolve(project).then((p) => {
    engine.employees.update(ivy.id, { projectId: p.id } as any, 'owner');
    // As the old code left it: the project's records moved, the employee did not, and the move is marked failed.
    core.put('project', { ...core.projects.require(p.id), hostId: b.hostId, repoPath: path.join(b.root, 'half-way') });
    core.put('employee', { ...core.employees.require(ivy.id), moving: { id: 'old', fromHostId: a.hostId, toHostId: b.hostId, phase: 'failed', sent: 0, total: 0, startedAt: new Date().toISOString(), by: 'owner', error: 'stop the running session before moving this employee to another machine' } });
    assert.equal(engine.moves.heal(), 1);
    const healed = core.projects.require(p.id);
    assert.deepEqual([healed.hostId, healed.repoPath], [a.hostId, folder]);
    assert.equal(engine.moves.heal(), 0, 'once');
  });
});

test('on a project others work in that is not a repository, working in a folder of their own: their folder goes, the project stays', async () => {
  // (2026-12-11: such a move tried to make a git bundle of the shared folder — "Need a repository to create a bundle".)
  const shared = path.join(a.root, 'everything');
  fs.mkdirSync(path.join(shared, 'misc'), { recursive: true });
  fs.writeFileSync(path.join(shared, 'misc', 'notes.md'), 'shared\n');
  const everything = await h.project('Everything', shared, { hostId: a.hostId });
  const own = path.join(a.root, 'pia-folder');
  fs.mkdirSync(own);
  fs.writeFileSync(path.join(own, 'CLAUDE.md'), 'Pia works here.\n');
  await h.employee('Rex', 'backend', { hostId: a.hostId, projectId: everything.id });
  const pia = await h.employee('Pia', 'frontend', { hostId: a.hostId, projectId: everything.id, workingDir: own });
  const plan = await h.api('POST', `/employees/${pia.id}/move/plan`, { to: b.hostId });
  assert.equal(plan.why, null, plan.why);
  assert.equal(plan.kind, 'own');
  assert.equal(plan.folder, own);
  await h.api('POST', `/employees/${pia.id}/move`, { to: b.hostId, parent: b.root });
  const now = await moved(pia);
  assert.equal(now.hostId, b.hostId);
  const dest = fs.realpathSync(path.join(b.root, 'pia-folder'));
  assert.equal(now.workingDir, dest);
  assert.equal(fs.readFileSync(path.join(dest, 'CLAUDE.md'), 'utf8'), 'Pia works here.\n');
  assert.equal(now.projectId, null, 'the project stayed on the other machine: she is not on it there');
  const stayed = (await h.state()).projects.find((p) => p.id === everything.id)!;
  assert.equal(stayed.hostId, a.hostId);
  assert.equal(stayed.repoPath, shared);
});

test('while it goes, the profile is told what is being done: the step, the file at hand, how far', async () => {
  const folder = path.join(a.root, 'atlas');
  for (let i = 0; i < 300; i++) {
    fs.mkdirSync(path.join(folder, `tile-${String(i).padStart(3, '0')}`), { recursive: true });
    fs.writeFileSync(path.join(folder, `tile-${String(i).padStart(3, '0')}`, 'map.bin'), Buffer.alloc(60_000, i));
  }
  const mo = await h.employee('Mo', 'backend', { hostId: a.hostId, workingDir: folder });
  const seen: Array<{ phase: string; kind: string; step: string; file: string | null; done: number; of: number }> = [];
  const watch = setInterval(() => {
    const m = h.server.engine.core.employees.get(mo.id)?.moving;
    if (m?.stage) seen.push({ phase: m.phase, kind: m.stage.kind, step: m.stage.step, file: m.stage.file ?? null, done: m.stage.done, of: m.stage.of });
  }, 5);
  try {
    await h.api('POST', `/employees/${mo.id}/move`, { to: b.hostId, parent: b.root });
    await moved(mo);
  } finally {
    clearInterval(watch);
  }
  const kinds = [...new Set(seen.map((x) => `${x.phase}:${x.kind}`))];
  // (Stopping them and carrying 18 MB over loopback take a few milliseconds: not always caught here.)
  assert.ok(seen.every((x) => x.phase !== 'sending' || x.kind === 'carry'), kinds.join(' '));
  assert.ok(seen.some((x) => x.phase === 'packing' && ['list', 'pack', 'check'].includes(x.kind)), `the machine packing said what it does: ${kinds.join(' ')}`);
  assert.ok(seen.some((x) => x.phase === 'unpacking' && ['check', 'unpack'].includes(x.kind)), `the machine unpacking said what it does: ${kinds.join(' ')}`);
  const pack = seen.filter((x) => x.kind === 'pack');
  if (pack.length) assert.ok(pack.every((x) => x.of === 300 * 60_000), 'packing counts the bytes of all there is');
});

test('it is refused while they work on a task, while a machine is away, and for whom it cannot be done', async () => {
  const folder = path.join(a.root, 'busy');
  fs.mkdirSync(folder);
  const di = await h.employee('Di', 'backend', { hostId: a.hostId, workingDir: folder });
  const project = (await h.state()).employees.find((e) => e.id === di.id)!.projectId!;
  const t = await h.task({ projectId: project, title: 'Busy', assigneeId: di.id });
  h.server.engine.core.tasks.require(t.id).status = 'IN_PROGRESS';
  assert.match((await h.api('POST', `/employees/${di.id}/move/plan`, { to: b.hostId })).why, /working on/);
  await assert.rejects(h.api('POST', `/employees/${di.id}/move`, { to: b.hostId, parent: b.root }), /working on/);
  h.server.engine.core.tasks.require(t.id).status = 'READY';
  assert.match((await h.api('POST', `/employees/${di.id}/move/plan`, { to: di.hostId })).why, /already/);
  await b.stop();
  assert.match((await h.api('POST', `/employees/${di.id}/move/plan`, { to: b.hostId })).why, /not connected/);
});
