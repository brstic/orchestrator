/**
 * Agents read the office's Claude accounts (get_usage), and a Project Manager the boss lets act as them answers the
 * door (list_access_requests / decide_access_request) — T-1496. The tools are called as a session calls them, with a
 * real office and its real door underneath.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { handleMcpPost } from '@orchestrator/integrations';
import { createHarness, type Harness } from './harness.ts';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
process.removeAllListeners('warning');

let h: Harness;
let doorUrl = '';
const ids: Record<string, string> = {};

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
const knock = async (name: string, via: 'browser' | 'app') => {
  const r = await fetch(`${doorUrl}/knock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, via }) });
  return (await r.json()) as { id: string; secret: string; code: string };
};
const tool = async (who: string, name: string, args: Record<string, unknown> = {}) => {
  const eng = h.server.engine;
  const employee = eng.core.employees.require(ids[who]!);
  const session = { id: `s-${who}`, employeeId: employee.id, hostId: employee.hostId } as any;
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session });
  return { text: String(res.body.result?.content?.[0]?.text ?? JSON.stringify(res.body)), isError: res.body.result?.isError === true };
};
const listed = async (who: string) => {
  const eng = h.server.engine;
  const employee = eng.core.employees.require(ids[who]!);
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, eng.mcp, { employee, session: { id: `s-${who}`, employeeId: employee.id, hostId: employee.hostId } as any });
  return (res.body.result.tools as Array<{ name: string }>).map((t) => t.name);
};

before(async () => {
  h = await createHarness();
  const port = await freePort();
  await h.api('POST', '/sharing', { open: true, port });
  doorUrl = `https://127.0.0.1:${port}`;
  ids.Pia = (await h.employee('Pia', 'pm')).id;
  ids.Dev = (await h.employee('Dev', 'backend')).id;
});
after(async () => {
  await h.cleanup();
});

test('every employee reads each account: its 5-hour and 7-day figures, when they reset, and who is on it — nothing secret', async () => {
  const eng = h.server.engine;
  eng.core.put('session', { id: 's-Dev', employeeId: ids.Dev, hostId: h.hostId, status: 'running', mode: 'interactive_cli', activity: 'idle', activitySince: new Date().toISOString() } as any);
  const resets = new Date(Date.now() + 3 * 3600_000).toISOString();
  eng.sessions.onLimits(h.hostId, { sessionId: 's-Dev', configDir: null, email: 'dev@example.test', organization: 'Example Org', fiveHour: { usedPercent: 42.4, resetsAt: resets }, sevenDay: { usedPercent: 17, resetsAt: null } });
  assert.ok((await listed('Dev')).includes('get_usage'), 'offered to an ordinary employee');
  const r = await tool('Dev', 'get_usage');
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /dev@example\.test \(Example Org\)/);
  assert.match(r.text, new RegExp(`5 hours: 42% \\(resets ${resets.slice(0, 16).replace('T', ' ')} UTC\\)`));
  assert.match(r.text, /7 days: 17%/);
  assert.match(r.text, /on it: .*Dev/);
  assert.doesNotMatch(r.text, /token|secret|sk-ant|Bearer/i);
});

test('a Project Manager lists who is at the door and lets them in, in the boss\'s place — on the record, the owners told; never as an owner', async () => {
  assert.ok((await listed('Pia')).includes('decide_access_request'));
  assert.equal((await tool('Pia', 'list_access_requests')).text, 'Nobody is at the door.');
  const ana = await knock('Ana', 'app');
  const list = await tool('Pia', 'list_access_requests');
  assert.match(list.text, new RegExp(`${ana.id} · Ana · the app · code ${ana.code}`));
  const owner = await tool('Pia', 'decide_access_request', { request_id: ana.id, decision: 'allow', role: 'owner' });
  assert.equal(owner.isError, true);
  assert.match(owner.text, /Only the boss makes somebody an owner|must be one of: visitor, colleague/);
  // (The tool's own schema stops it; the office refuses it as well, whatever reaches it.)
  assert.throws(() => h.server.engine.access.decide(h.server.engine.core.employees.require(ids.Pia!), ana.id, 'allow', 'owner'), /Only the boss makes somebody an owner/);
  const ok = await tool('Pia', 'decide_access_request', { request_id: ana.id, decision: 'allow', role: 'colleague' });
  assert.equal(ok.isError, false, ok.text);
  assert.match(ok.text, /Ana is let in as a colleague/);
  const members = (await h.api<any>('GET', '/sharing')).guests as any[];
  assert.equal(members.find((g) => g.name === 'Ana')?.role, 'colleague');
  const state = await h.state();
  const audit = await h.api<any[]>('GET', '/audit?limit=50');
  assert.ok(audit.some((x) => x.action === 'knock.admitted' && x.actor === 'employee:Pia' && x.detail?.as === 'colleague'), 'on the record as decided by the manager');
  assert.ok(state.notifications.some((n) => n.title === 'Pia let Ana in as a colleague'), 'the owners are told');
  // A browser can only ever look around; and a refusal is on the record too.
  const bo = await knock('Bo', 'browser');
  assert.match((await tool('Pia', 'decide_access_request', { request_id: bo.id, decision: 'allow', role: 'colleague' })).text, /Bo is let in as a visitor/);
  const cy = await knock('Cy', 'app');
  assert.match((await tool('Pia', 'decide_access_request', { request_id: cy.id, decision: 'deny' })).text, /Cy was not let in/);
  assert.ok((await h.state()).notifications.some((n) => n.title === 'Pia did not let Cy in'));
});

test('an ordinary employee is neither offered the door nor let answer it', async () => {
  const names = await listed('Dev');
  assert.ok(!names.includes('list_access_requests') && !names.includes('decide_access_request'));
  const k = await knock('Eve', 'app');
  const r = await tool('Dev', 'decide_access_request', { request_id: k.id, decision: 'allow', role: 'colleague' });
  assert.equal(r.isError, true);
  assert.match((await tool('Dev', 'list_access_requests')).text, /Only a Project Manager/);
  assert.ok(!((await h.api<any>('GET', '/sharing')).guests as any[]).some((g) => g.name === 'Eve'), 'still at the door');
});
