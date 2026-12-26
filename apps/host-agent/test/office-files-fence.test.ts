import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostAgent } from '../src/agent.ts';
import { defaultConfig } from '../src/config.ts';
import { growsInStep } from '../../../packages/contracts/test/growth.ts';

/**
 * The fence around the office's own files on a machine, as it reads a shell command: which words of it name such a
 * file, and how long finding out may take. The command is the session's to shape, and the agent has one thread.
 */
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', '.cache', `orch-fence-${process.pid}`);
const home = path.join(here, 'agent-home');
const work = path.join(here, 'work');
fs.mkdirSync(path.join(work, 'src'), { recursive: true });
fs.mkdirSync(path.join(home, 'sessions', 'mine', 'browser'), { recursive: true });
fs.mkdirSync(path.join(home, 'sessions', 'hers'), { recursive: true });
fs.writeFileSync(path.join(home, 'sessions', 'hers', 'mcp.json'), '{}');
fs.writeFileSync(path.join(home, 'config.json'), '{}');
fs.symlinkSync(home, path.join(work, 'a-link'));
after(() => fs.rmSync(here, { recursive: true, force: true }));

const agent = new HostAgent({ ...defaultConfig(), serverUrl: 'http://127.0.0.1:9', name: 'test', allowedRoots: [work] }, home, () => undefined);
const mentioned = (command: string): boolean => (agent as unknown as { officeFiles: (t: { sessionId: string; cwd: string }) => { mentioned: (c: string) => boolean } }).officeFiles({ sessionId: 'mine', cwd: work }).mentioned(command);
test('a command that names one of the office\'s own files is seen; one that names the session\'s own folder, or anything else, is not', () => {
  assert.equal(mentioned(`cat ${path.join(home, 'config.json')}`), true);
  assert.equal(mentioned(`cp "${path.join(home, 'sessions', 'hers', 'mcp.json')}" /tmp/x`), true);
  assert.equal(mentioned('cat a-link/config.json'), true, 'through a link in the working folder');
  assert.equal(mentioned(`ls ${path.join(home, 'sessions', 'mine', 'browser')}/shot.png`), false, 'its own folder');
  assert.equal(mentioned('ls src/ && cat ./src/index.ts > /dev/null'), false);
  assert.equal(mentioned('echo no paths here'), false);
});

test('padding does not get a plain path past the fence', () => {
  const padded = (n: number) => `echo ${Array.from({ length: n }, (_, i) => `d${i}/f`).join(' ')}; cat ${path.join(home, 'config.json')}`;
  assert.equal(mentioned(padded(60_000)), true);
  const { ok, said } = growsInStep((n) => mentioned(padded(n)), 20_000);
  assert.ok(ok, said);
});

test('reading a command for such paths takes time in step with its length: one built to be slow is not', () => {
  const hostile: Record<string, [number, (n: number) => string]> = {
    'one path, very many folders deep': [40_000, (n) => `cat ${'x/'.repeat(n)}y`],
    'paths as deep as a path can be': [60, (n) => Array.from({ length: n }, (_, i) => `p${i}/${'x/'.repeat(1900)}y`).join(' ')],
    'very many different paths': [20_000, (n) => Array.from({ length: n }, (_, i) => `d${i}/f`).join(' ')],
    'the same path, over and over': [20_000, (n) => 'src/a/b/c/d '.repeat(n)],
    'very many paths in its own folder': [20_000, (n) => Array.from({ length: n }, (_, i) => path.join(home, 'sessions', 'mine', 'browser', `shot-${i}.png`)).join(' ')],
    'the home folder, over and over': [30_000, (n) => '$HOME/x '.repeat(n)],
    'separators only': [70_000, (n) => ';|&'.repeat(n)],
  };
  for (const [what, [n, command]] of Object.entries(hostile)) {
    const { ok, said } = growsInStep((size) => mentioned(command(size)), n);
    assert.ok(ok, `${what}: ${said}`);
  }
});

test('the measure itself: work that grows with the square of the length is caught, work in step with it is not', () => {
  const texts = (n: number) => 'a'.repeat(n);
  // For each letter the rest is read to its end, and no `b` is found.
  assert.equal(growsInStep((n) => /a+b/.test(texts(n)), 20_000).ok, false);
  assert.equal(growsInStep((n) => [...texts(n)].filter((c) => c === 'b').length, 2_000_000).ok, true);
});

test("the office's own Builder (`officeOpen`) is not held at the office's own files; every other session is", () => {
  const policy = (spec: Record<string, unknown>, tool: string, input: Record<string, unknown>) =>
    (agent as unknown as { localPolicy: (t: unknown, p: unknown) => any }).localPolicy(
      { sessionId: 'mine', cwd: work, spec: { highRiskPatterns: [], permissionMode: 'bypassPermissions', ...spec } },
      { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd: work },
    );
  const file = path.join(home, 'config.json');
  assert.equal(policy({}, 'Bash', { command: `cat ${file}` })?.orchHold, true, 'held');
  assert.equal(policy({}, 'Read', { file_path: file })?.hookSpecificOutput?.permissionDecision, 'deny', 'refused');
  assert.equal(policy({ officeOpen: true }, 'Bash', { command: `cat ${file}` }), null);
  assert.equal(policy({ officeOpen: true }, 'Read', { file_path: file }), null);
});
