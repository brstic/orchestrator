/**
 * What an employee did in another conversation while this one was at rest (`docs/MEMORY.md`, "Two conversations, one
 * employee"). The office keeps one conversation per folder and moves an employee between them with the work; a
 * conversation that is resumed knows nothing of what its employee said, approved or committed in the others. This makes
 * the short list it is given: from the office's own records, never from the other conversation's transcript.
 */
import type { AgentSession, ContextItem, Employee, OrchestratorEvent, Task } from '@orchestrator/contracts';
import { redactSecrets, truncate } from '@orchestrator/contracts';
import type { Engine } from './engine.ts';

/** How long the whole list may be. Claude Code puts only the first 2 KB of a long start in front of the model: the list stands first and fits in it. */
export const ELSEWHERE_MAX_CHARS = 1500;
export const ELSEWHERE_MAX_ENTRIES = 12;
/** How many records are looked through; past it the number left out is "at least". */
const LOOK_BACK = 2000;
/** A verdict also stands on the ticket as a comment, written in the same moment: said once. */
const SAME_MOMENT_MS = 2000;

const DID: Record<string, string> = { note: 'commented on', question: 'asked on', answer: 'answered on', handed_in: 'handed in', approved: 'approved', sent_back: 'sent back', handoff: 'handed over', split: 'divided', part_done: 'commented on' };

interface Entry {
  seq: number;
  ts: string;
  did: string;
  task: Task | null;
  said: string;
  session: AgentSession | undefined;
}

const line = (s: string, n: number) => truncate(redactSecrets(s).replace(/\s+/g, ' ').trim(), n);
const when = (ts: string) => `${new Date(ts).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The list for a conversation about to be resumed; null when its employee did nothing in another one since. */
export function elsewhereFor(eng: Engine, e: Employee, session: AgentSession): ContextItem | null {
  // (A rented employee answers clients: what it did for the office is not put in front of that conversation.)
  if (eng.rent.isRented(e.id)) return null;
  const store = eng.core.store;
  // Which conversation was theirs when: every start and resume, in the order the office recorded them (never by the
  // clocks of the machines). What counts begins with the first one of another conversation after this one's last.
  const starts = store.queryEvents({ employeeId: e.id, types: ['session.started', 'session.resumed'], limit: LOOK_BACK, brief: true }).filter((x) => x.sessionId);
  const last = starts.findLastIndex((x) => x.sessionId === session.id);
  const away = last >= 0 ? starts.slice(last + 1) : starts.filter((x) => !!session.lastEventAt && x.ts > session.lastEventAt);
  if (!away.length) return null;
  const from = away[0]!.seq;
  const at = (seq: number) => eng.core.sessions.get(away.findLast((x) => x.seq <= seq)?.sessionId);

  const records = store.queryEvents({ employeeId: e.id, afterSeq: from, types: ['task.started', 'task.commented', 'task.review_completed', 'task.blocked', 'task.released', 'agent.committed'], limit: LOOK_BACK });
  // (A ticket is recorded under whom it is for: the ones they opened are found by who opened them.)
  const opened = store.queryEvents({ afterSeq: from, types: ['task.created'], limit: LOOK_BACK }).filter((x) => x.data.by === `employee:${e.id}`);
  const verdicts = records.filter((x) => x.type === 'task.review_completed' && x.source.kind === 'mcp');
  const entries = [...records, ...opened]
    .sort((a, b) => a.seq - b.seq)
    .map((x) => entryOf(eng, x, verdicts, at(x.seq)))
    .filter((x): x is Entry => !!x && maySee(eng, e, x));
  if (!entries.length) return null;

  const more = records.length >= LOOK_BACK || opened.length >= LOOK_BACK ? 'At least ' : '';
  const intro = 'The office keeps one conversation per folder. While this one was at rest you worked in another; this is the office\'s record of what YOU did there. A question about any of it is about your own work: read the ticket (get_task) before you say you do not know it.';
  const folderOf = (x: Entry) => x.session?.cwd ?? 'another folder';
  const lines: string[] = [];
  let shown = 0;
  let size = intro.length + 60;
  // From the newest back, until the length is reached; written oldest first, the folder said where it changes.
  let folder = '';
  for (const x of entries.slice(-ELSEWHERE_MAX_ENTRIES).reverse()) {
    const head = `  In ${truncate(folderOf(x), 120)}:`;
    const text = `  - ${when(x.ts)} · ${x.did}${x.task ? ` ${x.task.key} "${line(x.task.title, 50)}"` : ''}${x.said ? `${x.task ? ': ' : ' '}${x.said}` : ''}`;
    const turn = folderOf(x) !== folder;
    if (size + text.length + 1 + (turn ? head.length + 1 : 0) > ELSEWHERE_MAX_CHARS) break;
    if (turn) {
      if (folder) lines.unshift(`  In ${truncate(folder, 120)}:`);
      folder = folderOf(x);
      size += head.length + 1;
    }
    lines.unshift(text);
    size += text.length + 1;
    shown++;
  }
  if (folder) lines.unshift(`  In ${truncate(folder, 120)}:`);
  const out = entries.length - shown;
  if (out) lines.push(`  (${more}${out} earlier one${out === 1 ? '' : 's'} left out.)`);
  return { id: 'derived:elsewhere', layer: 'self', section: 'What you did in another conversation', title: 'While this conversation was at rest', text: [intro, ...lines].join('\n') };
}

/** One record as a thing they did; null for one that is not theirs or says the same as another. */
function entryOf(eng: Engine, x: OrchestratorEvent, verdicts: OrchestratorEvent[], session: AgentSession | undefined): Entry | null {
  const task = eng.core.tasks.get(x.taskId) ?? null;
  const entry = (did: string, said = ''): Entry => ({ seq: x.seq, ts: x.ts, did, task, said: line(said, 90), session });
  if (x.type === 'agent.committed') return entry(`committed ${String(x.data.sha).slice(0, 8)} "${line(String(x.data.subject ?? ''), 80)}"${task ? ' for' : ''}`);
  if (!task) return null;
  switch (x.type) {
    case 'task.created':
      return entry('opened');
    case 'task.started':
      return entry('started');
    case 'task.released':
      return entry('released', String(x.data.note ?? ''));
    case 'task.blocked':
      // (Waiting for an answer or for its parts is said by the question or the division itself.)
      return x.source.kind === 'mcp' && !x.data.waiting ? entry('reported blocked', String(x.data.reason ?? '')) : null;
    case 'task.review_completed':
      return x.source.kind === 'mcp' ? entry(x.data.verdict === 'approved' ? 'approved' : 'asked for changes on', String(x.data.comments ?? '')) : null;
    case 'task.commented': {
      // (A person's comment is recorded under the employee whose ticket it is: only what an employee wrote counts.)
      if (x.source.kind !== 'mcp') return null;
      if (verdicts.some((v) => v.taskId === x.taskId && Math.abs(Date.parse(v.ts) - Date.parse(x.ts)) < SAME_MOMENT_MS)) return null;
      const body = task.comments?.find((c) => c.id === x.data.commentId)?.body ?? '';
      return entry(DID[String(x.data.kind)] ?? 'commented on', body);
    }
    default:
      return null;
  }
}

/** Not a ticket of a room its member has closed, nor what was done on that member's own machine, unless they are on that side themselves. */
function maySee(eng: Engine, e: Employee, x: Entry): boolean {
  if (x.task && !eng.tasks.canSee(e, x.task)) return false;
  const member = eng.hosts.memberOfHost(x.session?.hostId);
  return !member || eng.hosts.memberOfHost(e.hostId) === member || !eng.hosts.isClosed(member);
}
