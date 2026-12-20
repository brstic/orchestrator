/**
 * The pure parts of an employee's Telegram bot (`docs/TELEGRAM.md`): when a message in a group is said to the
 * employee, what they are given from a group, the pairing code of a `/start`, and long answers cut to Telegram's size.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FOLLOW_UP_MS, addressedTo, aimedAt, answerOf, groupPrompt, pieces, startPayload, telegramHtml } from '../src/telegram.ts';

const base = { botUsername: 'kira_office_bot', botId: 9001, name: 'Kira', replyToFrom: null, entities: [], from: 1, lastAnswer: null, now: 1_000_000 };

test('said to them in a group: a mention, their name as a word, a reply to them, a follow-up from the one they answered', () => {
  const said = (text: string, more: Partial<Parameters<typeof addressedTo>[0]> = {}) => addressedTo({ ...base, text, ...more } as Parameters<typeof addressedTo>[0]);
  assert.equal(said('@Kira_Office_Bot what now?'), true);
  assert.equal(said('kira, check the checkout'), true);
  assert.equal(said('Can you look, Kira?'), true);
  assert.equal(said('Kira.'), true);
  assert.equal(said('lunch at noon?'), false);
  // Part of another word is not their name.
  assert.equal(said('the kirai sauce'), false);
  assert.equal(said('Okiran'), false);
  // A name with letters beyond English.
  assert.equal(addressedTo({ ...base, name: 'Đorđe', text: 'đorđe, pogledaj ovo' }), true);
  assert.equal(addressedTo({ ...base, name: 'Đorđe', text: 'đorđević je javio' }), false);
  // A reply to one of the bot's messages; a reply to somebody else's is not.
  assert.equal(said('ok', { replyToFrom: 9001 }), true);
  assert.equal(said('ok', { replyToFrom: 42 }), false);
  // A Telegram "text mention" of the bot.
  assert.equal(said('look', { entities: [{ type: 'text_mention', offset: 0, length: 4, user: { id: 9001 } }] } as any), true);
  // A follow-up from the person they just answered, while it is fresh.
  assert.equal(said('and the totals?', { from: 7, lastAnswer: { to: 7, at: base.now - 60_000 } }), true);
  assert.equal(said('and the totals?', { from: 7, lastAnswer: { to: 7, at: base.now - FOLLOW_UP_MS - 1 } }), false);
  assert.equal(said('and the totals?', { from: 8, lastAnswer: { to: 7, at: base.now - 1000 } }), false);
  // …but not when it is plainly said to somebody else (2026-12-20: an owner talking to a colleague in the group got an
  // answer from the bot every time): a reply to them, an @mention of them, their name at the start.
  const fresh = { from: 7, lastAnswer: { to: 7, at: base.now - 1000 }, others: ['John', 'Dana'] };
  assert.equal(said('John, what do you think?', fresh), false);
  assert.equal(said('what do you think, john?', fresh), false);
  assert.equal(said('agreed', { ...fresh, replyToFrom: 42, replyToName: 'John' }), false);
  assert.equal(said('@john_t look at this', { ...fresh, entities: [{ type: 'mention', offset: 0, length: 7 }] } as any), false);
  assert.equal(said('and the totals?', fresh), true);
  // Said to them and to somebody else: to them.
  assert.equal(said('John and Kira, look', fresh), true);
});

test('to whom a group message is said, when it is not the employee', () => {
  const m = { ...base, others: ['John'], from: 7 };
  assert.equal(aimedAt({ ...m, text: 'John, ok?' }), 'John');
  assert.equal(aimedAt({ ...m, text: 'ok', replyToFrom: 42, replyToName: 'Dana' }), 'Dana');
  assert.equal(aimedAt({ ...m, text: '@dana_x ok', entities: [{ type: 'mention', offset: 0, length: 7 }] }), '@dana_x');
  assert.equal(aimedAt({ ...m, text: '@kira_office_bot ok', entities: [{ type: 'mention', offset: 0, length: 16 }] }), null);
  assert.equal(aimedAt({ ...m, text: 'lunch?' }), null);
  assert.equal(aimedAt({ ...m, text: 'ok', replyToFrom: 9001, replyToName: 'Kira' }), null);
});

test('what they are given from a group: where it is, what they have not seen, what is for them — or all of it, to judge', () => {
  const earlier = [{ who: 'Dana', text: 'who brings the cake?', id: 40 }];
  const one = groupPrompt({ group: 'Launch team', me: 'Kira', earlier, first: true, who: 'Dana', new: [{ who: 'Dana', text: 'kira, the checkout?', id: 41 }], everything: false });
  assert.match(one, /^On Telegram, in the group "Launch team" — you are Kira there\./);
  assert.match(one, /Earlier in the chat:\n#40 Dana: who brings the cake\?/);
  assert.match(one, /Dana to you:\n#41 Dana: kira, the checkout\?/);
  assert.match(one, /start it with \[reply #n\]/);
  assert.doesNotMatch(one, /NO_REPLY/);
  // Later in the same conversation: only what was said since, and said so.
  const later = groupPrompt({ group: 'Launch team', me: 'Kira', earlier: [{ who: 'Ivo', text: 'done', id: 44 }], first: false, who: 'Dana', new: [{ who: 'Dana', text: 'kira?', id: 45 }], everything: false });
  assert.match(later, /Meanwhile in the chat:\n#44 Ivo: done/);
  const quiet = groupPrompt({ group: 'Launch team', me: 'Kira', earlier: [], first: false, who: 'Dana', new: [{ who: 'Dana', text: 'and?', id: 46 }], everything: false });
  assert.doesNotMatch(quiet, /Earlier|Meanwhile/);
  const all = groupPrompt({ group: 'Launch team', me: 'Kira', earlier: [], first: true, who: null, new: [{ who: 'Ivo', text: 'lunch?', id: 50 }, { who: 'Mia', text: 'sure', id: 51 }], everything: true });
  assert.match(all, /New:\n#50 Ivo: lunch\?\n#51 Mia: sure/);
  assert.match(all, /reply exactly NO_REPLY/);
  // Whom each line was said to, when it was somebody else; and quiet is the default.
  const aimed = groupPrompt({ group: 'Launch team', me: 'Kira', earlier: [], first: true, who: null, new: [{ who: 'Branko', text: 'ok?', id: 52, to: 'John' }], everything: true });
  assert.match(aimed, /#52 Branko → John: ok\?/);
  assert.match(aimed, /not said to you/);
  assert.match(aimed, /When in doubt, NO_REPLY/);
});

test('an answer is an ordinary message; a reply only to a message they chose, and only one the chat has', () => {
  const known = new Set([40, 41]);
  assert.deepEqual(answerOf('  sure, on it  ', known), { text: 'sure, on it', replyTo: null });
  assert.deepEqual(answerOf('[reply #40] the cake is mine', known), { text: 'the cake is mine', replyTo: 40 });
  assert.deepEqual(answerOf('[Reply #41]\nchecked: all fine', known), { text: 'checked: all fine', replyTo: 41 });
  // A number the chat does not have: the mark goes, the message is plain.
  assert.deepEqual(answerOf('[reply #999] hm', known), { text: 'hm', replyTo: null });
  // Not at the start: left as said.
  assert.deepEqual(answerOf('see [reply #40]', known), { text: 'see [reply #40]', replyTo: null });
});

test('a pairing code is what comes after /start, also /start@bot in a group', () => {
  assert.equal(startPayload('/start abcDEF_123-x'), 'abcDEF_123-x');
  assert.equal(startPayload('/start@kira_office_bot abc'), 'abc');
  assert.equal(startPayload('/start'), '');
  assert.equal(startPayload('hello /start abc'), null);
  assert.equal(startPayload('/starts abc'), null);
});

test('a long answer is cut into Telegram-sized pieces, at a paragraph or a line where it can be', () => {
  assert.deepEqual(pieces('short'), ['short']);
  const text = `${'a'.repeat(3000)}\n\n${'b'.repeat(3000)}`;
  const parts = pieces(text);
  assert.deepEqual(parts.map((p) => p.length), [3000, 3000]);
  const one = pieces('x'.repeat(9000));
  assert.ok(one.every((p) => p.length <= 4000) && one.join('') === 'x'.repeat(9000));
});

test("an employee's Markdown is shown as Telegram formats it, not as stars (2026-11-30: answers came with **…** in them)", () => {
  assert.equal(telegramHtml('**Done:** the footer & the <logo>'), '<b>Done:</b> the footer &amp; the &lt;logo&gt;');
  assert.equal(telegramHtml('use `npm test` and *maybe* ~~not~~ this'), 'use <code>npm test</code> and <i>maybe</i> <s>not</s> this');
  assert.equal(telegramHtml('## Status\n- one\n* two'), '<b>Status</b>\n• one\n• two');
  assert.equal(telegramHtml('see [the site](https://example.test/a?b=1&c=2)'), 'see <a href="https://example.test/a?b=1&amp;c=2">the site</a>');
  assert.equal(telegramHtml('```ts\nconst a = 1 < 2;\n```'), '<pre><code class="language-ts">const a = 1 &lt; 2;</code></pre>');
  // Inside code nothing is formatted; a name with underscores or a lone star stays as it is.
  assert.equal(telegramHtml('`**x**` my_file_name 2 * 3'), '<code>**x**</code> my_file_name 2 * 3');
  // A link that is not http(s) is not a link.
  assert.equal(telegramHtml('[x](javascript:alert(1))'), '[x](javascript:alert(1))');
});
