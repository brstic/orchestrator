import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

// On a phone the Projects window kept its 280 px list beside the project, which left the project about 110 px (T-1866).
const css = fs.readFileSync(new URL('../src/hud/panels/kit.css', import.meta.url), 'utf8');
const panel = fs.readFileSync(new URL('../src/hud/panels/projects.tsx', import.meta.url), 'utf8');

/** What stands inside every `@media (max-width: 640px)` of the file. */
const phone = css
  .split('@media (max-width: 640px) {')
  .slice(1)
  .map((part) => part.slice(0, part.indexOf('\n}')))
  .join('\n');

test('Projects on a phone: one column, with the list or the project, never both', () => {
  assert.match(phone, /\.pj-frame \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(phone, /\.pj-frame\[data-view='one'\] > \.pj-side,\s*\.pj-frame\[data-view='list'\] > \.pj-main \{\s*display: none/);
  assert.match(panel, /className="pj-frame" data-view=\{/);
});

test('Projects on a phone: a way back to the list, which a desktop does not show', () => {
  assert.match(panel, /data-projects-back/);
  assert.match(css.slice(0, css.indexOf('@media (max-width: 640px) {\n  .pj-frame')), /\.pj-back \{[^}]*display: none/);
  assert.match(phone, /\.pj-back \{[^}]*display: (inline-)?flex/);
});
