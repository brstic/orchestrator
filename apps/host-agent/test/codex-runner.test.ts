import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexConfig, errorLine, forbidden, imageOf } from '../src/codex-runner.ts';

/** What a Codex worker is stopped for when it starts it anyway (`codex-runner.ts`, `forbidden`). */
const scratch = '/tmp/orch-session/codex-scratch';

test('a command, a web search or an image from the disk stops the worker', () => {
  assert.match(forbidden({ type: 'commandExecution', command: 'ls' }, scratch)!, /run a command/);
  assert.match(forbidden({ type: 'webSearch', query: 'x' }, scratch)!, /search the web/);
  assert.match(forbidden({ type: 'imageView', path: '/etc/x.png' }, scratch)!, /open a file/);
});

test('its own file changes may be in its scratch folder only', () => {
  assert.equal(forbidden({ type: 'fileChange', changes: [{ path: 'notes.md' }, { path: `${scratch}/a/b.txt` }] }, scratch), null);
  assert.match(forbidden({ type: 'fileChange', changes: [{ path: '../../home/x' }] }, scratch)!, /outside/);
  assert.match(forbidden({ type: 'fileChange', changes: [{ path: '/etc/hosts' }] }, scratch)!, /outside/);
});

test('its scratch folder counts as itself whichever way it is written (through a link or not)', () => {
  assert.equal(forbidden({ type: 'fileChange', changes: [{ path: '/private/tmp/orch-session/codex-scratch/a.txt' }] }, [scratch, '/private/tmp/orch-session/codex-scratch']), null);
  assert.match(forbidden({ type: 'fileChange', changes: [{ path: '/private/tmp/elsewhere/a.txt' }] }, [scratch, '/private/tmp/orch-session/codex-scratch'])!, /outside/);
});

test('what it may do passes', () => {
  for (const type of ['agentMessage', 'reasoning', 'mcpToolCall', 'userMessage', 'plan']) assert.equal(forbidden({ type }, scratch), null, type);
});

/**
 * Codex 0.178 splits a `-c` key at every dot, inside quotes too, and stops with "unknown configuration field" — exit 1
 * before anything starts. A worker's scratch folder is always under a dotted folder (`~/.orchestrator/…`,
 * `~/.orchestrator-office/…`), so a key naming it stopped every Codex employee on a machine the office had installed
 * the newest Codex on. Folder names go in values, which Codex reads as TOML.
 */
test('no folder is named in a configuration key, so a dot in it cannot break Codex', () => {
  const dotted = '/home/someone/.orchestrator/offices/abc/agent/sessions/s1/codex-scratch';
  const config = codexConfig({ scratch: dotted, specPath: '/home/someone/.orchestrator/x/spec.json', effort: null, mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, execPath: '/usr/bin/node', entry: '/home/someone/.orchestrator/cli.js', electron: false });
  for (const entry of config) {
    const key = entry.slice(0, entry.indexOf('='));
    assert.doesNotMatch(key, /["']/, `a key with a quoted part: ${key}`);
  }
  // Still told that the scratch folder is not a trusted project.
  const projects = config.find((c) => c.startsWith('projects='));
  assert.equal(projects, `projects={ ${JSON.stringify(dotted)} = { trust_level = "untrusted" } }`);
});

test('Codex itself is offered attach_file only with a terminal; get_task_files and vault_read never (T-1788)', () => {
  const base = { scratch: '/s', specPath: '/x/spec.json', effort: null, mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, execPath: '/usr/bin/node', entry: '/cli.js', electron: false };
  const disabled = (shell: boolean) => JSON.parse(codexConfig({ ...base, shell }).find((c) => c.startsWith('mcp_servers.orchestrator.disabled_tools='))!.split('=').slice(1).join('='));
  assert.deepEqual(disabled(false), ['attach_file', 'get_task_files', 'vault_read']);
  assert.deepEqual(disabled(true), ['get_task_files', 'vault_read']);
});

test('when Codex stops at once, its own reason is kept — without anything that looks like a token', () => {
  assert.equal(errorLine('\x1b[31mError: ERR unknown configuration field `projects.*.x"` for -c/--config.\x1b[0m'), 'ERR unknown configuration field `projects.*.x"` for -c/--config.');
  assert.equal(errorLine('Error: bad token sk-abcdefghijklmnopqrstuvwxyz0123456789'), 'bad token …');
  assert.equal(errorLine('2026-12-16T16:15:45Z ERROR rmcp::transport::worker: worker quit'), null);
});

/** A picture Codex made (its `imageGeneration` item): taken from where Codex saved it, or from the item itself. */
test('a picture Codex made is taken from its own folder or the item, and nothing else is', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
  const saved = path.join(home, 'generated_images', 't1', 'exec-1.png');
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.writeFileSync(saved, png);
  assert.deepEqual(imageOf({ type: 'imageGeneration', status: 'completed', savedPath: saved, result: '' }, home), png);
  // Not saved: the picture in the item.
  assert.deepEqual(imageOf({ type: 'imageGeneration', status: 'completed', result: png.toString('base64') }, home), png);
  // A path outside Codex's pictures is not read — not even to a picture.
  const outside = path.join(home, 'elsewhere.png');
  fs.writeFileSync(outside, png);
  assert.equal(imageOf({ type: 'imageGeneration', status: 'completed', savedPath: outside, result: '' }, home), null);
  assert.equal(imageOf({ type: 'imageGeneration', status: 'completed', savedPath: path.join(home, 'generated_images', '..', 'auth.json'), result: '' }, home), null);
  // Not a picture, failed, or still being made: nothing.
  assert.equal(imageOf({ type: 'imageGeneration', status: 'completed', result: Buffer.from('not a picture').toString('base64') }, home), null);
  assert.equal(imageOf({ type: 'imageGeneration', status: 'failed', result: png.toString('base64') }, home), null);
  assert.equal(imageOf({ type: 'imageGeneration', status: 'in_progress', result: '' }, home), null);
});
