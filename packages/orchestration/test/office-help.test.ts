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
