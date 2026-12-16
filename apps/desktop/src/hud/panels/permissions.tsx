import { useCallback, useEffect, useState } from 'react';
import { releaseRulesOf } from '@orchestrator/contracts';
import { api } from '../../lib/api.ts';
import { permissionState } from '../../lib/standing.ts';
import { useOffice } from '../../lib/store.ts';
import { Hint } from './kit.tsx';

/**
 * One owner's switch for one employee: on until an owner switches it off (the owner, 2026-12-16: "once I switch it on
 * it stays on, not an hour"). `read` says until when it holds now (null: off); on posts `{ always: true }`, off deletes.
 */
function PermissionSwitch({ title, note, path, read, onWords, offWords, data }: { title: string; note: string; path: string; read: () => Promise<string | null>; onWords: string; offWords: string; data: string }) {
  const [until, setUntil] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void read().then(setUntil, () => undefined), [read]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [load]);
  const st = permissionState(until ?? null);
  const set = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) setUntil((await api<{ until: string }>('POST', path, { always: true })).until);
      else {
        await api('DELETE', path);
        setUntil(null);
      }
      useOffice.getState().toast(on ? onWords : offWords, 'success');
    } catch (e) {
      useOffice.getState().toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const time = st.until ? new Date(st.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <div className="k-setting" data-permission={data}>
      <label className="k-setting-main">
        <span className="k-setting-title">{title}</span>
        <input type="checkbox" className="k-switch" checked={st.on} disabled={until === undefined || busy} onChange={(ev) => void set(ev.target.checked)} data-permission-switch={data} />
      </label>
      <Hint>{st.until ? `${note} Now on until ${time}, as given on a question; switch it off and on to keep it on.` : note}</Hint>
    </div>
  );
}

/**
 * What an owner lets this employee do in their place, as switches in their profile's Settings tab — moved out of Talk, where
 * they were buttons for an hour and for four hours, and kept off the small window (the owner, 2026-12-16: "in settings /
 * profile, not right there on the small window"). Everything done on them is on the record as
 * theirs. Owners only (the office refuses anybody else: `access.ts`).
 */
export function PermissionSwitches({ employeeId, name }: { employeeId: string; name: string }) {
  const s = useOffice();
  const standIn = useCallback(() => api<{ until: string | null }>('GET', `/employees/${employeeId}/stand-in`).then((r) => r.until), [employeeId]);
  const release = useCallback(
    () => api<{ passes: Array<{ employeeId: string; until: string; taskId: string | null }> }>('GET', '/release').then((r) => r.passes.filter((p) => p.employeeId === employeeId && !p.taskId).map((p) => p.until).sort().at(-1) ?? null),
    [employeeId],
  );
  if (s.me?.role !== 'owner') return null;
  const gate = releaseRulesOf(s.settings ?? {}).on;
  return (
    <section className="ps-sec" aria-label="Permissions" data-person-permissions>
      <h3 className="tl-head">Permissions</h3>
      <div className="k-group ps-perms">
        <PermissionSwitch
          title="Approves on the board for you"
          note={`${name} gives your verdicts on the board, releases included — never on work they did. On the record as theirs, in your place.`}
          path={`/employees/${employeeId}/stand-in`}
          read={standIn}
          onWords={`${name} approves for you until you switch it off`}
          offWords={`${name} no longer approves for you`}
          data="stand-in"
        />
        {gate && (
          <PermissionSwitch
            title="May release"
            note={`${name} may push to the protected branches and change production without an approved ticket. Everything they release is on the record.`}
            path={`/employees/${employeeId}/release`}
            read={release}
            onWords={`${name} may release until you switch it off`}
            offWords={`${name} may not release any more`}
            data="release"
          />
        )}
      </div>
    </section>
  );
}
