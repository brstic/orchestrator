import { useEffect, useRef, useState } from 'react';
import type { Task } from '@orchestrator/contracts';
import { Button } from '@orchestrator/ui';
import { ApiError, api } from '../../lib/api.ts';
import { useOffice } from '../../lib/store.ts';
import { atOnce, eachOf, fits, requestOf, type BulkAct, type Refused } from '../../lib/tasks-bulk.ts';
import { ask } from '../core.tsx';
import { Glyph } from '../glyph.tsx';
import { Select } from '../select.tsx';
import { AssigneePicker, patchOf } from './assignee-picker.tsx';
import { activeEmployees, plural } from './task-shared.tsx';

/** A box to tick a task, or all of a group. Shift takes everything from the last one ticked to this one. */
export function Tick({ on, some = false, label, onChange }: { on: boolean; some?: boolean; label: string; onChange: (on: boolean, range: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const shift = useRef(false);
  useEffect(() => {
    if (box.current) box.current.indeterminate = some && !on;
  }, [some, on]);
  return (
    // (Inside a card that opens on a click: ticking it does not open it.)
    <label className="tl-pick" onClick={(e) => (e.stopPropagation(), (shift.current = e.shiftKey || (e.target === box.current && shift.current)))} onMouseDown={(e) => e.shiftKey && e.preventDefault()}>
      <input ref={box} type="checkbox" checked={on} aria-label={label} onChange={(e) => (onChange(e.target.checked, shift.current), (shift.current = false))} />
    </label>
  );
}

/** Approve, right on the row or the card of a task that waits for the verdict of the person at this window. */
export function QuickApprove({ task }: { task: Task }) {
  const [busy, setBusy] = useState(false);
  const approve = async () => {
    setBusy(true);
    const { refused } = await run('approve', [task]);
    setBusy(false);
    useOffice.getState().toast(refused[0]?.why ?? `${task.key} approved`, refused.length ? 'error' : 'success');
  };
  return (
    <span className="tl-quick" onClick={(e) => e.stopPropagation()}>
      <Button variant="success" small disabled={busy} onClick={() => void approve()} title="It is finished, without a note. Open the task to read it first or to write one." data-quick-approve={task.key}>
        {busy ? 'Approving…' : 'Approve'}
      </Button>
    </span>
  );
}

const run = (act: BulkAct, tasks: readonly Task[], body?: Record<string, unknown>, step?: (n: number) => void) =>
  eachOf(tasks, (t) => api(...requestOf(act, t, body)), step, act === 'delete' ? (e) => e instanceof ApiError && e.status === 404 : undefined, atOnce(act));

const DOING: Record<BulkAct, string> = { approve: 'Approving', back: 'Sending back', unblock: 'Unblocking', release: 'Releasing', priority: 'Changing', assign: 'Assigning', delete: 'Deleting' };
const DONE: Record<BulkAct, string> = { approve: 'approved', back: 'sent back', unblock: 'unblocked', release: 'released', priority: 'changed', assign: 'reassigned', delete: 'deleted' };
/** How many keys a question or a line names before it only counts the rest. */
const NAMED = 12;
const named = (list: ReadonlyArray<{ key: string }>) => list.slice(0, NAMED).map((t) => t.key).join(', ') + (list.length > NAMED ? ` and ${list.length - NAMED} more` : '');

/**
 * What can be done to the tasks that are ticked: a bar under the list, so that nothing in the list moves when it comes.
 * A button says how many of them it is for; one that is for none is not there.
 */
export function BulkBar({ picked, onDone, onClear }: { picked: Task[]; onDone: (ids: string[]) => void; onClear: () => void }) {
  const employees = useOffice((s) => s.employees);
  const [busy, setBusy] = useState<{ act: BulkAct; n: number; of: number } | null>(null);
  const [refused, setRefused] = useState<{ act: BulkAct; list: Refused[] } | null>(null);
  const [writing, setWriting] = useState<'back' | 'unblock' | null>(null);
  const [note, setNote] = useState('');
  const go = async (act: BulkAct, body?: Record<string, unknown>) => {
    const list = fits(act, picked);
    if (!list.length || busy) return;
    setRefused(null);
    setBusy({ act, n: 0, of: list.length });
    const r = await run(act, list, body, (n) => setBusy({ act, n, of: list.length }));
    setBusy(null);
    setWriting(null);
    setNote('');
    // What was done is no longer ticked; what was refused stays, with the reason under it.
    onDone(r.done);
    setRefused(r.refused.length ? { act, list: r.refused } : null);
    if (r.done.length) useOffice.getState().toast(`${plural(r.done.length, 'task')} ${DONE[act]}`, 'success');
  };
  const remove = async () => {
    const list = fits('delete', picked);
    const stopped = list.filter((t) => t.status === 'IN_PROGRESS' && !t.personId);
    const ok = await ask({
      title: `Delete ${plural(list.length, 'task')}?`,
      body: `${named(list)}\n\n${stopped.length ? `${named(stopped)}: somebody is working on ${stopped.length === 1 ? 'it' : 'them'} now, and is interrupted and told to leave it. ` : ''}The tasks and their records are removed. This cannot be undone. Their branches and folders on the machine are left as they are.`,
      ok: `Delete ${list.length}`,
      danger: true,
    });
    if (ok) await go('delete');
  };
  if (!picked.length && !busy && !refused) return null;
  const count = (act: BulkAct) => fits(act, picked).length;
  const n = { approve: count('approve'), unblock: count('unblock'), release: count('release'), priority: count('priority'), assign: count('assign') };
  return (
    <div className="tl-bulk" role="region" aria-label="Selected tasks" data-bulk={picked.length}>
      {refused && (
        <div className="tl-refused" role="alert" data-bulk-refused={refused.list.length}>
          <div className="tl-refused-list">
            {refused.list.map((r) => (
              <div key={r.id}>
                <b>{r.key}</b> not {DONE[refused.act]}: {r.why}
              </div>
            ))}
          </div>
          <button type="button" className="k-link" onClick={() => setRefused(null)}>
            Close
          </button>
        </div>
      )}
      {busy ? (
        <div className="tl-bulk-row" role="status">
          {DOING[busy.act]} {Math.min(busy.n + 1, busy.of)} of {busy.of}…
        </div>
      ) : writing ? (
        <div className="tl-bulk-row">
          <textarea
            className="tl-bulk-note"
            rows={2}
            autoFocus
            value={note}
            aria-label={writing === 'back' ? 'What should change' : 'How it is resolved'}
            placeholder={writing === 'back' ? 'What should change: everyone gets exactly this' : 'How it is resolved: everyone gets exactly this'}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button variant={writing === 'back' ? 'danger' : 'primary'} disabled={!note.trim()} onClick={() => void go(writing, { note: note.trim() })} data-bulk-act={`${writing}-send`}>
            {writing === 'back' ? 'Send back' : 'Unblock'} {count(writing)}
          </Button>
          <Button variant="ghost" onClick={() => setWriting(null)}>
            Cancel
          </Button>
        </div>
      ) : picked.length ? (
        <div className="tl-bulk-row">
          <b className="tl-bulk-n">{picked.length} selected</b>
          {n.approve > 0 && (
            <>
              <Button variant="success" onClick={() => void go('approve')} data-bulk-act="approve">
                <Glyph name="check" size={14} /> Approve {n.approve}
              </Button>
              <Button onClick={() => setWriting('back')} data-bulk-act="back">
                Send back {n.approve}…
              </Button>
            </>
          )}
          {n.unblock > 0 && (
            <Button onClick={() => setWriting('unblock')} data-bulk-act="unblock">
              Unblock {n.unblock}…
            </Button>
          )}
          {n.release > 0 && (
            <Button onClick={() => void go('release')} title="Released tasks are scheduled as soon as their dependencies are done" data-bulk-act="release">
              Release {n.release}
            </Button>
          )}
          {n.priority > 0 && (
            <Select className="tl-bulk-priority" aria-label="Priority of the selected tasks" value="" onChange={(e) => e.target.value && void go('priority', { priority: e.target.value })}>
              <option value="">Priority</option>
              <option value="urgent">urgent</option>
              <option value="high">high</option>
              <option value="normal">normal</option>
              <option value="low">low</option>
            </Select>
          )}
          {n.assign > 0 && (
            <div className="tl-bulk-who">
              <AssigneePicker value="" none="Assign to" must onChange={(v) => void go('assign', patchOf(v))} employees={activeEmployees(employees)} label="Assign the selected tasks" />
            </div>
          )}
          <Button variant="danger" onClick={() => void remove()} data-bulk-act="delete">
            Delete {picked.length}…
          </Button>
          <button type="button" className="k-link" onClick={onClear} data-bulk-clear>
            Clear selection
          </button>
        </div>
      ) : null}
    </div>
  );
}
