#!/usr/bin/env node
/**
 * Writes the desktop app's first page (docs/START.md) again:  node scripts/starting-page.ts
 * After anything in apps/desktop/src/start or apps/desktop/start-page.ts changed (`apps/desktop/test/start.test.ts` checks it).
 */
import fs from 'node:fs';
import path from 'node:path';
import { startingPage } from '../apps/desktop/start-page.ts';

fs.writeFileSync(path.join(import.meta.dirname, '../apps/desktop/electron/starting.html'), startingPage());
