#!/usr/bin/env node
/**
 * Draws the picture shown while Orchestrator starts (docs/START.md) again:  node scripts/start-drawing.ts
 * After the office's floor plan, its opening camera or anything in apps/desktop/src/start changed. Writes the drawing
 * index.html is built with, and the desktop app's page of the same parts (`apps/desktop/test/start.test.ts` checks both).
 */
import fs from 'node:fs';
import path from 'node:path';
import { drawing } from '../apps/desktop/src/start/draw.ts';
import { startingPage } from '../apps/desktop/start-page.ts';

const desktop = path.join(import.meta.dirname, '../apps/desktop');
const write = (name: string, text: string): void => {
  fs.writeFileSync(path.join(desktop, name), text);
  console.log(`${name}: ${(text.length / 1024).toFixed(1)} KB`);
};
write('src/start/drawing.svg', `${drawing()}\n`);
write('electron/starting.html', startingPage());
