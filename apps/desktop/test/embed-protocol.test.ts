/** External Rent's chat (`docs/EMBED.md`): the small rules the chat's page lives by, alone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answering, inkOn, isToChat, mergeLines, stateWords, waiting, withDelivery, type ChatAgent, type ChatLine } from '../src/embed/protocol.ts';

const line = (id: string, from: ChatLine['from'], delivery?: string): ChatLine => ({ id, from, text: id, ts: '2026-12-06T10:00:00Z', ...(delivery ? { delivery } : {}) });
const agent = (over: Partial<ChatAgent> = {}): ChatAgent => ({ name: 'Sarah', title: 'Support', appearance: null, state: 'available', busy: false, doing: null, rest: null, ...over });

test('new lines go in once each, in order; "whole" means these are all of them; how far a line got is written in', () => {
  const a = [line('1', 'visitor', 'queued')];
  assert.deepEqual(mergeLines(a, [line('1', 'visitor', 'sent'), line('2', 'agent')], false).map((l) => [l.id, l.delivery]), [['1', 'sent'], ['2', undefined]]);
  assert.deepEqual(mergeLines(a, [line('9', 'agent')], true).map((l) => l.id), ['9']);
  assert.equal(mergeLines(a, [], false), a);
  assert.equal(withDelivery(a, [line('1', 'visitor', 'confirmed')])[0]!.delivery, 'confirmed');
  assert.equal(withDelivery(a, []), a);
});

test('"typing" only when the employee has the visitor\'s message; waiting in line while they finish something else is said as that', () => {
  assert.equal(answering([line('1', 'visitor', 'confirmed')], agent({ busy: true })), true);
  assert.equal(answering([line('1', 'visitor', 'queued')], agent({ busy: true })), false, 'busy with something else');
  assert.equal(waiting([line('1', 'visitor', 'queued')], agent({ busy: true })), true);
  assert.equal(answering([line('1', 'visitor', 'queued')], agent({ rest: 'waking' })), true, 'woken for it');
  assert.equal(waiting([line('1', 'visitor', 'queued')], agent({ rest: 'waking' })), false);
  assert.equal(answering([line('1', 'visitor', 'confirmed'), line('2', 'agent')], agent({ busy: true })), false, 'answered already');
  assert.equal(answering([line('1', 'visitor', 'sent')], null), false);
  assert.equal(waiting([line('1', 'visitor', 'queued')], agent({ state: 'away' })), false, 'away: the heading says so');
});

test('the heading says how the employee is, in the visitor\'s words', () => {
  assert.equal(stateWords({ paused: true, agent: agent() }, false), 'Closed for now');
  assert.equal(stateWords({ paused: false, agent: null }, false), 'Not available');
  assert.equal(stateWords({ paused: false, agent: agent() }, true), 'Typing…');
  assert.equal(stateWords({ paused: false, agent: agent({ rest: 'asleep' }) }, false), 'Resting — your message wakes them');
  assert.equal(stateWords({ paused: false, agent: agent({ state: 'away' }) }, false), 'Away — they answer when back');
  assert.equal(stateWords({ paused: false, agent: agent() }, false), 'Online');
});

test('the colour that reads on the site\'s colour; only the loader\'s words are taken from the page around', () => {
  assert.equal(inkOn('#7c5cff'), '#ffffff');
  assert.equal(inkOn('#111827'), '#ffffff');
  assert.equal(inkOn('#ffe066'), '#0b0d12');
  assert.equal(inkOn('#d4a017'), '#0b0d12');
  assert.equal(inkOn('nonsense'), '#ffffff');
  assert.equal(isToChat({ orch: 'send', text: 'hi' }), true);
  assert.equal(isToChat({ orch: 'token', token: 'x' }), false, "the chat's own word, not the loader's");
  assert.equal(isToChat('send'), false);
  assert.equal(isToChat(null), false);
});
