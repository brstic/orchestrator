import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_CHOICES, MODEL_VERSIONS, modelFamily, modelIdOf, modelLabel, modelNeeds } from '../src/index.ts';

test('every exact version is a full ID of a family that has a short name, listed once', () => {
  assert.equal(new Set(MODEL_VERSIONS.map((m) => m.value)).size, MODEL_VERSIONS.length);
  for (const m of MODEL_VERSIONS) {
    assert.ok(MODEL_CHOICES.some((c) => c.value === modelFamily(m.value)), m.value);
    assert.equal(m.value, `claude-${m.label.toLowerCase().replace(/[ .]/g, '-')}`, 'the name and the ID say the same version');
  }
});

test('a version is taken by its name; a short name and an unknown one stay as they are', () => {
  for (const said of ['Opus 5.6', 'claude-opus-5-6', 'Claude Opus 5.6', ' opus-5-6 ']) assert.equal(modelIdOf(said), 'claude-opus-5-6', said);
  for (const same of ['opus', 'default', '', 'claude-opus-9-9', 'glm-9', 'claude-haiku-5-5-20260101']) assert.equal(modelIdOf(same), same);
  assert.deepEqual(['opus', 'claude-opus-5-6', 'glm-9'].map(modelLabel), ['Opus', 'Opus 5.6', 'glm-9']);
});

test('a Claude Code too old for a version is named with the one it needs; the same, a newer or an unknown one is not', () => {
  assert.equal(modelNeeds('claude-opus-5-6', '2.1.353'), '2.1.354');
  for (const v of ['2.1.354', '2.2.0', null]) assert.equal(modelNeeds('claude-opus-5-6', v), null);
  for (const m of ['opus', 'claude-opus-5-5', 'claude-opus-9-9', null]) assert.equal(modelNeeds(m, '1.0.0'), null);
});
