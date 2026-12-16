import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine } from '@orchestrator/orchestration';
import { cannotRelease, releaseStatus, underWay } from '../src/release.ts';

/** Put live, the office's side (docs/plans/BUILDERS.md, phase 5): who it is refused for, and how a release is read. */
test('Put live is from a Builder on the office\'s own machine; one under way is not started twice; a stale one is not under way', () => {
  const agents = { rpc: async () => ({}), isOnline: () => true, respondHook: () => true, disconnect: () => undefined } as any;
  const eng = new Engine({ store: new Store(':memory:'), agents, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const host = (id: string, local: boolean): Host => ({ id, name: id, status: 'online', info: null, resources: null, enrolledAt: new Date().toISOString(), lastSeenAt: null, revokedAt: null, local });
  eng.core.put('host', host('server', true));
  eng.core.put('host', host('laptop', false));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  const dev = eng.employees.create({ name: 'Dev', roleKey: 'backend', hostId: 'server', workingDir: dir });
  const away = eng.employees.create({ name: 'Away', roleKey: 'builder', hostId: 'laptop', workingDir: dir });
  const iris = eng.employees.create({ name: 'Iris', roleKey: 'builder', hostId: 'server', workingDir: dir });
  assert.match(cannotRelease(eng, dev.id, dir)!, /not a Builder/);
  assert.match(cannotRelease(eng, away.id, dir)!, /works on another machine/);
  assert.match(cannotRelease(eng, iris.id, dir)!, process.platform === 'linux' ? /no clone of the repository/ : /Linux with systemd/);

  assert.deepEqual(releaseStatus(dir), { status: null, log: [] });
  const now = Date.parse('2026-12-16T23:00:00Z');
  const s = { phase: 'building', step: 'Building', version: 'v', build: 'b', startedAt: '2026-12-16T22:50:00Z', endedAt: null } as const;
  assert.equal(underWay(s, now), true);
  assert.equal(underWay({ ...s, startedAt: '2026-12-16T21:00:00Z' }, now), false, 'a release silent for long died with its service');
  assert.equal(underWay({ ...s, phase: 'live' }, now), false);
  fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify(s));
  fs.writeFileSync(path.join(dir, 'release.log'), 'a\nb\n');
  assert.deepEqual(releaseStatus(dir), { status: s, log: ['a', 'b'] });
  fs.rmSync(dir, { recursive: true });
});
