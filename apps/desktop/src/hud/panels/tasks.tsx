import { onAPhone } from '../../phone/on-a-phone.ts';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { allTasks, partsOf } from '../../lib/lookup.ts';
import { tasksViewFrom, type TasksView } from '../../lib/tasks-view.ts';
import { between } from '../../lib/tasks-bulk.ts';
import { useAccess } from '../../lib/access.ts';
import { reviewFound } from '../../lib/reviews.ts';
import type { Task, TaskPriority, TaskStatus } from '@orchestrator/contracts';
import { Avatar, Badge, Button, Empty, Progress, Window, timeAgo, type Tone } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { useOffice } from '../../lib/store.ts';
import { act, ask } from '../core.tsx';
import { registerPanel } from './index.tsx';
import { TicketNew } from './task-new.tsx';
import { STATUS_META, TASK_STATUSES, activeEmployees, needOf, plural } from './task-shared.tsx';
import { BulkBar, QuickApprove, Tick } from './tasks-bulk.tsx';
import { TicketView, type TicketTab } from './task-view.tsx';
import { EmployeeChanges } from './task-work.tsx';
import { scoped, taskIsMine } from '../../lib/mine.ts';
import { checking, checkWord } from '../../lib/verification.ts';
import { ScopeSwitch, useScope } from '../mine.tsx';
import './panels-work.css';
import { AssigneeLabel, AssigneePicker } from './assignee-picker.tsx';
import { Select } from '../select.tsx';
import { Glyph } from '../glyph.tsx';

// (Other panels take these from here, as they always did.)
export { Person, STATUS_META, TASK_STATUSES, TaskChip, activeEmployees, plural, stamp, useAction } from './task-shared.tsx';

type PanelProps = { arg: string | null; onClose: () => void };

// ─────────────────────────────── board ───────────────────────────────

const PRIORITIES: TaskPriority[] = ['urgent', 'high', 'normal', 'low'];
const PRIORITY_TONE: Record<TaskPriority, Tone> = { urgent: 'bad', high: 'warn', normal: 'neutral', low: 'muted' };

function boardOrder(a: Task, b: Task): number {
  if (a.status === 'DONE') return (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt);
  return PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || b.updatedAt.localeCompare(a.updatedAt);
}

/** A manual board move. The server decides what is legal; marking DONE by hand is spelled out first. */
async function moveTask(taskId: string, status: TaskStatus): Promise<void> {
  const task = useOffice.getState().tasks[taskId];
  if (!task || task.status === status) return;
  if (status === 'DONE' && !(await ask({ title: `Mark ${task.key} as done by hand?`, body: 'Nobody will have checked it. The record will say it was marked done by hand, not verified.', ok: 'Mark as done' }))) return;
  void act(() => api('PATCH', `/tasks/${taskId}`, { status }), `${task.key} moved to ${STATUS_META[status].label}`);
}

/** Work that waits for the verdict of the person at this window: approved right where it is seen. */
const forYou = (task: Task, group: string) => task.status === 'REVIEW' && task.kind !== 'review' && group === 'you';

/** What a card or a row says of its task that is not on the task itself; drawn again only when that changes. */
const useNeed = (task: Task) => useOffice(useShallow((s) => needOf(task, s.employees, s.tasks)));

/** Ticking a task: `may` is whether this person may work on it at all, `range` that Shift was held. */
interface Picking {
  picked: boolean;
  may: boolean;
  onPick: (id: string, on: boolean, range: boolean) => void;
}

const TaskCard = memo(function TaskCard({ task, onDrag, picked, may, onPick }: { task: Task; onDrag: (id: string | null) => void } & Picking) {
  const project = useOffice((s) => s.projects[task.projectId]);
  const employees = useOffice((s) => s.employees);
  const open = () => useOffice.getState().openPanel('task', task.id);
  const need = useNeed(task);
  const assignee = task.assigneeId ? employees[task.assigneeId] : undefined;
  const helpers = (task.helperIds ?? []).filter((id) => employees[id] && !employees[id]!.archived).length;
  const parentKey = useOffice((s) => (task.parentId ? s.tasks[task.parentId]?.key : undefined));
  const parts = useOffice((s) => partsOf(s.tasks, task.id).length);
  const partsDone = useOffice((s) => partsOf(s.tasks, task.id).filter((p) => p.status === 'DONE').length);
  const comments = task.comments?.length ?? task.commentCount ?? 0;
  return (
    <div
      className={`tcard ${picked ? 'tcard-picked' : ''} ${need.group === 'you' && task.status !== 'BACKLOG' ? 'tcard-you' : ''}`}
      style={{ borderLeftColor: project?.color }}
      role="button"
      tabIndex={0}
      draggable
      data-ticket-card={task.key}
      title={project ? `${project.name} · click to open, drag to another column to move` : undefined}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return; // (its box and its button have keys of their own)
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', task.id);
        e.dataTransfer.effectAllowed = 'move';
        onDrag(task.id);
      }}
      onDragEnd={() => onDrag(null)}
    >
      {/* The key never breaks, and the tags wrap under it rather than run out of the card. Priority is said only when it is not the ordinary one. */}
      <div className="tcard-head">
        <span className="tcard-id">
          {may && <Tick on={picked} label={`Select ${task.key}`} onChange={(on, range) => onPick(task.id, on, range)} />}
          <span className="mono muted tcard-key">{task.key}</span>
        </span>
        <span className="tcard-tags">
          {!task.released && (
            <Badge tone="warn" title="Proposed: waits for your release before it is scheduled">
              proposed
            </Badge>
          )}
          {parentKey && <Badge tone="muted">part of {parentKey}</Badge>}
          <Badge tone="muted">{task.kind}</Badge>
          {task.priority !== 'normal' && <Badge tone={PRIORITY_TONE[task.priority]}>{task.priority}</Badge>}
        </span>
      </div>
      <div className="tcard-title">{task.title}</div>
      {/* What it waits for, when it waits for the person at this window: said on the card, in the column it is in. */}
      {need.group === 'you' && task.status !== 'BACKLOG' && (
        <div className="tcard-need small" data-card-need>
          <b>{need.label}</b> · {need.line}
        </div>
      )}
      {may && forYou(task, need.group) && <QuickApprove task={task} />}
      {need.group === 'waiting' && <div className="small muted tcard-wait">{need.line}</div>}
      {task.cancelled && (
        <div className="small muted tcard-wait" title={task.cancelled.reason} data-card-cancelled>
          <b>Cancelled</b> by {task.cancelled.by}
        </div>
      )}
      {task.progress.percent != null && task.status !== 'BLOCKED' && <Progress value={task.progress.percent} tone={task.status === 'DONE' ? 'good' : 'info'} />}
      <div className="row spread small" style={{ marginTop: 4 }}>
        <span className="row" style={{ gap: 6, minWidth: 0 }}>
          {task.personId ? (
            <AssigneeLabel task={task} />
          ) : assignee ? (
            <>
              <Avatar appearance={assignee.appearance} size={18} />
              <span className="truncate">{assignee.name}</span>
              {helpers > 0 && <span className="muted">+{helpers}</span>}
            </>
          ) : (
            <span className="muted">unassigned{task.roleHint ? ` · ${task.roleHint}` : ''}</span>
          )}
        </span>
        <span className="row faint" style={{ gap: 8, flex: 'none' }}>
          {parts > 0 && (
            <span title={`${partsDone} of ${parts} parts done`}>
              ◫ {partsDone}/{parts}
            </span>
          )}
          {comments > 0 && <span title={plural(comments, 'comment')}>💬 {comments}</span>}
          {task.attempts > 0 && <span title="Times this task was sent back after a failed check or a review">↩ {task.attempts}</span>}
        </span>
      </div>
    </div>
  );
});

const VIEW_KEY = 'orch.tasksView';
function readView(): TasksView {
  try {
    const kept = localStorage.getItem(VIEW_KEY);
    // (A phone is as wide as one column of the board: the list first, until the person picks the board.)
    return kept ? tasksViewFrom(kept) : onAPhone() ? 'list' : tasksViewFrom(null);
  } catch {
    return 'board';
  }
}
function writeView(v: TasksView): void {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* not kept in a private window */
  }
}

/** The order of the list's groups: what waits for you first, what is finished last. */
const LIST_ORDER: TaskStatus[] = ['REVIEW', 'BLOCKED', 'IN_PROGRESS', 'READY', 'BACKLOG', 'DONE'];
/** Finished work only ever grows: the newest of it, and this many more at each press. */
const DONE_SHOWN = 30;
const DONE_MORE = 100;

function MoreDone({ shown, of, onMore }: { shown: number; of: number; onMore: () => void }) {
  if (shown >= of) return null;
  return (
    <button type="button" className="k-link tl-more" onClick={onMore} data-tasks-more>
      {of - shown <= DONE_MORE ? `Show all ${of}` : `Show ${DONE_MORE} more of ${of}`}
    </button>
  );
}

/** The tasks of each stage, in the order they are shown. */
function byStage(tasks: readonly Task[]): Record<TaskStatus, Task[]> {
  const out = Object.fromEntries(TASK_STATUSES.map((st) => [st, [] as Task[]])) as Record<TaskStatus, Task[]>;
  for (const t of tasks) out[t.status]?.push(t);
  for (const st of TASK_STATUSES) out[st].sort(boardOrder);
  return out;
}

/** What the search looks through, made once for a task as it stands. */
const searched = new WeakMap<Task, string>();
function wordsOf(t: Task): string {
  let words = searched.get(t);
  if (words === undefined) searched.set(t, (words = `${t.key} ${t.title} ${t.description} ${t.kind} ${t.branch ?? ''} ${t.personName ?? ''}`.toLowerCase()));
  return words;
}

/**
 * Tasks as a list (docs/UI-REDESIGN.md, flow D): one row each — the title, who, how it stands, its checks, and its
 * project when the list holds more than one. Grouped by stage; a click opens the task on top, Back returns here.
 */
const TaskList = memo(function TaskList({ tasks, showProject, onClear, done, setDone, picked, mayPick, onPick, onPickAll }: { tasks: Task[]; showProject: boolean; onClear: (() => void) | null; done: number; setDone: (n: number) => void; picked: ReadonlySet<string>; mayPick: (t: Task) => boolean; onPick: Picking['onPick']; onPickAll: (tasks: Task[], on: boolean) => void }) {
  const visitor = useOffice((s) => s.me?.role === 'visitor');
  const stages = useMemo(() => byStage(tasks), [tasks]);
  if (!tasks.length)
    return (
      <div className="tl-empty" data-tasks-empty>
        <Empty title="No matching tasks">
          {onClear ? (
            <button type="button" className="k-link" onClick={onClear}>
              Clear filters
            </button>
          ) : (
            'Nothing here yet.'
          )}
        </Empty>
      </div>
    );
  return (
    <div className="tl" data-task-list>
      {LIST_ORDER.map((st) => {
        const group = stages[st];
        if (!group.length) return null;
        const shown = st === 'DONE' ? group.slice(0, done) : group;
        return (
          <section key={st} className="tl-group" aria-label={STATUS_META[st].label}>
            <h3 className="tl-head">
              <PickAll tasks={shown} picked={picked} mayPick={mayPick} onPickAll={onPickAll} what={STATUS_META[st].label} />
              {STATUS_META[st].label} <span className="tl-n">{group.length}</span>
            </h3>
            <div className="k-group">
              {shown.map((t) => (
                <TaskRow key={t.id} task={t} showProject={showProject} picked={picked.has(t.id)} may={mayPick(t)} onPick={onPick} />
              ))}
            </div>
            <MoreDone shown={shown.length} of={group.length} onMore={() => setDone(done + DONE_MORE)} />
          </section>
        );
      })}
      {visitor && <p className="small faint">Visitors see the office's shared tasks.</p>}
    </div>
  );
});

/** All that is shown of a stage, ticked at once (what waits behind "Show more" is not: nobody has seen it). */
function PickAll({ tasks, picked, mayPick, onPickAll, what }: { tasks: Task[]; picked: ReadonlySet<string>; mayPick: (t: Task) => boolean; onPickAll: (tasks: Task[], on: boolean) => void; what: string }) {
  const may = tasks.filter(mayPick);
  if (!may.length) return null;
  const n = may.filter((t) => picked.has(t.id)).length;
  return <Tick on={n === may.length} some={n > 0} label={`Select all shown: ${what}`} onChange={(on) => onPickAll(may, on)} />;
}

const TaskRow = memo(function TaskRow({ task, showProject, picked, may, onPick }: { task: Task; showProject: boolean } & Picking) {
  const busy = useOffice((s) => checking(task, s.events));
  const project = useOffice((s) => s.projects[task.projectId]);
  const need = useNeed(task);
  const assignee = useOffice((s) => (task.assigneeId ? s.employees[task.assigneeId] : undefined));
  const who = task.personId ? (task.personName ?? 'a person') : (assignee?.name ?? null);
  const check = checkWord(task, busy, assignee?.name ?? 'the employee');
  return (
    <div className={`tl-row ${picked ? 'tl-picked' : ''}`} data-task-row={task.key}>
      {may && <Tick on={picked} label={`Select ${task.key}`} onChange={(on, range) => onPick(task.id, on, range)} />}
      <button type="button" className="k-row tl-open" onClick={() => useOffice.getState().openPanel('task', task.id)}>
      <span className="k-main">
        <span className="k-title tl-title">
          <span className="k-key">{task.key}</span> {task.title}
        </span>
        <span className="k-sub">{[who ?? 'Unassigned', showProject ? project?.name : null, need.group === 'you' || need.group === 'waiting' ? need.line : null].filter(Boolean).join(' · ')}</span>
      </span>
      {check && (
        <span className={`tl-check tl-${check.tone}`} title={check.source} data-task-check={check.word}>
          {check.word}
        </span>
      )}
      {/* The group already says the stage: a row says its state only when it is something more ("Asks you"). */}
      {need.label !== STATUS_META[task.status].label && <span className={`tl-state ${need.group === 'you' ? 'tl-you' : ''}`}>{need.label}</span>}
      </button>
      {may && forYou(task, need.group) && <QuickApprove task={task} />}
    </div>
  );
});

/** What is ticked stays so while a task is opened to be read and closed again; closing Tasks forgets it. */
let keptPicks: ReadonlySet<string> = new Set();

function TasksPanel({ onClose }: PanelProps) {
  const s = useOffice();
  const [assignee, setAssignee] = useState('');
  const [search, setSearch] = useState('');
  const [showReviews, setShowReviews] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false); // (on a phone: the rest of the filters wait behind one button)
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const [status, setStatus] = useState<TaskStatus | ''>('');
  const [done, setDone] = useState(DONE_SHOWN);
  // List or Board: List the first time; the choice made is kept on this computer.
  const [view, setViewState] = useState<TasksView>(readView);
  const setView = (v: TasksView) => (setViewState(v), writeView(v));

  const projects = Object.values(s.projects).sort((a, b) => a.name.localeCompare(b.name));
  const projectId = s.filter.projectId && s.projects[s.filter.projectId] ? s.filter.projectId : null;
  // One's own tasks alone (on my machines, with my employees, or made by me), or the whole office's.
  const { scope, own } = useScope();
  const visitor = s.me?.role === 'visitor';
  const { tasks, projects: byProject, employees, hosts, me } = s;
  const inProject = useMemo(() => scoped(allTasks(tasks), scope, own, (t) => taskIsMine(hosts, me, t, byProject, employees)).filter((t) => !projectId || t.projectId === projectId), [tasks, scope, own, hosts, me, byProject, employees, projectId]);
  const proposed = useMemo(() => inProject.filter((t) => !t.released && t.status === 'BACKLOG'), [inProject]);
  const reviewCount = useMemo(() => inProject.filter((t) => t.kind === 'review').length, [inProject]);
  // (What is finished waits for nobody.)
  const mine = useMemo(() => new Set(inProject.filter((t) => t.status !== 'DONE' && t.kind !== 'review' && needOf(t, employees, tasks).group === 'you').map((t) => t.id)), [inProject, employees, tasks]);
  // The letters stand in the box at once; the list follows them when the window has a moment.
  const needle = useDeferredValue(search.trim().toLowerCase());
  const shown = useMemo(() => inProject.filter(
    (t) =>
      (showReviews || t.kind !== 'review' || reviewFound(t, needle)) &&
      (!onlyMine || mine.has(t.id)) &&
      (!assignee ||
        (assignee === 'none'
          ? !t.assigneeId && !t.personId
          : assignee.startsWith('p:')
            ? t.personId === assignee.slice(2)
            : t.assigneeId === assignee.slice(2) || (t.helperIds ?? []).includes(assignee.slice(2)))) &&
      (!status || t.status === status) &&
      (!needle || wordsOf(t).includes(needle) || !!employees[t.assigneeId ?? '']?.name.toLowerCase().includes(needle)),
  ), [inProject, needle, showReviews, onlyMine, mine, assignee, status, employees]);
  const stages = useMemo(() => (view === 'board' ? byStage(shown) : null), [view, shown]);
  // ── many at once (docs/TASKS.md) ── Only what is shown counts: a task a filter hides is never acted on unseen.
  const { work } = useAccess();
  const mayPick = useCallback((t: Task) => !visitor && work(byProject[t.projectId]?.hostId), [visitor, me, hosts, byProject]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ticked, setTicked] = useState(keptPicks);
  useEffect(() => void (keptPicks = ticked), [ticked]);
  const picked = useMemo(() => shown.filter((t) => ticked.has(t.id) && mayPick(t)), [shown, ticked, mayPick]);
  const pickedIds = useMemo(() => new Set(picked.map((t) => t.id)), [picked]);
  const lastPick = useRef<string | null>(null);
  const order = useRef<Task[]>([]);
  order.current = useMemo(() => {
    const by = stages ?? byStage(shown);
    return (view === 'board' ? TASK_STATUSES : LIST_ORDER).flatMap((st) => (st === 'DONE' ? by[st].slice(0, done) : by[st])).filter(mayPick);
  }, [stages, shown, view, done, mayPick]);
  const mark = useCallback((ids: string[], on: boolean) => setTicked((was) => {
    const next = new Set(was);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    return next;
  }), []);
  const onPick = useCallback((id: string, on: boolean, range: boolean) => {
    mark(range ? between(order.current.map((t) => t.id), lastPick.current, id) : [id], on);
    lastPick.current = id;
  }, [mark]);
  const onPickAll = useCallback((list: Task[], on: boolean) => mark(list.map((t) => t.id), on), [mark]);
  const close = () => {
    keptPicks = new Set();
    setTicked(keptPicks);
    onClose();
  };
  const filtered = !!(projectId || assignee || status || search.trim() || onlyMine);
  const hidden = [assignee, status, onlyMine, showReviews].filter(Boolean).length;
  const clearFilters = () => {
    s.setFilter({ projectId: null });
    setAssignee('');
    setStatus('');
    setSearch('');
    setOnlyMine(false);
  };

  return (
    <Window kit title="Tasks" onClose={close} width="96vw" flush>
      <div className="pw-frame">
        <div className={`pw-toolbar tl-bar ${moreFilters ? 'tl-bar-all' : ''}`}>
          <div className="tk-seg tl-view" role="radiogroup" aria-label="Show tasks as">
            {(['list', 'board'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)} data-tasks-view={v}>
                {v === 'list' ? 'List' : 'Board'}
              </button>
            ))}
          </div>
          <ScopeSwitch what="tasks" />
          <input type="search" aria-label="Search tasks" placeholder="Search tasks…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 180 }} />
          <Select className="tl-project" aria-label="Project" value={projectId ?? ''} onChange={(e) => s.setFilter({ projectId: e.target.value || null })}>
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.status !== 'active' ? ` (${p.status})` : ''}
              </option>
            ))}
          </Select>
          <button type="button" className={`tk-toggle tl-filters ${moreFilters ? 'tk-toggle-on' : ''}`} aria-expanded={moreFilters} onClick={() => setMoreFilters(!moreFilters)} data-tasks-filters>
            Filters{hidden > 0 && <span className="tk-toggle-n">{hidden}</span>}
          </button>
          <div className="tl-who" style={{ width: 190 }}>
            <AssigneePicker value={assignee} onChange={setAssignee} employees={activeEmployees(s.employees)} none="Everyone" filter label="Person" />
          </div>
          <Select className="tl-status" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as TaskStatus | '')} data-tasks-status>
            <option value="">Any status</option>
            {TASK_STATUSES.map((st) => (
              <option key={st} value={st}>
                {STATUS_META[st].label}
              </option>
            ))}
          </Select>
          {/* Two ways to narrow it, as switches that say how many each one shows. */}
          <button type="button" className={`tk-toggle ${onlyMine ? 'tk-toggle-on' : ''} ${mine.size ? 'tk-needs-me' : ''}`} aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)} title="Only the tasks that wait for you: to review, to answer, to unblock, to release" data-tasks-toggle="mine">
            <Glyph name="bell" size={14} /> Needs me <span className="tk-toggle-n">{mine.size}</span>
          </button>
          <button type="button" className={`tk-toggle ${showReviews ? 'tk-toggle-on' : ''}`} aria-pressed={showReviews} onClick={() => setShowReviews(!showReviews)} title="Review tasks are created by Orchestrator for a task under review" data-tasks-toggle="reviews">
            <Glyph name="eye" size={14} /> Review tasks <span className="tk-toggle-n">{reviewCount}</span>
          </button>
          {filtered && (
            <button type="button" className="k-link" onClick={clearFilters} data-tasks-clear>
              Clear filters
            </button>
          )}
          <div className="grow" />
          {proposed.length > 0 && !visitor && (
            <Button
              title="Released tasks are scheduled as soon as their dependencies are done"
              onClick={() => act(() => api('POST', '/tasks/release', { ids: proposed.map((t) => t.id) }), `${plural(proposed.length, 'task')} released for scheduling`)}
            >
              <Glyph name="rocket" size={14} /> Release {plural(proposed.length, 'proposed task')}
            </Button>
          )}
          {/* (New task is the bar's main button, over every view: not repeated here.) */}
        </div>
        {projects.length === 0 ? (
          <Empty title="No projects yet">
            Tasks belong to a project.{' '}
            <button type="button" className="pw-chip" onClick={() => s.openPanel('projects')}>
              Create a project
            </button>
          </Empty>
        ) : view === 'list' ? (
          <TaskList tasks={shown} showProject={!projectId} onClear={filtered ? clearFilters : null} done={done} setDone={setDone} picked={pickedIds} mayPick={mayPick} onPick={onPick} onPickAll={onPickAll} />
        ) : (
          <div className="board">
            {TASK_STATUSES.filter((col) => !status || col === status).map((status) => {
              const tasks = stages![status];
              const cards = status === 'DONE' ? tasks.slice(0, done) : tasks;
              const meta = STATUS_META[status];
              return (
                <div
                  key={status}
                  className={`board-col ${over === status ? 'board-col-drop' : ''}`}
                  onDragOver={(e) => {
                    if (!dragging) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (over !== status) setOver(status);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData('text/plain') || dragging;
                    setOver(null);
                    setDragging(null);
                    if (id) moveTask(id, status);
                  }}
                >
                  <div className="board-col-head" style={{ borderBottomColor: meta.color }}>
                    <span className="board-col-name">
                      <PickAll tasks={cards} picked={pickedIds} mayPick={mayPick} onPickAll={onPickAll} what={meta.label} />
                      <span style={{ color: meta.color }}>{meta.label.toUpperCase()}</span>
                    </span>
                    <span className="muted">{tasks.length}</span>
                  </div>
                  <div className="board-col-body">
                    {cards.map((t) => (
                      <TaskCard key={t.id} task={t} onDrag={setDragging} picked={pickedIds.has(t.id)} may={mayPick(t)} onPick={onPick} />
                    ))}
                    <MoreDone shown={cards.length} of={tasks.length} onMore={() => setDone(done + DONE_MORE)} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <BulkBar picked={picked} onDone={(ids) => mark(ids, false)} onClear={() => setTicked(new Set())} />
      </div>
    </Window>
  );
}

// ───────────────────────────── one task ─────────────────────────────

/**
 * The whole of a finished task: the window was sent only the short of it when it came in (`light`). Read when its ticket
 * is opened — and again after a reconnect, which brings the short one back.
 */
function useWholeTask(task: Task | undefined): { missing: boolean; failed: string | null; again: () => void } {
  const [failed, setFailed] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const id = task?.light ? task.id : null;
  useEffect(() => {
    setFailed(null);
    if (!id) return;
    let gone = false;
    api<Task>('GET', `/tasks/${id}`).then(
      // (A change that came meanwhile is newer than what was asked for: it is whole already, and stays.)
      (whole) => useOffice.setState((s) => (s.tasks[id]?.light ? { tasks: { ...s.tasks, [id]: whole } } : {})),
      (e: Error) => !gone && setFailed(e.message),
    );
    return () => {
      gone = true;
    };
  }, [id, turn]);
  return { missing: !!id, failed, again: () => setTurn((n) => n + 1) };
}

function Ticket({ id, initialTab, onClose }: { id: string; initialTab: TicketTab; onClose: () => void }) {
  const task = useOffice((s) => s.tasks[id]);
  const project = useOffice((s) => (task ? s.projects[task.projectId] : undefined));
  const [tab, setTab] = useState<TicketTab>(initialTab);
  const whole = useWholeTask(task);
  if (!task) {
    return (
      <Window kit title="Task" onClose={onClose} width={520}>
        <Empty title="This task is not on the board">It may have been deleted.</Empty>
      </Window>
    );
  }
  return (
    <Window
      kit
      title={
        <>
          <span className="mono muted">{task.key}</span> {task.title}
        </>
      }
      subtitle={`${project?.name ?? 'Unknown project'} · updated ${timeAgo(task.updatedAt)}`}
      onClose={onClose}
      width={1180}
      flush
      actions={
        <Button small variant="ghost" onClick={() => useOffice.getState().openPanel('tasks')}>
          All tasks
        </Button>
      }
    >
      <div className="pw-frame tk-frame">
        {!whole.missing ? (
          <TicketView task={task} tab={tab} onTab={setTab} />
        ) : whole.failed ? (
          <div style={{ gridColumn: '1 / -1' }}>
            <Empty title="This task could not be opened">{whole.failed}</Empty>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <Button onClick={whole.again}>Try again</Button>
            </div>
          </div>
        ) : (
          <div className="muted" style={{ gridColumn: '1 / -1', padding: 24 }} role="status">
            Opening {task.key}…
          </div>
        )}
      </div>
    </Window>
  );
}

function NewTicket({ employeeId, onClose }: { employeeId: string | null; onClose: () => void }) {
  const preset = useOffice((s) => (employeeId ? s.employees[employeeId] : undefined));
  return (
    <Window kit title="New task" subtitle={preset ? `For ${preset.name} · ${preset.title}` : undefined} onClose={onClose} width={420} flush>
      <div className="pw-frame tk-frame tk-frame-new">
        <TicketNew employeeId={employeeId} onCreated={(t) => useOffice.getState().openPanel('task', t.id, 'replace')} onCancel={onClose} />
      </div>
    </Window>
  );
}

/** arg: `<taskId>` · `<taskId>:diff` · `new` · `new:<employeeId>` · `diff:<employeeId>` */
function TaskPanel({ arg, onClose }: PanelProps) {
  if (!arg) return null;
  const [head, rest] = arg.split(':') as [string, string | undefined];
  if (head === 'new') return <NewTicket key={arg} employeeId={rest ?? null} onClose={onClose} />;
  if (head === 'diff' && rest) return <EmployeeChanges key={arg} employeeId={rest} onClose={onClose} />;
  return <Ticket key={arg} id={head} initialTab={rest === 'diff' ? 'changes' : 'talk'} onClose={onClose} />;
}

registerPanel('tasks', TasksPanel);
registerPanel('task', TaskPanel);
