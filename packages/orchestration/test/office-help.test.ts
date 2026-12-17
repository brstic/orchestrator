import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeHelp, docsDir } from '../src/office-help.ts';

// Colleagues asked the Builder how the office works (2026-12-17); the answers were in docs/ all along.
test("the office's manual answers how the office works, from its own docs", () => {
  assert.ok(docsDir().endsWith('docs'));
  const rent = officeHelp('how does an owner rent an employee to a client');
  assert.ok(rent.length, 'something found');
  assert.match(rent[0]!.file, /RENT\.md/);
  assert.match(rent.map((s) => s.text).join('\n'), /Another employee for them/);
  const tg = officeHelp('connect telegram bot phone qr code');
  assert.match(tg[0]!.file, /TELEGRAM\.md/);
  assert.match(tg.map((s) => s.text).join('\n'), /BotFather/);
  // Accents do not matter; plans and the record of decisions are not the manual.
  assert.ok(officeHelp('telegram bót').length);
  assert.ok(!officeHelp('rent client telegram goal').some((s) => /DECISIONS|CHANGELOG|STATUS/.test(s.file)));
  assert.deepEqual(officeHelp('zz'), []);
});

test('office_help is a tool every employee has', async () => {
  const { Store } = await import('@orchestrator/database');
  const { handleMcpPost } = await import('@orchestrator/integrations');
  const { Engine } = await import('../src/index.ts');
  const link = { rpc: async () => ({}) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'h', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true } as never);
  const employee = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'h', workingDir: '/tmp/a' });
  const ctx = { employee, session: { id: 's', employeeId: employee.id, hostId: 'h' } as any };
  const list: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, eng.mcp, ctx);
  assert.ok(list.body.result.tools.some((t: any) => t.name === 'office_help'));
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'office_help', arguments: { question: 'pair a phone with a telegram bot' } } }, eng.mcp, ctx);
  assert.match(String(res.body.result.content[0].text), /BotFather/);
});

test('every employee with the tools is told the manual is there', async () => {
  const { systemPromptFor } = await import('../src/prompts.ts');
  const { Store } = await import('@orchestrator/database');
  const { Engine } = await import('../src/index.ts');
  const link = { rpc: async () => ({}) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'h', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true } as never);
  const e = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'h', workingDir: '/tmp/a' });
  assert.match(systemPromptFor(e, undefined, 'Office', true), /office_help/);
});

test('watch_video: the office takes a video on a task apart and puts the picture of its frames on the employee\'s machine', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { Store } = await import('@orchestrator/database');
  const { handleMcpPost } = await import('@orchestrator/integrations');
  const { Engine } = await import('../src/index.ts');
  const put: string[] = [];
  const link = { rpc: async (_h: string, r: any) => (r.method === 'files.put' ? (put.push(r.params.name), { path: `/agent/files/${r.params.folder}/${r.params.name}` }) : ({} as any)), isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-files-'));
  const eng = new Engine({ store: new Store(':memory:'), agents: link as any, publicUrl: 'http://127.0.0.1:1', filesDir: dir }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'h', status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local: true } as never);
  const employee = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'h', workingDir: '/tmp/a' });
  eng.core.put('project', { id: 'p', name: 'Shop', status: 'active', createdAt: '', updatedAt: '' } as never);
  eng.core.put('task', { id: 't1', key: 'T-1', projectId: 'p', title: 'Reel', status: 'IN_PROGRESS', assigneeId: employee.id, attachments: [], history: [], createdAt: '', updatedAt: '' } as never);
  const at = eng.attachments.begin('t1', { name: 'reel.mp4', size: 3 }, { kind: 'owner', id: null, name: 'the boss' });
  eng.attachments.append('t1', at.id, 0, Buffer.from('abc'));
  const ctx = { employee, session: { id: 's', employeeId: employee.id, hostId: 'h' } as any };
  const call = async (args: object) => String(((await handleMcpPost({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'watch_video', arguments: args } }, eng.mcp, ctx)) as any).body.result.content[0].text);
  const listed = async () => ((await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, eng.mcp, ctx)) as any).body.result.tools.some((t: any) => t.name === 'watch_video');
  assert.equal(await listed(), false, 'not offered where the office cannot look at videos');
  const sheet = path.join(dir, 'sheet.jpg');
  fs.writeFileSync(sheet, 'jpg');
  eng.attachments.looker = async () => ({ duration: 15, width: 1080, height: 1920, sheet, at: [0.8, 2.5, 4.2, 5.8, 7.5, 9.2, 10.8, 12.5, 14.2], audio: { present: true, meanDb: -18.5, maxDb: -1.2 }, transcript: 'Mačke napadaju!' });
  assert.equal(await listed(), true);
  const text = await call({ task: 'T-1' });
  assert.match(text, /reel\.mp4 on T-1: 15 s, 1080×1920/);
  assert.match(text, /\/agent\/files\/T-1\/reel-frames\.jpg/);
  assert.match(text, /0:00\.80, 0:02\.50/);
  assert.match(text, /loudest -1\.2 dB/);
  assert.match(text, /Mačke napadaju!/);
  assert.ok(put.includes('reel-frames.jpg'));
  assert.match(await call({ task: 'T-1', file: 'other.mov' }), /no video called "other\.mov"/);
  fs.rmSync(dir, { recursive: true, force: true });
});
