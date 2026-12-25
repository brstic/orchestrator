/** What `recall` gives when a question names tickets by their key (docs/MEMORY.md, "How employees use it"). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

test('a ticket named in a question comes first; of one not finished it is said where it stands', async (t) => {
  const link: AgentLink = { rpc: () => Promise.reject(new Error('no')), isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-recall-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const records: Record<string, string> = { 'a.md': '# T-9001 Release the footer editor (Shop)\n\nDeployed, the log was quiet.' };
  for (let i = 0; i < 6; i++) records[`p${i}.md`] = `# T-910${i} Photos: brand colours of the walls (Shop)\n\nBlue towels in scene ${i}.`;
  fs.mkdirSync(path.join(dir, 'records', 'tasks'), { recursive: true });
  const memory = eng.memory as any;
  Object.assign(memory, { ready: true, dir, byMeaning: async () => [] });
  for (const [name, text] of Object.entries(records)) {
    fs.writeFileSync(path.join(dir, 'records', 'tasks', name), text);
    memory.words.add(`tasks/${name}`, text);
  }
  const hits = await eng.memory.recall('photos brand colours walls blue towels scene after T-9001');
  assert.equal(hits.length, 5);
  assert.match(hits[0]!.text, /^# T-9001 /);

  const p = await eng.tasks.createProject({ name: 'Shop', policy: { autoAssign: false } });
  const open = eng.tasks.createTask({ projectId: p.id, title: 'Prices', description: 'x', released: false }, 'owner');
  const e = eng.employees.create({ name: 'Ana', roleKey: 'backend' });
  const recall = async (query: string) => JSON.stringify(await eng.mcp.handlers.recall!({ query }, { employee: e, session: null as never }));
  assert.match(await recall(`photos brand colours, ${open.key} and T-8888`), new RegExp(`${open.key}: not finished`));
  assert.doesNotMatch(await recall(`photos brand colours, ${open.key} and T-8888`), /T-8888/);
  assert.doesNotMatch(await recall('photos brand colours'), /not finished/);
});
