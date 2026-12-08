import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/**
 * Writing on the Rent portal: the conversation's body takes a class while the box has the focus (so that on a phone
 * the desk steps aside). That class must mean only that — 2026-12-08: it was `rp-typing`, the class of the
 * "working on it" dots too, so focusing the box gave the whole conversation the dots' padding, and every <i> in it
 * their size and bounce.
 */
test('the class the conversation takes while the client writes is its own, with no look of its own but the desk stepping aside', () => {
  const tsx = fs.readFileSync(new URL('../src/rent/RentPortal.tsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/rent/rent.css', import.meta.url), 'utf8');
  const cls = /rp-chat-body[^`]*\$\{typing \? '([a-z-]+)'/.exec(tsx)?.[1];
  assert.ok(cls, 'the chat body takes a class while writing');
  const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1]!.split(',').map((s) => s.trim())).filter((s) => new RegExp(`\\.${cls}(?![\\w-])`).test(s));
  assert.ok(selectors.length > 0, `rent.css uses .${cls}`);
  for (const s of selectors) assert.match(s, new RegExp(`^\\.${cls} \\.rp-stage$`), `.${cls} styles something else: "${s}"`);
  // And nothing else in the page is called that.
  assert.equal([...tsx.matchAll(new RegExp(`['" ]${cls}['" ]`, 'g'))].length, 1, `.${cls} is used for something else in the page too`);
});

test('the box stays as it is when it takes a goal: one line that grows with the words, and no outline of its own (2026-12-08)', () => {
  const tsx = fs.readFileSync(new URL('../src/rent/RentPortal.tsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/rent/rent.css', import.meta.url), 'utf8');
  const box = /<textarea\s+ref=\{box\}[\s\S]*?data-rent-box/.exec(tsx)?.[0] ?? '';
  assert.ok(box, 'the box');
  assert.match(box, /rows=\{1\}/, 'one line, whatever is written in it');
  // The office's own look draws an outline round a focused textarea (styles.css); the box's frame shows the focus instead.
  assert.match(css, /\.rp-box textarea:focus-visible\s*\{[^}]*outline:\s*none/);
});
