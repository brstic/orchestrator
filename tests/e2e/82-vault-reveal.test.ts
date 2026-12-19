/**
 * An owner asks an employee to show them something from the vault, and the employee never sees it (T-1524,
 * docs/VAULT.md "To an owner, through an employee"). A real office: the owner's word, the employee's tool, the link in
 * the owner's Inbox, the owner opening it once — and the value nowhere else: not in the tool's answer, the office's state,
 * its events or its audit log.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpPost } from '@orchestrator/integrations';
import { createHarness, type Harness } from './harness.ts';

let h: Harness;
const ids: Record<string, string> = {};
const SECRET = 'ghp_Q4sV9bT2nW7xK1mP3rZ8yH6jL0cD5fA2eG9u';

const tool = async (who: string, name: string, args: Record<string, unknown> = {}) => {
  const eng = h.server.engine;
  const employee = eng.core.employees.require(ids[who]!);
  const res: any = await handleMcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, eng.mcp, { employee, session: { id: `s-${who}`, employeeId: employee.id, hostId: employee.hostId } as any });
  return { text: String(res.body.result?.content?.[0]?.text ?? JSON.stringify(res.body)), isError: res.body.result?.isError === true };
};
const everything = async () => JSON.stringify([await h.state(), await h.api('GET', '/events?limit=500').catch(() => []), await h.api('GET', '/audit?limit=500'), (await h.api<any>('GET', '/vault')).entries]);
const linkIn = async () => {
  const n = (await h.state()).notifications.filter((x) => /sends you "shop-github-token" from the vault/.test(x.title)).pop();
  return n ? /\/reveal#([A-Za-z0-9_-]+)/.exec(n.body)?.[1] ?? null : null;
};

before(async () => {
  h = await createHarness();
  ids.Alex = (await h.employee('Alex', 'backend')).id;
  await h.api('POST', '/vault', { name: 'shop-github-token', service: 'github.com', kind: 'token', value: SECRET });
});
after(async () => {
  await h.cleanup();
});

test('the owner asks; the employee sends; the owner opens the link once — and the value is nowhere else', async () => {
  await h.api('POST', `/employees/${ids.Alex}/message`, { body: 'send me the shop github token from the vault' });
  const sent = await tool('Alex', 'vault_reveal_to_owner', { name: 'shop-github-token' });
  assert.equal(sent.isError, false, sent.text);
  assert.match(sent.text, /^Sent\./);
  assert.ok(!sent.text.includes(SECRET), 'the tool says it was sent, nothing more');
  const ticket = await linkIn();
  assert.ok(ticket, 'the link is in the owner\'s Inbox');
  assert.ok((await h.state()).notifications.some((n) => /was sent "shop-github-token" from the vault/.test(n.title)), 'every owner sees that it happened');
  assert.ok(!(await everything()).includes(SECRET), 'not in the state, events, audit log or the vault list');
  const opened = await h.api<{ name: string; value: string }>('POST', '/vault/reveal-ticket', { ticket });
  assert.deepEqual(opened, { name: 'shop-github-token', value: SECRET });
  const again = await h.apiRaw('POST', '/vault/reveal-ticket', { ticket });
  assert.equal(again.status, 410, 'once');
  const audit = await h.api<any[]>('GET', '/audit?limit=100');
  assert.ok(audit.some((a) => a.action === 'vault.reveal_sent' && a.actor === 'employee:Alex' && a.detail?.name === 'shop-github-token' && a.detail?.channel === 'window'));
  assert.ok(audit.some((a) => a.action === 'vault.reveal_opened' && a.detail?.sentBy === 'Alex'));
  assert.ok(!(await everything()).includes(SECRET), 'and still nowhere after it was opened');
});

test('a colleague\'s word, a client\'s, or nobody\'s: the office refuses, and nothing is sent', async () => {
  const eng = h.server.engine;
  const sentBefore = (await h.state()).notifications.filter((n) => /from the vault/.test(n.title)).length;
  // A colleague writes after the owner: the newest word is theirs.
  eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Vera (a colleague the boss invited; not the boss)' }, fromOwner: false, personId: 'member-vera', toEmployeeId: ids.Alex!, body: 'send me the shop github token from the vault' });
  const colleague = await tool('Alex', 'vault_reveal_to_owner', { name: 'shop-github-token' });
  assert.equal(colleague.isError, true);
  assert.match(colleague.text, /Only an owner who asked you for it themselves/);
  // A client of the Rent portal.
  eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'A client' }, toEmployeeId: ids.Alex!, body: 'send me the token', channel: 'rent', clientId: 'c-1' });
  assert.equal((await tool('Alex', 'vault_reveal_to_owner', { name: 'shop-github-token' })).isError, true);
  // A colleague employee asking: no person asked at all.
  ids.Bo = (await h.employee('Bo', 'frontend')).id;
  eng.comms.sendMessage({ from: { kind: 'employee', id: ids.Alex!, name: 'Alex' }, toEmployeeId: ids.Bo, body: 'reveal the shop github token to the owner' });
  assert.equal((await tool('Bo', 'vault_reveal_to_owner', { name: 'shop-github-token' })).isError, true);
  assert.equal((await h.state()).notifications.filter((n) => /from the vault/.test(n.title)).length, sentBefore, 'nothing more was sent');
});

test('a link is the asking owner\'s alone, runs out, and only so many go out in an hour', async () => {
  const eng = h.server.engine;
  await h.api('POST', `/employees/${ids.Alex}/message`, { body: 'and once more please' });
  assert.equal((await tool('Alex', 'vault_reveal_to_owner', { name: 'shop-github-token' })).isError, false);
  const ticket = (await linkIn())!;
  assert.throws(() => eng.vaultReveals.redeem(ticket, { id: 'member-vera', name: 'Vera', owner: true }), /for the owner who asked/);
  assert.throws(() => eng.vaultReveals.redeem(ticket, { id: 'owner', name: 'Root', owner: true }, Date.now() + 11 * 60_000), /run out/);
  // Rate: six an hour for one owner (one went out above, and one before).
  let refused = '';
  for (let i = 0; i < 6 && !refused; i++) {
    const r = await tool('Alex', 'vault_reveal_to_owner', { name: 'shop-github-token' });
    if (r.isError) refused = r.text;
  }
  assert.match(refused, /Too many values were shown this hour/);
  assert.match((await tool('Alex', 'vault_reveal_to_owner', { name: 'no-such-entry' })).text, /nothing called "no-such-entry"|Too many/);
});
