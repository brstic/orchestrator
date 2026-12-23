import { Button, timeAgo } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { leaveHere } from '../../lib/push.ts';
import { act, ask } from '../core.tsx';
import { Glyph } from '../glyph.tsx';
import { LoadState, useLoad } from './company-shared.tsx';

/** One browser, phone or app somebody is in with (`logins.ts`, `SignIn`). */
interface SignIn {
  key: string;
  how: 'password' | 'invitation' | 'knock';
  device: string;
  phone: boolean;
  since: string;
  lastUsedAt: string | null;
  until: string | null;
  /** This very browser. */
  here: boolean;
}

const HOW: Record<SignIn['how'], string> = { password: 'with the password', invitation: 'by invitation', knock: 'let in at the door' };

/**
 * Where a person is signed in, however they came in, each with its own Sign out — for a phone that was lost
 * (docs/SIGN-IN.md). `of`: a member, for an owner in Access; without it, one's own in Settings.
 */
export function SignIns({ of, onChange }: { of?: { id: string; name: string }; onChange?: () => void }) {
  const base = of ? `/guests/${of.id}/sign-ins` : '/me/sign-ins';
  const load = useLoad<SignIn[]>(base);
  if (!load.data) return <LoadState load={load} what="the sign-ins" />;
  if (!load.data.length) return <div className="small muted">{of ? `${of.name} is` : 'You are'} not signed in anywhere.</div>;
  const end = async (s: SignIn) => {
    const sure = await ask({
      title: `Sign out ${s.here ? 'this browser' : s.device}?`,
      body: `It is out at once, and whatever is open there closes. The password and every other sign-in stay as they are.${s.how === 'password' ? '' : ` ${of ? 'They come' : 'You come'} back on it with the password or a new link.`}${s.here ? '' : ' If somebody may also know the password, change that too.'}`,
      ok: 'Sign out',
      danger: true,
    });
    if (!sure || !(await act(() => api('DELETE', `${base}/${s.key}`), `${s.device} is signed out`))) return;
    if (s.here) {
      await leaveHere();
      return;
    }
    load.reload();
    onChange?.();
  };
  return (
    <div className="k-group" data-sign-ins>
      {load.data.map((s) => (
        <div key={s.key} className="k-row k-row-sm" data-sign-in={s.device}>
          <Glyph name={s.phone ? 'phone' : 'monitor'} size={18} />
          <div className="k-main">
            <div className="k-title">
              {s.device}
              {s.here && <span className="k-title-note good">this browser</span>}
            </div>
            <div className="k-sub">
              {HOW[s.how]} {timeAgo(s.since)}
              {s.lastUsedAt ? ` · last opened ${timeAgo(s.lastUsedAt)}` : ''}
            </div>
          </div>
          <Button small onClick={() => void end(s)} data-sign-in-end>
            Sign out
          </Button>
        </div>
      ))}
    </div>
  );
}
