import { Avatar, Button, Window, timeAgo } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { may, memberOfEmployee, whyNot } from '../../lib/access.ts';
import { whoseEmployee, whoseLabel } from '../../lib/mine.ts';
import { employeeState } from '../../lib/my-work.ts';
import { activityOf, currentTaskOf, machineOffline, openQuestionsOf, sessionOfEmployee, useOffice } from '../../lib/store.ts';
import { waitingForLines } from '../../lib/views.ts';
import { useEffect } from 'react';
import { InBackground, act } from '../core.tsx';
import { registerPanel } from './index.tsx';
import { State } from './kit.tsx';
import { PermissionSwitches } from './permissions.tsx';

/**
 * One person of the team, at the side (docs/UI-REDESIGN.md, flow E): how they are, what they are on, what waits for
 * you from them, where they work — and the three things one does with somebody: Message, Terminal, Locate. Opened
 * from a row of Team and by a click on them in the office; their whole record is a button away ("Profile").
 * Locate is the one way this window moves the camera, and only when pressed.
 */
function PersonPanel({ arg, onClose }: { arg: string | null; onClose: () => void }) {
  const s = useOffice();
  const e = arg ? s.employees[arg] : undefined;
  // The ring under them in the office follows this window: when it closes, they are no longer picked out.
  useEffect(
    () => () => {
      const st = useOffice.getState();
      if (arg && st.selectedEmployeeId === arg) st.selectEmployee(null);
    },
    [arg],
  );
  if (!e) {
    return (
      <Window kit title="Person" onClose={onClose} width={400}>
        <p className="k-text">This person is no longer in the office.</p>
      </Window>
    );
  }
  const session = sessionOfEmployee(s.sessions, e.id);
  const activity = activityOf(session);
  const questions = openQuestionsOf(s.questions, e.id);
  const offline = machineOffline(s.hosts, e);
  const state = employeeState(activity, questions.length > 0, offline);
  const task = currentTaskOf(s.tasks, e.id);
  const live = !!session && session.status === 'running';
  const host = e.hostId ? s.hosts[e.hostId] : undefined;
  const project = e.projectId ? s.projects[e.projectId] : undefined;
  const member = memberOfEmployee(s.hosts, e);
  const work = may(s.me, 'work', member);
  const read = may(s.me, 'read', member);
  const visitor = s.me?.role === 'visitor';
  const whose = whoseEmployee(s.hosts, s.me, e);
  const waiting = waitingForLines(s, e.id);
  const folder = task?.worktree ?? e.workingDir ?? project?.repoPath ?? null;
  return (
    <Window kit title={e.name} subtitle={[e.title, whose.kind === 'member' || whose.kind === 'mine' ? whoseLabel(whose) : null].filter(Boolean).join(' · ')} onClose={onClose} width={400}>
      <div className="k-stack ps" data-person={e.id}>
        <div className="ps-head">
          <Avatar appearance={e.appearance} size={48} offline={!live} />
          <div className="k-main">
            <span className="k-line">
              <State {...state} />
            </span>
            {live && session?.activityDetail && activity !== 'waiting_command' && <span className="k-sub mono truncate">{session.activityDetail}</span>}
            {live && <InBackground session={session} />}
            {!live && !offline && <span className="k-sub">Asleep: a message or a task wakes them.</span>}
            {offline && <span className="k-sub">{host?.name ?? 'Their machine'} is not connected. What they were doing is not known until it is back.</span>}
          </div>
        </div>

        <div className="row row-wrap ps-actions">
          {!visitor && (
            <Button variant="primary" onClick={() => s.openPanel('talk', e.id)} disabled={!work} title={work ? undefined : (whyNot(s.me, 'work', member) ?? undefined)} data-person-action="message">
              Message
            </Button>
          )}
          <Button onClick={() => (s.openPanel(null), s.enterWorkstation(e.id))} disabled={!session || !read} title={!session ? 'No session: nothing to show yet' : read ? undefined : (whyNot(s.me, 'read', member) ?? undefined)} data-person-action="terminal">
            Terminal
          </Button>
          <Button onClick={() => s.focusEmployee(e.id)} title="Turn the camera to them" data-person-action="locate">
            Locate
          </Button>
        </div>

        {questions.length > 0 && work && (
          <section className="ps-sec" aria-label="Waiting for you">
            <h3 className="tl-head">Waiting for you</h3>
            <div className="k-group">
              {questions.map((q) => (
                <button key={q.id} type="button" className="k-row k-row-click" onClick={() => s.openPanel('question', q.id)} data-person-question={q.id}>
                  <span className="k-main">
                    <span className="k-title">{q.kind === 'permission' ? 'Permission requested' : 'Question'}</span>
                    <span className="k-sub ibx-two">{q.text}</span>
                  </span>
                  <span className="k-aside">{timeAgo(q.createdAt)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="ps-sec" aria-label="Working on">
          <h3 className="tl-head">Working on</h3>
          {task ? (
            <button type="button" className="k-row k-row-click ps-task" onClick={() => s.openPanel('task', task.id)} disabled={visitor && !s.tasks[task.id]}>
              <span className="k-main">
                <span className="k-title">
                  <span className="k-key">{task.key}</span> {task.title}
                </span>
                {task.progress.note && <span className="k-sub truncate">{task.progress.note}</span>}
              </span>
            </button>
          ) : (
            <p className="k-text">No task right now.</p>
          )}
          {waiting.map((line) => (
            <p key={line} className="k-sub">
              {line}
            </p>
          ))}
        </section>

        <dl className="q-where ps-where">
          {project && (
            <>
              <dt>Project</dt>
              <dd>{project.name}</dd>
            </>
          )}
          {host && (
            <>
              <dt>Machine</dt>
              <dd>
                {host.name}
                {offline ? ' · Machine offline' : ''}
              </dd>
            </>
          )}
          {folder && !visitor && (
            <>
              <dt>Folder</dt>
              <dd className="mono">{folder}</dd>
            </>
          )}
        </dl>

        <PermissionSwitches employeeId={e.id} name={e.name} />

        {/* Small buttons, as before — as plain words nobody could tell they were to be clicked (the owner, 2026-12-16). */}
        <div className="row row-wrap ps-links">
          <Button small onClick={() => s.openPanel('employee', e.id)} data-person-action="profile">
            Profile
          </Button>
          {read && (s.docs[e.id]?.files.length ?? 0) > 0 && (
            <Button small onClick={() => s.openPanel('docs', e.id)}>
              Documents ({s.docs[e.id]!.files.length})
            </Button>
          )}
          {!live && !offline && e.hostId && work && (
            <Button small onClick={() => act(() => api('POST', `/employees/${e.id}/start`, {}), `${e.name}'s session is starting`)}>
              Start session
            </Button>
          )}
        </div>
      </div>
    </Window>
  );
}

registerPanel('person', PersonPanel);
