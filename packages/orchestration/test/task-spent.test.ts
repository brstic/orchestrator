import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Host, SessionUsage, TaskStatus } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/** What a task cost: the usage a session reports, given to the task it was spent on (docs/EFFICIENCY.md). */
const at = (min: number) => new Date(Date.parse('2026-12-21T10:00:00Z') + min * 60_000).toISOString();
const link: AgentLink = { rpc: async () => ({ ok: true }) as never, isOnline: () => true, respondHook: () => true, disconnect: () => undefined };
const host: Host = { id: 'h1', name: 'box', status: 'online', info: null, resources: null, enrolledAt: at(0), lastSeenAt: null, revokedAt: null, local: true };
const usage = (n: number, min: number): SessionUsage => ({ inputTokens: n, outputTokens: n * 2, cacheReadTokens: n * 10, cacheCreationTokens: n * 3, turns: 1, measuredAt: at(min) });

function office(resumed = false) {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', host);
  const shop = eng.core.put('project', { id: 'p1', name: 'Shop', hostId: host.id, repoPath: '/work/shop', status: 'active', policy: { allow: [], deny: [], highRiskPatterns: [] }, extraRepos: [], dependsOn: [], milestones: [], createdAt: at(0) } as never) as { id: string };
  const e = eng.employees.create({ name: 'Kira', roleKey: 'backend', hostId: host.id, workingDir: '/work/kira', projectId: shop.id });
  eng.core.put('session', { id: 's1', employeeId: e.id, hostId: host.id, status: 'running', startedAt: at(0), usage: null, resumed } as never);
  const t = eng.tasks.createTask({ projectId: shop.id, title: 'Cart', description: 'x', released: false }, 'owner');
  const move = (status: TaskStatus, min: number) => {
    const was = eng.core.tasks.require(t.id);
    eng.core.put('task', { ...was, status, assigneeId: e.id, startedAt: was.startedAt ?? at(min), history: [...was.history, { ts: at(min), status, note: '', by: 'x' }] } as never);
  };
  return { eng, move, spent: () => eng.core.tasks.require(t.id).spent, report: (u: SessionUsage) => eng.sessions.onUsage(host.id, 's1', u) };
}

test('a task is given what its turns added — the turn that hands it in too, and nothing from before or after', () => {
  const o = office();
  o.report(usage(100, 1));
  assert.equal(o.spent(), undefined, 'spent before it was in hand');
  o.move('IN_PROGRESS', 2);
  o.report(usage(150, 3));
  assert.deepEqual(o.spent(), { inputTokens: 50, outputTokens: 100, cacheReadTokens: 500, cacheCreationTokens: 150 });
  o.move('REVIEW', 4);
  o.report(usage(160, 5));
  assert.equal(o.spent()!.inputTokens, 60, 'the turn that handed it in');
  o.report(usage(400, 9));
  assert.equal(o.spent()!.inputTokens, 60, 'a talk after it is not the task');
  // Sent back: it counts on.
  o.move('IN_PROGRESS', 10);
  o.report(usage(410, 11));
  assert.equal(o.spent()!.inputTokens, 70);
  // Another conversation: the totals start again, nothing is guessed — and the next report counts from there.
  o.report(usage(5, 12));
  assert.equal(o.spent()!.inputTokens, 70);
  o.report(usage(9, 13));
  assert.equal(o.spent()!.inputTokens, 74);
});

test('the first report of a conversation continued from before is not the task\'s', () => {
  const o = office(true);
  o.move('IN_PROGRESS', 1);
  o.report(usage(9000, 2));
  assert.equal(o.spent(), undefined);
  o.report(usage(9010, 3));
  assert.equal(o.spent()!.inputTokens, 10);
});
