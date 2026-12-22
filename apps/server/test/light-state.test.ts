import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '@orchestrator/contracts';
import { lightTask } from '../src/light-state.ts';

const long = 'x'.repeat(5000);
const task = (over: Partial<Task> = {}): Task =>
  ({
    id: 't', key: 'T-1', title: 'A change', description: 'What to do', acceptance: 'It works', status: 'DONE', touched: ['a.ts'], baseDirty: Array.from({ length: 300 }, (_, i) => `f${i}`), ownCommits: ['a1'],
    comments: [1, 2, 3].map((i) => ({ id: `c${i}`, ts: 't', from: { kind: 'owner' }, body: long, kind: 'note', mentions: [] })),
    attachments: [{ id: 'a', name: 'shot.png', paths: { h: '/x' } }],
    history: [{ ts: '1', status: 'IN_PROGRESS', note: 'Sent to Alex' }, { ts: '2', status: 'REVIEW', note: 'Verified: waiting for review' }, { ts: '3', status: 'DONE', note: 'Review approved by the boss' }],
    evidence: { summary: long, reportedTests: long, commits: [{ sha: '1', subject: 's', author: 'a', ts: 't' }], filesChanged: ['a.ts'], diffStat: long, verification: { passed: true, provenance: 'measured', outputTail: long }, review: { verdict: 'approve', comments: long, reviewerId: null }, merge: { status: 'merged' } },
    release: { plan: long, approvedBy: 'the boss' },
    ...over,
  }) as unknown as Task;

test('a finished task goes to a window short: what lists and figures read stays, conversation and record wait for the ticket', () => {
  const whole = task();
  const t = lightTask(whole);
  assert.equal(t.light, true);
  assert.equal(t.comments, undefined);
  assert.equal(t.commentCount, 3);
  assert.equal(t.description, 'What to do');
  assert.equal(t.evidence.commits.length, 1);
  assert.equal(t.evidence.verification?.passed, true);
  assert.equal(t.evidence.review?.verdict, 'approve');
  assert.equal((t.release as any).approvedBy, 'the boss');
  assert.deepEqual(t.history.map((h) => h.ts), ['2', '3']);
  assert.equal(t.attachments?.[0]?.id, 'a');
  assert.ok(JSON.stringify(t).length < 3000, `short (${JSON.stringify(t).length})`);
  // What the office itself keeps is not touched.
  assert.equal(whole.comments?.length, 3);
  assert.equal(whole.evidence.summary?.length, 5000);
});

test('work that is not finished goes whole', () => {
  const t = task({ status: 'REVIEW' });
  assert.equal(lightTask(t), t);
});
