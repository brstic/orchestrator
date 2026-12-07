import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durationSeconds, pulseScreen, pulseStart, pulseStep, pulseThought, thoughtOf, tokenCount, troubleLine, workingLine } from '../src/pulse.ts';

/** The bottom of a Claude Code screen: what came before, the working line, the input box. */
const screen = (line: string, above: string[] = ['⏺ Read(src/login.ts)', '  ⎿  Read 120 lines']) => [...above, '', line, '', '╭──────────────────────────╮', '│ >                        │', '╰──────────────────────────╯', '  ⏵⏵ bypass permissions on (shift+tab to cycle)'];
const dim = (s: string) => `\x1b[2m${s}\x1b[22m`;

test('the working line: words, time, tokens and phase, in any order Claude Code puts them', () => {
  assert.deepEqual(workingLine(screen(`\x1b[38;5;174m✻\x1b[39m \x1b[1mCogitating…\x1b[22m ${dim('(1m 12s · ↓ 3.4k tokens · still thinking)')}`)), { verb: 'Cogitating', seconds: 72, tokens: 3400, phase: 'still thinking' });
  // An older order, with "esc to interrupt" in it.
  assert.deepEqual(workingLine(screen('✢ Thinking… (23s · ↑ 812 tokens · esc to interrupt)')), { verb: 'Thinking', seconds: 23, tokens: 812, phase: null });
  // The step of its plan in hand stands for the verb; a tool running long.
  assert.deepEqual(workingLine(screen('· Running the migration tests… (esc to interrupt · ctrl+t to hide todos · 4m 03s · ↓ 12.1k tokens · running tool for 41s)')), { verb: 'Running the migration tests', seconds: 243, tokens: 12100, phase: 'running tool for 41s' });
  assert.deepEqual(workingLine(screen('✶ Pondering… (1h 2m 5s · thought for 6s)')), { verb: 'Pondering', seconds: 3725, tokens: null, phase: 'thought for 6s' });
  // Not a working line: no brackets yet, brackets that say none of it, a conversation line far above.
  assert.equal(workingLine(screen('✻ Thinking…')), null);
  assert.equal(workingLine(screen('⏺ I will look… (see the notes)')), null);
  assert.equal(workingLine([]), null);
});

test('durations and token counts as Claude Code writes them', () => {
  assert.deepEqual(['45s', '2m 05s', '1h 2m 3s', '3m', 'soon', ''].map(durationSeconds), [45, 125, 3723, 180, null, null]);
  assert.deepEqual(['↓ 3.4k tokens', '↑ 812 tokens', '1.2m tokens', '1,204 tokens', '3 apples'].map(tokenCount), [3400, 812, 1_200_000, 1204, null]);
});

test('the API failing: Claude Code\'s own line, without its mark', () => {
  assert.equal(troubleLine(screen('✻ Overloaded · retrying in 12s · attempt 3/10')), 'Overloaded · retrying in 12s · attempt 3/10');
  assert.equal(troubleLine(screen(`${dim('⚠')} No response from the API after 2m · retrying, waiting up to 5m · attempt 2/10`)), 'No response from the API after 2m · retrying, waiting up to 5m · attempt 2/10');
  assert.equal(troubleLine(screen('Waiting for API response · will retry in 30s · check your network')), 'Waiting for API response · will retry in 30s · check your network');
  assert.equal(troubleLine(screen('✻ Cogitating… (12s · ↓ 300 tokens)')), null);
});

test('a pulse through a turn: steps, the newest thought, the screen — what goes out at once and what waits', () => {
  let p = pulseStart('2026-12-07T10:00:00.000Z');
  assert.deepEqual([p.steps, p.recent, p.thought, p.line], [0, [], null, null]);
  for (let i = 1; i <= 8; i++) p = pulseStep(p, `Step ${i}`, `2026-12-07T10:00:0${i}.000Z`);
  assert.deepEqual([p.steps, p.recent.map((s) => s.text)], [8, ['Step 3', 'Step 4', 'Step 5', 'Step 6', 'Step 7', 'Step 8']]);
  p = pulseThought(p, 'Check the form first.', '2026-12-07T10:00:09.000Z');
  assert.equal(pulseThought(p, 'Check the form first.', 'later'), p, 'the same thought is no change');

  // The line comes: news. Only the time moves: a tick. The phase changes: news. Nothing: nothing.
  let r = pulseScreen(p, screen('✻ Cogitating… (12s · ↓ 300 tokens · thinking)'), 't1');
  assert.equal(r.changed, 'news');
  assert.equal(r.pulse.movedAt, 't1');
  r = pulseScreen(r.pulse, screen('✻ Cogitating… (13s · ↓ 300 tokens · thinking)'), 't2');
  assert.deepEqual([r.changed, r.pulse.line?.seconds, r.pulse.movedAt], ['tick', 13, 't1']);
  r = pulseScreen(r.pulse, screen('✻ Cogitating… (13s · ↓ 300 tokens · thinking)'), 't3');
  assert.equal(r.changed, null);
  r = pulseScreen(r.pulse, screen('✻ Cogitating… (45s · ↓ 300 tokens · deep in thought)'), 't4');
  assert.equal(r.changed, 'news');
  // A screen without the line keeps the last one; the API failing is news, and so is its end.
  r = pulseScreen(r.pulse, screen('Overloaded · retrying in 12s · attempt 3/10'), 't5');
  assert.deepEqual([r.changed, r.pulse.trouble, r.pulse.line?.phase], ['news', 'Overloaded · retrying in 12s · attempt 3/10', 'deep in thought']);
  r = pulseScreen(r.pulse, screen('✻ Cogitating… (1m 2s · ↓ 1.1k tokens · thinking)'), 't6');
  assert.deepEqual([r.changed, r.pulse.trouble, r.pulse.movedAt], ['news', null, 't6']);
  // A step clears a trouble that the screen has not yet shown gone.
  assert.equal(pulseStep({ ...r.pulse, trouble: 'x' }, 'Edit a.ts', 't7').trouble, null);
});

test('a thought, for one look: its last paragraph, no Markdown, secrets hidden, short', () => {
  assert.equal(thoughtOf('The user wants X.\n\n**Next** I run `npm test`.'), 'Next I run npm test.');
  assert.equal(thoughtOf('  \n\n '), null);
  assert.doesNotMatch(thoughtOf('Use the key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 here') ?? '', /abcdefghijklmnop/);
  assert.equal(thoughtOf('z'.repeat(500))!.length, 280);
});
