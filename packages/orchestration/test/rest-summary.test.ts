import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, emptyBox, withoutDim, type AgentLink } from '../src/index.ts';

/** A summary at rest (docs/EFFICIENCY.md): a long conversation is summarised before the provider's cache of it runs out. */
const MIN = 60_000;
const rule = '─'.repeat(40);
const box = (text = '') => ['● Done.', '', rule, `❯ ${text}`, rule, '  ? for shortcuts'].join('\n');

function office() {
  const pasted: string[] = [];
  const seen: { screen: string; colours?: boolean } = { screen: box() };
  const link: AgentLink = {
    rpc: async (_h, rpc) => {
      if (rpc.method === 'session.paste') pasted.push(String((rpc.params as { text: string }).text));
      if (rpc.method === 'term.history') {
        // An agent of today gives the colours only when asked; one from before gives none (`colours: false`).
        const asked = (rpc.params as { colours?: boolean }).colours === true && seen.colours !== false;
        return { text: asked ? seen.screen : seen.screen.replace(/\x1b\[[0-9;]*m/g, ''), ...(asked ? { colours: true } : {}) } as never;
      }
      return { ok: true, via: 'terminal' } as never;
    },
    isOnline: () => true,
    respondHook: () => true,
    disconnect: () => undefined,
  };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1', timings: { deliverySettleMs: 0 } }, { send: () => undefined });
  const t = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  eng.core.put('host', { id: 'h1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: iso(t), lastSeenAt: null, revokedAt: null, local: true } as Host);
  const e = eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: 'h1', workingDir: '/work/kira' });
  const s = eng.core.put('session', {
    id: 's1', employeeId: e.id, hostId: 'h1', origin: 'managed', mode: 'interactive_cli', status: 'running', activity: 'idle', inTurn: false, control: 'AGENT_CONTROLLED', tmuxSession: 'orch-kira', cwd: '/work/kira',
    capabilities: { hooks: true }, startedAt: iso(t - 300 * MIN), activitySince: iso(t), lastEventAt: iso(t),
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 3, measuredAt: iso(t), context: { tokens: 150_000, at: iso(t), cachedUntil: iso(t + 60 * MIN) } },
  } as unknown as AgentSession);
  return { eng, e, s, t, iso, pasted, seen };
}

test('a long conversation at rest is summarised once, after 50 minutes and before the hour is over', async () => {
  const { eng, s, t, pasted } = office();
  assert.equal(await eng.restSummary.tick(t + 40 * MIN), 0, 'not yet');
  assert.equal(await eng.restSummary.tick(t + 51 * MIN), 1);
  assert.deepEqual(pasted, ['/compact']);
  eng.restSummary.over(s, true);
  assert.equal(await eng.restSummary.tick(t + 52 * MIN), 0, 'not twice after the same step');
  assert.deepEqual(pasted, ['/compact']);
});

test('after the summary the cache of the long conversation is of no use: no break is asked of them for it', async () => {
  const { eng, e, s, t } = office();
  await eng.restSummary.tick(t + 51 * MIN);
  assert.equal(eng.mind.tooDear(e, t + 52 * MIN), false, 'still cached');
  eng.restSummary.over(s, true);
  assert.equal(eng.mind.tooDear(e, t + 52 * MIN), true);
});

test('a summary made is remembered with the session: not made again after the office restarted, nor after one Claude Code made itself', async () => {
  for (const own of [false, true]) {
    const { eng, s, t, pasted } = office();
    if (!own) await eng.restSummary.tick(t + 51 * MIN);
    eng.hooks.onHook('h1', { id: 'h-1', ts: new Date().toISOString(), hostSeq: 1, sessionId: s.id, tmuxPane: null, payload: { hook_event_name: 'SessionStart', source: 'compact', session_id: 'c1', cwd: '/work/kira' } } as never);
    const kept = eng.core.sessions.get(s.id)!;
    assert.equal(kept.usage!.context!.cachedUntil, kept.usage!.context!.at);
    // (What a restart leaves: the stored session, and nothing the office held in memory.)
    const { RestSummary } = await import('../src/rest-summary.ts');
    pasted.length = 0;
    assert.equal(await new RestSummary(eng).tick(t + 53 * MIN), 0);
    assert.deepEqual(pasted, []);
  }
});

test('nothing is typed when the cache is gone, the conversation short, a turn on, the owner against it, or something stands in the box', async () => {
  const cases: Array<[string, (o: ReturnType<typeof office>) => void, number?]> = [
    ['the cache has run out', () => undefined, 58],
    ['a short conversation', (o) => (o.s.usage!.context!.tokens = 60_000)],
    ['not long enough to be worth it', (o) => (o.s.usage!.context!.tokens = 115_000)],
    ['just summarised', (o) => (o.s.usage!.context = null)],
    ['a five-minute cache', (o) => (o.s.usage!.context!.cachedUntil = o.iso(o.t + 5 * MIN))],
    ['a turn is on', (o) => (o.s.inTurn = true)],
    ['they need an approval', (o) => (o.s.activity = 'needs_approval')],
    ['switched off', (o) => void o.eng.core.updateSettings({ compactAtRest: false })],
    ['somebody at the terminal', (o) => (o.s.control = 'HUMAN_CONTROLLED')],
    ['words in the box', (o) => (o.seen.screen = box('half a sentence'))],
    ['a dialog', (o) => (o.seen.screen = ['Trust this folder?', '❯ 1. Yes', '  2. No', 'Enter to confirm'].join('\n'))],
  ];
  for (const [what, change, at = 51] of cases) {
    const o = office();
    change(o);
    o.eng.core.put('session', o.s);
    assert.equal(await o.eng.restSummary.tick(o.t + at * MIN), 0, what);
    assert.deepEqual(o.pasted, [], what);
  }
});

test('what comes while it is summarised waits for the end of it, or until it is given up', async () => {
  const { eng, e, s, t, pasted } = office();
  await eng.restSummary.tick(t + 51 * MIN);
  // (The tick was told a later time: the office asks with its own clock.)
  assert.equal(eng.restSummary.busy('s1', t + 52 * MIN), true);
  eng.comms.sendMessage({ from: { kind: 'owner', id: null, name: 'Boss' }, toEmployeeId: e.id, body: 'Are you there?' });
  await eng.comms.pump(e.id);
  assert.deepEqual(pasted, ['/compact']);
  eng.restSummary.over(s, true);
  await eng.comms.pump(e.id);
  assert.match(pasted.at(-1)!, /Are you there\?/);

  const o = office();
  await o.eng.restSummary.tick(o.t + 51 * MIN);
  await o.eng.restSummary.tick(o.t + 56 * MIN);
  assert.equal(o.eng.restSummary.busy('s1', o.t + 56 * MIN), false, 'given up');
});

test('a session put to sleep sooner is summarised before that', async () => {
  const { eng, t, pasted } = office();
  eng.core.updateSettings({ sleepAfterMinutes: 30 });
  await eng.restSummary.tick(t + 24 * MIN);
  assert.deepEqual(pasted, []);
  await eng.restSummary.tick(t + 26 * MIN);
  assert.deepEqual(pasted, ['/compact']);
});

test("Claude Code's own dim proposal in the box is nothing typed", () => {
  assert.equal(emptyBox([rule, '❯ \x1b[2mTry "fix the tests"\x1b[22m', rule]), true);
  assert.equal(emptyBox([rule, '\x1b[2m❯ \x1b[0m', rule]), true);
  assert.equal(emptyBox([rule, '❯ fix the tests', rule]), false);
  // The line above the box carries the session's name.
  assert.equal(emptyBox(['● Done.', `${rule} Kira ─`, '\x1b[39m❯\u00a0', rule, '  \x1b[2mOrchestrator · Kira\x1b[0m']), true);
});

test('a proposal of its own in the box does not keep a conversation from being summarised', async () => {
  const proposal = box('\x1b[7mm\x1b[0;2make the pictures too\x1b[0m');
  const { eng, t, pasted, seen } = office();
  seen.screen = proposal;
  assert.equal(await eng.restSummary.tick(t + 51 * MIN), 1);
  assert.deepEqual(pasted, ['/compact']);

  // An agent from before: plain text. Only the last picture of the screen can tell, and only for the same words.
  const at = (screen: string | null, now = proposal) => {
    const o = office();
    o.seen.screen = now;
    o.seen.colours = false;
    if (screen) o.eng.core.gateway.screens.set('s1', { cols: 80, rows: 24, lines: screen.split('\n'), cursor: { x: 2, y: 3, visible: true }, ts: o.iso(o.t), hash: 'a' } as never);
    return o.eng.restSummary.tick(o.t + 51 * MIN);
  };
  assert.equal(await at(null), 0, 'no picture: left alone');
  assert.equal(await at(proposal), 1);
  assert.equal(await at(proposal, box('make the pictures blue')), 0, 'other words stand there now');
  assert.equal(await at(box('make the pictures too')), 0, 'typed');
});

test('what is dim is taken out, and nothing else', () => {
  const read = (...l: string[]) => withoutDim(l).map((x) => x.trimEnd());
  assert.deepEqual(read('❯ \x1b[2mtry this'), ['❯']);
  assert.deepEqual(read('❯ \x1b[38;5;2mgreen\x1b[39m words'), ['❯ green words'], 'a colour by number is not "dim"');
  assert.deepEqual(read('❯ \x1b[38;2;2;2;2mdark\x1b[0m'), ['❯ dark']);
  assert.deepEqual(read('❯ typed\x1b[7m \x1b[27m'), ['❯ typed']);
  assert.deepEqual(read('❯ \x1b[7mx\x1b[27m'), ['❯ x'], 'one typed letter under the cursor');
  assert.deepEqual(read('\x1b[2m dim', 'still dim', '\x1b[22mplain'), ['', '', 'plain'], 'followed over the lines');
  assert.deepEqual(read('❯ \x1b[2ma > b'), ['❯']);
  assert.deepEqual(read('❯ half \x1b[2ma sentence\x1b[0m'), ['❯ half']);
});
