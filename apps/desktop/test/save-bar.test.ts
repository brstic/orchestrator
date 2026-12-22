import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

// The save bars had a fixed dark background under text in the theme's colour: unreadable in the light theme (T-1864).
const css = ['kit.css', 'panels-company.css'].map((f) => fs.readFileSync(new URL(`../src/hud/panels/${f}`, import.meta.url), 'utf8')).join('\n');

for (const bar of ['.pf-save', '.k-savebar', '.use-save']) {
  test(`${bar}: its background is the theme's, not a colour of its own`, () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(',').some((s) => s.trim().split('\n').pop() === bar));
    const backgrounds = rules.flatMap((m) => [...m[2]!.matchAll(/background(?:-color)?:\s*([^;]+);/g)].map((b) => b[1]!));
    assert.ok(backgrounds.length > 0, 'it has a background');
    for (const b of backgrounds) assert.match(b, /var\(--/);
  });
}
