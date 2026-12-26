import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalLine, byDay, dayOf, deliveryWord, needLine, oneLine } from '../src/lib/inbox.ts';
import { newsPicture } from '../src/lib/inbox.ts';

/** The words and the order of the Inbox (docs/UI.md). */

test('a long question is one line: its first line that says something, without Markdown, cut at a word', () => {
  assert.equal(oneLine('Should the login form remember the email?'), 'Should the login form remember the email?');
  assert.equal(oneLine('\n\n## Which **layout**?\n\n- the `wide` one\n- the narrow one'), 'Which layout?');
  assert.equal(oneLine('1. First do this\n2. then that'), 'First do this');
  assert.equal(oneLine('one two three four five six seven eight nine ten', 22), 'one two three four…');
  assert.equal(oneLine('abcdefghijklmnopqrstuvwxyz', 10), 'abcdefghij…');
  assert.equal(oneLine(''), '');
  assert.equal(oneLine(null), '');
});

test('an approval says what is to be run or written', () => {
  assert.equal(approvalLine({ name: 'Bash', input: { command: 'git push origin main' } }, 'David wants to run: Bash'), 'Bash: git push origin main');
  assert.equal(approvalLine({ name: 'Write', input: { file_path: '/srv/app/pipeline.txt', content: '…' } }, 'x'), 'Write: /srv/app/pipeline.txt');
  assert.equal(approvalLine({ name: 'Odd', input: { n: 1 } }, 'David wants to use Odd'), 'David wants to use Odd');
  assert.equal(approvalLine(null, 'David wants something'), 'David wants something');
});

test('news is cut into the days people speak of', () => {
  const now = new Date(2026, 10, 13, 9, 0, 0).getTime();
  const at = (d: number, h: number) => new Date(2026, 10, d, h, 0, 0).toISOString();
  assert.equal(dayOf(at(13, 0), now), 'Today');
  assert.equal(dayOf(at(12, 23), now), 'Yesterday');
  assert.equal(dayOf(at(11, 23), now), 'Earlier');
  // A clock that is a little ahead does not make "tomorrow".
  assert.equal(dayOf(at(14, 1), now), 'Today');
  const rows = [at(13, 8), at(13, 1), at(12, 20), at(9, 9), at(2, 9)].map((createdAt, i) => ({ id: i, createdAt }));
  assert.deepEqual(byDay(rows, now).map((g) => [g.day, g.rows.map((r) => r.id).join('')]), [['Today', '01'], ['Yesterday', '2'], ['Earlier', '34']]);
  assert.deepEqual(byDay([], now), []);
});

test('how an answer fared, and the window’s line', () => {
  // The words of docs/UI-REDESIGN.md: Queued (no delivery yet), Sent (handed to the session), Confirmed (it acted on it) — never one for the other.
  assert.deepEqual(deliveryWord('answered'), { word: 'Queued', tone: 'calm' });
  assert.deepEqual(deliveryWord('delivered'), { word: 'Sent', tone: 'calm' });
  assert.deepEqual(deliveryWord('confirmed'), { word: 'Confirmed', tone: 'calm' });
  assert.deepEqual(deliveryWord('failed'), { word: 'Not delivered', tone: 'bad' });
  assert.equal(deliveryWord('superseded').word, 'Settled elsewhere');
  assert.deepEqual(deliveryWord('superseded', { why: 'x', again: false }), { word: 'NOT run', tone: 'bad' });
  assert.equal(deliveryWord('something new').word, 'Unknown');
  assert.equal(needLine(0), 'Nothing needs you');
  assert.equal(needLine(1), '1 needs you');
  assert.equal(needLine(4), '4 need you');
});

test('a piece of news has a picture of its kind, and an unknown kind a plain bell', () => {
  assert.equal(newsPicture('blocked'), 'warn');
  assert.equal(newsPicture('task_completed'), 'check');
  assert.equal(newsPicture('permission'), 'shield');
  assert.equal(newsPicture('something new'), 'bell');
});

test("what the office gave to the people who work with an employee waits in their Inbox, not in another owner's", async () => {
  const { needsYou } = await import('../src/lib/attention.ts');
  const { waitsForMe } = await import('../src/lib/mine.ts');
  const q = (id: string, forWho?: string[]) => ({ id, status: 'open', createdAt: '2026-12-18T09:00:00Z', employeeId: 'e1', taskId: null, projectId: null, ...(forWho ? { for: forWho } : {}) }) as never;
  const questions = { a: q('a', ['p-ana']), b: q('b'), c: q('c', ['p-ivo']) };
  const ana = { id: 'p-ana', name: 'Ana', role: 'owner' } as never;
  assert.deepEqual(needsYou(questions, {}, undefined, ana).questions.map((x) => x.id), ['a', 'b'], "Ivo's is not Ana's to see waiting");
  assert.equal(needsYou(questions, {}, undefined, null).count, 3, 'nobody known at the window: all it was sent');
  const things = { projects: {}, employees: {}, tasks: {} };
  assert.equal(waitsForMe({}, ana, questions.a, things), true);
  assert.equal(waitsForMe({}, ana, questions.c, things), false);
});
