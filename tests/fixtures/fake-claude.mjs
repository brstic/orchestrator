#!/usr/bin/env node
/**
 * TEST FIXTURE — NOT A PRODUCT FEATURE.
 *
 * A deterministic stand-in for the `claude` CLI used only by the automated
 * tests. It behaves like an interactive Claude Code session at the protocol
 * level so the real host agent, hooks, MCP server and orchestration engine can
 * be exercised end to end without spending tokens:
 *
 *   • reads the same flags (--settings, --mcp-config, --session-id, --resume, --permission-mode)
 *   • executes the configured hook commands with real hook JSON on stdin
 *   • runs the configured status line command after each answer
 *   • calls the real Orchffice MCP endpoint over HTTP
 *   • really edits files, runs commands and commits in its working directory
 *
 * What it "does" is scripted by directives embedded in the prompt it receives:
 *   @@fake: write a.txt hello; commit add a; complete done@@
 * (`mcp <tool> <json>` calls any Orchffice tool; `result <file>` then writes what that call returned into a
 * file, so a test can see what a tool call that was held open came back with, and that work went on after it.
 * `bg <command> => <what it is for>` runs a command in the background, as Claude Code's `run_in_background` does;
 * `iffile <file> <step>` takes the step only when that file is in the working folder.)
 *
 * Nothing in the application ever launches this file; tests point the agent's
 * `claudeBin` at it explicitly — and so does the public demo office
 * (`scripts/demo-office.ts`, docs/DEMO.md), whose every page says its employees
 * are scripted stand-ins.
 */
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
if (argv.includes('--version')) {
  console.log(`${process.env.FAKE_CLAUDE_VERSION ?? '2.1.321'} (Claude Code)`);
  process.exit(0);
}
// `claude auth …`: the sign-in by itself, the way the real CLI has it — it prints the address of the sign-in page and
// waits for the code that page gives. Here the "code" is the name the account gets: `second` signs in
// second@example.test (and `wrong` is a code that is refused).
if (argv[0] === 'auth') {
  if (argv.includes('--help')) {
    console.log('Usage: claude auth [options] [command]\n\nManage authentication\n\nCommands:\n  login [options]   Sign in to your Anthropic account\n  logout            Log out from your Anthropic account\n  status [options]  Show authentication status');
    process.exit(0);
  }
  if (argv[1] !== 'login') process.exit(1);
  const os = await import('node:os');
  const readline = await import('node:readline');
  const file = path.join(process.env.CLAUDE_CONFIG_DIR ?? os.homedir(), '.claude.json');
  const state = 'S'.repeat(180);
  console.log('Opening browser to sign in…');
  console.log('Browser did not open? Use the url below to sign in:\n');
  console.log(`https://claude.ai/oauth/authorize?code=true&client_id=fake-client&response_type=code&redirect_uri=https%3A%2F%2Fconsole.example.test%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&state=${state}\n`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = () =>
    rl.question('Paste code here if prompted > ', (code) => {
      const name = code.trim().split('#')[0];
      if (!name || name === 'wrong') {
        console.log('Invalid code. Try again.');
        return ask();
      }
      let had = {};
      try {
        had = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        /* a new folder */
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ ...had, oauthAccount: { emailAddress: `${name}@example.test`, organizationName: 'Signed In Org' } }));
      console.log('Login successful.');
      rl.close();
      process.exit(0);
    });
  ask();
  // (Nothing below is for a sign-in.)
  await new Promise(() => undefined);
}
if (argv.includes('--help')) {
  // The two options the office reads from the real CLI's help.
  console.log('Usage: claude [options] [command] [prompt]\n\nOptions:\n  --effort <level>                      Effort level for the current session\n                                        (low, medium, high, xhigh, max)\n  --model <model>                       Model for the current session.');
  process.exit(0);
}
function flag(name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}
// A way for tests to see what happens when the CLI refuses to start (it prints why and exits 1).
if (flag('--model') === 'crash-on-start') {
  console.log('Simulated startup failure: this build of the CLI cannot start here.');
  process.exit(1);
}
const settingsPath = flag('--settings');
const mcpPath = flag('--mcp-config');
const resumeId = flag('--resume');
const sessionId = resumeId ?? flag('--session-id') ?? 'fake-session';
const permissionMode = flag('--permission-mode') ?? 'default';
const settings = settingsPath ? JSON.parse(fs.readFileSync(settingsPath, 'utf8')) : {};
const mcp = mcpPath ? JSON.parse(fs.readFileSync(mcpPath, 'utf8')).mcpServers?.orchestrator : null;
const cwd = process.cwd();
const transcriptPath = path.join(path.dirname(settingsPath ?? cwd), 'fake-transcript.jsonl');

const out = (s) => process.stdout.write(s);
const say = (s) => out(`${s}\r\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * With `ORCH_FAKE_KEY` set (the public demo office, docs/DEMO.md), only scripts signed with that key are carried
 * out — `@@fake#<key>: …@@` — so text from anybody else (a visitor's message, a task, a comment, what is typed into
 * the terminal) is never run: it gets the demo's harmless stand-in work instead (`demoBehaviour`).
 */
const FAKE_KEY = (process.env.ORCH_FAKE_KEY ?? '').replace(/[^A-Za-z0-9]/g, '');
const signed = (kind) => new RegExp(`@@${kind}${FAKE_KEY ? `#${FAKE_KEY}` : ''}:([\\s\\S]*?)@@`, 'g');
const hasScript = (text) => signed('fake').test(text) || signed('fake-retry').test(text);

function transcript(rec) {
  try {
    fs.appendFileSync(transcriptPath, JSON.stringify(rec) + '\n');
  } catch {
    /* ignore */
  }
}

/** Run the hook commands configured for an event, exactly as Claude Code would. */
function fireHook(event, extra = {}) {
  const entries = settings.hooks?.[event] ?? [];
  const payload = { session_id: sessionId, transcript_path: transcriptPath, cwd, permission_mode: permissionMode, hook_event_name: event, ...extra };
  const runs = [];
  for (const entry of entries) {
    for (const h of entry.hooks ?? []) {
      if (h.type !== 'command') continue;
      runs.push(
        new Promise((resolve) => {
          const child = spawn('/bin/sh', ['-c', h.command], { stdio: ['pipe', 'pipe', 'ignore'], env: process.env });
          let stdout = '';
          child.stdout.on('data', (d) => (stdout += d));
          child.on('close', () => {
            try {
              resolve(stdout.trim() ? JSON.parse(stdout) : null);
            } catch {
              resolve(null);
            }
          });
          child.on('error', () => resolve(null));
          child.stdin.end(JSON.stringify(payload));
          currentHook = child;
        }),
      );
    }
  }
  return Promise.all(runs).then((results) => results.find((r) => r) ?? null);
}
let currentHook = null;

/**
 * What the hooks put in front of the model as `additionalContext` (Claude Code adds it to the conversation): kept in
 * order, so a test can ask what this session was given — the office's central context (docs/CONTEXT.md).
 */
const contextSeen = [];
/** Scripts in what a PostToolUse put in front of the model (a person's words mid-turn): carried out before the turn ends, as a model would act on them. */
const midTurnScripts = [];
function noteContext(out, when) {
  let add = out?.hookSpecificOutput?.additionalContext;
  // (Claude Code puts a text over 10,000 characters in a file and shows the model its first 2,000.)
  if (typeof add === 'string' && add.length > 10_000) add = `${add.slice(0, 2000)}\n[the rest is in a file]`;
  if (typeof add === 'string' && add) {
    if (when === 'tool' && hasScript(add)) midTurnScripts.push(add);
    contextSeen.push(`[${when}]\n${add}`);
    say(`\x1b[2m  ⎿ context (${when}): ${add.split('\n')[0].slice(0, 90)}\x1b[0m`);
  }
}

/**
 * Run the configured status line command after an answer, as Claude Code does, with the session's
 * state on stdin. A "subscription account" exists for the fixture when the Claude config folder it
 * was started with holds a `fake-limits.json` (the `rate_limits` object Claude Code would send).
 */
function statusLine() {
  const cmd = settings.statusLine?.type === 'command' ? settings.statusLine.command : null;
  if (!cmd) return Promise.resolve();
  let rate_limits;
  try {
    rate_limits = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR ?? process.env.HOME ?? '/nonexistent', 'fake-limits.json'), 'utf8'));
  } catch {
    rate_limits = undefined; // an API-key account: Claude Code sends no limits
  }
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', cmd], { stdio: ['pipe', 'ignore', 'ignore'], env: process.env });
    child.on('close', resolve);
    child.on('error', resolve);
    child.stdin.end(JSON.stringify({ session_id: sessionId, transcript_path: transcriptPath, cwd, model: { id: 'fake', display_name: 'Fake' }, workspace: { current_dir: cwd }, ...(rate_limits ? { rate_limits } : {}) }));
  });
}
let stepCount = 0;

let rpcId = 0;
async function mcpCall(tool, args) {
  if (!mcp) return { text: 'no orchestrator MCP server configured', isError: true };
  const res = await fetch(mcp.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(mcp.headers ?? {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: args } }),
  });
  if (!res.ok) return { text: `MCP HTTP ${res.status}`, isError: true };
  const body = await res.json();
  if (body.error) return { text: body.error.message, isError: true };
  return { text: body.result.content.map((c) => c.text).join('\n'), isError: body.result.isError === true };
}

function allowed(tool, input) {
  const rules = settings.permissions?.allow ?? [];
  const denied = settings.permissions?.deny ?? [];
  if (denied.includes(tool)) return 'deny';
  if (tool.startsWith('mcp__orchestrator')) return 'allow';
  // "auto" is Claude Code's own classifier deciding; the fixture stands in for it by letting tools through.
  if (permissionMode === 'auto') return 'allow';
  // Bypass mode: Claude Code checks and asks nothing (deny rules, above, still hold).
  if (permissionMode === 'bypassPermissions') return 'allow';
  if (tool === 'Write' || tool === 'Edit') return permissionMode === 'acceptEdits' || rules.includes(tool) ? 'allow' : 'ask';
  if (tool === 'Bash') {
    const cmd = String(input.command ?? '');
    for (const r of rules) {
      const m = /^Bash\((.+?)(:\*)?\)$/.exec(r);
      if (m && (cmd === m[1] || cmd.startsWith(m[1] + ' ') || (m[2] && cmd.startsWith(m[1])))) return 'allow';
    }
    return 'ask';
  }
  return 'allow';
}

let toolSeq = 0;
/** One tool call with the full hook lifecycle: PreToolUse → (PermissionRequest) → run → PostToolUse[Failure]. */
async function useTool(tool, input, run) {
  const tool_use_id = `toolu_fake_${++toolSeq}`;
  say(`\x1b[36m⏺ ${tool}\x1b[0m ${JSON.stringify(input).slice(0, 110)}`);
  const pre = await fireHook('PreToolUse', { tool_name: tool, tool_input: input, tool_use_id });
  const preDecision = pre?.hookSpecificOutput?.permissionDecision;
  if (pre?.hookSpecificOutput?.updatedInput) input = pre.hookSpecificOutput.updatedInput;
  if (preDecision === 'deny') {
    say(`  ⎿ denied by hook: ${pre.hookSpecificOutput.permissionDecisionReason ?? ''}`);
    await fireHook('PermissionDenied', { tool_name: tool, tool_input: input });
    return { denied: true };
  }
  let verdict = allowed(tool, input);
  if (preDecision === 'ask') verdict = 'ask';
  if (preDecision === 'allow') verdict = 'allow';
  if (verdict === 'deny') {
    say(`  ⎿ denied by permission rules`);
    await fireHook('PermissionDenied', { tool_name: tool, tool_input: input });
    return { denied: true };
  }
  if (verdict === 'ask') {
    const res = await fireHook('PermissionRequest', { tool_name: tool, tool_input: input, permission_suggestions: [] });
    const behavior = res?.hookSpecificOutput?.decision?.behavior;
    if (behavior === 'deny') {
      say(`  ⎿ denied: ${res.hookSpecificOutput.decision.message ?? ''}`);
      await fireHook('PermissionDenied', { tool_name: tool, tool_input: input });
      return { denied: true };
    }
    if (behavior !== 'allow') {
      // No structured decision: fall back to a prompt in the terminal, like the real CLI.
      void fireHook('Notification', { notification_type: 'permission_prompt', message: `Claude needs your permission to use ${tool}` });
      // Laid out like the real dialog: what it is about in a box, the question, the options one under another.
      const about = String(input.command ?? input.file_path ?? tool).split('\n')[0].slice(0, 160);
      say(` ${tool === 'Bash' ? 'Bash command' : tool}`);
      say(` │ ${about}`);
      say(` \x1b[33mDo you want to proceed?\x1b[0m`);
      say(` ❯ 1. Yes`);
      say(`   2. No`);
      say(` Esc to cancel · Tab to amend`);
      dialogOpen = true;
      let key = await nextKey();
      let moved = false;
      if (key === '\x1b') {
        // An arrow (ESC [ B) moves the choice to "No" and the Enter after it confirms that; an Escape on its own cancels.
        moved = true;
        const next = await Promise.race([nextKey(), sleep(150).then(() => null)]);
        if (next === '[' || next === 'O') {
          await nextKey();
          key = await nextKey();
        } else keyWaiter = null;
      }
      dialogOpen = false;
      keyQueue.length = 0;
      // The dialog goes away once it is answered, as the real one does.
      out('\x1b[6A\x1b[J');
      if (moved || (key !== '1' && key !== 'y' && key !== '\r')) {
        say('  ⎿ rejected in terminal');
        await fireHook('PermissionDenied', { tool_name: tool, tool_input: input });
        return { denied: true };
      }
    }
  }
  const started = Date.now();
  try {
    const response = await run(input);
    // (Claude Code puts a PostToolUse hook's additionalContext in front of the model with the tool's result.)
    noteContext(await fireHook('PostToolUse', { tool_name: tool, tool_input: input, tool_response: response ?? {}, tool_use_id, duration_ms: Date.now() - started }), 'tool');
    return { response };
  } catch (e) {
    say(`  ⎿ \x1b[31mfailed\x1b[0m ${String(e.message).split('\n')[0]}`);
    await fireHook('PostToolUseFailure', { tool_name: tool, tool_input: input, error: String(e.message), is_interrupt: false, duration_ms: Date.now() - started });
    return { failed: true, error: e };
  }
}

/**
 * A command as Claude Code gives it to a shell of its own (2.1.323): its shell setup first, then `eval '<command>'`,
 * then the folder it ended in. So the shell of a command running now looks like Claude Code's to the machine's agent.
 */
const cwdFile = path.join(process.env.TMPDIR || '/tmp', `claude-fake-${process.pid}-cwd`);
const likeClaudeCode = (command) => `true /fake/.claude/shell-snapshots/snapshot-sh-0.sh && eval '${command.replace(/'/g, `'"'"'`)}' < /dev/null && pwd -P >| ${cwdFile}`;
/** Commands of this session running in the background (killed with it, as Claude Code's are). */
const inBackground = new Set();
let backgroundSeq = 0;

function bash(command) {
  return useTool('Bash', { command, description: 'scripted by test' }, (input) => {
    const stdout = execSync(likeClaudeCode(input.command), { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 'Fake Claude', GIT_AUTHOR_EMAIL: 'fake@example.test', GIT_COMMITTER_NAME: 'Fake Claude', GIT_COMMITTER_EMAIL: 'fake@example.test' } });
    if (stdout.trim()) say('  ⎿ ' + stdout.trim().split('\n').slice(-3).join('\r\n    '));
    return { stdout, stderr: '', interrupted: false };
  });
}

/** `run_in_background`: the command goes on in a shell of its own; the call returns at once with the task's id. */
function bashInBackground(command, description) {
  return useTool('Bash', { command, description, run_in_background: true }, (input) => {
    const id = `bash_${++backgroundSeq}`;
    const child = spawn('/bin/sh', ['-c', likeClaudeCode(input.command)], { cwd, stdio: 'ignore', env: process.env });
    inBackground.add(child);
    child.on('exit', () => inBackground.delete(child));
    say(`  ⎿ Command running in background with ID: ${id}`);
    return { stdout: '', stderr: '', interrupted: false, isImage: false, backgroundTaskId: id };
  });
}

/** What the last Orchffice tool call returned (or how it failed). */
let lastResult = { text: '', isError: false };

async function orchestrator(tool, args) {
  let result = { text: '', isError: false };
  lastResult = { text: '(the call did not come back)', isError: true };
  await useTool(`mcp__orchestrator__${tool}`, args, async () => {
    result = lastResult = await mcpCall(tool, args);
    say(`  ⎿ ${result.isError ? '\x1b[31m' : ''}${result.text.split('\n').join('\r\n    ')}\x1b[0m`);
    return { content: result.text, is_error: result.isError };
  });
  return result;
}

/** The turn in hand ended with an API error (the `limit` step): no Stop hook follows it. */
let turnFailed = false;

/** Execute the scripted steps found in a prompt. */
async function runDirectives(text) {
  turnFailed = false;
  // A re-delivered task (review feedback, merge conflict) can script a different second attempt.
  const retry = /Feedback to address from the previous attempt/.test(text) ? [...text.matchAll(signed('fake-retry'))].map((m) => m[1]) : [];
  const blocks = retry.length ? retry : [...text.matchAll(signed('fake'))].map((m) => m[1]);
  let lastMessage = 'Done.';
  for (const block of blocks) {
    for (const raw of block.split(';')) {
      const step = raw.trim();
      if (!step) continue;
      const [verb, ...restParts] = step.split(/\s+/);
      const rest = step.slice(verb.length).trim();
      if (interrupted) {
        say('\x1b[33m⎿ Interrupted\x1b[0m');
        return 'Interrupted by user';
      }
      switch (verb) {
        case 'say':
          say(rest);
          lastMessage = rest;
          break;
        case 'saw':
          // Was this text in the prompt that was delivered? (What a test asks about a prompt's content.)
          say(`saw[${rest}]=${text.replace(/@@[\s\S]*?@@/g, '').includes(rest) ? 'yes' : 'no'}`);
          break;
        case 'ctx':
          // What this session has been given as context so far, into a file in the working directory.
          fs.writeFileSync(path.join(cwd, rest), contextSeen.join('\n\n---\n\n') + '\n');
          say(`ctx → ${rest}`);
          break;
        case 'compact':
          // Claude Code compacts the conversation: what was in it is gone, and SessionStart(compact) runs again.
          contextSeen.length = 0;
          noteContext(await fireHook('SessionStart', { source: 'compact' }), 'compact');
          break;
        case 'sleep':
          await sleep(Number(rest) || 100);
          break;
        case 'think':
          // A thinking block, written to the transcript as Claude Code writes it (its words are read with the next step).
          transcript({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: rest.replace(/\\n/g, '\n'), signature: 'fake' }] } });
          break;
        case 'spin': {
          // Claude Code's working line: `spin <seconds> <tokens> [phase]` draws "✻ Cogitating… (1m 12s · ↓ 3.4k tokens · still thinking)".
          const [secs, toks, ...phase] = restParts;
          const s = Number(secs) || 0;
          const time = s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
          say(`\x1b[38;5;174m✻\x1b[39m Cogitating… \x1b[2m(${[time, `↓ ${toks ?? '0'} tokens`, phase.join(' ')].filter(Boolean).join(' · ')})\x1b[22m`);
          break;
        }
        case 'read':
          await useTool('Read', { file_path: path.join(cwd, rest) }, () => ({ content: fs.existsSync(path.join(cwd, rest)) ? fs.readFileSync(path.join(cwd, rest), 'utf8') : '' }));
          break;
        case 'write': {
          const file = restParts[0];
          const content = rest.slice(file.length).trim().replace(/\\n/g, '\n');
          await useTool('Write', { file_path: path.join(cwd, file), content }, (input) => {
            fs.mkdirSync(path.dirname(input.file_path), { recursive: true });
            fs.writeFileSync(input.file_path, input.content + '\n');
            return { type: 'create', filePath: input.file_path };
          });
          break;
        }
        case 'bash':
          await bash(rest);
          break;
        case 'tool': {
          // `tool <name> <json>`: another server's tool (a connector's). When it runs, its name goes into tools.txt.
          const name = restParts[0];
          const json = rest.slice(name.length).trim();
          await useTool(name, json ? JSON.parse(json) : {}, () => {
            fs.appendFileSync(path.join(cwd, 'tools.txt'), `${name}\n`);
            return { content: 'done' };
          });
          break;
        }
        case 'iffile': {
          // `iffile <file> <step>`: the step, only when that file is in the working folder (a script that ends when its work is done).
          const file = restParts[0];
          if (file && fs.existsSync(path.join(cwd, file))) lastMessage = await runDirectives(`@@fake: ${rest.slice(file.length).trim()}@@`);
          break;
        }
        case 'bg': {
          const [command, what] = rest.split(' => ');
          await bashInBackground(command.trim(), (what ?? 'scripted by test').trim());
          break;
        }
        case 'commit':
          await bash(`git add -A && git commit -q -m ${JSON.stringify(rest || 'work')}`);
          break;
        case 'step': {
          // Claude Code's own task list: a step is planned, then finished.
          const id = `step-${++stepCount}`;
          await fireHook('TaskCreated', { task_id: id, task_subject: rest });
          say(`☐ ${rest}`);
          await fireHook('TaskCompleted', { task_id: id, task_subject: rest });
          say(`☒ ${rest}`);
          break;
        }
        case 'denied':
          // Claude Code itself refuses an action (a deny rule, or auto mode's safety check).
          say(`\x1b[31m⎿ Denied: ${rest}\x1b[0m`);
          await fireHook('PermissionDenied', { tool_name: 'Bash', tool_input: { command: rest }, reason: 'blocked by a deny rule' });
          break;
        case 'mcp': {
          const tool = restParts[0];
          const json = rest.slice(tool.length).trim();
          await orchestrator(tool, json ? JSON.parse(json) : {});
          break;
        }
        case 'result':
          // What the last Orchffice tool call returned, into a file in the working directory.
          fs.writeFileSync(path.join(cwd, rest), `${lastResult.isError ? 'ERROR ' : ''}${lastResult.text}\n`);
          say(`result → ${rest}`);
          break;
        case 'progress':
          await orchestrator('report_progress', { note: rest, percent: 50 });
          break;
        case 'ask': {
          const res = await orchestrator('ask_boss', { question: rest, context: 'asked by the test fixture', why: 'the scripted task needs it', options: [{ label: 'Option A' }, { label: 'Option B' }] });
          lastMessage = res.text;
          break;
        }
        case 'askuser': {
          const [question, ...opts] = rest.split('|').map((s) => s.trim());
          const input = { questions: [{ question, header: 'Choice', options: opts.map((label) => ({ label, description: `choose ${label}` })), multiSelect: false }] };
          const r = await useTool('AskUserQuestion', input, (finalInput) => {
            const answer = finalInput.answers?.[question];
            say(`  ⎿ answer: ${answer ?? '(none supplied by hook)'}`);
            return { answers: finalInput.answers ?? {} };
          });
          lastMessage = `answered: ${JSON.stringify(r.response?.answers ?? {})}`;
          break;
        }
        case 'block':
          await orchestrator('report_blocker', { reason: rest });
          break;
        case 'cutoff':
          // Claude Code has given up the connection to the office: its tools fail without ever reaching it.
          say('\x1b[31m⎿ MCP server "orchestrator" is not connected\x1b[0m');
          await fireHook('PostToolUseFailure', { tool_name: `mcp__orchestrator__${rest || 'get_current_task'}`, tool_input: {}, tool_use_id: `toolu_fake_${Date.now()}`, error: 'MCP server "orchestrator" is not connected' });
          break;
        case 'limit': {
          // Claude refuses the turn for a limit: the turn ends with StopFailure, not Stop — with the words the real one
          // shows (`rest`, e.g. "You've hit your Fable limit · resets Nov 19, 1pm (UTC)") — and then Claude Code opens
          // its own menu of what to do, which waits for a key (`limitMenu`).
          turnFailed = true;
          const words = rest || "You've hit your limit";
          say(`\x1b[31m  ⎿  ${words}\x1b[0m`);
          await fireHook('StopFailure', { error: 'rate_limit', error_details: '429 usage limit reached', last_assistant_message: words });
          limitMenuDue = words;
          return words;
        }
        case 'no-model': {
          // Claude refuses the turn for the model itself: unknown, or not for this account.
          turnFailed = true;
          const words = `There's an issue with the selected model (${flag('--model') ?? 'default'}). It may not exist or you may not have access to it.`;
          say(`\x1b[31m  ⎿  ${words}\x1b[0m`);
          await fireHook('StopFailure', { error: 'model_not_found', last_assistant_message: words });
          return words;
        }
        case 'complete': {
          const res = await orchestrator('complete_task', { summary: rest || 'scripted completion', tests_run: 'npm test (scripted)' });
          lastMessage = res.text;
          break;
        }
        case 'complete-nocode': {
          const res = await orchestrator('complete_task', { summary: rest || 'no code changes needed', no_code_changes: true });
          lastMessage = res.text;
          break;
        }
        default:
          say(`(fake-claude: unknown directive "${verb}")`);
      }
    }
  }
  return lastMessage;
}

/** Sensible scripted reactions to Orchffice's own prompts when no directive is embedded. */
async function defaultBehaviour(text) {
  const meeting = /meeting id ([0-9a-f-]+)/i.exec(text)?.[1];
  const who = process.env.ORCH_EMPLOYEE ?? 'employee';
  if (/\[ORCH:MEETING:/.test(text) && meeting) {
    if (/Round 1/.test(text)) await orchestrator('meeting_contribute', { meeting_id: meeting, body: `Proposal from ${who}: keep the module boundary at the HTTP layer and cover it with tests.` });
    else if (/Round 2/.test(text)) await orchestrator('meeting_contribute', { meeting_id: meeting, body: `Response from ${who}: broadly agree.`, disagreements: [`${who} prefers smaller pull requests than proposed`] });
    else if (/facilitator/i.test(text))
      await orchestrator('meeting_conclude', {
        meeting_id: meeting,
        decision_doc: '## Decision\nAdopt the HTTP boundary.\n\n## Rationale\nAll participants agreed on the boundary.',
        tasks: [{ title: 'Document the HTTP boundary', description: 'Write the decision into docs/architecture.md', acceptance: 'File exists', kind: 'docs', role: 'docs' }],
      });
    return 'Meeting contribution submitted.';
  }
  if (/\[ORCH:REPORT:/.test(text)) {
    await orchestrator('report_status', { status: `${who} is idle and ready` });
    await orchestrator('submit_result', { title: `Status report from ${who}`, content: 'Nothing in progress.', kind: 'report' });
    return 'Report submitted.';
  }
  if (/\[ORCH:RETRO:/.test(text)) {
    // Reflect on the facts Orchffice recorded, the way the retrospective prompt asks.
    // A lesson has a rule, a trigger, the evidence and a scope; the evidence is quoted from the facts in the prompt.
    const fact = (kind) => new RegExp(`^- \\[${kind}\\] (.*(?:\\n {4}.*)*)`, 'm').exec(text)?.[1] ?? '';
    const lastLine = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
    const replaces = /replaces="([0-9a-f]+)"/.exec(text)?.[1];
    if (replaces && /Anything to change\?/.test(text))
      // The earlier lesson was in the prompt and did not prevent a repeat: sharpen it.
      await orchestrator('record_lesson', { lesson: "Run the project's verification command and read its whole output before calling complete_task", applies_when: 'before calling complete_task on a task with a verification command', why: `The same verification failure happened again with the earlier lesson in place: "${lastLine(fact('verification'))}"`, scope: 'self', replaces });
    else if (/Verification \(.*\) failed/.test(text)) await orchestrator('record_lesson', { lesson: "Run the project's verification command myself before calling complete_task", applies_when: 'before completing any task', why: `Verification failed on this task before it passed, with "${lastLine(fact('verification'))}"`, scope: 'self' });
    else if (/review requested changes/i.test(text)) await orchestrator('record_lesson', { lesson: 'Remove draft markers and re-read my own diff before asking for review', applies_when: 'before a task goes to review', why: 'The reviewer sent this task back because a draft marker was still in the file', scope: 'project' });
    else if (/conflicted/.test(text)) await orchestrator('record_lesson', { lesson: 'Merge the integration branch into my task branch before finishing work on shared files', applies_when: 'when touching files other people also change', why: 'Merging my branch conflicted because a teammate changed the same file first', scope: 'self' });
    else await orchestrator('record_lesson', { none: true, reason: 'Nothing in the recorded facts would be prevented by a rule' });
    return 'Retrospective done.';
  }
  const request = /request id ([0-9a-f]+)/i.exec(text)?.[1];
  if (/\[ORCH:MSG:/.test(text) && request && /respond_to_request/.test(text)) {
    const action = /\[new_task\]/.test(text) ? 'new_task' : /\[decision\]/.test(text) ? 'needs_decision' : 'incorporated';
    await orchestrator('respond_to_request', { request_id: request, action, note: `${who} will expose it as GET /api/permissions` });
    return 'Responded to the request.';
  }
  const review = /Review request[\s\S]*?submit_review with task "([A-Z]+-\d+)"/.exec(text);
  if (review) {
    // A real (if simple-minded) review: read the actual diff and judge it.
    const diffCmd = /^\s*(git diff \S+)\s*$/m.exec(text)?.[1];
    let diff = '';
    if (diffCmd) {
      const r = await bash(diffCmd);
      diff = r.response?.stdout ?? '';
    }
    const bad = /NEEDS-WORK/.test(diff);
    await orchestrator('submit_review', { task: review[1], verdict: bad ? 'request_changes' : 'approve', comments: bad ? 'The change still contains a NEEDS-WORK marker; remove it.' : 'Looks correct and is covered by the checks.', checked: 'Read the diff and searched it for a NEEDS-WORK marker: ' + (bad ? 'found one.' : 'none.') });
    await orchestrator('complete_task', { summary: `Reviewed ${review[1]}`, no_code_changes: true });
    return 'Review submitted.';
  }
  return null;
}

/**
 * The demo's stand-in work for anything nobody scripted (a visitor's task or message): never what the text says —
 * only fixed, harmless steps. A task: read the readme, write a note about it, run the project's tests, commit,
 * complete. A message: a short reply that says what this is.
 */
const DEMO_REPLIES = [
  'On it. (I am a scripted stand-in in this demo office — in a real office this is Claude Code answering you.)',
  'Got it — I will take care of that. (Scripted demo reply: in your own office a real Claude Code session answers here.)',
  'Sure. If you want it tracked, give it to me as a task and watch the board. (This demo employee is a scripted stand-in.)',
];
let demoReply = 0;
async function demoBehaviour(text) {
  const task = /\[ORCH:TASK:/.test(text);
  if (!task) {
    await sleep(1500 + Math.random() * 2500);
    return DEMO_REPLIES[demoReply++ % DEMO_REPLIES.length];
  }
  const title = (/New task from the boss — [A-Z]+-\d+: (.+)/.exec(text)?.[1] ?? 'the task').slice(0, 80);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task';
  await useTool('Read', { file_path: path.join(cwd, 'README.md') }, () => ({ content: fs.existsSync(path.join(cwd, 'README.md')) ? fs.readFileSync(path.join(cwd, 'README.md'), 'utf8') : '' }));
  await orchestrator('report_progress', { note: 'looking at what is there', percent: 20 });
  await sleep(4000 + Math.random() * 4000);
  const file = path.join(cwd, 'notes', `${slug}.md`);
  await useTool('Write', { file_path: file, content: `# ${title.replace(/[<>]/g, '')}\n\nDone by a scripted stand-in in the demo office.\n` }, (input) => {
    fs.mkdirSync(path.dirname(input.file_path), { recursive: true });
    fs.writeFileSync(input.file_path, input.content);
    return { type: 'create', filePath: input.file_path };
  });
  await orchestrator('report_progress', { note: 'written, running the tests', percent: 70 });
  await sleep(3000 + Math.random() * 3000);
  await bash('npm test --silent');
  await bash(`git add -A && git commit -q -m ${JSON.stringify(`Notes: ${slug}`)}`);
  const res = await orchestrator('complete_task', { summary: `${title} — done (scripted demo work)`, tests_run: 'npm test' });
  return res.text ?? 'Done.';
}

let interrupted = false;
let busy = false;

/**
 * `ORCH_FAKE_LINES=<module>` (scripts/dev-office.ts --lines): a staged office. The module's default export is given a prompt
 * without a script of its own and the employee's name, and returns the steps to take (as in `@@fake: …@@`), or null.
 */
const staged = process.env.ORCH_FAKE_LINES ? (await import(pathToFileURL(process.env.ORCH_FAKE_LINES).href)).default : null;
const stageSteps = (text) => {
  const steps = staged && !hasScript(text) ? staged(text, process.env.ORCH_EMPLOYEE ?? '') : null;
  return steps ? `@@fake: ${steps}@@` : null;
};

async function handlePrompt(text, viaStopHook = false) {
  busy = true;
  interrupted = false;
  if (!viaStopHook) {
    transcript({ type: 'user', message: { role: 'user', content: text } });
    noteContext(await fireHook('UserPromptSubmit', { prompt: text }), 'prompt');
  }
  say('');
  // A review request quotes the author's task text; a reviewer reviews, it does not replay that script.
  const scripted = hasScript(text) && !/Review request —/.test(text);
  const stage = stageSteps(text);
  let last = stage ? await runDirectives(stage) : scripted ? await runDirectives(text) : ((await defaultBehaviour(text)) ?? (FAKE_KEY ? await demoBehaviour(text) : 'Understood.'));
  while (midTurnScripts.length && !turnFailed) last = await runDirectives(midTurnScripts.shift());
  transcript({ type: 'assistant', message: { id: `msg_fake_${Date.now()}`, role: 'assistant', content: [{ type: 'text', text: last }], usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10 } } });
  say(`\x1b[2m${String(last).split('\n')[0].slice(0, 160)}\x1b[0m`);
  // Stop hook: a "block" decision means "keep going with this reason", possibly repeatedly.
  // (Bounded, so that a mistake cannot loop for ever — but well above what a turn really gets: a task, the office's
  // nudges, and every comment and message that arrived meanwhile each come back through here.)
  // Like the real CLI: a turn stopped with Escape ends without a Stop hook; once it sits at its empty prompt a while,
  // Claude Code says so with an idle_prompt notification (60 s in the real one; FAKE_IDLE_MS here).
  const stoppedByHand = interrupted;
  if (stoppedByHand) {
    const idle = setTimeout(() => {
      if (!busy) void fireHook('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
    }, Number(process.env.FAKE_IDLE_MS ?? 3000));
    idle.unref?.();
  }
  for (let depth = 0; depth < 24 && !turnFailed && !stoppedByHand; depth++) {
    const stop = await fireHook('Stop', { stop_hook_active: depth > 0 || viaStopHook, last_assistant_message: last });
    if (stop?.decision !== 'block' || !stop.reason) break;
    say(`\x1b[35m⎿ Stop hook feedback:\x1b[0m ${String(stop.reason).split('\n')[0].slice(0, 140)}`);
    // What comes back from the Stop hook is new input: an interrupt of the work before it does not carry over.
    interrupted = false;
    const next = stageSteps(stop.reason);
    last = await runDirectives(next ?? stop.reason);
    if (!next && !hasScript(stop.reason)) last = (await defaultBehaviour(stop.reason)) ?? (FAKE_KEY ? await demoBehaviour(stop.reason) : 'Continuing.');
  }
  await statusLine();
  busy = false;
  if (limitMenuDue) {
    limitMenuDue = null;
    await limitMenu();
  } else prompt();
}

/**
 * Claude Code's menu after a refused turn, laid out like the real one; it waits for a key. "Stop and wait" puts it
 * back at its prompt; "Switch to usage credits" leaves a mark in the config folder (`.fake-usage-credits`) so that a
 * test can say it was never chosen.
 */
let limitMenuDue = null;
async function limitMenu() {
  say('\r\n\x1b[1m❯\x1b[0m /rate-limit-options');
  say('──────────────────────────────────────────────');
  say('  What do you want to do?');
  say('');
  say('  ❯ 1. Stop and wait for limit to reset');
  say('    2. Wait here, then continue automatically when it resets');
  say('    3. Switch to usage credits');
  say('');
  say('  Enter to confirm · Esc to cancel');
  dialogOpen = true;
  let at = 0;
  for (;;) {
    const key = await nextKey();
    if (key === '\x1b') {
      const a = await Promise.race([nextKey(), sleep(150).then(() => null)]);
      if (a === null) {
        keyWaiter = null;
        break; // Escape on its own: closed, back at the prompt
      }
      const b = a === '[' || a === 'O' ? await nextKey() : '';
      if (b === 'B') at = Math.min(2, at + 1);
      else if (b === 'A') at = Math.max(0, at - 1);
      continue;
    }
    if (key === '\r') break;
    if (key >= '1' && key <= '3') {
      at = Number(key) - 1;
      break;
    }
  }
  dialogOpen = false;
  keyQueue.length = 0;
  out('\x1b[10A\x1b[J');
  if (at === 2) {
    fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR ?? process.env.HOME ?? '/nonexistent', '.fake-usage-credits'), new Date().toISOString());
    say('  Switched to usage credits.');
  } else if (at === 1) say('  Waiting here until the limit resets…');
  else say('  Stopped. Waiting for the limit to reset.');
  prompt();
}

function prompt() {
  out('\r\n\x1b[1m>\x1b[0m ');
}

// ───────────── terminal input: raw mode with bracketed paste, like a real TUI ─────────────
let line = '';
let inPaste = false;
let digestingUntil = 0;
let keyWaiter = null;
const queue = [];

// While a dialog is open every key belongs to it — also the ones that arrive together in one read (an arrow key
// is three bytes, and the Enter after it often comes with them): they wait in a queue for the dialog to take them.
let dialogOpen = false;
const keyQueue = [];
function nextKey() {
  if (keyQueue.length) return Promise.resolve(keyQueue.shift());
  return new Promise((resolve) => {
    keyWaiter = resolve;
  });
}

function submit() {
  const text = line;
  line = '';
  out('\r\n');
  if (!text.trim()) return prompt();
  if (text.trim() === '/exit') return shutdown('prompt_input_exit');
  if (busy) queue.push(text);
  else void handlePrompt(text).then(drain);
}

async function drain() {
  while (queue.length && !busy) await handlePrompt(queue.shift());
}

/** An Escape at the very end of what arrived: the start of a paste or a key's sequence split across reads, or a real one. */
let escHeld = null;

function onInput(chunk) {
  let s = chunk.toString('utf8');
  if (escHeld) {
    clearTimeout(escHeld);
    escHeld = null;
    s = `\x1b${s}`;
  }
  while (s.length) {
    if (!inPaste && s.startsWith('\x1b[200~')) {
      inPaste = true;
      s = s.slice(6);
      continue;
    }
    if (inPaste) {
      const end = s.indexOf('\x1b[201~');
      const part = end === -1 ? s : s.slice(0, end);
      line += part;
      out(`\x1b[2m[pasted ${part.length} chars]\x1b[0m`);
      if (end === -1) return;
      inPaste = false;
      // Like the real CLI, a paste that names files is taken in over a moment (it looks at them), and an Enter that
      // arrives during that moment is lost: the text stays in the box, unsent.
      if (/open (it|each) with the Read tool/.test(line)) digestingUntil = Date.now() + 700;
      s = s.slice(end + 6);
      continue;
    }
    const ch = s[0];
    s = s.slice(1);
    if (keyWaiter) {
      const w = keyWaiter;
      keyWaiter = null;
      if (!dialogOpen) out(`${ch === '\r' ? '' : ch}\r\n`);
      w(ch);
      continue;
    }
    if (dialogOpen) {
      keyQueue.push(ch);
      continue;
    }
    if (ch === '\x03') return shutdown('other');
    if (ch === '\x1b') {
      // The start of a paste (ESC [200~) or of a key's sequence split from the rest of it: not an Escape. Whether one
      // at the end of a read is followed by more is seen at the next read, or after a moment.
      if (!s.length) {
        escHeld = setTimeout(() => {
          escHeld = null;
          if (busy) interrupted = true;
        }, 50);
        continue;
      }
      if (s[0] === '[') {
        const end = s.slice(1).search(/[@-~]/);
        s = end === -1 ? '' : s.slice(end + 2);
        continue;
      }
      // Escape interrupts the current turn, like the real CLI.
      if (busy) interrupted = true;
      continue;
    }
    if ((ch === '\r' || ch === '\n') && Date.now() < digestingUntil) continue;
    if (ch === '\r' || ch === '\n') submit();
    else if (ch === '\x7f') {
      if (line.length) {
        line = line.slice(0, -1);
        out('\b \b');
      }
    } else {
      line += ch;
      out(ch);
    }
  }
}

async function shutdown(reason) {
  for (const child of inBackground) child.kill();
  await fireHook('SessionEnd', { reason });
  out('\x1b[?2004l');
  process.exit(0);
}

out('\x1b[?2004h');
say('\x1b[1m✻ FAKE CLAUDE\x1b[0m — test fixture, not Claude Code');
say(`  cwd: ${cwd}`);
// A conversation that was never written down (the session was stopped before its first prompt) cannot be continued:
// the real CLI says so and exits — after reporting the end of that attempt through its hook. A test asks for this
// with a file named `.fake-no-conversation` in the working folder.
if (resumeId && fs.existsSync(path.join(cwd, '.fake-no-conversation'))) {
  console.error(`No conversation found with session ID: ${resumeId}`);
  await fireHook('SessionEnd', { reason: 'other' });
  process.exit(1);
}
say(`  session: ${sessionId}${resumeId ? ' (resumed)' : ''} · mode: ${permissionMode}`);
if (flag('--model') || flag('--effort')) say(`  model: ${flag('--model') ?? 'default'} · effort: ${flag('--effort') ?? 'default'}`);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on('data', onInput);
process.stdin.resume();
process.on('SIGTERM', () => void shutdown('other'));
// A folder Claude Code has not been told to trust: it asks before anything else — also when it continues an earlier
// conversation there. A test asks for this with a file named `.fake-untrusted` in the working folder.
if (fs.existsSync(path.join(cwd, '.fake-untrusted'))) {
  say(` ${cwd}`);
  say(' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source');
  say(" project, or work from your team). If not, take a moment to review what's in this folder first.");
  say(' ❯ No, exit');
  say('   Yes, I trust this folder');
  say(' Enter to confirm · Esc to cancel');
  let onYes = false;
  dialogOpen = true;
  // The dialog is drawn before it takes keys: what is pressed in its first moment is lost. A test asks for this with
  // the milliseconds in `.fake-untrusted` (2026-12-01: the office's answer, a second after the start, went nowhere).
  const deafMs = Number(fs.readFileSync(path.join(cwd, '.fake-untrusted'), 'utf8').trim()) || 0;
  const drawnAt = Date.now();
  for (;;) {
    const key = await nextKey();
    if (Date.now() - drawnAt < deafMs) continue;
    if (key === '\x1b') {
      const a = await Promise.race([nextKey(), sleep(150).then(() => null)]);
      if (a === null) {
        keyWaiter = null;
        break; // a bare Escape cancels
      }
      const b = a === '[' || a === 'O' ? await nextKey() : '';
      if (b === 'B') onYes = true;
      else if (b === 'A') onYes = false;
      continue;
    }
    if (key === '\r') break;
  }
  dialogOpen = false;
  keyQueue.length = 0;
  if (!onYes) {
    say(' Exiting.');
    process.exit(1);
  }
  fs.rmSync(path.join(cwd, '.fake-untrusted'), { force: true });
  out('\x1b[6A\x1b[J');
}
// The conversation it continues was started on another Claude account: Claude Code (2.1.3xx) asks what to do, with
// "Exit Claude Code" chosen. A test asks for this with a file named `.fake-other-account` in the working folder (its
// content: how long, in ms, the dialog takes no keys). "Copy to … and continue" leaves `.fake-account-copied` there and
// goes on; anything else exits. (Seen on the server office, 2026-12-09: a project manager stood in front of it.)
const otherAccount = path.join(cwd, '.fake-other-account');
// (With "after" in it, the question comes after SessionStart, as a resumed conversation shows it: the office then
// believes the session is between turns.)
if (fs.existsSync(otherAccount) && !fs.readFileSync(otherAccount, 'utf8').includes('after')) await otherAccountQuestion();
// How long, in ms, the two questions below take no keys (`.fake-deaf` in the working folder): what is pressed is lost.
const deafUntil = () => {
  try {
    return Date.now() + (Number(fs.readFileSync(path.join(cwd, '.fake-deaf'), 'utf8').trim()) || 0);
  } catch {
    return 0;
  }
};
// The project's CLAUDE.md imports a file from outside the folder: Claude Code asks before it reads it, with "No"
// chosen. A test asks for this with a file named `.fake-external-imports` in the working folder (its content: the file
// imported). "Yes" leaves `.fake-imports-allowed` there; "No" goes on without the imports.
if (fs.existsSync(path.join(cwd, '.fake-external-imports'))) {
  const imported = fs.readFileSync(path.join(cwd, '.fake-external-imports'), 'utf8').trim() || '/home/office/AGENTS.md';
  say(' Allow external CLAUDE.md file imports?');
  say('');
  say(" This project's CLAUDE.md or .claude/rules imports files outside the current working directory. Never allow this for third-party repositories.");
  say('');
  say(' External imports:');
  say(`   ${imported}`);
  say('');
  say(' Important: Only use Claude Code with files you trust. Accessing untrusted files may pose security risks https://code.claude.com/docs/en/security');
  say('');
  say(' ❯ No, disable external imports');
  say('   Yes, allow external imports');
  say('');
  say(' Enter to confirm · Esc to cancel');
  let onYes = false;
  dialogOpen = true;
  const deaf = deafUntil();
  for (;;) {
    const key = await nextKey();
    if (Date.now() < deaf) continue;
    if (key === '\x1b') {
      const a = await Promise.race([nextKey(), sleep(150).then(() => null)]);
      if (a === null) {
        keyWaiter = null;
        break;
      }
      const b = a === '[' || a === 'O' ? await nextKey() : '';
      if (b === 'B') onYes = true;
      else if (b === 'A') onYes = false;
      continue;
    }
    if (key === '\r') break;
  }
  dialogOpen = false;
  keyQueue.length = 0;
  fs.rmSync(path.join(cwd, '.fake-external-imports'), { force: true });
  if (onYes) fs.writeFileSync(path.join(cwd, '.fake-imports-allowed'), imported);
  out('\x1b[16A\x1b[J');
}
// A newer Claude Code asks the same of a folder added to the session (`--add-dir`), with "No, exit" chosen — and it
// can be caught half drawn: the words first, the answers a moment later. A test asks for this with a file named
// `.fake-untrusted-dir` in the working folder (its content: how long, in ms, the answers take; 600 if empty).
if (fs.existsSync(path.join(cwd, '.fake-untrusted-dir'))) {
  const late = Number(fs.readFileSync(path.join(cwd, '.fake-untrusted-dir'), 'utf8').trim() || 600);
  const dir = flag('--add-dir') ?? cwd;
  say(' Adding a new directory:');
  say('');
  say(` ${dir}`);
  say('');
  say(" This session hasn't worked here before. Is this a directory you created or one you trust?");
  say('');
  say(' Security guide');
  dialogOpen = true;
  await sleep(late);
  say('');
  say(' ❯ No, exit');
  say('   Yes, add it');
  say('');
  say(' Enter to confirm · Esc to cancel');
  let onYes = false;
  for (;;) {
    const key = await nextKey();
    if (key === '\x1b') {
      const a = await Promise.race([nextKey(), sleep(150).then(() => null)]);
      if (a === null) {
        keyWaiter = null;
        break;
      }
      const b = a === '[' || a === 'O' ? await nextKey() : '';
      if (b === 'B') onYes = true;
      else if (b === 'A') onYes = false;
      continue;
    }
    if (key === '\r') break;
  }
  dialogOpen = false;
  keyQueue.length = 0;
  if (!onYes) {
    say(' Exiting.');
    process.exit(1);
  }
  fs.rmSync(path.join(cwd, '.fake-untrusted-dir'), { force: true });
  out('\x1b[12A\x1b[J');
}
// The first start of an account in bypass mode: Claude Code's warning, which somebody has to accept — once.
// (Remembered per Claude config folder, as the real one remembers it in that folder's settings.)
if (permissionMode === 'bypassPermissions') {
  const accepted = path.join(process.env.CLAUDE_CONFIG_DIR ?? process.env.HOME ?? '/nonexistent', '.fake-bypass-accepted');
  if (!fs.existsSync(accepted)) {
    say(' \x1b[31mWARNING: Claude Code running in Bypass Permissions mode\x1b[0m');
    say(' In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.');
    say(' By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.');
    say(' ❯ 1. No, exit');
    say('   2. Yes, I accept');
    // Keys come one byte at a time: an arrow (ESC [ B) moves to "Yes, I accept", Enter confirms the choice.
    let onYes = false;
    dialogOpen = true;
    const deaf = deafUntil();
    for (;;) {
      const key = await nextKey();
      if (Date.now() < deaf) continue;
      if (key === '\x1b') {
        const a = await nextKey();
        const b = a === '[' || a === 'O' ? await nextKey() : '';
        if (b === 'B') onYes = true;
        else if (b === 'A') onYes = false;
        continue;
      }
      if (key === '2') onYes = true;
      if (key === '\r' || key === '2' || key === '1') break;
    }
    dialogOpen = false;
    keyQueue.length = 0;
    if (!onYes) {
      say(' Exiting.');
      process.exit(1);
    }
    try {
      fs.writeFileSync(accepted, new Date().toISOString());
    } catch {
      /* not remembered: asked again next time */
    }
    out('\x1b[5A\x1b[J');
  }
}
noteContext(await fireHook('SessionStart', { source: resumeId ? 'resume' : 'startup' }), resumeId ? 'resume' : 'startup');
if (fs.existsSync(otherAccount)) await otherAccountQuestion();
// A long conversation continued: Claude Code asks whether to go on from a summary, "Resume from summary" chosen (seen on
// the server, 2026-12-10). A test asks for this with `.fake-resume-choice` in the working folder; the answer is left in
// `.fake-resumed` ("summary" or "full").
if (fs.existsSync(path.join(cwd, '.fake-resume-choice'))) {
  say(' This session is 1h 48m old and 328.6k tokens.');
  say(' Resuming the full session uses a lot of your usage limits. Resuming from a summary uses less.');
  const labels = ['Resume from summary (instant, recommended)', 'Resume full session as-is', "Don't ask again"];
  labels.forEach((l, i) => say(`${i === 0 ? ' ❯ ' : '   '}${i + 1}. ${l}`));
  say(' enter to confirm · esc to cancel');
  let at = 0;
  const deaf = deafUntil();
  dialogOpen = true;
  for (;;) {
    const key = await nextKey();
    if (Date.now() < deaf) continue;
    if (key === '\x1b') {
      const a = await Promise.race([nextKey(), sleep(150).then(() => null)]);
      if (a === null) {
        keyWaiter = null;
        break;
      }
      const b = a === '[' || a === 'O' ? await nextKey() : '';
      if (b === 'B') at = Math.min(labels.length - 1, at + 1);
      else if (b === 'A') at = Math.max(0, at - 1);
      continue;
    }
    if (key === '\r') break;
  }
  dialogOpen = false;
  keyQueue.length = 0;
  fs.rmSync(path.join(cwd, '.fake-resume-choice'), { force: true });
  fs.writeFileSync(path.join(cwd, '.fake-resumed'), ['summary', 'full', 'never-ask'][at]);
  out('\x1b[6A\x1b[J');
}
prompt();

async function otherAccountQuestion() {
  say(' This session belongs to another account');
  say('');
  say(' Started as    another account');
  say(' Logged in as  someone@example.test (Example)');
  say('');
  const labels = ['Exit Claude Code', 'Change login', 'Copy to someone@example.test (Example) and continue'];
  labels.forEach((l, i) => say(`${i === 0 ? ' ❯ ' : '   '}${l}`));
  say('');
  say(' Enter to confirm · Esc to exit');
  let at = 0;
  dialogOpen = true;
  const deafMs = Number(fs.readFileSync(path.join(cwd, '.fake-other-account'), 'utf8').trim()) || 0;
  const drawnAt = Date.now();
  for (;;) {
    const key = await nextKey();
    if (Date.now() - drawnAt < deafMs) continue;
    if (key === '\x1b') {
      const a = await Promise.race([nextKey(), sleep(150).then(() => null)]);
      if (a === null) {
        keyWaiter = null;
        at = 0;
        break;
      }
      const b = a === '[' || a === 'O' ? await nextKey() : '';
      if (b === 'B') at = Math.min(labels.length - 1, at + 1);
      else if (b === 'A') at = Math.max(0, at - 1);
      continue;
    }
    if (key === '\r') break;
  }
  dialogOpen = false;
  keyQueue.length = 0;
  if (at !== 2) {
    say(' Exiting.');
    process.exit(1);
  }
  out('\x1b[11A\x1b[J');
  // Then it asks once more, with "Go Back" chosen (as on the server, 2026-12-09); going back asks the first again.
  say(' Copy this session to someone@example.test (Example)?');
  say(" Continuing this conversation in a new account shares its history, including the files that Claude read, with that account. Its organization's admins may be able to read it.");
  say('   Continue');
  say(' ❯ Go Back');
  say(' Enter to confirm · Esc to cancel');
  let go = false;
  dialogOpen = true;
  for (;;) {
    const key = await nextKey();
    if (key === '\x1b') {
      const a = await Promise.race([nextKey(), sleep(150).then(() => null)]);
      if (a === null) {
        keyWaiter = null;
        go = false;
        break;
      }
      const b = a === '[' || a === 'O' ? await nextKey() : '';
      if (b === 'A') go = true;
      else if (b === 'B') go = false;
      continue;
    }
    if (key === '\r') break;
  }
  dialogOpen = false;
  keyQueue.length = 0;
  out('\x1b[5A\x1b[J');
  if (!go) return otherAccountQuestion();
  fs.rmSync(path.join(cwd, '.fake-other-account'), { force: true });
  fs.writeFileSync(path.join(cwd, '.fake-account-copied'), '');
}
