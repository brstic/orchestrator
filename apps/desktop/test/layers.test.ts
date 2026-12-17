import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/**
 * Every window is drawn over the office chat (the owner, 2026-12-17: "the chat goes over the windows and cuts into
 * them — every window must be above the chat"). Read from the stylesheets as they are.
 */
const css = ['../src/styles.css', '../src/redesign.css'].map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
const z = (selector: string): number => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)${esc}\\s*\\{[^}]*?z-index:\\s*(\\d+)`).exec(css);
  assert.ok(m, `no z-index for ${selector}`);
  return Number(m[1]);
};

test('the office chat (bottom left) is under every window: the side panel, a window over the office', () => {
  const chat = z('.left-dock');
  assert.ok(chat < z('.side'), `.left-dock ${chat} must be under .side ${z('.side')}`);
  assert.ok(chat < z('.win-backdrop'), `.left-dock ${chat} must be under .win-backdrop ${z('.win-backdrop')}`);
});
