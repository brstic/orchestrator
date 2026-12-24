import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import type { SessionUsage } from '@orchestrator/contracts';
import { NESTED_SESSION_ENV } from './claude.ts';

// ───────────────────────── Verification ──────────────────────────

export interface VerifyResult {
  command: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  outputTail: string;
}

/**
 * Run a project's verification command (e.g. the test suite) in a working
 * tree and report what actually happened. This is how "tests passed" becomes
 * a measured fact instead of an agent's claim.
 */
export function runVerify(opts: { cwd: string; command: string; timeoutMs: number; tailBytes?: number }): Promise<VerifyResult> {
  const tailBytes = opts.tailBytes ?? 8000;
  return new Promise((resolve) => {
    const started = Date.now();
    const env: Record<string, string | undefined> = { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' };
    for (const k of NESTED_SESSION_ENV) delete env[k];
    for (const k of Object.keys(env)) if (k.startsWith('ORCH_')) delete env[k];
    const child = spawn(opts.command, { cwd: opts.cwd, shell: true, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const onData = (d: Buffer) => {
      tail += d.toString('utf8');
      if (tail.length > tailBytes * 2) tail = tail.slice(-tailBytes);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, opts.timeoutMs);
    const done = (code: number | null) => {
      clearTimeout(timer);
      resolve({ command: opts.command, exitCode: timedOut ? null : code, timedOut, durationMs: Date.now() - started, outputTail: tail.slice(-tailBytes) });
    };
    child.on('error', (err) => {
      tail += `\n[spawn error] ${err.message}`;
      done(127);
    });
    child.on('close', (code) => done(code));
  });
}

// ───────────────────────── Token usage ───────────────────────────

interface UsageRead {
  ino: number;
  /** How far it has been read, and the last bytes before that: a file written anew is read from its start. */
  offset: number;
  before: Buffer;
  perMessage: Map<string, { i: number; o: number; cr: number; cc: number }>;
  turns: number;
  context: SessionUsage['context'];
  hour: boolean;
}

/** What has been read of each transcript: they only grow, to hundreds of megabytes, and are asked about after every turn. */
const usageReads = new Map<string, UsageRead>();
const usageUnderWay = new Map<string, Promise<SessionUsage | null>>();
const USAGE_READS = 100;
const BEFORE_BYTES = 256;

/** One line of a transcript; false when it is not whole. */
function countUsage(r: UsageRead, line: Buffer): boolean {
  // Most of a transcript is what tools gave back: nothing here needs it, and parsing it is what costs.
  if (!line.includes('"usage"') && !line.includes('"compact_boundary"') && (!line.includes('"user"') || line.includes('"tool_result"'))) return true;
  let rec: any;
  try {
    rec = JSON.parse(line.toString('utf8'));
  } catch {
    return false;
  }
  if (rec?.type === 'user' && rec.message && typeof rec.message.content === 'string' && !rec.isMeta) r.turns++;
  // What it held is gone; how much it holds now shows with the next step.
  if (rec?.type === 'system' && rec.subtype === 'compact_boundary') r.context = null;
  const usage = rec?.message?.usage;
  if (rec?.type !== 'assistant' || !usage) return true;
  const id = String(rec.message.id ?? rec.uuid ?? r.perMessage.size);
  // A message can span several transcript lines; the last one carries the final usage.
  r.perMessage.set(id, {
    i: Number(usage.input_tokens) || 0,
    o: Number(usage.output_tokens) || 0,
    cr: Number(usage.cache_read_input_tokens) || 0,
    cc: Number(usage.cache_creation_input_tokens) || 0,
  });
  const at = Date.parse(rec.timestamp);
  if (rec.isSidechain || rec.message.model === '<synthetic>' || !Number.isFinite(at)) return true;
  const tokens = [usage.input_tokens, usage.cache_read_input_tokens, usage.cache_creation_input_tokens, usage.output_tokens].reduce((n: number, x) => n + (Number(x) || 0), 0);
  // Claude Code keeps the cache an hour, or five minutes (on extra usage, with an API key): its own figures say which.
  // A step that wrote nothing to it says nothing about that: as before.
  if (Number(usage.cache_creation?.ephemeral_1h_input_tokens) > 0) r.hour = true;
  else if (Number(usage.cache_creation?.ephemeral_5m_input_tokens) > 0) r.hour = false;
  r.context = { tokens, at: new Date(at).toISOString(), cachedUntil: new Date(at + (r.hour ? 60 : 5) * 60_000).toISOString() };
  return true;
}

async function readUsage(transcriptPath: string): Promise<SessionUsage | null> {
  let file: fs.FileHandle;
  try {
    file = await fs.open(transcriptPath, 'r');
  } catch {
    return null;
  }
  try {
    const { ino, size } = await file.stat();
    let r = usageReads.get(transcriptPath);
    if (r) {
      const now = Buffer.alloc(r.before.length);
      if (r.ino !== ino || size < r.offset || (await file.read(now, 0, now.length, r.offset - now.length)).bytesRead < now.length || !now.equals(r.before)) r = undefined;
    }
    r ??= { ino, offset: 0, before: Buffer.alloc(0), perMessage: new Map(), turns: 0, context: null, hour: false };
    // (Out of the list while it is read: a read that fails half way is not gone on from.)
    usageReads.delete(transcriptPath);
    let rest: Buffer[] = [];
    let at = r.offset;
    const passed = (bytes: Buffer) => {
      r.offset += bytes.length;
      r.before = Buffer.from(bytes.length >= BEFORE_BYTES ? bytes.subarray(-BEFORE_BYTES) : Buffer.concat([r.before, bytes]).subarray(-BEFORE_BYTES));
    };
    while (at < size) {
      const buf = Buffer.allocUnsafe(Math.min(256 * 1024, size - at));
      const { bytesRead } = await file.read(buf, 0, buf.length, at);
      if (!bytesRead) break;
      at += bytesRead;
      let from = 0;
      for (let nl = buf.indexOf(10); nl >= 0 && nl < bytesRead; nl = buf.indexOf(10, from)) {
        const line = rest.length ? Buffer.concat([...rest, buf.subarray(from, nl + 1)]) : buf.subarray(from, nl + 1);
        rest = [];
        from = nl + 1;
        if (line[0] === 0x7b) countUsage(r, line);
        passed(line);
      }
      if (from < bytesRead) rest.push(buf.subarray(from, bytesRead));
    }
    // The last line may still be being written: it counts once it is whole.
    const last = Buffer.concat(rest);
    if (last[0] === 0x7b && last[last.length - 1] === 0x7d) {
      let whole = true;
      try {
        JSON.parse(last.toString('utf8'));
      } catch {
        whole = false;
      }
      if (whole && countUsage(r, last)) passed(last);
    }
    usageReads.set(transcriptPath, r);
    if (usageReads.size > USAGE_READS) usageReads.delete(usageReads.keys().next().value!);
    const total: SessionUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: r.turns, measuredAt: new Date().toISOString(), context: r.context };
    for (const u of r.perMessage.values()) {
      total.inputTokens += u.i;
      total.outputTokens += u.o;
      total.cacheReadTokens += u.cr;
      total.cacheCreationTokens += u.cc;
    }
    return total;
  } catch {
    return null;
  } finally {
    await file.close();
  }
}

/**
 * Sum token usage from a Claude Code transcript (JSONL). These are the numbers
 * Claude Code itself recorded, so they are reported as measured. Returns null
 * when the transcript cannot be read — never an estimate. Reads only what was
 * added since it was last asked about the same file.
 */
export function readTranscriptUsage(transcriptPath: string): Promise<SessionUsage | null> {
  const next = (usageUnderWay.get(transcriptPath) ?? Promise.resolve(null)).then(() => readUsage(transcriptPath));
  usageUnderWay.set(transcriptPath, next);
  void next.finally(() => {
    if (usageUnderWay.get(transcriptPath) === next) usageUnderWay.delete(transcriptPath);
  });
  return next;
}

// ───────────────────────── Host resources ────────────────────────

interface CpuTimes {
  idle: number;
  total: number;
}

function cpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle;
  }
  return { idle, total };
}

function execText(cmd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', timeout: 4000 }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

/** Memory in use, excluding reclaimable cache where the platform lets us tell. */
async function memUsedBytes(): Promise<number | null> {
  if (process.platform === 'darwin') {
    const out = await execText('vm_stat', []);
    if (out) {
      const page = Number(/page size of (\d+) bytes/.exec(out)?.[1] ?? 4096);
      const get = (label: string) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(out)?.[1] ?? 0);
      const used = (get('Pages active') + get('Pages wired down') + get('Pages occupied by compressor')) * page;
      if (used > 0) return used;
    }
  } else if (process.platform === 'linux') {
    try {
      const info = await fs.readFile('/proc/meminfo', 'utf8');
      const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(info)?.[1] ?? NaN);
      const total = kb('MemTotal');
      const avail = kb('MemAvailable');
      if (Number.isFinite(total) && Number.isFinite(avail)) return (total - avail) * 1024;
    } catch {
      /* fall through */
    }
  }
  const free = os.freemem();
  return Number.isFinite(free) ? os.totalmem() - free : null;
}

export class ResourceSampler {
  private last: CpuTimes = cpuTimes();

  async sample(): Promise<{ cpuPercent: number | null; loadAvg1: number | null; memUsedBytes: number | null; memTotalBytes: number }> {
    const now = cpuTimes();
    const dTotal = now.total - this.last.total;
    const dIdle = now.idle - this.last.idle;
    this.last = now;
    const cpuPercent = dTotal > 0 ? Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 1000) / 10)) : null;
    const load = os.loadavg()[0];
    return {
      cpuPercent,
      loadAvg1: process.platform === 'win32' ? null : Math.round((load ?? 0) * 100) / 100,
      memUsedBytes: await memUsedBytes(),
      memTotalBytes: os.totalmem(),
    };
  }
}

export function isPidAlive(pid: number | null): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM';
  }
}

/**
 * What the agent last wrote in words, among the newest records of a Claude Code transcript (oldest first): the line
 * one sees in the terminal above the tool it is running ("Fix committed and pushed. Deploying it to dev…"). Its first
 * line only, without Markdown marks. null when the turn has said nothing yet — the search stops at the prompt that
 * started the turn, so that the answer of the turn before is never shown as what is being said now.
 */
export function lastSaidIn(lines: readonly string[]): string | null {
  return lastWordsIn(lines).said;
}

/**
 * What the agent last wrote in words in the turn in progress (`lastSaidIn`), and the newest thinking it wrote in it:
 * the whole text of its last thinking block (docs/LIVE.md). Both null when the turn has none yet.
 */
export function lastWordsIn(lines: readonly string[]): { said: string | null; thought: string | null } {
  let said: string | null = null;
  let thought: string | null = null;
  for (let i = lines.length - 1; i >= 0 && (said === null || thought === null); i--) {
    const line = lines[i]!;
    if (!line || line[0] !== '{') continue;
    let rec: any;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    // (A subagent's words are not the employee's.)
    if (rec?.isSidechain === true) continue;
    const role = rec?.message?.role ?? rec?.type;
    const content = rec?.message?.content;
    if (role === 'user') {
      // A prompt (typed, or pasted by the office) starts the turn; a tool's result is in the middle of it.
      if (rec.isMeta) continue;
      if (typeof content === 'string' || (Array.isArray(content) && content.some((b: any) => b?.type === 'text'))) break;
      continue;
    }
    if (role !== 'assistant' || !Array.isArray(content)) continue;
    if (thought === null) {
      const thinking = content.filter((b: any) => b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim());
      if (thinking.length) thought = lastParagraph(String(thinking[thinking.length - 1].thinking));
    }
    if (said === null) said = firstLineOf(content);
  }
  return { said, thought };
}

/** The last paragraph of a thought (what it is about to do), on one line, without Markdown marks, at most 400 characters. */
function lastParagraph(text: string): string | null {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*>]\s+|\d+[.)]\s+)/, '').replace(/[*_`]{1,3}/g, '').trim())
        .filter(Boolean)
        .join(' '),
    )
    .filter(Boolean);
  const last = paragraphs[paragraphs.length - 1];
  if (!last) return null;
  return last.length > 400 ? `${last.slice(0, 399)}…` : last;
}

function firstLineOf(content: any[]): string | null {
  const texts = content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string' && b.text.trim());
  if (!texts.length) return null;
  const first = String(texts[texts.length - 1].text)
    .split('\n')
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*>]\s+|\d+[.)]\s+)/, '').replace(/[*_`]{1,3}/g, '').trim())
    .find((l) => l.length > 0);
  if (!first) return null;
  return first.length > 240 ? `${first.slice(0, 239)}…` : first;
}

/**
 * The same, from the file: only its end is read (a transcript grows to many megabytes; the last words are in its last
 * few records), so this costs one small read. null when the file cannot be read or says nothing.
 */
export async function readLastSaid(transcriptPath: string, maxBytes = 96 * 1024): Promise<string | null> {
  return (await readLastWords(transcriptPath, maxBytes)).said;
}

/** `lastWordsIn` from the file, with the same one small read of its end. Both null when it cannot be read. */
export async function readLastWords(transcriptPath: string, maxBytes = 96 * 1024): Promise<{ said: string | null; thought: string | null }> {
  let fh: fs.FileHandle | null = null;
  try {
    fh = await fs.open(transcriptPath, 'r');
    const { size } = await fh.stat();
    const from = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - from);
    await fh.read(buf, 0, buf.length, from);
    const lines = buf.toString('utf8').split('\n');
    // (Read from the middle of the file, the first line is the end of a record.)
    if (from > 0) lines.shift();
    return lastWordsIn(lines);
  } catch {
    return { said: null, thought: null };
  } finally {
    await fh?.close().catch(() => undefined);
  }
}
