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
