import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WordIndex, wordsOf } from '../src/memory-words.ts';

const RECORDS: Record<string, string> = {
  'tasks/a.md': '# T-742 Release the footer editor to production (Shop) — done by Sarah on 2026-12-05\n\nWhat was asked:\nDeploy the approved commit, then watch the log for ten minutes.',
  'tasks/b.md': '# T-743 Photos: the brand colours are painted into every picture (Shop) — done by Alex on 2026-12-06\n\nWhat was asked:\nBlue walls and blue towels in every scene; make it optional.',
  'lessons/c.md': '# A lesson for Shop: Keš za upis na disku servera je uključen\n\nKeš za upis na sistemskom disku sme da ostane uključen; izmereno je da pomaže.',
  'notes/d.md': '# Alex\'s note (Shop), 2026-12-07: how the test shop is deployed\n\nThe test shop at test.shop.example is a clean git checkout; T-742 was its first release.',
};
const index = () => {
  const ix = new WordIndex();
  for (const [id, text] of Object.entries(RECORDS)) ix.add(id, text);
  return ix;
};
const first = (q: string) => index().search(q, 3)[0]?.id;

test('a ticket is found by its key, and before a record that only mentions it', () => {
  assert.deepEqual(index().search('T-742', 3).map((h) => h.id).slice(0, 2), ['tasks/a.md', 'notes/d.md']);
});

test('a ticket named in a long question about more is still given', () => {
  const ix = index();
  const q = 'photos brand colours walls towels scene optional picture (after T-742, T-9999)';
  assert.ok(ix.search(q, 5).find((h) => h.id === 'tasks/a.md')!.covered < 0.34, 'by its words alone it would be left out');
  assert.deepEqual(ix.named(q), ['tasks/a.md'], 'its own record, not one that mentions it');
  assert.deepEqual(ix.named('t-742 and T-743'), ['tasks/a.md', 'tasks/b.md']);
  assert.deepEqual(ix.named('photos'), []);
});

test('words are found whatever their ending or marks, in Serbian and in English', () => {
  assert.equal(first('photo with brand colour in pictures'), 'tasks/b.md');
  assert.equal(first('da li je ukljucen kes za upis na diskovima'), 'lessons/c.md');
  assert.deepEqual(wordsOf('Đorđe'), wordsOf('djordje'));
  assert.deepEqual(wordsOf('what is on the'), [], 'words that say nothing are not looked for');
});

test('how much of the question a record covers tells an answer from a chance word', () => {
  assert.ok(index().search('blue towels in every scene', 1)[0]!.covered > 0.9);
  const chance = index().search('kubernetes ingress certificates on production', 1)[0];
  assert.ok(chance!.covered < 0.34, String(chance!.covered));
  assert.deepEqual(index().search('banana pancake', 3), []);
});

test('a record is counted once, and one added later is found at once', () => {
  const ix = index();
  ix.add('tasks/a.md', RECORDS['tasks/a.md']!);
  assert.equal(ix.size, 4);
  ix.add('answers/e.md', '# The boss answered Alex: Which payment provider\n\nAnswer: the second one.');
  assert.equal(ix.search('payment provider', 1)[0]!.id, 'answers/e.md');
  assert.deepEqual(ix.search('payment provider', 3, (id) => id.startsWith('tasks/')), []);
});

test('of a long record the part that bears on the question is given, not its beginning', () => {
  const text = `${'Something else was said here at length. '.repeat(60)}The relay on port 8799 was stopped by hand because nobody used it. ${'And more about other things followed. '.repeat(60)}`;
  const part = index().passage('who stopped the relay on port 8799', text, 300);
  assert.match(part, /^…[\s\S]*relay on port 8799 was stopped by hand[\s\S]*…$/);
  assert.ok(part.length <= 302, String(part.length));
  assert.equal(index().passage('relay', 'Short enough.', 300), 'Short enough.');
});
