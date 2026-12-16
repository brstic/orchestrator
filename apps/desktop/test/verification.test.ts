import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkWord, checking, failureReason } from '../src/lib/verification.ts';

const task = (verification: any, status = 'IN_PROGRESS', reportedTests: string | null = null) => ({ id: 't1', status, evidence: { verification, reportedTests, summary: null } });
const v = (p: Partial<any>) => ({ ts: '2026-12-16T10:00:00Z', command: 'npm test', exitCode: 0, passed: true, outputTail: '', provenance: 'measured', kind: 'command', ...p });

test('a check started after the last result is running: the row says Checking, not Done', () => {
  const events = [{ type: 'task.verifying', taskId: 't1', ts: '2026-12-16T10:05:00Z' }];
  assert.equal(checking(task(v({})), events), true);
  assert.equal(checkWord(task(v({}), 'IN_PROGRESS'), events, 'Ana')?.word, 'Checking');
  assert.equal(checking(task(v({ ts: '2026-12-16T10:06:00Z' })), events), false, 'the result came after it');
  assert.equal(checking(task(null), [{ type: 'task.verifying', taskId: 'other', ts: '2026-12-16T10:05:00Z' }]), false);
});

test('the words come from the record: measured, reported, or not checked', () => {
  assert.deepEqual(checkWord(task(v({ passed: false, exitCode: 1 })), [], 'Ana'), { word: 'Tests failed', tone: 'bad', source: 'The office ran npm test' });
  assert.equal(checkWord(task(v({})), [], 'Ana')?.word, 'Checks passed');
  assert.equal(checkWord(task(v({ kind: 'syntax' })), [], 'Ana')?.word, 'Only parsed');
  assert.equal(checkWord(task(null, 'REVIEW', 'npm test: 12 passed'), [], 'Ana')?.word, 'Reported by Ana');
  assert.equal(checkWord(task(v({ provenance: 'unavailable', passed: null })), [], 'Ana')?.word, 'Not checked');
  assert.equal(checkWord(task(null, 'DONE'), [], 'Ana')?.word, 'Not checked', 'done with no check is said, never shown as verified');
  assert.equal(checkWord(task(null, 'IN_PROGRESS'), [], 'Ana'), null, 'nothing to say while it is being worked on');
});

test('the reason of a failure is the lines that say what failed, not the whole log', () => {
  const tail = ['> npm test', '', '✔ adds numbers (1ms)', '✖ invoice-retry.test.ts › retries once (4ms)', '  AssertionError: expected 1, got 2', 'ℹ tests 2', 'ℹ fail 1'].join('\n');
  assert.deepEqual(failureReason(tail), ['✖ invoice-retry.test.ts › retries once (4ms)', 'AssertionError: expected 1, got 2']);
  assert.deepEqual(failureReason('a\nb\nc\nd'), ['b', 'c', 'd'], 'with no line that says it, the last lines');
  assert.deepEqual(failureReason(''), []);
});
