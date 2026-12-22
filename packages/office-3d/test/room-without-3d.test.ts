import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

/**
 * A phone's page and the chat view must not download three.js (docs/PHONE.md): what they take from this package comes
 * from `room.ts`, and nothing it reaches may import the 3D libraries. Read from the imports themselves — a bundler
 * brings a library along for one import, however deep.
 */
const src = path.resolve(import.meta.dirname, '../src');

function reached(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const go = (file: string) => {
    if (seen.has(file)) return;
    const text = fs.readFileSync(file, 'utf8');
    const froms = [...text.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;]*?\sfrom\s+)?'([^']+)'/gm)].map((m) => m[1]!);
    seen.set(file, froms);
    for (const f of froms) if (f.startsWith('.')) go(path.resolve(path.dirname(file), f));
  };
  go(entry);
  return seen;
}

test('nothing the room without its drawing reaches imports three.js or React Three Fiber', () => {
  const all = reached(path.join(src, 'room.ts'));
  assert.ok(all.size > 8, 'the imports were followed');
  const bad = [...all].flatMap(([file, froms]) => froms.filter((f) => /^(three|@react-three)(\/|$)/.test(f)).map((f) => `${path.relative(src, file)} → ${f}`));
  assert.deepEqual(bad, []);
});

test('the desktop app takes the room, not the scene, everywhere but in what draws it', () => {
  const desk = path.resolve(src, '../../../apps/desktop/src');
  const draws = new Set(['App.tsx', 'hud/panels/character.tsx', 'entrance/Stage.tsx', 'rent/AgentStage.tsx']);
  const found: string[] = [];
  for (const f of fs.readdirSync(desk, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(f) || draws.has(f)) continue;
    if (/^import\s+(?!type\b)[^;]*from '(@orchestrator\/office-3d(\/parts)?|three|@react-three\/[^']+)'/m.test(fs.readFileSync(path.join(desk, f), 'utf8'))) found.push(f);
  }
  assert.deepEqual(found, []);
});
