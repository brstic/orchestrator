/**
 * Notifications on a person's phone (or any browser) from the office itself, by the browser's own push service
 * (docs/PUSH.md; an owner's request of 2026-12-22): a question or a request that waits for them, an answer to what
 * they wrote, a finished task they follow. Each once per device, only while they are not in the office, and only
 * what they may see there. On the lock screen: who, and what kind — never a word of what was asked, said or run.
 */
import crypto from 'node:crypto';
import { notificationFor, type Message, type Notification, type Question, type Task } from '@orchestrator/contracts';
import { EngineError, type Engine } from '@orchestrator/orchestration';
import { pushTarget, sendPush, vapidKeys, type PushTarget, type VapidKeys } from './web-push.ts';

/** `question`: a question or a request; `answer`: an answer, or what an employee wrote to them; `task`: a task they follow is done. */
export type PushKind = 'question' | 'answer' | 'task';
export const PUSH_KINDS: PushKind[] = ['question', 'answer', 'task'];
/** What also goes to a person's Telegram: there, on the phone's notifications, or both. */
export type PushWhere = 'both' | 'phone' | 'telegram';

interface Device {
  id: string;
  personId: string;
  /** The sign-in it was turned on with (`Logins.keyOf`): it ends with it. Null: the office's own computer. */
  signIn: string | null;
  device: string;
  /** Endpoint and keys, under the vault's key: whoever has them can put words on that phone. */
  sealed: string;
  kinds: Record<PushKind, boolean>;
  addedAt: string;
  sentAt: string | null;
  /** Why the last one did not get there; null: it did. */
  problem: string | null;
}

export interface PushDevice {
  id: string;
  device: string;
  kinds: Record<PushKind, boolean>;
  addedAt: string;
  sentAt: string | null;
  problem: string | null;
}

interface Kept {
  devices: Record<string, Device>;
  where: Record<string, PushWhere>;
  /** What was sent (`<thing>|<person>`), and when. */
  told: Record<string, number>;
  /** Messages whose answer is waited for, by employee and message. */
  waiting: Record<string, Record<string, { personId: string; since: number; at: number | null }>>;
  /** Devices whose sign-in ended: the same person, signed in again there, goes on as before. */
  ended: Record<string, { personId: string; kinds: Record<PushKind, boolean>; at: number }>;
}

/** One thing to tell one person. */
interface Item {
  key: string;
  kind: PushKind;
  personId: string;
  employeeId: string | null;
  at: number;
  title: string;
  body: string;
  /** What a tap opens: `question:<id>`, `task:<id>`, `talk:<employee id>`. */
  open: string;
  /** Still true, and still theirs to see? Asked again right before it is sent. */
  holds: () => boolean;
}

export interface PushDeps {
  engine: Engine;
  store: { kvGet<T>(key: string, fallback: T): T; kvSet(key: string, value: unknown): void };
  log: (level: 'info' | 'warn' | 'error', msg: string) => void;
  /** This person, if they may work with this employee now. */
  mayWork: (personId: string, employeeId: string) => { id: string; name: string; owner: boolean } | null;
  maySeeTask: (personId: string, taskId: string) => boolean;
  here: (personId: string) => boolean;
  /** When a window last said this person is in front of it. */
  lastHere: (personId: string) => number;
  signedIn: (personId: string, signIn: string) => boolean;
  /** Does this employee's Telegram bot tell this person the same? */
  onTelegram: (personId: string, employeeId: string, kind: 'question' | 'message') => boolean;
  sweepMs?: number;
  /** Tests: a server in place of the push services. */
  via?: string;
}

const STORE = 'push';
const KEYS = 'push.keys';
const SEAL = 'push';
const SWEEP_MS = 5_000;
/** Older than this it is not news any more: kept back too long, or found again after a restart. */
const NEWS_MS = 2 * 60 * 60_000;
/** An answer is waited for this long. */
const WAIT_MS = 24 * 60 * 60_000;
const KEEP_MS = 60 * 24 * 60 * 60_000;
const DEVICES_MAX = 10;
/** The push service keeps it this long for a phone that is off. */
const TTL_S = 4 * 60 * 60;

export class Push {
  private readonly deps: PushDeps;
  private readonly kept: Kept;
  private keys: VapidKeys | null = null;
  private readonly held = new Map<string, Item>();
  /** When an employee last wrote to a person by itself: a turn that ends after it is not told as well. */
  private readonly wrote = new Map<string, number>();
  /** Questions that waited for a project manager first: new to a person when they are passed on, however old. */
  private readonly withManager = new Set<string>();
  private readonly retries = new Set<NodeJS.Timeout>();
  private sweep: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(deps: PushDeps) {
    this.deps = deps;
    const k = deps.store.kvGet<Partial<Kept>>(STORE, {});
    this.kept = { devices: k.devices ?? {}, where: k.where ?? {}, told: k.told ?? {}, waiting: k.waiting ?? {}, ended: k.ended ?? {} };
    const core = deps.engine.core;
    for (const q of core.questions.all()) if (q.status === 'open' && q.managerId) this.withManager.add(q.id);
    core.bus.on('entity', (kind: string, op: string, data: unknown) => {
      if (this.closed || op !== 'upsert' || !Object.keys(this.kept.devices).length) return;
      if (kind === 'question') this.question(data as Question);
      else if (kind === 'message') this.message(data as Message);
      else if (kind === 'notification') this.written(data as Notification);
      else if (kind === 'task') this.task(data as Task);
    });
    core.bus.on('event', (e: { type: string; ts?: string; employeeId: string | null; data: Record<string, unknown> }) => {
      if (this.closed || !e.employeeId || !this.kept.waiting[e.employeeId]) return;
      if (e.type === 'agent.message_delivered') this.reached(e.employeeId, [e.data?.messageId, ...(Array.isArray(e.data?.messageIds) ? e.data.messageIds : [])], e.ts);
      if (e.type === 'agent.turn_finished') this.turnEnded(e.employeeId, String(e.data?.lastMessage ?? ''), e.ts, (e.data?.turnParty as string | null | undefined) ?? null);
    });
  }

  start(): void {
    // What was open when the office was restarted, and nobody had been told of yet.
    for (const q of this.deps.engine.core.questions.all()) if (q.status === 'open') this.question(q);
    this.sweep = setInterval(() => this.sendHeld(), this.deps.sweepMs ?? SWEEP_MS);
    this.sweep.unref?.();
  }

  close(): void {
    this.closed = true;
    if (this.sweep) clearInterval(this.sweep);
    for (const t of this.retries) clearTimeout(t);
  }

  // ───────────── a person's devices ─────────────

  publicKey(): string {
    return this.vapid().publicKey;
  }

  private vapid(): VapidKeys {
    if (this.keys) return this.keys;
    const { engine, store } = this.deps;
    const had = store.kvGet<{ publicKey: string; sealed: string } | null>(KEYS, null);
    if (had) return (this.keys = { publicKey: had.publicKey, privateKey: engine.vault.unseal(had.sealed, KEYS) });
    const made = vapidKeys();
    store.kvSet(KEYS, { publicKey: made.publicKey, sealed: engine.vault.seal(made.privateKey, KEYS) });
    return (this.keys = made);
  }

  devicesOf(personId: string): PushDevice[] {
    this.prune(personId);
    return this.mine(personId)
      .sort((a, b) => a.addedAt.localeCompare(b.addedAt))
      .map(({ id, device, kinds, addedAt, sentAt, problem }) => ({ id, device, kinds, addedAt, sentAt, problem }));
  }

  whereOf(personId: string): PushWhere {
    return this.kept.where[personId] ?? 'both';
  }

  setWhere(personId: string, where: unknown): void {
    if (where !== 'both' && where !== 'phone' && where !== 'telegram') throw new EngineError('where is "both", "phone" or "telegram"');
    this.kept.where[personId] = where;
    this.save();
  }

  /**
   * Turn it on for this browser. `replaces`: a device this browser was before — its push address changed, or its
   * sign-in ended and the same person is in again; refused when it was turned off meanwhile.
   */
  add(personId: string, signIn: string | null, device: string, given: { subscription?: unknown; replaces?: unknown }): PushDevice {
    let target: PushTarget;
    try {
      target = pushTarget(given.subscription);
    } catch (e) {
      throw new EngineError((e as Error).message);
    }
    const id = crypto.createHash('sha256').update(target.endpoint).digest('hex').slice(0, 24);
    let kinds: Record<PushKind, boolean> = { question: true, answer: true, task: true };
    let addedAt = new Date().toISOString();
    const before = typeof given.replaces === 'string' ? given.replaces : null;
    if (before) {
      const was = this.kept.devices[before] ?? this.kept.ended[before];
      if (!was || was.personId !== personId) throw new EngineError('notifications were turned off for this device', 404);
      kinds = was.kinds;
      // (On all along: what came meanwhile is news to it.)
      if ('addedAt' in was) addedAt = was.addedAt;
      delete this.kept.devices[before];
      delete this.kept.ended[before];
    }
    // (The same browser with somebody else signed in now: it is theirs from here on.)
    const same = this.kept.devices[id];
    if (same?.personId === personId) kinds = same.kinds;
    delete this.kept.devices[id];
    if (this.mine(personId).length >= DEVICES_MAX) throw new EngineError(`notifications are on for ${DEVICES_MAX} devices already: turn one off first`);
    this.kept.devices[id] = { id, personId, signIn, device, sealed: this.deps.engine.vault.seal(JSON.stringify(target), SEAL), kinds: { ...kinds }, addedAt, sentAt: null, problem: null };
    this.save();
    if (!before && !same) this.deps.engine.core.audit(this.actor(personId), 'push.on', id, { device });
    return this.devicesOf(personId).find((d) => d.id === id)!;
  }

  setKinds(personId: string, id: string, given: unknown): PushDevice {
    const d = this.own(personId, id);
    const k = (given ?? {}) as Record<string, unknown>;
    for (const kind of PUSH_KINDS) if (typeof k[kind] === 'boolean') d.kinds[kind] = k[kind] as boolean;
    this.save();
    return this.devicesOf(personId).find((x) => x.id === id)!;
  }

  remove(personId: string, id: string): void {
    const d = this.own(personId, id);
    delete this.kept.devices[id];
    this.save();
    this.deps.engine.core.audit(this.actor(personId), 'push.off', id, { device: d.device });
  }

  /** Sign-ins of this person have ended: their devices go with them. `key`: this one, whether or not it still opens the office. */
  prune(personId: string, key?: string): void {
    let gone = false;
    for (const d of this.mine(personId)) {
      if (d.signIn === null || (d.signIn !== key && this.deps.signedIn(personId, d.signIn))) continue;
      delete this.kept.devices[d.id];
      this.kept.ended[d.id] = { personId, kinds: d.kinds, at: Date.now() };
      gone = true;
    }
    if (gone) this.save();
  }

  /** "Notifications are on", to this device alone. */
  async test(personId: string, id: string): Promise<{ sent: boolean; problem: string | null }> {
    const d = this.own(personId, id);
    await this.send(d, { key: `test:${Date.now()}`, title: 'The office', body: 'Notifications are on for this device.', open: '' });
    return { sent: !d.problem, problem: d.problem };
  }

  /** Is this only for the phone's notifications — so that Telegram leaves it out? Only while a device really gets it. */
  insteadOfTelegram(personId: string, kind: PushKind): boolean {
    return this.whereOf(personId) === 'phone' && this.mine(personId).some((d) => d.kinds[kind] && !d.problem && this.valid(d));
  }

  private actor(personId: string): string {
    return personId === 'owner' ? 'owner' : `member:${this.deps.engine.comms.people().find((p) => p.id === personId)?.name ?? personId}`;
  }

  private own(personId: string, id: string): Device {
    const d = this.kept.devices[id];
    if (!d || d.personId !== personId) throw new EngineError('notifications are not on for that device', 404);
    return d;
  }

  private mine(personId: string): Device[] {
    return Object.values(this.kept.devices).filter((d) => d.personId === personId);
  }

  private valid(d: Device): boolean {
    return d.signIn === null || this.deps.signedIn(d.personId, d.signIn);
  }

  private save(): void {
    const now = Date.now();
    const k = this.kept;
    for (const [key, at] of Object.entries(k.told)) if (now - at > KEEP_MS) delete k.told[key];
    for (const [id, e] of Object.entries(k.ended)) if (now - e.at > KEEP_MS) delete k.ended[id];
    for (const [emp, list] of Object.entries(k.waiting)) {
      for (const [id, w] of Object.entries(list)) if (now - w.since > WAIT_MS) delete list[id];
      if (!Object.keys(list).length) delete k.waiting[emp];
    }
    this.deps.store.kvSet(STORE, k);
  }

  // ───────────── what there is to tell ─────────────

  private people(): Array<{ id: string; name: string; owner: boolean }> {
    return this.deps.engine.comms.people().filter((p) => this.mine(p.id).length > 0);
  }

  private nameOf(employeeId: string | null): string {
    return (employeeId && this.deps.engine.core.employees.get(employeeId)?.name) || 'An employee';
  }

  private onTask(taskId: string | null | undefined): string {
    const key = taskId ? this.deps.engine.core.tasks.get(taskId)?.key : null;
    return key ? ` on ${key}` : '';
  }

  /** The same question the Inbox counts as waiting for them (`needsYou`) — one the office gave to nobody is the owners'. */
  private waitsFor(q: Question, who: { id: string; owner: boolean }): boolean {
    if (q.status !== 'open' || q.managerId || (q.ownerOnly && !who.owner)) return false;
    if (q.for?.length ? !notificationFor(q, who) : !who.owner) return false;
    return !q.employeeId || !!this.deps.mayWork(who.id, q.employeeId);
  }

  private question(q: Question): void {
    if (q.status !== 'open') return void this.withManager.delete(q.id);
    if (q.managerId) return void this.withManager.add(q.id);
    const passedOn = this.withManager.delete(q.id);
    const at = passedOn ? Date.now() : Date.parse(q.createdAt);
    for (const p of this.people()) {
      const holds = () => {
        const now = this.deps.engine.core.questions.get(q.id);
        const who = this.deps.engine.comms.people().find((x) => x.id === p.id);
        return !!now && !!who && this.waitsFor(now, who);
      };
      this.offer({ key: `question:${q.id}|${p.id}`, kind: 'question', personId: p.id, employeeId: q.employeeId, at, title: this.nameOf(q.employeeId), body: `${q.kind === 'permission' ? 'Asks for your permission' : 'Has a question for you'}${this.onTask(q.taskId)}`, open: `question:${q.id}`, holds });
    }
  }

  /** What a person allowed was not run after all (`OwnerLater.notRun`): told to them as the request itself was. */
  private notRun(n: Notification): void {
    const { questionId, employeeId } = n;
    if (n.kind !== 'permission' || !n.for?.length || !employeeId || !questionId || !this.deps.engine.core.questions.get(questionId)?.notRun || n.readAt || n.resolvedAt) return;
    for (const p of this.people()) {
      if (!notificationFor(n, p)) continue;
      const holds = () => {
        const now = this.deps.engine.core.notifications.get(n.id);
        return !!now && !now.readAt && !now.resolvedAt && !!this.deps.mayWork(p.id, employeeId);
      };
      this.offer({ key: `answer:notrun:${n.id}|${p.id}`, kind: 'question', personId: p.id, employeeId, at: Date.parse(n.createdAt), title: this.nameOf(employeeId), body: 'What you allowed was not run', open: `question:${questionId}`, holds });
    }
  }

  /** What an employee wrote to a person by itself (`message_person`). */
  private written(n: Notification): void {
    this.notRun(n);
    if (n.kind !== 'message' || !n.for?.length || !n.employeeId || n.readAt || n.resolvedAt) return;
    const employeeId = n.employeeId;
    for (const p of this.people()) {
      if (!notificationFor(n, p)) continue;
      const at = Date.parse(n.createdAt);
      this.wrote.set(`${employeeId}|${p.id}`, at);
      const holds = () => {
        const now = this.deps.engine.core.notifications.get(n.id);
        return !!now && !now.readAt && !now.resolvedAt && !!this.deps.mayWork(p.id, employeeId);
      };
      this.offer({ key: `note:${n.id}|${p.id}`, kind: 'answer', personId: p.id, employeeId, at, title: this.nameOf(employeeId), body: 'Wrote to you', open: `talk:${employeeId}`, holds });
    }
  }

  /** What a person wrote to an employee in the office: its answer is waited for. (On Telegram it is answered there.) */
  private message(m: Message): void {
    if (!m.personId || !m.toEmployeeId || this.deps.engine.comms.partyOfMessage(m) !== null) return;
    const list = this.kept.waiting[m.toEmployeeId];
    const had = list?.[m.id];
    const status = m.delivery?.status;
    if (!had) {
      const at = Date.parse(m.createdAt);
      const key = `asked:${m.id}`;
      if (this.kept.told[key] || Date.now() - at > 10 * 60_000 || !this.mine(m.personId).some((d) => d.kinds.answer)) return;
      this.kept.told[key] = Date.now();
      (this.kept.waiting[m.toEmployeeId] ??= {})[m.id] = { personId: m.personId, since: at, at: null };
      this.save();
    }
    // (As in telegram.ts: handed over as a turn's feedback it is "sent" and has reached the session; handed to the machine
    // for after a tool call, it has not until the hook says so; taken back, it waits again.)
    if (status === 'confirmed' || (status === 'sent' && m.delivery?.via !== 'tool_hook')) this.reached(m.toEmployeeId, [m.id], m.delivery?.ts ?? undefined);
    else if (status === 'queued') {
      const w = this.kept.waiting[m.toEmployeeId]?.[m.id];
      if (w?.at) {
        w.at = null;
        this.save();
      }
    } else if (status === 'failed') {
      delete this.kept.waiting[m.toEmployeeId]?.[m.id];
      this.save();
    }
  }

  private reached(employeeId: string, ids: unknown[], ts?: string): void {
    let changed = false;
    for (const id of ids) {
      const w = typeof id === 'string' ? this.kept.waiting[employeeId]?.[id] : undefined;
      if (!w || w.at !== null) continue;
      w.at = ts ? Date.parse(ts) : Date.now();
      changed = true;
    }
    if (changed) this.save();
  }

  /** A turn ended: the answer to what reached the session before it, when the turn was the office's own (not a chat's elsewhere). */
  private turnEnded(employeeId: string, last: string, ts: string | undefined, party: string | null): void {
    const end = ts ? Date.parse(ts) : Date.now();
    if (party !== null) return;
    const list = this.kept.waiting[employeeId] ?? {};
    const answered = new Map<string, number>();
    for (const [id, w] of Object.entries(list)) {
      if (w.at === null || end <= w.at) continue;
      answered.set(w.personId, Math.min(w.at, answered.get(w.personId) ?? Infinity));
      delete list[id];
    }
    if (!answered.size) return;
    this.save();
    if (!last.trim() || /^NO_REPLY\b/.test(last.trim())) return;
    for (const [personId, since] of answered) {
      // They wrote to this person in this very turn: that was the answer, and it was told.
      if ((this.wrote.get(`${employeeId}|${personId}`) ?? 0) >= since) continue;
      this.offer({ key: `answer:${employeeId}:${end}|${personId}`, kind: 'answer', personId, employeeId, at: end, title: this.nameOf(employeeId), body: 'Answered you', open: `talk:${employeeId}`, holds: () => !!this.deps.mayWork(personId, employeeId) });
    }
  }

  /** A task is done: told to who made it, who it is for, and who wrote on it — not to who has just approved it. */
  private task(t: Task): void {
    if (t.status !== 'DONE' || !t.completedAt || t.kind === 'review' || t.cancelled) return;
    const at = Date.parse(t.completedAt);
    if (Date.now() - at > 10 * 60_000) return;
    const comments = t.comments ?? [];
    const approved = comments.filter((c) => c.kind === 'approved').at(-1);
    for (const p of this.people()) {
      const theirs = (c: (typeof comments)[number]) => (p.id === 'owner' ? c.from.kind === 'owner' && !c.from.id : (c.from.kind === 'member' || c.from.kind === 'owner') && c.from.id === p.id);
      const follows = t.createdBy === (p.id === 'owner' ? 'owner' : `member:${p.name}`) || t.personId === p.id || comments.some(theirs);
      if (!follows || (approved && theirs(approved))) continue;
      this.offer({ key: `task:${t.id}:${t.completedAt}|${p.id}`, kind: 'task', personId: p.id, employeeId: t.assigneeId, at, title: `${t.key} is finished`, body: t.assigneeId ? `By ${this.nameOf(t.assigneeId)}` : 'It is done', open: `task:${t.id}`, holds: () => this.deps.engine.core.tasks.get(t.id)?.status === 'DONE' && this.deps.maySeeTask(p.id, t.id) });
    }
  }

  // ───────────── telling it ─────────────

  private offer(i: Item): void {
    if (this.kept.told[i.key] || this.held.has(i.key) || Date.now() - i.at > NEWS_MS) return;
    // (Nothing from before a device was turned on.)
    const to = this.mine(i.personId).filter((d) => d.kinds[i.kind] && Date.parse(d.addedAt) <= i.at && this.valid(d));
    if (!to.length || !i.holds()) return;
    if (i.employeeId && i.kind !== 'task' && this.whereOf(i.personId) === 'telegram' && !i.key.startsWith('answer:') && this.deps.onTelegram(i.personId, i.employeeId, i.kind === 'question' ? 'question' : 'message')) return;
    // In the office now: they see it there. Told if they leave while it still waits for them.
    if (this.deps.here(i.personId)) return void this.held.set(i.key, i);
    this.kept.told[i.key] = Date.now();
    this.save();
    for (const d of to) void this.send(d, i, true);
  }

  /** Whoever has left the office is told what came at the end and they have not seen. */
  sendHeld(): void {
    for (const i of [...this.held.values()]) {
      if (this.deps.here(i.personId)) {
        // (A window in front of them since it came: seen. A question goes on waiting.)
        if (i.kind !== 'question' && this.deps.lastHere(i.personId) > i.at) this.held.delete(i.key);
        continue;
      }
      this.held.delete(i.key);
      if (i.kind !== 'question' && this.deps.lastHere(i.personId) > i.at) continue;
      this.offer(i);
    }
  }

  private async send(d: Device, i: Pick<Item, 'key' | 'title' | 'body' | 'open'>, again = false): Promise<void> {
    const topic = crypto.createHash('sha256').update(i.key).digest('base64url').slice(0, 32);
    let status = 0;
    let outcome: 'sent' | 'gone' | 'failed' = 'failed';
    try {
      const target = JSON.parse(this.deps.engine.vault.unseal(d.sealed, SEAL)) as PushTarget;
      ({ outcome, status } = await sendPush(target, this.vapid(), JSON.stringify({ title: i.title, body: i.body, open: i.open, tag: topic }), { ttlSeconds: TTL_S, topic, via: this.deps.via }));
    } catch {
      /* not reached: said below */
    }
    if (this.closed) return;
    // (Turned off, or signed out, while it was on its way.)
    if (this.kept.devices[d.id] !== d) return;
    if (outcome === 'gone') {
      delete this.kept.devices[d.id];
      this.save();
      this.deps.log('info', `notifications: a device (${d.device}) took its permission back; it is off the list`);
      return;
    }
    if (outcome === 'failed' && again && (status === 0 || status === 429 || status >= 500)) {
      const t = setTimeout(() => {
        this.retries.delete(t);
        if (this.kept.devices[d.id] === d) void this.send(d, i);
      }, 15_000);
      t.unref?.();
      this.retries.add(t);
      return;
    }
    d.problem = outcome === 'sent' ? null : status ? `the push service answered ${status}` : 'the push service could not be reached';
    if (outcome === 'sent') d.sentAt = new Date().toISOString();
    else this.deps.log('warn', `notifications: one did not reach a device (${d.device}): ${d.problem}`);
    this.save();
  }
}
