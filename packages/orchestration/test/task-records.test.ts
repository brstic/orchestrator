/** What the long memory says of a ticket that was cancelled, and of one that was done again (docs/MEMORY.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Task } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

async function office(t: { after: (f: () => void) => void }) {
  const link: AgentLink = { rpc: () => Promise.reject(new Error('no')), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-records-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'records', 'tasks'), { recursive: true });
  let filings = 0;
  Object.assign(eng.memory as any, { ready: true, dir, byMeaning: async () => [], scheduleMine: () => void filings++ });
  const p = await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } });
  const task = eng.tasks.createTask({ projectId: p.id, title: 'Footer editor for every page', description: 'Let people edit the footer.', released: false }, 'owner');
  const save = (more: Partial<Task>) => eng.core.put('task', { ...eng.core.tasks.require(task.id), ...more } as Task);
  const text = async () => {
    const hits = await eng.memory.recall('footer editor for every page');
    assert.equal(hits.length, 1, 'one record, not the old one beside the new');
    return hits[0]!.text;
  };
  const file = () => fs.readFileSync(path.join(dir, 'records', 'tasks', `task-${task.id}.md`), 'utf8');
  return { eng, task, save, text, file, filings: () => filings };
}

test('a cancelled ticket is not remembered as done', async (t) => {
  const o = await office(t);
  o.eng.tasks.cancel(o.task.id, 'The board is cleared; opened again later.', 'owner', 'the boss');
  assert.match(await o.text(), /CANCELLED by the boss, not finished/);
  assert.match(o.file(), /The board is cleared/);
  assert.doesNotMatch(o.file(), /done by|without trouble/);
});

test('a ticket opened again and done has the later record, and is written only when it changed', async (t) => {
  const o = await office(t);
  o.eng.tasks.cancel(o.task.id, 'Not now.', 'owner', 'the boss');
  const evidence = { ...o.eng.core.tasks.require(o.task.id).evidence, summary: 'The footer can be edited on a phone too.' };
  o.save({ status: 'IN_PROGRESS', cancelled: null, completedAt: null });
  o.save({ status: 'DONE', evidence, completedAt: '2026-12-25T10:00:00.000Z' });
  assert.match(await o.text(), /done by someone on 2026-12-25/);
  assert.match(o.file(), /on a phone too/);
  const before = o.filings();
  o.save({ updatedAt: '2026-12-25T11:00:00.000Z' });
  assert.equal(o.filings(), before);
});

test('a record from before this was right is put right at the next start, and one that is right is left alone', async (t) => {
  const o = await office(t);
  o.eng.tasks.cancel(o.task.id, 'Not now.', 'owner', 'the boss');
  const m = o.eng.memory as any;
  const right = o.file();
  const name = path.join(m.dir, 'records', 'tasks', `task-${o.task.id}.md`);
  fs.writeFileSync(name, '# Footer editor for every page — done by Ana\n');
  m.written = {};
  m.catchUp();
  assert.equal(o.file(), right);
  const before = o.filings();
  m.written = {};
  m.catchUp();
  assert.equal(o.filings(), before);
});

test('review tasks, of which nothing is filed, do not take the place of older tickets at the start', async (t) => {
  const o = await office(t);
  const m = o.eng.memory as any;
  o.save({ status: 'DONE', completedAt: '2026-12-01T10:00:00.000Z' });
  fs.writeFileSync(path.join(m.dir, 'records', 'tasks', `task-${o.task.id}.md`), '# old\n');
  m.written = {};
  const one = o.eng.core.tasks.require(o.task.id);
  for (let i = 0; i < 1500; i++) o.eng.core.tasks.set(`r-${i}`, { ...one, id: `r-${i}`, key: `T-${5000 + i}`, kind: 'review', createdAt: '2027-01-01T00:00:00.000Z' } as Task);
  m.catchUp();
  assert.match(o.file(), /Footer editor/);
});
