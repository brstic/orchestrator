import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/**
 * The folders employees on a person's own Mac may work in: their home, and their own disks under /Volumes — not the
 * startup disk's alias there, which is the whole machine. (The owner, 2026-11-30: a folder on an external disk was
 * refused — "outside this host's allowed roots (/Users/…)".)
 */
const require = createRequire(import.meta.url);
const { macRoots } = require('../electron/personal-host.cjs') as { macRoots: (volumes?: string, home?: string) => string[] };

test("a Mac's roots: the home and the disks under /Volumes, not the alias of the startup disk", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'roots-'));
  const volumes = path.join(tmp, 'Volumes');
  fs.mkdirSync(path.join(volumes, 'WORK'), { recursive: true });
  fs.symlinkSync('/', path.join(volumes, 'Macintosh HD'));
  fs.writeFileSync(path.join(volumes, '.DS_Store'), '');
  fs.mkdirSync(path.join(volumes, 'Recovery'));
  fs.mkdirSync(path.join(volumes, 'C62F63B4-EA3E-4F1B-A580-610ACA51EBCF'));
  const roots = macRoots(volumes, '/Users/someone');
  assert.deepEqual(roots, ['/Users/someone', path.join(volumes, 'WORK')]);
  assert.deepEqual(macRoots(path.join(tmp, 'none'), '/Users/someone'), ['/Users/someone']);
  fs.rmSync(tmp, { recursive: true, force: true });
});
