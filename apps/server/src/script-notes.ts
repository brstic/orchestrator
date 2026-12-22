import crypto from 'node:crypto';
import { detectSecrets, type Engine } from '@orchestrator/orchestration';
import { newId, nowIso, redactSecrets, truncate, type Task } from '@orchestrator/contracts';

/**
 * A script's lines on a ticket (docs/SCRIPT-NOTES.md): a cron job on the office's own machine posts one line of text
 * with a key of its own. The key belongs to one ticket, chosen when an owner makes it, and does nothing else: it reads
 * nothing, writes nowhere else, and tags nobody but the employees chosen with it. The office keeps only the key's hash.
 * Where a line is expected every few hours, the office says so on the ticket when they stop, and when they return.
 */
export const NOTE_LINES_AN_HOUR = 6;
export const NOTE_MAX = 500;
/** How many of one script's lines a ticket keeps: a talkative one must not push out what people wrote. */
export const NOTES_KEPT = 50;
const KEYS = 'script.notes';
const ALIVE = 'script.notes.alive';
const HOUR = 3600_000;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;

interface NoteKey {
  id: string;
  name: string;
  hash: string;
  taskId: string;
  /** The employees told of each line. */
  tell: string[];
  everyHours: number | null;
  createdAt: string;
  revokedAt: string | null;
  /** When the script last called with the key: a line, an "ok", or a line that was refused. */
  lastAt: string | null;
  /** From when silence is counted (ms): the last call, moved on by the time the office itself was not running. */
  since: number;
  /** The office said that the lines stopped. */
  silent: boolean;
  /** When the lines of the last hour were shown (ms). */
  shown: number[];
  /** The last refusal for too many lines (ms): said once until an hour has passed without one. */
  refusedAt: number | null;
}

export interface NoteKeyView {
  id: string;
  name: string;
  taskId: string;
  taskKey: string | null;
  tell: string[];
  everyHours: number | null;
  createdAt: string;
  revokedAt: string | null;
  lastAt: string | null;
  silent: boolean;
}

type Refused = { ok: false; status: number; error: string };

const hashOf = (key: string) => crypto.createHash('sha256').update(key).digest('hex');
const hours = (n: number) => `${n} hour${n === 1 ? '' : 's'}`;

/** One line, with nothing in it that hides or breaks it, and with credentials masked (before it is cut: half a key is still one). */
export function noteLine(text: string): string {
  // (Masked as it came, where a line of its own gives a credential away, and again as the one line it becomes.)
  return truncate(maskSecrets(maskSecrets(text).replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()), NOTE_MAX);
}

/** The text with every credential the office recognises hidden. Before any cutting: half a key is still a key's half. */
export function maskSecrets(given: string): string {
  // Every kind of line break is one, and characters nobody sees go: one inside a key would hide it from the search.
  const text = given.replace(/\r\n|[\v\f\u0085\u2028\u2029]/g, '\n').replace(/(?![\n\r\t])[\p{Cc}\p{Cf}]/gu, '');
  let out = '';
  let at = 0;
  for (const f of detectSecrets(text)) {
    out += `${text.slice(at, f.start)}[REDACTED]`;
    at = f.end;
  }
  return redactSecrets(out + text.slice(at));
}

export class ScriptNotes {
  private readonly engine: Engine;
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;

  constructor(opts: { engine: Engine; now?: () => number }) {
    this.engine = opts.engine;
    this.now = opts.now ?? Date.now;
  }

  private all(): NoteKey[] {
    return this.engine.core.store.kvGet<NoteKey[]>(KEYS, []);
  }

  private save(keys: NoteKey[]): void {
    this.engine.core.store.kvSet(KEYS, keys);
  }

  /** Make a key for one ticket. The key itself is returned here and never again. */
  create(input: Record<string, unknown>, actor: string): { ok: true; key: string; note: NoteKeyView } | Refused {
    const bad = (error: string, status = 400): Refused => ({ ok: false, status, error });
    const name = String(input.name ?? '').trim();
    if (!NAME.test(name)) return bad('A name is letters, digits, spaces, dot, dash or underscore (40 at most).');
    const keys = this.all();
    if (keys.some((k) => !k.revokedAt && k.name.toLowerCase() === name.toLowerCase())) return bad(`There is a key called "${name}" already. Revoke it first, or choose another name.`);
    const { core, tasks } = this.engine;
    const task = tasks.taskByKey(String(input.task ?? ''));
    if (!task) return bad(`no ticket "${truncate(String(input.task ?? ''), 40)}"`, 404);
    if (input.tell !== undefined && !Array.isArray(input.tell)) return bad('tell is a list of names');
    const tell: string[] = [];
    for (const raw of (input.tell as unknown[] | undefined) ?? []) {
      const who = String(raw).trim().toLowerCase();
      const e = core.employees.find((x) => !x.archived && (x.id === who || x.name.toLowerCase() === who));
      if (!e) return bad(`no employee "${truncate(String(raw), 60)}"`, 404);
      const no = this.engine.talk.cannotTell(e, task);
      if (no) return bad(no);
      if (!tell.includes(e.id)) tell.push(e.id);
    }
    const every = input.everyHours == null || input.everyHours === '' ? null : Number(input.everyHours);
    if (every !== null && !(Number.isInteger(every) && every >= 1 && every <= 168)) return bad('A line can be expected every 1 to 168 hours (whole hours).');
    const key = `orch_note_${crypto.randomBytes(24).toString('base64url')}`;
    const made: NoteKey = { id: newId(), name, hash: hashOf(key), taskId: task.id, tell, everyHours: every, createdAt: nowIso(), revokedAt: null, lastAt: null, since: this.now(), silent: false, shown: [], refusedAt: null };
    this.save([...keys, made]);
    core.audit(actor, 'notes.key_made', made.id, { name, ticket: task.key, everyHours: every });
    return { ok: true, key, note: this.view(made) };
  }

  revoke(id: string, actor: string): boolean {
    const keys = this.all();
    const k = keys.find((x) => x.id === id && !x.revokedAt);
    if (!k) return false;
    k.revokedAt = nowIso();
    this.save(keys);
    this.engine.core.audit(actor, 'notes.key_revoked', k.id, { name: k.name });
    return true;
  }

  list(): NoteKeyView[] {
    return this.all().map((k) => this.view(k));
  }

  private view(k: NoteKey): NoteKeyView {
    const { core } = this.engine;
    return { id: k.id, name: k.name, taskId: k.taskId, taskKey: core.tasks.get(k.taskId)?.key ?? null, tell: k.tell.map((id) => core.employees.get(id)?.name ?? 'somebody who left'), everyHours: k.everyHours, createdAt: k.createdAt, revokedAt: k.revokedAt, lastAt: k.lastAt, silent: k.silent };
  }

  /** A script's call. What it is told back is only whether the line was taken: nothing of the office. */
  post(key: string | null, text: unknown): { ok: true } | Refused {
    const keys = this.all();
    const hash = key?.startsWith('orch_note_') ? Buffer.from(hashOf(key)) : null;
    const k = hash ? keys.find((x) => !x.revokedAt && crypto.timingSafeEqual(Buffer.from(x.hash), hash)) : undefined;
    if (!k) return { ok: false, status: 401, error: 'a valid key is needed (Authorization: Bearer orch_note_…)' };
    const task = this.engine.core.tasks.get(k.taskId);
    if (!task) return { ok: false, status: 410, error: 'the ticket of this key is gone' };
    const line = typeof text === 'string' ? noteLine(text) : '';
    if (!line) return { ok: false, status: 400, error: `one line of text is needed (${NOTE_MAX} characters at most are kept)` };

    const now = this.now();
    // Whatever it says, the script runs: that is what is waited for.
    k.lastAt = new Date(now).toISOString();
    k.since = now;
    // What is to be said is said once everything is counted: a failure there must not open the limit.
    const say: Array<() => void> = [];
    if (k.silent) {
      k.silent = false;
      say.push(() => this.alarm(keys, task, `Lines from the script "${k.name}" are coming again.`, k, () => (k.silent = true)));
    }
    let result: { ok: true } | Refused = { ok: true };
    if (!/^ok[.!]?$/i.test(line)) {
      k.shown = k.shown.filter((t) => now - t < HOUR);
      if (k.shown.length >= NOTE_LINES_AN_HOUR) {
        if (k.refusedAt === null || now - k.refusedAt >= HOUR) {
          say.push(() => this.alarm(keys, task, `The script "${k.name}" wrote more than ${NOTE_LINES_AN_HOUR} lines in an hour. The rest are refused until the hour has passed, and are not shown here.`, k, () => (k.refusedAt = null)));
        }
        k.refusedAt = now;
        result = { ok: false, status: 429, error: `at most ${NOTE_LINES_AN_HOUR} lines an hour` };
      } else {
        k.shown.push(now);
        say.push(() => this.engine.talk.byScript(task, { id: k.id, name: k.name }, line, k.tell, NOTES_KEPT));
      }
    }
    this.save(keys);
    for (const s of say) s();
    return result;
  }

  /**
   * One word of the office's own on the ticket. Where it could not be written, `undo` takes back that it was said, so
   * the next look (or line) says it; the other alarms go on. Already on the ticket: it is not written a second time.
   */
  private alarm(keys: NoteKey[], task: Task, text: string, k: NoteKey, undo: () => void): void {
    const before = task.comments?.at(-1)?.id;
    try {
      this.engine.talk.byOffice(task, text, k.tell);
    } catch (e) {
      console.error(`script notes: ${task.key}: ${(e as Error).message}`);
      if (task.comments?.at(-1)?.id !== before) return;
      undo();
      this.save(keys);
    }
  }

  /** Say on the ticket, once, where the lines have stopped. */
  check(): void {
    const keys = this.all();
    if (!keys.some((k) => !k.revokedAt && k.everyHours)) return;
    const now = this.now();
    // While the office was not running no line could arrive: that time is nobody's silence.
    const alive = this.engine.core.store.kvGet<number>(ALIVE, now);
    const away = now - alive > 5 * 60_000 ? now - alive : 0;
    this.engine.core.store.kvSet(ALIVE, now);
    let changed = false;
    const say: Array<() => void> = [];
    for (const k of keys) {
      if (k.revokedAt || !k.everyHours) continue;
      if (away) {
        k.since = Math.min(now, k.since + away);
        changed = true;
      }
      const task = this.engine.core.tasks.get(k.taskId);
      if (k.silent || !task || now - k.since < k.everyHours * HOUR) continue;
      k.silent = true;
      changed = true;
      const last = k.lastAt ? `The last one came ${k.lastAt.slice(0, 16).replace('T', ' ')} UTC.` : 'None has come since its key was made.';
      const text = `No line from the script "${k.name}" for ${hours(k.everyHours)}. ${last} It has stopped running, or it cannot reach the office.`;
      say.push(() => this.alarm(keys, task, text, k, () => (k.silent = false)));
    }
    if (changed) this.save(keys);
    for (const s of say) s();
  }

  start(everyMs = 60_000): void {
    this.check();
    this.timer = setInterval(() => {
      try {
        this.check();
      } catch (e) {
        console.error(`script notes: ${(e as Error).message}`); // (the office goes on)
      }
    }, everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
