import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayOpenPanel } from '../src/lib/visitor-panels.ts';
import { chatTeam, matchesWords, opensOnTap } from '../src/chat/chat-team.ts';

const look = {} as any;

test('the chat lists everyone not archived, each with their state', () => {
  const team = chatTeam(
    [
      { id: 'a', name: 'Ava', title: 'Engineer', projectId: 'p1', appearance: look },
      { id: 'b', name: 'Ben', title: 'Reviewer', appearance: look, archived: true },
      { id: 'c', name: 'Čeda', title: 'Engineer', projectId: null, appearance: look },
    ],
    (e) => `state of ${e.id}`,
  );
  assert.deepEqual(
    team.map((p) => [p.id, p.project, p.state]),
    [
      ['a', 'p1', 'state of a'],
      ['c', null, 'state of c'],
    ],
  );
});

test('finding: every word, any order, ignoring case and accents; nothing typed finds everyone', () => {
  assert.equal(matchesWords('Čeda Full-Stack Engineer', 'ceda'), true);
  assert.equal(matchesWords('Čeda Full-Stack Engineer', 'engineer ČEDA'), true);
  assert.equal(matchesWords('Đorđe', 'djordje'), true);
  assert.equal(matchesWords('Ava Engineer', 'ava reviewer'), false);
  assert.equal(matchesWords('Ava', '   '), true);
});

test('a colleague opens to a conversation, and to a visitor as a person: a visitor may not talk', () => {
  assert.equal(opensOnTap('owner'), 'talk');
  assert.equal(opensOnTap('member'), 'talk');
  assert.equal(opensOnTap('visitor'), 'person');
  assert.equal(mayOpenPanel('visitor', opensOnTap('visitor')), true, 'a window a visitor may open');
});
