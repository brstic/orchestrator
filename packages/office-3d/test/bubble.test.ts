import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUBBLE_CHARS, bubbleAt, bubbleMs, bubbleParts } from '../src/bubble.ts';

/** What an employee says, over its head a few words at a time (docs/OFFICE-CHAT.md): never a paragraph across the screen. */
test('a long answer is cut into short bubbles, by sentence and then by words, none too long, nothing lost', () => {
  const text = 'Dobro sam, hvala. Upravo sam završio login stranicu i sada pišem testove za nju, a posle toga idem na izveštaje koje je Lazar tražio prošle nedelje! Hoćeš da ti pokažem?';
  const parts = bubbleParts(text);
  assert.ok(parts.length >= 4, JSON.stringify(parts));
  for (const p of parts) assert.ok(p.length <= BUBBLE_CHARS + 2, p);
  assert.equal(parts.join(' ').replace(/ …/g, '').replace(/\s+/g, ' '), text);
  assert.equal(parts[0], 'Dobro sam, hvala.');
  assert.equal(parts.at(-1), 'Hoćeš da ti pokažem?');
});

test('short sentences go together; each bubble stays long enough to read, then the line is over', () => {
  assert.deepEqual(bubbleParts('Hi. Yes.'), ['Hi. Yes.']);
  const parts = bubbleParts('First part of it here. And then the second one, a bit longer than that.');
  assert.equal(bubbleAt(parts, 0), parts[0]);
  assert.equal(bubbleAt(parts, bubbleMs(parts[0]!) + 1), parts[1]);
  assert.equal(bubbleAt(parts, parts.reduce((t, p) => t + bubbleMs(p), 0)), null);
});
