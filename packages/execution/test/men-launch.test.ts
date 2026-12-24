import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MEN_INSTRUCTIONS, SKILL_WORDS_CHARS, findMen, planClaudeLaunch } from '../src/index.ts';

/**
 * MEN in a session (`docs/MEN.md`): its hooks beside the office's own (never in place of them), its tools, its store
 * and its words — only when the office offers it (`spec.men`) and the machine has it.
 */
const spec = (over: Record<string, unknown> = {}) =>
  ({ displayName: 'Xenon Panel', cwd: '/w', mode: 'interactive_cli', model: null, permissionMode: 'default', permissions: { allow: [], deny: [], ask: [] }, allowedTools: [], disallowedTools: [], appendSystemPrompt: 'You are Xenon.', mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, strictMcp: true, highRiskPatterns: [], claudeSessionId: 's-1', resume: false, env: {}, cols: 100, rows: 30, ...over }) as any;
const men = { command: '/opt/men bin/men', home: '/srv/agent/men' };
const launch = (over: Record<string, unknown>, claudeVersion: string | null = '2.1.302', withMen: typeof men | null = men) =>
  planClaudeLaunch({ claudeBin: '/usr/bin/claude', spec: spec(over), sessionId: 'sess-1', sessionDir: '/srv/agent/sessions/sess-1', hookSocket: '/srv/agent/sock', hookToken: 't', claudeVersion, approvalWaitSeconds: 60, men: withMen });
const file = (p: ReturnType<typeof launch>, name: string) => JSON.parse(p.files.find((f) => f.path.endsWith(name))!.content);

test('offered MEN on a machine that has it: its hooks beside the office\'s, its tools, its store, its words', () => {
  const p = launch({ men: true });
  const settings = file(p, 'settings.json');
  // Each event keeps the office's own hook first; MEN's comes after it.
  for (const ev of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd']) {
    const list = settings.hooks[ev];
    assert.equal(list.length, 2, ev);
    assert.doesNotMatch(list[0].hooks[0].command, /men'? hook/, `${ev}: the office's own first`);
    assert.equal(list[1].hooks[0].command, `'/opt/men bin/men' hook ${ev} --global --men-managed`);
  }
  assert.equal(settings.hooks.PreToolUse[1].matcher, 'Edit|Write|MultiEdit|NotebookEdit|Bash');
  assert.equal(settings.hooks.PreCompact.length, 1, "an event only MEN listens to");
  assert.ok(!p.hookEvents.includes('PreCompact'), "the office's own events are what it was told of");
  assert.ok(settings.permissions.allow.includes('mcp__men'));
  const mcp = file(p, 'mcp.json');
  assert.deepEqual(mcp.mcpServers.men, { type: 'stdio', command: men.command, args: ['mcp', '--men-managed'], env: { MEN_HOME: men.home, MEN_VAULT_KEYSTORE: 'off' } });
  assert.ok(p.argv.includes(`MEN_HOME=${men.home}`) && p.argv.includes('MEN_VAULT_KEYSTORE=off'));
  const prompt = p.argv[p.argv.indexOf('--append-system-prompt') + 1]!;
  assert.ok(prompt.startsWith('You are Xenon.') && prompt.endsWith(MEN_INSTRUCTIONS));
  assert.doesNotMatch(MEN_INSTRUCTIONS, /men_vault/, "MEN's vault is off on an office machine");
});

test("an account folder that has MEN's hooks itself: the office's are written the same, so Claude Code runs them once", () => {
  // `men integrate` writes the path bare. Quoted, the same hook was another command: every one ran twice, and the
  // handoff at a session's start was put into the conversation twice.
  const bare = { command: '/home/someone/.local/bin/men', home: '/srv/agent/men' };
  const settings = file(launch({ men: true }, '2.1.302', bare), 'settings.json');
  for (const ev of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'PreCompact']) {
    assert.equal(settings.hooks[ev].at(-1).hooks[0].command, `/home/someone/.local/bin/men hook ${ev} --global --men-managed`);
  }
});

test('the list of skills every conversation carries keeps the names and the beginning of each description', () => {
  assert.equal(file(launch({}), 'settings.json').skillListingMaxDescChars, SKILL_WORDS_CHARS);
  assert.ok(SKILL_WORDS_CHARS >= 150 && SKILL_WORDS_CHARS <= 400);
});

test('not offered, or not on this machine: nothing of MEN', () => {
  for (const p of [launch({}), launch({ men: false }), launch({ men: true }, '2.1.302', null)]) {
    const settings = file(p, 'settings.json');
    assert.ok(Object.values(settings.hooks).every((l: any) => l.length === 1), 'only the office\'s hooks');
    assert.equal(settings.hooks.PreCompact, undefined);
    assert.ok(!settings.permissions.allow.includes('mcp__men'));
    assert.equal(file(p, 'mcp.json').mcpServers.men, undefined);
    assert.ok(!p.argv.some((a) => a.startsWith('MEN_HOME=')));
    assert.equal(p.argv[p.argv.indexOf('--append-system-prompt') + 1], 'You are Xenon.');
  }
});

test("an older Claude Code: only the events it has", () => {
  const settings = file(launch({ men: true }, '2.1.100'), 'settings.json');
  assert.equal(settings.hooks.PermissionDenied, undefined);
  assert.equal(settings.hooks.PostToolUseFailure.length, 2);
  const unknown = file(launch({ men: true }, null), 'settings.json');
  assert.equal(unknown.hooks.PostToolUseFailure, undefined, 'version unknown: the oldest events only');
  assert.equal(unknown.hooks.PreCompact.length, 1);
});

test('MEN on the machine is found where it is installed, and only if it answers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-men-'));
  try {
    assert.equal(findMen({}, dir), null);
    const bin = path.join(dir, '.local', 'bin', 'men');
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, '#!/bin/sh\necho "men 0.1.0"\n', { mode: 0o755 });
    assert.deepEqual(findMen({}, dir), { command: bin, version: '0.1.0' });
    const broken = path.join(dir, 'broken');
    fs.writeFileSync(broken, '#!/bin/sh\nexit 3\n', { mode: 0o755 });
    assert.deepEqual(findMen({ ORCH_MEN: broken }, dir), { command: bin, version: '0.1.0' }, 'one that does not answer is passed over');
    assert.equal(findMen({ ORCH_MEN: 'off' }, dir), null, 'switched off (the test offices: a machine with MEN made every scripted session run it)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
