import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSearch, wholeHits, type MemoryHit } from '../src/memory.ts';

// Exactly what MemPalace 3.11.0 printed on the office's server for a search (2026-11-11).
const REAL = `
============================================================
  Results for: "how many login attempts are allowed"
============================================================

  [1] office / answers
      Source: q-rate-limit.md
      Match:  cosine_sim=0.68  bm25=3.546

      # The boss answered Sarah (Shop, T-12): how many login attempts per minute?
      
      Question: Should the login form limit attempts, and to how many?
      Answer: Yes. Five per minute per address, then a one minute wait. Do not lock accounts.

  --------------------------------------------------------
  [2] office / tasks
      Source: t-12-login.md
      Match:  cosine_sim=0.407  bm25=0.239

      # T-12 Build the login screen (Shop) — done by Sarah on 2026-11-10
      
      The login form posts to /api/session. Sessions last 30 days when "remember me" is ticked.

  --------------------------------------------------------
`;

test('MemPalace\'s search output is read into results: the room, the source, how close, the text as it was filed', () => {
  const hits = parseSearch(REAL);
  assert.deepEqual(hits.map((h) => [h.room, h.source, h.score]), [['answers', 'q-rate-limit.md', 0.68], ['tasks', 't-12-login.md', 0.407]]);
  assert.equal(hits[0]!.text, '# The boss answered Sarah (Shop, T-12): how many login attempts per minute?\n\nQuestion: Should the login form limit attempts, and to how many?\nAnswer: Yes. Five per minute per address, then a one minute wait. Do not lock accounts.');
  assert.match(hits[1]!.text, /^# T-12 Build the login screen[\s\S]*"remember me" is ticked\.$/);
  assert.deepEqual(parseSearch(''), []);
  assert.deepEqual(parseSearch('\n  Results for: "x"\n\n  No results found.\n'), []);
});

// The live office, 2026-12-21: 29 of 48 results began in the middle of a record — no task, no name, no date — and 9
// were another piece of a record already in the list.
test('a piece from the middle of a record says which record it is from, and one record is one result', () => {
  const record = '# T-9 Reset mail (Shop) — done by Sarah on 2026-11-20\n\nWhat was asked:\nThe reset mail must keep its unsubscribe footer.\n\nWhat Sarah reported:\nMoved the template to mails/reset.html; the footer stayed.\n';
  const read = (room: string, source: string) => (room === 'tasks' && source === 't-9.md' ? record : null);
  const hit = (text: string, score: number, source = 't-9.md'): MemoryHit => ({ room: 'tasks', source, score, text });
  const out = wholeHits([hit('ooter.\n\nWhat Sarah reported:\nMoved the template', 0.7), hit('gone from disk', 0.65, 'other.md'), hit(record.slice(0, 90).trim(), 0.6)], read);
  assert.deepEqual(out.map((h) => [h.source, h.score]), [['t-9.md', 0.7], ['other.md', 0.65]]);
  assert.match(out[0]!.text, /^# T-9 Reset mail \(Shop\) — done by Sarah on 2026-11-20\n…What Sarah reported:\nMoved the template/, 'its title, and no half a word');
  assert.match(out[0]!.text, /What was asked:/, 'the other piece of it is there too');
  assert.equal(out[0]!.text.split('# T-9 Reset mail').length, 2, 'the title once');
  assert.equal(out[1]!.text, 'gone from disk', 'a record that cannot be read: as it was found');
  // A piece that begins with the title is left as it is.
  assert.equal(wholeHits([hit(record.trim(), 0.8)], read)[0]!.text, record.trim());
});
