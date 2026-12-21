/**
 * A task of a project whose folder is on another machine, given to an employee on this one (T-1780): the employee is
 * not moved to that project — they stay on their own, on their own machine — and the task runs in their own folder.
 * (Seen on the server office on 2026-12-21: each try of the scheduler set the employee's project to the other
 * machine's, and what needed their own project's folder — Put live — then found none.)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createHarness, waitFor, type Harness } from './harness.ts';

let h: Harness;
let other: Awaited<ReturnType<Harness['addHost']>>;
const ids: Record<string, string> = {};

function repoIn(root: string, name: string): string {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`);
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

before(async () => {
  h = await createHarness();
  other = await h.addHost('elsewhere');
  const here = h.makeRepo('here-project');
  const there = repoIn(other.root, 'there-project');
  ids.Alex = (await h.api('POST', '/employees', { name: 'Alex', roleKey: 'backend', hostId: h.hostId, workingDir: here, autonomy: 'auto' })).id;
  ids.Vera = (await h.api('POST', '/employees', { name: 'Vera', roleKey: 'backend', hostId: other.hostId, workingDir: there, autonomy: 'auto' })).id;
  // One who works in their project's folder, with no folder of their own (as the Builder on the server, 2026-12-21).
  ids.Bo = (await h.employee('Bo', 'backend', { projectId: (await h.project('Here', h.makeRepo('bo-project'))).id, autonomy: 'auto' })).id;
});
after(async () => {
  await h?.cleanup();
});

test("given a task of a project on another machine, an employee stays on their own project and does it in their own folder", async () => {
  const state = await h.state();
  const alex = state.employees.find((e) => e.id === ids.Alex)!;
  const theirs = state.employees.find((e) => e.id === ids.Vera)!.projectId!;
  const own = alex.projectId!;
  assert.notEqual(own, theirs);
  assert.notEqual(state.projects.find((p) => p.id === theirs)!.hostId, h.hostId, 'that project is on the other machine');
  const t = await h.task({ projectId: theirs, title: 'A question from over there', kind: 'research', assigneeId: ids.Alex, description: '@@fake: complete answered@@' });
  await waitFor(async () => ['DONE', 'REVIEW', 'BLOCKED'].includes((await h.getTask(t.id)).status), { label: 'the task done', timeout: 30000 });
  const after = (await h.state()).employees.find((e) => e.id === ids.Alex)!;
  assert.equal(after.projectId, own, 'not moved to the other machine\'s project');
  assert.equal(after.hostId, h.hostId);
  assert.notEqual((await h.getTask(t.id)).status, 'BLOCKED', (await h.getTask(t.id)).blockedReason ?? '');
  const s = await h.session(ids.Alex!);
  assert.equal(s?.hostId, h.hostId);
  assert.equal(path.resolve(s!.cwd!), path.resolve(alex.workingDir!), 'in their own folder');
});

test('with no folder of their own on their machine, the task is blocked with the reason: not moved, no session, not worked in another repository', async () => {
  const state = await h.state();
  const bo = state.employees.find((e) => e.id === ids.Bo)!;
  assert.equal(bo.workingDir ?? null, null);
  const theirs = state.employees.find((e) => e.id === ids.Vera)!.projectId!;
  const t = await h.task({ projectId: theirs, title: 'Code over there', kind: 'feature', assigneeId: ids.Bo, description: '@@fake: write x.txt x; commit x; complete x@@' });
  await waitFor(async () => (await h.getTask(t.id)).status === 'BLOCKED', { label: 'blocked', timeout: 20000 });
  const blocked = await h.getTask(t.id);
  assert.match(blocked.blockedReason ?? '', /is on elsewhere, and Bo works on test-host with no folder of their own there: give it to someone on that machine, or give Bo a folder \(a clone\) of their own/);
  const after = (await h.state()).employees.find((e) => e.id === ids.Bo)!;
  assert.equal(after.projectId, bo.projectId, 'not moved');
  assert.equal(await h.session(ids.Bo!), undefined, 'no session started');
});
