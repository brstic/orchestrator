import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planClaudeLaunch, syncedPlugins } from '../src/index.ts';

/** The plugins of the owner's claude.ai account, left out of an employee's session (`docs/EFFICIENCY.md`). */
const spec = (over: Record<string, unknown> = {}) =>
  ({ displayName: 'Xenon', cwd: '/w', mode: 'interactive_cli', model: null, permissionMode: 'default', permissions: { allow: [], deny: [], ask: [] }, allowedTools: [], disallowedTools: [], appendSystemPrompt: '', mcp: null, strictMcp: true, highRiskPatterns: [], claudeSessionId: 's-1', resume: false, env: {}, cols: 100, rows: 30, ...over }) as any;
const settings = (over: Record<string, unknown>, plugins: string[] | null) =>
  JSON.parse(planClaudeLaunch({ claudeBin: 'claude', spec: spec(over), sessionId: 's', sessionDir: '/srv/s', hookSocket: '/srv/sock', hookToken: 't', claudeVersion: '2.1.358', approvalWaitSeconds: 60, syncedPlugins: plugins }).files.find((f) => f.path.endsWith('settings.json'))!.content);

test('the plugins an account folder holds: each once, whatever its versions, from every account in it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(syncedPlugins(dir), [], 'an account without any');
  for (const p of ['one/sales', 'one/sales~g2', 'one/figma~g12', 'one/.trash', 'two/legal']) fs.mkdirSync(path.join(dir, 'plugins/synced', p), { recursive: true });
  for (const f of ['sales.meta.json', 'figma~g12.meta.json', '.last-complete-round']) fs.writeFileSync(path.join(dir, 'plugins/synced/one', f), '{}');
  fs.writeFileSync(path.join(dir, 'plugins/synced/one/manifest.json'), JSON.stringify({ plugins: [{ name: 'sales' }, { name: 'on-its-way' }, {}, null] }));
  fs.writeFileSync(path.join(dir, 'plugins/synced/two/manifest.json'), 'half a fi');
  assert.deepEqual(syncedPlugins(dir), ['figma', 'legal', 'on-its-way', 'sales']);
});

test('switched off by name in the session’s own settings, only when the office says so', () => {
  const off = settings({ noSyncedPlugins: true }, ['figma', 'sales']);
  assert.deepEqual(off.enabledPlugins, { 'figma@synced': false, 'sales@synced': false });
  assert.equal(off.syncClaudeAiPlugins, undefined, 'that one would take them from the owner’s own sessions too');
  assert.equal(settings({}, ['figma']).enabledPlugins, undefined);
  assert.equal(settings({ noSyncedPlugins: true }, []).enabledPlugins, undefined);
  assert.equal(settings({ noSyncedPlugins: true }, null).enabledPlugins, undefined);
});

test('the Artifact tool goes with them: Claude Code adds it, and its server, in spite of --strict-mcp-config', () => {
  assert.equal(settings({ noSyncedPlugins: true }, []).enableArtifact, false, 'also for an account without plugins');
  assert.equal(settings({ noSyncedPlugins: true }, null).enableArtifact, false);
  assert.equal('enableArtifact' in settings({}, ['figma']), false, 'left to the account where the office does not say so');
});
