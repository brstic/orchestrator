/**
 * A Claude Code conversation as the office shows it (docs/plans/BUILDERS.md, phase 3: the Builder window "reads like
 * this chat"): the transcript's JSONL records turned into a short list of entries — what the person wrote, what the
 * agent said, each tool call with its result, thinking, the todo list — with secrets redacted and long parts cut.
 * Read in pieces from a byte offset, so a window follows a conversation that grows without reading it all again.
 */
import fs from 'node:fs/promises';
import { redactSecrets } from '@orchestrator/contracts';

export type ChatEntry =
  | { kind: 'user'; at: string | null; text: string; side: boolean }
  | { kind: 'assistant'; at: string | null; text: string; side: boolean }
  | { kind: 'thinking'; at: string | null; text: string; side: boolean }
  | { kind: 'tool'; at: string | null; id: string; name: string; summary: string; input: string; side: boolean }
  | { kind: 'result'; at: string | null; toolId: string; text: string; error: boolean; side: boolean }
  | { kind: 'todos'; at: string | null; todos: Array<{ content: string; status: string }>; side: boolean };

const CUT = { text: 20_000, thinking: 4_000, input: 4_000, result: 6_000 };

function cut(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} more characters)` : s;
}

/** One line of a tool call, as Claude Code shows it: the command, the file, the pattern, what a helper was sent to do. */
export function toolSummary(name: string, input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const s = pick('command') || pick('file_path') || pick('notebook_path') || pick('pattern') || pick('url') || pick('query') || pick('description') || pick('prompt') || pick('skill');
  return redactSecrets(s.split('\n')[0]!.slice(0, 200));
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (c && typeof c === 'object' && (c as { type?: string }).type === 'text' ? String((c as { text?: unknown }).text ?? '') : '')).filter(Boolean).join('\n');
  return '';
}

/** The entries of these transcript lines, in order. Lines that are not JSON, or carry nothing to show, are skipped. */
export function chatEntries(lines: string[]): ChatEntry[] {
  const out: ChatEntry[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let r: Record<string, any>;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r.isMeta || (r.type !== 'user' && r.type !== 'assistant')) continue;
    const at = typeof r.timestamp === 'string' ? r.timestamp : null;
    const side = r.isSidechain === true;
    const content = r.message?.content;
    if (r.type === 'user') {
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c?.type === 'tool_result') out.push({ kind: 'result', at, toolId: String(c.tool_use_id ?? ''), text: cut(redactSecrets(typeof c.content === 'string' ? c.content : textOf(c.content)), CUT.result), error: c.is_error === true, side });
        }
      }
      const t = textOf(content).trim();
      // (Claude Code's own notes to itself in a user record — a command's output, a reminder — are not the person.)
      // (The office's own envelope around a message — its id — is not shown: "Message from the boss: …" is.)
      if (t && !/^<(command-|local-command|system-reminder|task-notification)/.test(t)) out.push({ kind: 'user', at, text: cut(redactSecrets(t.replace(/^\[ORCH:[A-Z]+:[^\]]*\]\s*/gm, '')), CUT.text), side });
      continue;
    }
    for (const c of Array.isArray(content) ? content : []) {
      if (c?.type === 'text' && String(c.text ?? '').trim()) out.push({ kind: 'assistant', at, text: cut(redactSecrets(String(c.text)), CUT.text), side });
      else if (c?.type === 'thinking' && String(c.thinking ?? '').trim()) out.push({ kind: 'thinking', at, text: cut(redactSecrets(String(c.thinking)), CUT.thinking), side });
      else if (c?.type === 'tool_use') {
        const input = (c.input && typeof c.input === 'object' ? c.input : {}) as Record<string, unknown>;
        if (c.name === 'TodoWrite' && Array.isArray(input.todos)) {
          out.push({ kind: 'todos', at, todos: (input.todos as Array<Record<string, unknown>>).map((t) => ({ content: redactSecrets(String(t.content ?? '')).slice(0, 200), status: String(t.status ?? 'pending') })), side });
          continue;
        }
        out.push({ kind: 'tool', at, id: String(c.id ?? ''), name: String(c.name ?? ''), summary: toolSummary(String(c.name ?? ''), input), input: cut(redactSecrets(JSON.stringify(input, null, 2)), CUT.input), side });
      }
    }
  }
  return out;
}

/**
 * Read a transcript from byte `from` (null: its last `maxBytes`), only whole lines: `next` is where the next read
 * starts. A read from the middle of the file drops the broken first line; a last line not yet ended waits for `next`.
 */
export async function readChat(transcriptPath: string, from: number | null, maxBytes = 512 * 1024): Promise<{ entries: ChatEntry[]; next: number; size: number; start: number; none?: boolean }> {
  // Not there (yet, or any more — an ended session's folder is cleaned up): no conversation to show, not an error.
  const fh = await fs.open(transcriptPath, 'r').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (!fh) return { entries: [], next: 0, size: 0, start: 0, none: true };
  try {
    const { size } = await fh.stat();
    const start = from == null || from > size ? Math.max(0, size - maxBytes) : from;
    const end = Math.min(size, start + maxBytes);
    const buf = Buffer.alloc(end - start);
    await fh.read(buf, 0, buf.length, start);
    let text = buf.toString('utf8');
    let skip = 0;
    if (from == null && start > 0) {
      const nl = text.indexOf('\n');
      skip = nl + 1;
      text = text.slice(skip);
    }
    const lastNl = text.lastIndexOf('\n');
    const whole = lastNl >= 0 ? text.slice(0, lastNl + 1) : '';
    const next = start + skip + Buffer.byteLength(whole, 'utf8');
    return { entries: chatEntries(whole.split('\n')), next, size, start: start + skip };
  } finally {
    await fh.close().catch(() => undefined);
  }
}
