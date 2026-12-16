/**
 * The conversation tab's rows (docs/plans/BUILDERS.md, phase 3): the entries read from a Claude Code transcript
 * (`packages/execution/src/transcript.ts`), with each tool call joined to its result, as Claude Code shows them.
 */

export type ChatEntryView =
  | { kind: 'user'; at: string | null; text: string; side: boolean }
  | { kind: 'assistant'; at: string | null; text: string; side: boolean }
  | { kind: 'thinking'; at: string | null; text: string; side: boolean }
  | { kind: 'tool'; at: string | null; id: string; name: string; summary: string; input: string; side: boolean }
  | { kind: 'result'; at: string | null; toolId: string; text: string; error: boolean; side: boolean }
  | { kind: 'todos'; at: string | null; todos: Array<{ content: string; status: string }>; side: boolean };

export type ChatRow =
  | { kind: 'user' | 'assistant' | 'thinking'; key: string; text: string; side: boolean }
  | { kind: 'tool'; key: string; name: string; summary: string; input: string; result: string | null; firstLine: string | null; error: boolean; side: boolean }
  | { kind: 'todos'; key: string; todos: Array<{ content: string; status: string }>; side: boolean };

/** Rows in order: a result goes under its tool call (one that came without its call is left out). */
export function chatRows(entries: ChatEntryView[]): ChatRow[] {
  const results = new Map<string, { text: string; error: boolean }>();
  for (const e of entries) if (e.kind === 'result') results.set(e.toolId, { text: e.text, error: e.error });
  const out: ChatRow[] = [];
  entries.forEach((e, i) => {
    const key = `${i}:${e.kind}`;
    if (e.kind === 'result') return;
    if (e.kind === 'tool') {
      const r = results.get(e.id);
      const firstLine = r ? (r.text.split('\n').find((l) => l.trim()) ?? '').slice(0, 140) || null : null;
      out.push({ kind: 'tool', key, name: e.name, summary: e.summary, input: e.input, result: r?.text ?? null, firstLine, error: r?.error ?? false, side: e.side });
    } else if (e.kind === 'todos') out.push({ kind: 'todos', key, todos: e.todos, side: e.side });
    else out.push({ kind: e.kind, key, text: e.text, side: e.side });
  });
  return out;
}
