import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autonomySentence } from '../src/lib/autonomy.ts';

test('the Hire form says what stays on, from the office settings as they are', () => {
  assert.match(autonomySentence('unrestricted', { autoAsksHighRisk: true }), /high-risk commands wait for your answer/);
  assert.match(autonomySentence('unrestricted', { autoAsksHighRisk: true, unrestrictedAsksHighRisk: false }), /not held/);
  assert.match(autonomySentence('unrestricted', { autoAsksHighRisk: false }), /not held/, 'not set: follows the Auto switch, as the office does');
  assert.match(autonomySentence('unrestricted', null), /wait for your answer/, 'the default holds them');
  assert.match(autonomySentence('auto', { autoAsksHighRisk: false }), /not held/);
  assert.match(autonomySentence('auto', {}), /still ask you/);
  assert.match(autonomySentence('standard', {}), /asks you first/);
  assert.match(autonomySentence('unrestricted', {}, true), /no shell/, 'a Codex worker has its own sentence');
  for (const l of ['standard', 'auto', 'unrestricted'] as const) assert.ok(!/\n/.test(autonomySentence(l, {})), 'one sentence, one line');
});
