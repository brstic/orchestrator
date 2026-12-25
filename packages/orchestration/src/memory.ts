/**
 * The office's long memory: what was done, decided and learned, word for word, searchable by meaning.
 *
 * Growth keeps *rules* (lessons) and measures whether they help. This keeps the *record*: every finished task
 * with how it went, every answer the owner gave, every blocker and what resolved it, every lesson, every meeting's
 * decision, and what employees chose to write down. An employee asks it a question in plain words (`recall`)
 * and is given what bears on it; a task is handed over with what the office already knows about its subject.
 *
 * The memory itself is MemPalace (github.com/MemPalace/mempalace, MIT) — a separate program, on the machine the
 * office's server runs on. The office writes each record as a small Markdown file and has MemPalace file and
 * search them, through its command line: `mine` and `search`. Where MemPalace is not installed there is no long
 * memory and nothing else changes.
 *
 * Kept light on purpose (the owner's server is shared): one MemPalace process at a time, never two; every call has
 * a time limit; and anything here that fails or is slow is skipped — the office never waits for its memory.
 */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Employee, Lesson, Meeting, Question, Task } from '@orchestrator/contracts';
import { nowIso, redactSecrets, truncate } from '@orchestrator/contracts';
import type { Engine } from './engine.ts';
import { slug } from './vault-detect.ts';
import { WordIndex } from './memory-words.ts';
import { givenOnce } from './learning/playbook.ts';

export interface MemoryOptions {
  /** The `mempalace` program. Null: there is no long memory here. */
  bin: string | null;
  /** Where the records, the palace and MemPalace's own settings live (inside the office's data folder). */
  dir: string | null;
}

export type MemoryRoom = 'tasks' | 'answers' | 'blockers' | 'lessons' | 'meetings' | 'notes';
const ROOMS: MemoryRoom[] = ['tasks', 'answers', 'blockers', 'lessons', 'meetings', 'notes'];

export interface MemoryHit {
  room: string;
  source: string;
  /** Found by its words: how much of the question the record covers (0…1). By its meaning: MemPalace's cosine similarity. */
  score: number;
  by?: 'words' | 'meaning';
  text: string;
  /** Leave the boss gave for one occasion: history, not leave to do it again. */
  once?: boolean;
}

/** Is this record (an answer, a lesson made of one, or how a blocker was resolved) leave that was given for one occasion? */
export function leaveGivenOnce(room: string, record: string): boolean {
  if (room === 'lessons') return givenOnce({ source: 'owner_answer', text: /^Decided by the boss — .*$/m.exec(record)?.[0] ?? '' });
  const said = (question: string, answer: string) => givenOnce({ source: 'owner_answer', text: `Decided by the boss — "${truncate(question.replaceAll('"', "'"), 180)}": ${answer}` });
  if (room === 'blockers') {
    // (Only what the boss said: a colleague's word on how it was resolved is a report.)
    const m = /\n\nBlocked on: ([\s\S]*?)\n\nResolved by the boss on \d{4}-\d\d-\d\d: ([\s\S]*)$/i.exec(record);
    return !!m && said(m[1]!, m[2]!.trim());
  }
  if (room !== 'answers') return false;
  const from = record.indexOf('\n\nQuestion: ');
  const at = record.lastIndexOf('\n\nAnswer: ');
  if (from < 0 || at < from) return false;
  const question = record.slice(from + 12, at).split(/\n\n(?:Context|Why it was asked): /)[0]!;
  const answer = record.slice(at + 10).split('\n\nAnswered on ')[0]!;
  return said(question, answer);
}

export interface MemoryStatus {
  available: boolean;
  version: string | null;
  /** Records written so far. */
  filed: number;
  lastFiledAt: string | null;
  /** The last thing that went wrong, in words; null when the last call worked. */
  lastError: string | null;
}

const WING = 'office';
/**
 * Below this similarity a result found by meaning is about something else. (Measured on the live memory, 2026-12-24: with
 * the multilingual model a question about nothing the office ever did still scores 0.53–0.67, a right answer 0.6–0.8.)
 */
export const RELEVANT = 0.6;
/** A record that has less than this of what the question asks about is not an answer to it (questions about nothing here: 0.17–0.24). */
const COVERS = 0.34;
/** One that has this much is: the slow comparison by meaning is not asked then. */
const ANSWERS = 0.6;
/** So many of the tickets a question names by their key are given first, though their records may cover little of the rest. */
const NAMED = 2;
/** Results by meaning beside those by words, at most. */
const BY_MEANING = 2;
/** Of a task's title, for a record to be handed over with the task. */
const SAME_SUBJECT = 0.5;
const PASSAGE = 700;
const FILED_KV = 'memory.filed';
/** Which way of writing records the palace on disk was made with (2: every record passes through the vault's capture). */
const SCHEMA_KV = 'memory.schema';
const SCHEMA = 2;
const MAX_FILED = 20_000;
/** What each task's record was last written from (a hash): a task closed, sent back and done again is written again. */
const WRITTEN_KV = 'memory.written';

export class Memory {
  private eng: Engine;
  private bin: string | null;
  private dir: string | null;
  private written: Record<string, string>;
  /** While what is on the record is gone through, what was written is noted once, at the end. */
  private catching = false;
  private version: string | null = null;
  private ready = false;
  private queue: Promise<unknown> = Promise.resolve();
  private filed: Set<string>;
  private lastFiledAt: string | null = null;
  private lastError: string | null = null;
  private mineTimer: NodeJS.Timeout | null = null;
  private words = new WordIndex();
  private indexed: Promise<void> = Promise.resolve();

  constructor(eng: Engine, opts: MemoryOptions) {
    this.eng = eng;
    this.bin = opts.bin;
    this.dir = opts.dir;
    this.written = eng.core.store.kvGet<Record<string, string>>(WRITTEN_KV, {});
    this.filed = new Set(eng.core.store.kvGet<string[]>(FILED_KV, []));
  }

  status(): MemoryStatus {
    return { available: this.available(), version: this.version, filed: this.filed.size, lastFiledAt: this.lastFiledAt, lastError: this.lastError };
  }

  /** Installed, set up, and not switched off by the owner. */
  available(): boolean {
    return this.ready && this.eng.core.settings.longMemory !== false;
  }

  private get records(): string {
    return path.join(this.dir!, 'records');
  }

  // ─────────────────────────── the program ───────────────────────────

  /** One MemPalace process at a time, with a time limit; its output, or an error that says what happened. */
  private run(args: string[], timeoutMs: number): Promise<string> {
    const job = this.queue.then(
      () =>
        new Promise<string>((resolve, reject) => {
          const env = {
            ...process.env,
            MEMPALACE_DISABLE_UPDATE_CHECK: '1',
            MEMPALACE_CONFIG_DIR: path.join(this.dir!, 'config'),
            // Multilingual: the owner writes Serbian, the employees English.
            MEMPALACE_EMBEDDING_MODEL: process.env.MEMPALACE_EMBEDDING_MODEL ?? 'embeddinggemma',
            // A few threads and small batches: this machine has other work.
            MEMPALACE_EMBEDDING_THREADS: process.env.MEMPALACE_EMBEDDING_THREADS ?? '4',
            MEMPALACE_EMBEDDINGGEMMA_BATCH_SIZE: process.env.MEMPALACE_EMBEDDINGGEMMA_BATCH_SIZE ?? '4',
          };
          // (stdin closed: its `init` asks a question when it has someone to ask.)
          const child = spawn(this.bin!, ['--palace', path.join(this.dir!, 'palace'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
          let out = '';
          let err = '';
          child.stdout.on('data', (d) => (out = (out + d).slice(-200_000)));
          child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
          const timer = setTimeout(() => {
            child.kill('SIGKILL');
            reject(new Error(`MemPalace did not finish "${args[0]}" within ${Math.round(timeoutMs / 1000)} s`));
          }, timeoutMs);
          child.on('error', (e) => {
            clearTimeout(timer);
            reject(new Error(`MemPalace could not be started: ${e.message}`));
          });
          child.on('exit', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(out);
            else reject(new Error(`MemPalace "${args[0]}" failed (${code}): ${truncate((err || out).trim().split('\n').pop() ?? '', 200)}`));
          });
        }),
    );
    // The queue goes on whatever happened to this job.
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** Find out whether MemPalace is here, and set up the palace the first time. Never throws. */
  async start(): Promise<void> {
    if (!this.bin || !this.dir) return;
    try {
      const v = await this.run(['--version'], 30_000);
      this.version = /(\d+\.\d+\.\d+)/.exec(v)?.[1] ?? v.trim().slice(0, 40);
      for (const room of ROOMS) fs.mkdirSync(path.join(this.records, room), { recursive: true, mode: 0o700 });
      // A folder per room, and MemPalace's own description of them, made once.
      if (!fs.existsSync(path.join(this.records, 'mempalace.yaml'))) {
        for (const room of ROOMS) {
          const keep = path.join(this.records, room, 'README.md');
          if (!fs.existsSync(keep)) fs.writeFileSync(keep, `# ${room}\n\n${ROOM_ABOUT[room]}\n`, { mode: 0o600 });
        }
        await this.run(['init', this.records, '--yes', '--no-llm', '--direct'], 120_000);
      }
      // Records written by the first version were not passed through the vault: they are thrown away once and written again.
      if (this.eng.core.store.kvGet<number>(SCHEMA_KV, 0) < SCHEMA && fs.existsSync(path.join(this.dir, 'palace'))) {
        this.eng.core.store.kvSet(SCHEMA_KV, SCHEMA);
        this.eng.core.log('info', 'long memory: records are written again (they now pass through the vault first)');
        for (const sub of ['records', 'palace']) fs.rmSync(path.join(this.dir, sub), { recursive: true, force: true });
        this.filed.clear();
        this.written = {};
        this.eng.core.store.kvSet(FILED_KV, []);
        return this.start();
      }
      this.eng.core.store.kvSet(SCHEMA_KV, SCHEMA);
      this.ready = true;
      this.eng.core.log('info', `long memory: MemPalace ${this.version} (${this.bin}); records in ${this.records}`);
      this.indexed = this.index();
      this.catchUp();
      if (this.filed.size) this.scheduleMine(5000);
    } catch (e) {
      this.lastError = (e as Error).message;
      this.eng.core.log('warn', `long memory is not available: ${this.lastError}`);
    }
  }

  /** The words of the records on disk, a few at a time: the office goes on meanwhile. */
  private async index(): Promise<void> {
    const words = (this.words = new WordIndex());
    let n = 0;
    for (const room of ROOMS) {
      const files = await fs.promises.readdir(path.join(this.records, room)).catch(() => [] as string[]);
      for (const file of files) {
        if (!file.endsWith('.md') || file === 'README.md') continue;
        const text = await fs.promises.readFile(path.join(this.records, room, file), 'utf8').catch(() => null);
        if (text) words.add(`${room}/${file}`, text);
        if (++n % 20 === 0) await new Promise((r) => setImmediate(r));
      }
    }
  }

  /** What happened before the memory was there (or while it was switched off) is filed too: the office's record so far. */
  private catchUp(): void {
    if (!this.available()) return;
    const core = this.eng.core;
    const newest = <T extends { createdAt?: string }>(list: T[]) => [...list].sort((a, b) => ((b.createdAt ?? '') > (a.createdAt ?? '') ? 1 : -1)).slice(0, 1500);
    this.catching = true;
    try {
      for (const t of newest(core.tasks.filter((x) => x.status === 'DONE' && x.kind !== 'review'))) this.task(t);
      for (const q of newest(core.questions.filter((x) => x.kind === 'question' && !!x.answer))) this.answer(q);
      for (const l of newest(core.lessons.filter((x) => x.status === 'active'))) this.lesson(l);
      for (const m of newest(core.meetings.filter((x) => !!x.decisionDoc))) this.meeting(m);
    } catch (e) {
      core.log('warn', `long memory: catching up failed: ${(e as Error).message}`);
    } finally {
      this.catching = false;
      core.store.kvSet(WRITTEN_KV, this.written);
    }
  }

  /**
   * Start the memory over: what the office wrote and what MemPalace filed are deleted, and the office's record is
   * written and filed again. For when records were written that should not have been (an older version wrote a
   * password that stood in a task), or when what a record says was changed.
   */
  async rebuild(): Promise<MemoryStatus> {
    if (!this.bin || !this.dir) return this.status();
    if (this.mineTimer) clearTimeout(this.mineTimer);
    this.mineTimer = null;
    await this.queue;
    this.ready = false;
    await this.indexed;
    this.words = new WordIndex();
    for (const sub of ['records', 'palace']) fs.rmSync(path.join(this.dir, sub), { recursive: true, force: true });
    this.filed.clear();
    this.written = {};
    this.eng.core.store.kvSet(FILED_KV, []);
    this.lastFiledAt = null;
    await this.start();
    return this.status();
  }

  /** After the owner switched the memory back on: what happened meanwhile. (Cheap when nothing is new.) */
  caughtUp(): void {
    this.catchUp();
  }

  stop(): void {
    if (this.mineTimer) clearTimeout(this.mineTimer);
    this.mineTimer = null;
  }

  // ─────────────────────────── writing ───────────────────────────

  /** A record of something that can change after it was filed: written again when it says something else than before. */
  private rewrite(room: MemoryRoom, key: string, title: string, body: string): void {
    if (!this.available()) return;
    const now = createHash('sha256').update(`${title}\n${body}`).digest('hex').slice(0, 16);
    if (this.written[key] === now) return;
    if (this.filed.has(key)) {
      const { name, record } = this.compose(key, title, body);
      const file = path.join(this.records, room, name);
      try {
        // (The same words as on the disk: left alone, so that MemPalace does not file it once more.)
        if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== record) {
          fs.writeFileSync(file, record, { mode: 0o600 });
          this.words.renew(`${room}/${name}`, record);
          this.scheduleMine();
        }
      } catch (e) {
        this.lastError = `a record could not be written: ${(e as Error).message}`;
        return;
      }
    } else if (!this.remember(room, key, title, body)) return;
    this.written[key] = now;
    if (!this.catching) this.eng.core.store.kvSet(WRITTEN_KV, this.written);
  }

  /** A record as it is written: a credential in it goes to the vault first, and the record carries its name. */
  private compose(key: string, title: string, body: string): { name: string; record: string } {
    const kept = this.eng.vault.capture(`# ${title.trim()}\n\n${body.trim()}\n`, { kind: 'office', id: null, name: 'The office' });
    return { name: `${slug(key, 80) || 'record'}.md`, record: truncate(redactSecrets(kept.text), 12_000) };
  }

  /** Write one record (once per `key`) and have it filed soon. Returns whether it was new. */
  remember(room: MemoryRoom, key: string, title: string, body: string): boolean {
    if (!this.available() || this.filed.has(key)) return false;
    const { name, record } = this.compose(key, title, body);
    try {
      fs.writeFileSync(path.join(this.records, room, name), record, { mode: 0o600 });
      this.words.add(`${room}/${name}`, record);
    } catch (e) {
      this.lastError = `a record could not be written: ${(e as Error).message}`;
      return false;
    }
    this.filed.add(key);
    if (this.filed.size > MAX_FILED) this.filed.delete(this.filed.values().next().value!);
    this.eng.core.store.kvSet(FILED_KV, [...this.filed]);
    this.scheduleMine();
    return true;
  }

  /** File what was written since the last time: one run for everything that came in during the wait. */
  private scheduleMine(delayMs = this.eng.core.timings.memoryMineDelayMs ?? 20_000): void {
    if (this.mineTimer) return;
    this.mineTimer = setTimeout(() => {
      this.mineTimer = null;
      void this.run(['mine', this.records, '--wing', WING, '--agent', 'orchestrator', '--direct'], 10 * 60_000).then(
        () => {
          this.lastFiledAt = nowIso();
          this.lastError = null;
        },
        (e) => {
          this.lastError = (e as Error).message;
          this.eng.core.log('warn', `long memory: ${this.lastError}`);
        },
      );
    }, delayMs);
    this.mineTimer.unref?.();
  }

  /** Wait until what was written has been filed (for tests, and for a recall right after a note). */
  async settled(): Promise<void> {
    if (this.mineTimer) {
      clearTimeout(this.mineTimer);
      this.mineTimer = null;
      await this.run(['mine', this.records, '--wing', WING, '--agent', 'orchestrator', '--direct'], 10 * 60_000).then(
        () => void (this.lastFiledAt = nowIso()),
        (e) => void (this.lastError = (e as Error).message),
      );
    }
    await this.queue;
  }

  // ─────────────────────────── reading ───────────────────────────

  /**
   * What the memory holds that bears on a question, best first. Empty when there is nothing, no memory, or no time.
   * By the words of the records first (at once); MemPalace's comparison by meaning, which takes seconds and one process
   * at a time, is asked only when the words leave the question open, and adds at most `BY_MEANING` records.
   */
  async recall(query: string, opts: { results?: number; timeoutMs?: number; room?: MemoryRoom } = {}): Promise<MemoryHit[]> {
    const q = query.replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!this.available() || q.length < 3) return [];
    const wanted = opts.results ?? 5;
    const byWords = await this.byWords(q, wanted, opts.room);
    const marked = (hits: MemoryHit[]) => hits.map((h) => (leaveGivenOnce(h.room, this.record(h.room, h.source) ?? '') ? { ...h, once: true } : h));
    if (byWords.some((h) => h.score >= ANSWERS)) return marked(byWords);
    const have = new Set(byWords.map((h) => `${h.room}/${h.source}`));
    const byMeaning = (await this.byMeaning(q, wanted, opts)).filter((h) => h.score >= RELEVANT && !have.has(`${h.room}/${h.source}`)).slice(0, BY_MEANING);
    return marked([...byWords.slice(0, wanted - byMeaning.length), ...byMeaning]);
  }

  private async byWords(q: string, results: number, room?: MemoryRoom): Promise<MemoryHit[]> {
    await this.indexed;
    const found = this.words.search(q, Infinity, room ? (id) => id.startsWith(`${room}/`) : undefined);
    // The tickets the question names come first, however little of the rest of it their records cover.
    const keys = new Set(this.words.named(q));
    const named = found.filter((f) => keys.has(f.id)).slice(0, NAMED);
    const others = found.slice(0, results).filter((f) => f.covered >= COVERS && !named.includes(f));
    return [...named, ...others]
      .slice(0, results)
      .flatMap((f) => {
        const [in_, source] = f.id.split('/') as [MemoryRoom, string];
        const text = this.passage(q, in_, source, PASSAGE);
        return text ? [{ room: in_, source, score: f.covered, text, by: 'words' as const }] : [];
      });
  }

  /** A record's title and the part of it that bears on the question. */
  private passage(q: string, room: MemoryRoom, source: string, chars: number): string | null {
    const record = this.record(room, source)?.trim();
    if (!record) return null;
    const end = record.indexOf('\n');
    if (end < 0) return record;
    return `${record.slice(0, end).trim()}\n${this.words.passage(q, record.slice(end).trim(), chars)}`;
  }

  private async byMeaning(q: string, wanted: number, opts: { timeoutMs?: number; room?: MemoryRoom }): Promise<MemoryHit[]> {
    const limit = opts.timeoutMs ?? 30_000;
    // The caller waits this long and no longer — also when other calls are ahead of this one in the queue.
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<MemoryHit[]>((resolve) => {
      timer = setTimeout(() => resolve([]), limit);
      timer.unref?.();
    });
    // (A question that begins with a dash would be read by the program as one of its own options.)
    // (A few more than wanted: pieces of one record become one result.)
    const found = this.run(['search', q.replace(/^[-\s]+/, '') || '?', '--wing', WING, '--results', String(wanted + 3), ...(opts.room ? ['--room', opts.room] : [])], limit).then(
      (out) => {
        this.lastError = null;
        const hits = parseSearch(out).filter((h) => h.source !== 'README.md');
        return wholeHits(hits, (room, source) => this.record(room, source)).map((h) => ({ ...h, by: 'meaning' as const }));
      },
      (e) => {
        // Asked before anything was filed: MemPalace says "Run: mempalace mine". That is an empty memory, not a fault.
        if (!/mempalace mine/i.test((e as Error).message)) this.lastError = (e as Error).message;
        return [] as MemoryHit[];
      },
    );
    return Promise.race([found, late]).finally(() => clearTimeout(timer));
  }

  /** A record as the office wrote it, by the room and file name MemPalace names; null when it is not one of ours. */
  private record(room: string, source: string): string | null {
    if (!ROOMS.includes(room as MemoryRoom) || source !== path.basename(source)) return null;
    try {
      return fs.readFileSync(path.join(this.records, room, source), 'utf8');
    } catch {
      return null;
    }
  }

  /**
   * What goes with a task when it is handed over: records about the same subject, by their words, at once. The ranking
   * looks at the title and how the description begins; a record that has less than half of the title is about something
   * else and is left out, so most tasks get none. So is leave the boss once gave: beside a new task it reads as leave for it.
   */
  async forTask(task: Pick<Task, 'id' | 'title' | 'description'>, opts: { results?: number; chars?: number } = {}): Promise<string> {
    if (!this.available()) return '';
    await this.indexed;
    const about = `${task.title}. ${truncate(task.description, 300)}`;
    const same = new Set(this.words.search(task.title, 200).filter((h) => h.covered >= SAME_SUBJECT).map((h) => h.id));
    const once = (id: string) => {
      const [room, source] = id.split('/') as [string, string];
      return leaveGivenOnce(room, this.record(room, source) ?? '');
    };
    const hits = this.words.search(about, opts.results ?? 3, (id) => same.has(id) && !id.includes(task.id) && !once(id));
    return hits
      .map((h) => {
        const [room, source] = h.id.split('/') as [MemoryRoom, string];
        const text = this.passage(about, room, source, opts.chars ?? 400);
        return text ? `• (${room}) ${text.replace(/\n{2,}/g, '\n')}` : '';
      })
      .filter(Boolean)
      .join('\n\n');
  }

  // ─────────────────────────── what the office files by itself ───────────────────────────

  /** Is this something that happened on a member's own computer? That stays theirs: it is not filed in the office's memory. */
  private personal(hostId: string | null | undefined): boolean {
    return !!this.eng.core.hosts.get(hostId ?? '')?.memberId;
  }

  private who(id: string | null | undefined): Employee | undefined {
    return this.eng.core.employees.get(id ?? '');
  }

  /** A closed task: what it was, who did it, how it went; of a cancelled one, that it was not done and why. */
  task(t: Task): void {
    if (t.status !== 'DONE' || t.kind === 'review') return;
    const project = this.eng.core.projects.get(t.projectId);
    if (!project || this.personal(project.hostId)) return;
    const by = this.who(t.assigneeId);
    const v = t.evidence.verification;
    const friction = [
      t.friction.failedVerifications ? `${t.friction.failedVerifications} failed verification${t.friction.failedVerifications === 1 ? '' : 's'}` : '',
      t.friction.reviewRejections ? `${t.friction.reviewRejections} review${t.friction.reviewRejections === 1 ? '' : 's'} sent back` : '',
      t.friction.mergeConflicts ? `${t.friction.mergeConflicts} merge conflict${t.friction.mergeConflicts === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    const gone = t.cancelled;
    this.rewrite(
      'tasks',
      `task-${t.id}`,
      `${t.key} ${t.title} (${project.name}) — ${gone ? `CANCELLED by ${gone.by}, not finished,` : `done by ${by?.name ?? 'someone'}`} on ${(gone?.at ?? t.completedAt ?? nowIso()).slice(0, 10)}`,
      [
        gone ? `Why it was cancelled:\n${truncate(gone.reason, 2000)}` : '',
        t.description.trim() ? `What was asked:\n${truncate(t.description.trim(), 2500)}` : '',
        t.acceptance.trim() ? `Acceptance criteria:\n${truncate(t.acceptance.trim(), 1200)}` : '',
        t.evidence.summary ? `What ${by?.name ?? 'the employee'} reported:\n${truncate(t.evidence.summary, 2500)}` : '',
        t.evidence.filesChanged.length ? `Files changed: ${t.evidence.filesChanged.slice(0, 30).join(', ')}` : '',
        v?.command ? `Verified by: ${v.command} — ${v.passed ? 'passed' : v.passed === false ? 'failed' : 'not run'}${v.touchedChecks?.length ? ` (the task changed its own checks: ${v.touchedChecks.join(', ')})` : ''}` : '',
        t.evidence.review ? `Review (${t.evidence.review.verdict.replace('_', ' ')} by ${this.who(t.evidence.review.reviewerId)?.name ?? 'the boss'}): ${truncate(t.evidence.review.comments, 1200)}` : '',
        friction.length ? `On the way: ${friction.join(', ')}.` : gone ? '' : 'It went through without trouble.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    );
  }

  /** A question an employee asked and the answer it got (never a permission request: those are not knowledge). */
  answer(q: Question): void {
    if (q.kind !== 'question' || !q.answer || !['answered', 'delivered', 'confirmed'].includes(q.status)) return;
    const asker = this.who(q.employeeId);
    if (this.personal(asker?.hostId)) return;
    const project = this.eng.core.projects.get(q.projectId ?? '');
    const task = this.eng.core.tasks.get(q.taskId ?? '');
    this.remember(
      'answers',
      `answer-${q.id}`,
      `${q.answeredBy?.kind === 'foreman' ? `${q.answeredBy.name} (the foreman)` : 'The boss'} answered ${asker?.name ?? 'an employee'}${project ? ` (${project.name}${task ? `, ${task.key}` : ''})` : ''}: ${truncate(q.text, 120)}`,
      [`Question: ${q.text}`, q.context ? `Context: ${truncate(q.context, 1200)}` : '', q.why ? `Why it was asked: ${truncate(q.why, 600)}` : '', `Answer: ${q.answer}`, `Answered on ${(q.answeredAt ?? nowIso()).slice(0, 10)}.`].filter(Boolean).join('\n\n'),
    );
  }

  /** A blocker and what resolved it. */
  unblocked(t: Task, was: string | null, how: string, by: string): void {
    const project = this.eng.core.projects.get(t.projectId);
    if (!project || this.personal(project.hostId) || !how.trim()) return;
    this.remember('blockers', `blocker-${t.id}-${t.history.length}`, `${t.key} ${t.title} (${project.name}) was blocked, and how it was resolved`, [`Blocked on: ${was ?? 'not recorded'}`, `Resolved by ${by} on ${nowIso().slice(0, 10)}: ${how}`].join('\n\n'));
  }

  /** A lesson in use. */
  lesson(l: Lesson): void {
    if (l.status !== 'active') return;
    const owner = this.who(l.employeeId);
    if (this.personal(owner?.hostId) || this.personal(this.eng.core.projects.get(l.projectId ?? '')?.hostId)) return;
    const scope = l.scope === 'employee' ? `${owner?.name ?? 'an employee'}'s own` : l.scope === 'project' ? `for ${this.eng.core.projects.get(l.projectId ?? '')?.name ?? 'a project'}` : 'for the whole company';
    this.remember('lessons', `lesson-${l.id}`, `A lesson ${scope}: ${truncate(l.text, 120)}`, [l.text, l.appliesWhen ? `Applies when: ${l.appliesWhen}` : '', l.captureWhy ? `Why: ${l.captureWhy}` : '', `Learned on ${l.createdAt.slice(0, 10)} (${l.authoredBy.name}).`].filter(Boolean).join('\n\n'));
  }

  /** What a meeting decided. */
  meeting(m: Meeting): void {
    if (!m.decisionDoc || this.personal(this.eng.core.projects.get(m.projectId ?? '')?.hostId)) return;
    const people = m.participantIds.map((id) => this.who(id)?.name).filter(Boolean).join(', ');
    this.remember('meetings', `meeting-${m.id}`, `Meeting on ${(m.concludedAt ?? nowIso()).slice(0, 10)}: ${truncate(m.topic, 140)}`, [m.context ? `Context: ${truncate(m.context, 1500)}` : '', people ? `Present: ${people}` : '', `Decision:\n${truncate(m.decisionDoc, 6000)}`].filter(Boolean).join('\n\n'));
  }

  /** Something an employee chose to write down. */
  note(by: Employee, about: string, text: string): boolean {
    if (this.personal(by.hostId)) return false;
    const project = this.eng.core.projects.get(by.projectId ?? '');
    const key = `note-${by.id}-${Date.now().toString(36)}`;
    return this.remember('notes', key, `${by.name}'s note${project ? ` (${project.name})` : ''}, ${nowIso().slice(0, 10)}: ${truncate(about || text, 120)}`, text);
  }
}

const ROOM_ABOUT: Record<MemoryRoom, string> = {
  tasks: 'Finished tasks of this office: what was asked, what was done, how it was verified and reviewed, what went wrong on the way.',
  answers: 'Questions employees asked and the answers they were given.',
  blockers: 'What work was blocked on, and what resolved it.',
  lessons: 'Lessons the office and its employees learned and use.',
  meetings: 'What meetings decided.',
  notes: 'Notes employees wrote down for later: decisions and their reasons, how things here work, what was tried and dropped.',
};

/**
 * MemPalace files a long record in pieces and finds the piece that fits: from the middle of a record it says neither
 * which task it is, nor whose, nor when. Each result is given its record's title (the first line), a half word at its
 * start is dropped, and the pieces of one record become one result, at the place of the best.
 */
export function wholeHits(hits: MemoryHit[], read: (room: string, source: string) => string | null): MemoryHit[] {
  const out = new Map<string, { hit: MemoryHit; title: string; pieces: string[] }>();
  for (const h of hits) {
    const key = `${h.room}/${h.source}`;
    const known = out.get(key);
    const record = read(h.room, h.source);
    const title = record ? record.split('\n', 1)[0]!.trim() : '';
    let text = h.text;
    if (title && text.startsWith(title)) text = text.slice(title.length).trim();
    else if (record) {
      const at = record.indexOf(text.slice(0, 40));
      if (at > 0 && /[\p{L}\p{N}]/u.test(record[at - 1]!) && /^[\p{L}\p{N}]/u.test(text)) text = text.replace(/^\S+\s*/, '');
      text = `…${text}`;
    }
    if (known) known.pieces.push(text);
    else out.set(key, { hit: h, title, pieces: [text] });
  }
  return [...out.values()].map(({ hit, title, pieces }) => ({ ...hit, text: title ? `${title}${pieces[0]!.startsWith('…') ? '\n' : '\n\n'}${pieces.join('\n')}`.trim() : hit.text }));
}

/**
 * MemPalace's `search` output → results. It prints, per result:
 *
 *     [1] office / answers
 *         Source: q-rate-limit.md
 *         Match:  cosine_sim=0.68  bm25=3.546
 *
 *         …the text, indented…
 *
 *     --------------------------------------------------------
 */
export function parseSearch(out: string): MemoryHit[] {
  const hits: MemoryHit[] = [];
  const blocks = out.split(/^[ \t]*\[\d+\][ \t]+/m).slice(1);
  for (const block of blocks) {
    const lines = block.split('\n');
    const room = (lines[0] ?? '').split('/').pop()?.trim() ?? '';
    const source = /Source:\s*(.+)/.exec(block)?.[1]?.trim() ?? '';
    const score = Number(/cosine_sim=(-?[\d.]+)/.exec(block)?.[1] ?? 0);
    const start = lines.findIndex((l) => /^\s*Match:/.test(l));
    const body = lines
      .slice(start + 1)
      .join('\n')
      .split(/^[ \t]*-{20,}[ \t]*$/m)[0]!
      .split('\n')
      .map((l) => l.replace(/^ {6}/, '').trimEnd())
      .join('\n')
      .trim();
    if (body) hits.push({ room, source, score: Number.isFinite(score) ? score : 0, text: body });
  }
  return hits;
}
