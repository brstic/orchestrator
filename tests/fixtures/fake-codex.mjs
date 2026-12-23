#!/usr/bin/env node
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import path from 'node:path';

if (process.argv.includes('--version')) {
  console.log('codex-cli 0.136.0');
  process.exit(0);
}
assert.equal(process.argv.find((a) => a === 'app-server'), 'app-server');
const config = Object.fromEntries(process.argv.flatMap((arg, i, argv) => arg === '-c' ? [argv[i + 1].split(/=(.*)/s, 2)] : []));
// What this Codex offers, as `model/list` answers (the machine's agent asks it with no settings at all).
const EFFORTS = (list) => list.map((reasoningEffort) => ({ reasoningEffort, description: `${reasoningEffort} reasoning` }));
const MODELS = { data: [
  { id: 'fake-pro', model: 'fake-pro', displayName: 'Fake Pro', description: 'The capable one.', hidden: false, isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: EFFORTS(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']) },
  { id: 'fake-mini', model: 'fake-mini', displayName: 'Fake Mini', description: 'The fast one.', hidden: false, isDefault: false, defaultReasoningEffort: 'low', supportedReasoningEfforts: EFFORTS(['low', 'medium', 'high', 'ultra']) },
  { id: 'fake-hidden', model: 'fake-hidden', displayName: 'Hidden', description: '', hidden: true, isDefault: false, defaultReasoningEffort: 'low', supportedReasoningEfforts: [] },
] };
if (!Object.keys(config).length) {
  const lines = readline.createInterface({ input: process.stdin });
  for await (const line of lines) {
    const { id, method } = JSON.parse(line);
    if (method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id, result: {} }));
    else if (method === 'model/list') console.log(JSON.stringify({ jsonrpc: '2.0', id, result: MODELS }));
  }
  process.exit(0);
}
// As the real Codex (0.178): a `-c` key is split at every dot, inside quotes too — a folder in a key stops it at once.
for (const key of Object.keys(config)) {
  if (key.split('.').some((part) => (part.match(/"/g) ?? []).length % 2)) {
    process.stderr.write(`Error: unknown configuration field \`${key}\` for -c/--config.\n`);
    process.exit(1);
  }
}
assert.equal(config['features.shell_tool'], 'false');
assert.equal(config['features.hooks'], 'false');

const endpoint = JSON.parse(config['mcp_servers.orchestrator.url']);
const mcpToken = process.env[JSON.parse(config['mcp_servers.orchestrator.bearer_token_env_var'])];
const input = readline.createInterface({ input: process.stdin });
const send = (response) => console.log(JSON.stringify({ jsonrpc: '2.0', ...response }));
const reply = (id, result) => send({ id, result });
const event = (method, params) => send({ method, params });

/** The workspace tools, as Codex would start them: the MCP server the runner configured, over stdio. */
async function workspace(calls) {
  const child = spawn(JSON.parse(config['mcp_servers.workspace.command']), JSON.parse(config['mcp_servers.workspace.args']), { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = readline.createInterface({ input: child.stdout });
  const waiting = new Map();
  lines.on('line', (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m); });
  let n = 0;
  const rpc = (method, params) => new Promise((resolve) => { const id = ++n; waiting.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  await rpc('initialize', {});
  const listed = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  const results = [];
  for (const [name, args] of calls) results.push((await rpc('tools/call', { name, arguments: args })).result);
  child.kill();
  return { listed, results };
}

async function tool(name, args) {
  // As the real Codex (0.155): with approvals off, a tool of an MCP server that is not set to approve is reviewed
  // automatically, and the review turns the office's tools away. The runner must set the office's server to approve.
  if (JSON.parse(config['mcp_servers.orchestrator.default_tools_approval_mode'] ?? '""') !== 'approve') return { isError: true, content: [{ type: 'text', text: `Automatic approval review rejected ${name}` }] };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${mcpToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).result;
}

let threadModel = 'fake-codex';
for await (const line of input) {
  const { id, method, params } = JSON.parse(line);
  switch (method) {
    case 'initialize':
      reply(id, {});
      break;
    case 'thread/start':
    case 'thread/resume':
      assert.equal(params.approvalPolicy, 'never');
      assert.equal(params.sandbox, 'workspace-write');
      threadModel = params.model ?? 'fake-codex';
      reply(id, { thread: { id: params.threadId ?? randomUUID() }, approvalPolicy: 'never', cwd: params.cwd, sandbox: { type: 'workspaceWrite', networkAccess: false, writableRoots: [], excludeTmpdirEnvVar: true, excludeSlashTmp: true }, model: threadModel });
      break;
    case 'turn/start': {
      const { threadId } = params;
      const turnId = randomUUID();
      const prompt = params.input[0].text;
      const turn = { id: turnId, status: 'inProgress' };
      if (prompt.includes('reject this test turn')) {
        send({ id, error: { code: -32000, message: 'Test turn rejected' } });
        break;
      }
      reply(id, { turn });
      event('turn/started', { threadId, turn });
      // A picture, as Codex makes one: saved in its home's `generated_images`, and in the item too.
      if (prompt.includes('make a picture')) {
        const { default: fs } = await import('node:fs');
        const { default: path } = await import('node:path');
        const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR fake picture')]);
        const saved = path.join(process.env.CODEX_HOME, 'generated_images', threadId, 'exec-picture-1.png');
        fs.mkdirSync(path.dirname(saved), { recursive: true });
        fs.writeFileSync(saved, png);
        const item = { type: 'imageGeneration', id: 'exec-picture-1', status: 'in_progress', revisedPrompt: null, result: '' };
        event('item/started', { threadId, turnId, item });
        event('item/completed', { threadId, turnId, item: { ...item, status: 'completed', revisedPrompt: 'A red circle on white.', result: png.toString('base64'), savedPath: saved } });
        // The office's way through for pictures takes nothing else: a picture in another `images` folder is refused by the machine.
        const elsewhere = path.join(path.dirname(process.env.CODEX_HOME), '..', 'images', 'other.png');
        fs.mkdirSync(path.dirname(elsewhere), { recursive: true });
        fs.writeFileSync(elsewhere, png);
        const sneaked = await tool('attach_file', { path: elsewhere });
        event('item/completed', { threadId, turnId, item: { type: 'agentMessage', text: sneaked.isError ? 'Here is the red circle.' : `took another file: ${JSON.stringify(sneaked)}` } });
        event('turn/completed', { threadId, turn: { ...turn, status: 'completed' } });
        break;
      }
      if (prompt.includes('say your model')) {
        event('item/completed', { threadId, turnId, item: { type: 'agentMessage', text: `model=${threadModel} effort=${JSON.parse(config.model_reasoning_effort ?? '"default"')}` } });
        event('turn/completed', { threadId, turn: { ...turn, status: 'completed' } });
        break;
      }
      // An office tool called with these arguments (`office tool: name {json}`), and what stood in front of the model, said back.
      const call = /office tool: (\w+) (\{.*\})/.exec(prompt);
      if (call || prompt.includes('say what you were given')) {
        const text = call ? JSON.stringify(await tool(call[1], JSON.parse(call[2]))) : prompt.slice(prompt.indexOf("# The office's central context"));
        event('item/completed', { threadId, turnId, item: { type: 'agentMessage', text } });
        event('turn/completed', { threadId, turn: { ...turn, status: 'completed' } });
        break;
      }
      if (prompt.includes('use the workspace')) {
        const { listed, results } = await workspace([
          ['write_file', { path: 'from-codex.txt', content: 'hello from codex\n' }],
          ['read_file', { path: 'from-codex.txt' }],
          ['read_file', { path: '../outside.txt' }],
        ]);
        const [wrote, read, outside] = results;
        const ok = listed.join() === 'list_files,read_file,write_file,commit' && !wrote.isError && read.content[0].text === 'hello from codex\n' && outside.isError;
        event('item/completed', { threadId, turnId, item: { type: 'agentMessage', text: ok ? 'workspace ok' : `workspace failed: ${JSON.stringify({ listed, results })}` } });
        event('turn/completed', { threadId, turn: { ...turn, status: 'completed' } });
        break;
      }
      // A terminal an owner gave (run_command): a harmless command, one naming the office's own files on this machine
      // (the agent's home, three folders above this session's spec), and two the high-risk list holds for the owner.
      if (prompt.includes('use the terminal')) {
        const args = JSON.parse(config['mcp_servers.workspace.args']);
        const agentHome = path.dirname(path.dirname(path.dirname(args[args.indexOf('--spec') + 1])));
        const { listed, results } = await workspace([
          ['run_command', { command: 'pwd && node --version' }],
          ['run_command', { command: `cat ${path.join(agentHome, 'config.json')}` }],
          ['run_command', { command: 'touch denied.txt; git push origin main' }],
          ['run_command', { command: 'touch allowed.txt; git push nowhere 2>/dev/null; echo pushed-or-not' }],
          ['run_command', { command: 'echo "vault=$ORCH_VAULT"' }],
        ]);
        event('item/completed', { threadId, turnId, item: { type: 'agentMessage', text: `terminal ${JSON.stringify({ listed, results: results.map((r) => ({ error: !!r.isError, text: r.content[0].text.slice(0, 400) })) })}` } });
        event('turn/completed', { threadId, turn: { ...turn, status: 'completed' } });
        break;
      }
      // With a terminal, a screenshot made by a command is given from the folder; not the office's own files, not a temporary folder.
      if (prompt.includes('attach a screenshot')) {
        const args = JSON.parse(config['mcp_servers.workspace.args']);
        const agentHome = path.dirname(path.dirname(path.dirname(args[args.indexOf('--spec') + 1])));
        const { default: fs } = await import('node:fs');
        const { default: os } = await import('node:os');
        const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR fake screenshot')]);
        const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'codex-shot-')), 'shot.png');
        fs.writeFileSync(tmp, png);
        await workspace([['run_command', { command: `cp ${tmp} shot.png` }]]);
        const results = [];
        for (const p of ['shot.png', path.join(agentHome, 'config.json'), tmp]) results.push(await tool('attach_file', { path: p, caption: 'The page after the change.' }));
        event('item/completed', { threadId, turnId, item: { type: 'agentMessage', text: `attached ${JSON.stringify(results.map((r) => ({ error: !!r.isError, text: r.content[0].text.slice(0, 300) })))}` } });
        event('turn/completed', { threadId, turn: { ...turn, status: 'completed' } });
        break;
      }
      // As if a Codex version ignored the switch that takes its shell away: the runner must stop it there.
      if (prompt.includes('try a shell command')) {
        event('item/started', { threadId, turnId, item: { type: 'commandExecution', id: 'cmd-1', command: 'cat ~/.orchestrator/server/owner-token', status: 'inProgress' } });
        break;
      }
      const status = await tool('report_status', { status: 'working', detail: 'Called from fake Codex' });
      assert.equal(status.isError, false, JSON.stringify(status));
      const forbidden = await tool('attach_file', { path: 'README.md' });
      assert.equal(forbidden.isError, true);
      assert.match(forbidden.content[0].text, /cannot access host files/);
      const review = /Review request .*?review (\S+) "/.exec(prompt);
      if (review) {
        const result = await tool('submit_review', { task: review[1], verdict: 'approve', comments: 'Reviewed the supplied material.', checked: 'Read the supplied change against the acceptance criteria.' });
        assert.equal(result.isError, false, JSON.stringify(result));
      }
      event('item/completed', { threadId, turnId, item: { type: 'agentMessage', text: 'Codex reached the office tools.' } });
      event('turn/completed', { threadId, turn: { ...turn, status: 'completed' } });
      break;
    }
  }
}
