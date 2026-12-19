/**
 * Choosing the Claude account employees go to, and the office choosing it well when one runs out (T-1572,
 * docs/ACCOUNTS.md): an owner moves chosen employees onto a chosen account; a used-up account's people go to the
 * accounts with room — spread, never onto one near its own limit, never a pinned one — with one line to the owners;
 * and once the first account has room again the owners are offered to move them back, or the office does.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mayCall } from '../../apps/server/src/access.ts';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length > 40 ? '/tmp' : os.tmpdir(), 'orch-home-')));
process.env.HOME = home;
const { createHarness, waitFor, sleep } = await import('./harness.ts');
type Harness = Awaited<ReturnType<typeof createHarness>>;

const inAnHour = Math.floor(Date.now() / 1000) + 3600;
const limits = (dir: string, five: number, week = 10) => fs.writeFileSync(path.join(dir, 'fake-limits.json'), JSON.stringify({ five_hour: { used_percentage: five, resets_at: inAnHour }, seven_day: { used_percentage: week, resets_at: inAnHour + 86400 } }));
const logIn = (dir: string, email: string, five: number, week = 10) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email, organizationName: 'Org' } }));
  limits(dir, five, week);
};

let h: Harness;
const ids: Record<string, string> = {};
const employee = async (name: string) => (await h.state()).employees.find((e) => e.id === ids[name])!;
const dirOf = async (name: string) => (await employee(name)).claudeConfigDir ?? null;
const run = async (name: string) => {
  // A short turn on whatever account they are on, so that it reports its figures.
  await h.api('POST', `/employees/${ids[name]}/message`, { body: '@@fake: say hi@@' });
  await waitFor(async () => (await h.session(ids[name]!))?.inTurn === false && (await h.session(ids[name]!))?.status === 'running', { label: `${name} between turns`, timeout: 30000 });
};

before(async () => {
  logIn(home, 'first@example.test', 20);
  for (const [n, email, five, week] of [['.claude-2', 'second@example.test', 10, 45], ['.claude-3', 'third@example.test', 20, 40], ['.claude-4', 'near@example.test', 85, 20]] as const) logIn(path.join(home, n), email, five, week);
  h = await createHarness({ timings: { accountFailoverMs: 400 } });
  await h.api('PATCH', '/settings', { accountFailover: false });
  for (const d of ['~/.claude-2', '~/.claude-3', '~/.claude-4']) await h.api('POST', `/hosts/${h.hostId}/accounts`, { dir: d });
  const repo = h.makeRepo('shop');
  const project = (await h.project('Shop', repo)).id;
  for (const name of ['Alex', 'Sarah', 'Noor', 'Pia', 'Ravi', 'Ola']) ids[name] = (await h.employee(name, 'backend', { projectId: project, autonomy: 'auto' })).id;
  await h.api('POST', `/hosts/${h.hostId}/accounts/check`, {});
  // Figures for every account: somebody runs a turn on each.
  for (const [name, dir] of [['Pia', '~/.claude-2'], ['Ravi', '~/.claude-3'], ['Ola', '~/.claude-4']] as const) {
    await h.api('PATCH', `/employees/${ids[name]}`, { claudeConfigDir: dir });
    await run(name);
  }
  await run('Alex');
  // Ola stays on the fourth account whatever happens (pinned), so that its figures are known.
  await h.api('PATCH', `/employees/${ids.Ola}`, { accountPinned: true });
  await waitFor(async () => (await h.api<any[]>('GET', '/usage')).find((r) => r.configDir === '~/.claude-4')?.fiveHour?.usedPercent === 85, { label: 'the fourth account reported', timeout: 20000 });
});
after(async () => {
  await h?.cleanup();
  fs.rmSync(home, { recursive: true, force: true });
});

test('an owner moves the employees they chose onto the account they chose, and it runs there', async () => {
  const before = await h.session(ids.Alex!);
  const r = await h.api<any>('POST', `/hosts/${h.hostId}/accounts/move`, { to: '~/.claude-3', employeeIds: [ids.Alex] });
  assert.deepEqual([r.moved, r.names], [1, ['Alex']]);
  assert.equal(await dirOf('Alex'), '~/.claude-3');
  await waitFor(async () => {
    const s = await h.session(ids.Alex!);
    return s?.status === 'running' && s.startedAt !== before!.startedAt && s.claudeConfigDir === '~/.claude-3' ? s : null;
  }, { label: 'Alex runs on the chosen account', timeout: 30000 });
  const ev = (await h.api<any[]>('GET', `/events?employeeId=${ids.Alex}&limit=200`)).find((e) => e.type === 'account.switched');
  assert.match(ev.summary, /Alex was put on another Claude account \(first@example\.test → third@example\.test\) by the boss/);
  // Back onto the default login, also by choice; and not an account of another machine or none at all.
  await h.api('POST', `/hosts/${h.hostId}/accounts/move`, { to: null, employeeIds: [ids.Alex] });
  assert.equal(await dirOf('Alex'), null);
  assert.equal((await h.apiRaw('POST', `/hosts/${h.hostId}/accounts/move`, { to: '~/.claude-9', employeeIds: [ids.Alex] })).status, 404);
  // Owners only.
  for (const role of ['visitor', 'colleague'] as const) assert.equal(mayCall(h.server.engine, { kind: 'guest', id: 'm1', name: 'M', role }, 'POST', `/hosts/${h.hostId}/accounts/move`, null).ok, false, role);
});

test('a used-up account: its people go to the accounts with room, spread, not onto one near its limit, not a pinned one — one line to the owners', async () => {
  await waitFor(async () => (await employee('Alex')).claudeConfigDir === null && (await h.session(ids.Alex!))?.inTurn === false, { label: 'Alex settled', timeout: 30000 });
  // Alex, Sarah and Noor are on the default account; Sarah is pinned there.
  await h.api('PATCH', `/employees/${ids.Sarah}`, { accountPinned: true });
  assert.equal((await employee('Sarah')).accountPinned, true);
  limits(home, 100);
  await run('Alex');
  await h.api('PATCH', '/settings', { accountFailover: true });
  await waitFor(async () => (await dirOf('Alex')) !== null && (await dirOf('Noor')) !== null, { label: 'Alex and Noor moved', timeout: 20000 });
  const moved = [await dirOf('Alex'), await dirOf('Noor')].sort();
  // The second (10 % / 45 %) and the third (20 % / 40 %), one person on each already: spread over both; never the fourth (85 % of its 5 hours).
  assert.deepEqual(moved, ['~/.claude-2', '~/.claude-3']);
  await sleep(1200);
  assert.equal(await dirOf('Sarah'), null, 'pinned: she waits for the reset');
  const note = (await h.state()).notifications.find((n) => /^first@example\.test ran out: 2 employees moved$/.test(n.title));
  assert.ok(note, 'one line to the owners');
  assert.match(note!.body, /Alex → (second|third)@example\.test, Noor → (second|third)@example\.test/);
  assert.equal((await employee('Alex')).accountHome?.dir ?? null, null, 'where he came from is kept');
  assert.ok((await employee('Alex')).accountHome?.at);
});

test('once the first account has room again the owners are offered to move them back — or, set so, the office does', async () => {
  limits(home, 5, 5);
  await run('Sarah');
  await waitFor(async () => (await h.api<any[]>('GET', '/usage')).find((r) => r.configDir === null)?.exhausted === false, { label: 'the default account reports room again', timeout: 20000 });
  await h.api('PATCH', `/employees/${ids.Sarah}`, { accountPinned: false });
  // (Nobody is moved twice within ten minutes: the test moves the clock of that rule instead of waiting.)
  const reg = h.server.engine.sessions as any;
  for (const n of ['Alex', 'Noor']) reg.movedAt.set(ids[n], Date.now() - 11 * 60_000);
  const offer = await waitFor(async () => (await h.state()).notifications.find((n) => n.title === 'first@example.test has room again'), { label: 'the offer', timeout: 20000 });
  assert.match(offer.body, /Alex, Noor were moved off it when it ran out/);
  assert.notEqual(await dirOf('Alex'), null, 'offered, not moved');
  await h.api('PATCH', '/settings', { accountMoveBack: 'auto' });
  await waitFor(async () => (await dirOf('Alex')) === null && (await dirOf('Noor')) === null, { label: 'moved back', timeout: 20000 });
  assert.equal((await employee('Alex')).accountHome ?? null, null);
  const back = (await h.api<any[]>('GET', `/events?employeeId=${ids.Alex}&limit=300`)).filter((e) => e.type === 'account.switched' && e.data?.why === 'back');
  assert.match(back[0].summary, /Alex went back to first@example\.test from (second|third)@example\.test: it has room again/);
});
