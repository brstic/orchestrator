import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leaveGivenOnce, Memory, parseSearch, wholeHits, type MemoryHit } from '../src/memory.ts';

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

const answered = (q: string, a: string) => `# The boss answered Alex (Shop, T-9): ${q.slice(0, 100)}\n\nQuestion: ${q}\n\nWhy it was asked: it goes to customers\n\nAnswer: ${a}\n\nAnswered on 2026-12-01.\n`;

test('leave the boss gave once does not come with a later task about the same subject, and recall says what it was', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-mem-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'mempalace');
  fs.writeFileSync(bin, '#!/bin/sh\necho "MemPalace 3.11.0"\n', { mode: 0o755 });
  const put = (room: string, name: string, text: string) => {
    fs.mkdirSync(path.join(dir, 'records', room), { recursive: true });
    fs.writeFileSync(path.join(dir, 'records', room, `${name}.md`), text);
  };
  put('answers', 'answer-1', answered('Export of invoices works on dev. May I release invoice export to production?', 'Release now'));
  put('lessons', 'lesson-1', '# A lesson for Shop: Decided by the boss — invoice export\n\nDecided by the boss — "May I release invoice export to production?": Release now\n\nLearned on 2026-12-01 (Boss).\n');
  put('answers', 'answer-2', answered('Invoice export to production: with or without the "paid" column?', 'Without it'));
  const kv = new Map<string, unknown>();
  const core = { settings: {}, log() {}, store: { kvGet: (k: string, d: unknown) => kv.get(k) ?? d, kvSet: (k: string, v: unknown) => void kv.set(k, v) }, tasks: { all: () => [], list: () => [] }, questions: { all: () => [], list: () => [] }, lessons: { all: () => [], list: () => [] }, meetings: { all: () => [], list: () => [] } };
  const memory = new Memory({ core } as never, { bin, dir });
  await memory.start();
  assert.ok(memory.available(), memory.status().lastError ?? '');

  const given = await memory.forTask({ id: 'new', title: 'Release invoice export to production', description: 'The next version of the export.' });
  assert.match(given, /Without it/, 'a choice still comes along');
  assert.doesNotMatch(given, /Release now/);

  const found = await memory.recall('release invoice export to production');
  assert.deepEqual(found.map((h) => [h.source, !!h.once]).sort(), [['answer-1.md', true], ['answer-2.md', false], ['lesson-1.md', true]]);
  const unblocked = (by: string, how: string) => `# T-9 Invoice export (Shop) was blocked, and how it was resolved\n\nBlocked on: It is ready on dev. May it go to production?\n\nResolved by ${by} on 2026-12-01: ${how}\n`;
  assert.equal(leaveGivenOnce('blockers', unblocked('the boss', 'Yes, to production now')), true);
  assert.equal(leaveGivenOnce('blockers', unblocked('the boss', 'No, first the paid column')), false);
  assert.equal(leaveGivenOnce('blockers', unblocked('Alex', 'Release 2.4 is live, the wait is over.')), false);
  assert.equal(leaveGivenOnce('tasks', answered('May I release it?', 'Release now')), false);
});
