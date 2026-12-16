import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ReviewBy, Task, TaskKind, TaskPriority } from '@orchestrator/contracts';
import { ROLE_CATALOGUE, reviewUsualOf } from '@orchestrator/contracts';
import { Avatar, Button, Empty, Field } from '@orchestrator/ui';
import { PickMany } from './kit.tsx';
import { ApiError, api } from '../../lib/api.ts';
import { LAST_PROJECT_KEY, destinationLine, madeSince, startProject } from '../../lib/task-form.ts';
import { useOffice } from '../../lib/store.ts';
import { PendingFiles, uploadFile } from './task-files.tsx';
import { REVIEW_CHOICES, STATUS_META, activeEmployees, useAction } from './task-shared.tsx';
import { AssigneePicker, patchOf, useAssignablePeople } from './assignee-picker.tsx';
import { Select } from '../select.tsx';

/** Review tasks are created by Orchestrator for a specific task under review, never by hand. */
const CREATABLE_KINDS: TaskKind[] = ['feature', 'bug', 'test', 'research', 'planning', 'security', 'docs', 'ops', 'refactor', 'chore'];
const PRIORITIES: TaskPriority[] = ['urgent', 'high', 'normal', 'low'];
/** Who reviews it, in the words of the line above Create task. */
const REVIEW_WORD: Record<ReviewBy, string> = { both: 'a colleague and you', boss: 'you', peer: 'a colleague', none: 'none' };

function readLast(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}
function writeLast(id: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, id);
  } catch {
    /* a private window: the choice is simply not remembered */
  }
}

/**
 * A new task (docs/UI-REDESIGN.md, flow B): one focused line — what should be done —, then where it goes (Project,
 * Assign to) and what goes with it (Attach). Everything else is folded under More options, and what was changed in
 * there is said on the fold. The line above Create task says where it goes before it is sent; a second press while
 * the first is on its way does nothing; when the office's answer never came (the connection dropped), the office's
 * own record is looked at before anything else is said.
 */
export function TicketNew({ employeeId, onCreated, onCancel }: { employeeId: string | null; onCreated: (task: Task) => void; onCancel: () => void }) {
  const s = useOffice();
  const [busy, run] = useAction();
  const projects = Object.values(s.projects)
    .filter((p) => p.status !== 'archived')
    .sort((a, b) => a.name.localeCompare(b.name));
  const preset = employeeId ? s.employees[employeeId] : undefined;
  const [projectId, setProjectId] = useState(() => startProject(projects, preset?.projectId ?? s.filter.projectId, readLast()));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [acceptance, setAcceptance] = useState('');
  const [kind, setKind] = useState<TaskKind>('feature');
  const [priority, setPriority] = useState<TaskPriority>('normal');
  // Whom it is for: an employee ('e:<id>') or a person of the office ('p:<id>'), chosen in one searchable field.
  const [who, setWho] = useState(preset?.id ? `e:${preset.id}` : '');
  const { assigneeId: chosenEmployee, personId } = patchOf(who);
  const assigneeId = chosenEmployee ?? '';
  const [helperIds, setHelperIds] = useState<string[]>([]);
  const [roleHint, setRoleHint] = useState('');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  // What a task of this project starts with: the project's own way of reviewing, else the office's.
  const usual = reviewUsualOf(s.settings, s.projects[projectId]);
  const [reviewBy, setReviewBy] = useState<ReviewBy>(usual);
  // Until somebody chooses for this task, it follows the project that is picked.
  const [reviewChosen, setReviewChosen] = useState(false);
  useEffect(() => {
    if (!reviewChosen) setReviewBy(usual);
  }, [usual, reviewChosen]);
  const [released, setReleased] = useState(true);
  const [more, setMore] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  // One press makes one task: the guard is set before the first await, so a double click cannot pass it.
  const inFlight = useRef(false);
  /** The create call got no answer: what the office's record says about it, once it is looked at. */
  const [unsure, setUnsure] = useState<null | { since: number; title: string; projectId: string; found: Task | null; looked: boolean }>(null);
  /** The task made, while its files are still on their way to it (it is held until they are all there). */
  const [sending, setSending] = useState<null | { task: Task; parts: Array<{ file: File; progress: number; error: string | null; done: boolean }> }>(null);

  const everyone = activeEmployees(s.employees);
  const people = useAssignablePeople();
  const candidates = Object.values(s.tasks)
    .filter((t) => t.projectId === projectId && t.kind !== 'review')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  /** What differs from the usual inside the folded part, so nothing set there goes unseen. */
  const changed = [reviewBy !== usual ? `reviewed by ${REVIEW_WORD[reviewBy]}` : '', helperIds.length ? `${helperIds.length} helping` : '', acceptance.trim() ? 'acceptance criteria' : '', kind !== 'feature' ? kind : '', priority !== 'normal' ? `${priority} priority` : '', dependsOn.length ? `depends on ${dependsOn.length}` : '', released ? '' : 'kept as proposed'].filter(Boolean);
  const whoName = assigneeId ? (s.employees[assigneeId]?.name ?? null) : personId ? (people.find((x) => x.id === personId)?.name ?? 'a person of the office') : null;
  const where = destinationLine({ project: s.projects[projectId]?.name ?? null, who: whoName, review: REVIEW_WORD[reviewBy], held: !released, files: files.length });

  // The office's record decides whether a task whose answer was lost was made: looked at as soon as it is connected.
  useEffect(() => {
    if (!unsure || unsure.looked || s.conn !== 'online') return;
    const t = window.setTimeout(() => {
      const found = madeSince(Object.values(useOffice.getState().tasks), unsure, unsure.since) as Task | null;
      setUnsure({ ...unsure, found, looked: true });
    }, 1500);
    return () => window.clearTimeout(t);
  }, [unsure, s.conn]);

  /** Files go to the task one by one; a failed one can be tried again; the task is released when all are there. */
  const sendFiles = async (task: Task, parts: Array<{ file: File; progress: number; error: string | null; done: boolean }>) => {
    const list = parts.map((p) => ({ ...p }));
    const show = () => setSending({ task, parts: list.map((p) => ({ ...p })) });
    show();
    for (const p of list) {
      if (p.done) continue;
      p.error = null;
      show();
      try {
        await uploadFile(task.id, p.file, (d) => ((p.progress = d), show()));
        p.done = true;
        p.progress = 1;
      } catch (err) {
        p.error = (err as Error).message;
      }
      show();
    }
    if (list.every((p) => p.done)) {
      if (released) await run(() => api('POST', '/tasks/release', { ids: [task.id] }));
      s.toast(`${task.key} created`, 'success');
      onCreated(task);
    }
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!projectId || !title.trim() || busy || inFlight.current || sending) return;
    inFlight.current = true;
    const since = Date.now();
    writeLast(projectId);
    try {
      const created = await api<Task>('POST', '/tasks', {
        projectId,
        title,
        description,
        acceptance,
        kind,
        priority,
        assigneeId: assigneeId || null,
        ...(personId ? { personId } : {}),
        helperIds: assigneeId ? helperIds.filter((id) => id !== assigneeId) : [],
        roleHint: assigneeId || personId ? null : roleHint || null,
        dependsOn,
        reviewBy,
        // With files, the task is held until they are in the office: the employee gets them with it, not after.
        released: released && files.length === 0,
      });
      if (files.length) return void (await sendFiles(created, files.map((file) => ({ file, progress: 0, error: null, done: false }))));
      s.toast(`${created.key} created`, 'success');
      onCreated(created);
    } catch (err) {
      // The office answered no: said, and the form stays as it was. No answer at all: it may have been made.
      if (err instanceof ApiError) s.toast(err.message, 'error');
      else setUnsure({ since, title, projectId, found: null, looked: false });
    } finally {
      inFlight.current = false;
    }
  };

  if (projects.length === 0) {
    return (
      <div className="tk-pane tk-pane-pad">
        <Empty title="No projects yet">
          A task belongs to a project.{' '}
          <button type="button" className="pw-chip" onClick={() => s.openPanel('projects')}>
            Create a project
          </button>
        </Empty>
      </div>
    );
  }
  if (sending) {
    const failed = sending.parts.some((p) => p.error);
    return (
      <div className="tk-pane tk-new" data-ticket-sending>
        <div className="tk-new-scroll k-stack">
          <p className="k-text">
            {sending.task.key} is made and held until its files are there{released ? '; then it is handed over' : ''}.
          </p>
          <div className="k-group">
            {sending.parts.map((p, i) => (
              <div key={i} className="k-row k-row-sm" data-upload={p.done ? 'done' : p.error ? 'failed' : 'sending'}>
                <span className="k-main">
                  <span className="k-title-sm truncate">{p.file.name}</span>
                  <span className="k-sub">{p.done ? 'Sent' : p.error ? `Upload failed · ${p.error}` : `${Math.round(p.progress * 100)}%`}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="tk-new-foot">
          {failed && (
            <Button variant="primary" onClick={() => void sendFiles(sending.task, sending.parts)}>
              Retry
            </Button>
          )}
          <Button variant="ghost" onClick={() => onCreated(sending.task)}>
            Open {sending.task.key}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form className="tk-pane tk-new tn" onSubmit={submit} data-ticket-new>
      <div className="tk-new-scroll">
        <label className="field tn-what">
          <span className="field-label">What should be done?</span>
          <input className="tk-title-input" data-task-title value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Fix duplicate invoices" autoFocus required />
        </label>
        <Field label="Description" wide>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Context, constraints, where to look. It goes to them as written." style={{ minHeight: 96 }} />
        </Field>
        <Field label="Project">
          <Select
            value={projectId}
            required
            onChange={(e) => {
              setProjectId(e.target.value);
              setDependsOn([]);
            }}
          >
            <option value="" disabled>
              Choose a project…
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.status === 'paused' ? ' (paused)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Assign to" hint={personId ? 'A person of the office: they are told in their Inbox, and move it on themselves.' : undefined}>
          <AssigneePicker
            value={who}
            employees={everyone}
            label="Assign to"
            none="Whoever fits and is free"
            onChange={(v) => {
              setWho(v);
              const { assigneeId: emp } = patchOf(v);
              setHelperIds((list) => list.filter((id) => id !== emp));
              // Choosing an employee with no project chosen yet means "their project".
              const theirs = emp ? s.employees[emp]?.projectId : undefined;
              if (!projectId && theirs && projects.some((p) => p.id === theirs)) setProjectId(theirs);
            }}
          />
        </Field>
        <PendingFiles files={files} onChange={setFiles} />
        {/* What most tasks leave as it is stays folded away; the line says what it holds. */}
        <details className="pc-more k-more" open={more} onToggle={(ev) => setMore((ev.currentTarget as HTMLDetailsElement).open)}>
          <summary>
            More options
            {!more && changed.length > 0 && <span className="small faint"> — {changed.join(' · ')}</span>}
          </summary>
          <div className="pw-form tn-more">
            <div className="field field-wide">
              <span className="field-label">When it is finished, it is reviewed by</span>
              <div className="tk-seg" role="radiogroup" aria-label="Review">
                {REVIEW_CHOICES.map((c) => (
                  <button key={c.id} type="button" role="radio" aria-checked={reviewBy === c.id} className={reviewBy === c.id ? 'on' : ''} onClick={() => (setReviewChosen(true), setReviewBy(c.id))} data-review={c.id}>
                    {c.label}
                  </button>
                ))}
              </div>
              <span className="field-hint">
                {REVIEW_CHOICES.find((c) => c.id === reviewBy)!.hint}
                {reviewBy !== usual && ` Not ${s.projects[projectId]?.policy.review ? "this project's" : "the office's"} usual (${REVIEW_CHOICES.find((c) => c.id === usual)!.label.toLowerCase()}).`}
              </span>
            </div>
            {assigneeId && (
              <div className="field field-wide">
                <span className="field-label">Working on it with {s.employees[assigneeId]?.name ?? 'them'}</span>
                <div className="tk-people-pick" role="group" aria-label="Also on this task">
                  {everyone
                    .filter((e) => e.id !== assigneeId)
                    .map((e) => {
                      const on = helperIds.includes(e.id);
                      return (
                        <button key={e.id} type="button" className={`tk-person-chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setHelperIds(on ? helperIds.filter((id) => id !== e.id) : [...helperIds, e.id])} title={e.title}>
                          <Avatar appearance={e.appearance} size={18} />
                          {e.name}
                        </button>
                      );
                    })}
                </div>
                <span className="field-hint">{helperIds.length ? `${s.employees[assigneeId]?.name ?? 'The assignee'} leads it and divides the work between them.` : 'Nobody: one employee does it. Pick colleagues for a task that is too much for one.'}</span>
              </div>
            )}
            <Field label="Acceptance criteria" wide>
              <textarea value={acceptance} onChange={(e) => setAcceptance(e.target.value)} placeholder="How to tell it is done." style={{ minHeight: 56 }} />
            </Field>
            <Field label="Kind">
              <Select value={kind} onChange={(e) => setKind(e.target.value as TaskKind)}>
                {CREATABLE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </Field>
            {!assigneeId && !personId && (
              <Field label="Role hint" wide>
                <Select value={roleHint} onChange={(e) => setRoleHint(e.target.value)}>
                  <option value="">Any role that handles this kind of work</option>
                  {ROLE_CATALOGUE.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.title}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="field field-wide">
              <span className="field-label">Depends on</span>
              {candidates.length === 0 ? (
                <span className="field-hint">{projectId ? 'This project has no other tasks yet.' : 'Choose a project to pick what it depends on.'}</span>
              ) : (
                <PickMany
                  name="depends-on"
                  add="Add a task"
                  none="Nothing: it can start at once"
                  options={candidates.map((t) => ({ id: t.id, label: t.title, hint: STATUS_META[t.status].label, also: t.key, lead: <span className="k-lead-key">{t.key}</span> }))}
                  value={dependsOn}
                  onChange={setDependsOn}
                />
              )}
              <span className="field-hint">It starts only when all of these are done.</span>
            </div>
            <label className="check field-wide">
              <input type="checkbox" checked={released} onChange={(e) => setReleased(e.target.checked)} />
              <span>
                Start as soon as somebody is free
                <br />
                <span className="field-hint">{released ? 'Handed over when its assignee is free and what it depends on is done.' : 'Kept as proposed until you release it.'}</span>
              </span>
            </label>
          </div>
        </details>
      </div>
      <div className="tk-new-foot tn-foot">
        {unsure ? (
          <div className="tn-unsure" role="status" data-task-unsure={unsure.looked ? (unsure.found ? 'made' : 'not-made') : 'looking'}>
            {!unsure.looked ? (
              <span>The connection dropped before the office answered. {s.conn === 'online' ? 'Looking whether it was created…' : 'Waiting for the office to look whether it was created…'}</span>
            ) : unsure.found ? (
              <>
                <span>It was created: {unsure.found.key}.</span>
                <Button small onClick={() => onCreated(unsure.found!)}>
                  Open {unsure.found.key}
                </Button>
              </>
            ) : (
              <>
                <span>It was not created. Nothing was lost from the form.</span>
                <Button small variant="primary" onClick={() => setUnsure(null)}>
                  Try again
                </Button>
              </>
            )}
          </div>
        ) : (
          <>
            <span className="tn-where" data-task-where>
              {where}
            </span>
            <div className="row" style={{ gap: 8 }}>
              <Button variant="primary" type="submit" disabled={busy || !projectId || !title.trim()}>
                Create task
              </Button>
              <Button variant="ghost" type="button" onClick={onCancel}>
                Cancel
              </Button>
            </div>
          </>
        )}
      </div>
    </form>
  );
}
