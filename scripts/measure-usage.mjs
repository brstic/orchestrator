#!/usr/bin/env node
/**
 * Where the Claude usage of this machine's sessions goes (docs/EFFICIENCY.md): numbers from the transcripts Claude
 * Code keeps, nothing of what was said. Reads only; asks no model.
 *
 *   nice -n 19 node scripts/measure-usage.mjs [--hours 24] [--until <ISO>]
 *
 * A message is counted once, whatever number of files hold it: a conversation that moved to another account is copied
 * there whole (the first measurement counted most of them seven times over).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const arg = (name, or) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : or);
const until = Date.parse(arg('--until', new Date().toISOString()));
const from = until - Number(arg('--hours', '24')) * 3_600_000;
if (!Number.isFinite(from)) throw new Error('--hours takes a number, --until a date');

const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;
const files = [];
for (const home of fs.readdirSync(os.homedir()).filter((d) => /^\.claude(-|$)/.test(d))) {
  const projects = path.join(os.homedir(), home, 'projects');
  for (const dir of isDir(projects) ? fs.readdirSync(projects) : []) {
    const at = path.join(projects, dir);
    if (!isDir(at)) continue;
    for (const f of fs.readdirSync(at)) if (f.endsWith('.jsonl') && fs.statSync(path.join(at, f)).mtimeMs >= from) files.push(path.join(at, f));
  }
}

const calls = new Map();
const compactions = new Map();
const tools = new Map();
for (const file of files) {
  let last = 0;
  for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    const boundary = line.includes('"compact_boundary"');
    if (!boundary && !line.includes('"usage"')) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    const at = Date.parse(r.timestamp);
    if (boundary && r.subtype === 'compact_boundary') {
      if (at >= from && at < until) compactions.set(r.uuid ?? `${at}`, last);
      continue;
    }
    const u = r.message?.usage;
    if (r.type !== 'assistant' || !u || !r.message.id) continue;
    const c = { read: u.cache_read_input_tokens || 0, write: u.cache_creation_input_tokens || 0, input: u.input_tokens || 0, out: u.output_tokens || 0 };
    last = c.read + c.write + c.input;
    if (!(at >= from && at < until)) continue;
    calls.set(r.message.id, c);
    if (!tools.has(r.message.id)) tools.set(r.message.id, new Set());
    for (const b of Array.isArray(r.message.content) ? r.message.content : []) if (b?.type === 'tool_use') tools.get(r.message.id).add(b.id);
  }
}

const all = [...calls.values()];
const sum = (f) => all.reduce((n, c) => n + f(c), 0);
const parts = { 'read again from the cache': sum((c) => c.read * 0.1), 'written to the cache': sum((c) => c.write * 2), 'not cached': sum((c) => c.input), 'written by the model': sum((c) => c.out * 5) };
const cost = Object.values(parts).reduce((a, b) => a + b, 0) || 1;
const size = all.map((c) => c.read + c.write + c.input).sort((a, b) => a - b);
const mid = (xs) => xs[Math.floor(xs.length / 2)] ?? 0;
const used = [...tools.values()].filter((s) => s.size);
const k = (n) => `${Math.round(n / 1000).toLocaleString('en')}k`;
console.log(`${new Date(from).toISOString()} – ${new Date(until).toISOString()}: ${all.length} steps, ${(cost / 1e6).toFixed(1)}M tokens as input (${k(cost / (all.length || 1))} a step)`);
for (const [name, n] of Object.entries(parts)) console.log(`  ${String(Math.round((100 * n) / cost)).padStart(3)}%  ${name}`);
console.log(`conversation at a step: ${k(sum((c) => c.read + c.write + c.input) / (all.length || 1))} on average, ${k(mid(size))} median, ${k(size.at(-1) ?? 0)} largest`);
console.log(`summaries: ${compactions.size}, at ${k(mid([...compactions.values()].sort((a, b) => a - b)))} median`);
console.log(`steps with one tool call: ${Math.round((100 * used.filter((s) => s.size === 1).length) / (used.length || 1))}% of those that call any; ${(used.reduce((n, s) => n + s.size, 0) / (used.length || 1)).toFixed(2)} calls a step`);
