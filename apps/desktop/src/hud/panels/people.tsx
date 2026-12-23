import { useEffect, useState } from 'react';
import { Badge, Button, Field, Tabs, Window, timeAgo, type Tone } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { useOffice } from '../../lib/store.ts';
import { act, ask } from '../core.tsx';
import { registerPanel } from './index.tsx';
import { copyText } from './company-shared.tsx';
import { RentTab } from './rent.tsx';
import { Select } from '../select.tsx';
import { Glyph } from '../glyph.tsx';
import { ActionMenu, More } from './kit.tsx';
import { SignIns } from './sign-ins.tsx';

type Role = 'visitor' | 'colleague' | 'owner';
const ROLES: Role[] = ['visitor', 'colleague', 'owner'];

interface Guest {
  id: string;
  name: string;
  role: Role;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  via?: 'knock-browser' | 'knock-app';
  expiresAt?: string | null;
  /** Until when their invitation link can still be used; null once it was used (or there is none). */
  inviteExpiresAt?: string | null;
  /** They can sign in at the office's address with their name and a password (never the password itself). */
  hasPassword?: boolean;
  /** How many phones they are signed in on, however they came in. */
  phones?: number;
}

interface Sharing {
  door: { open: boolean; port: number | null; addresses: string[]; fingerprint: string | null; error: string | null };
  wanted: { open: boolean; port: number; address: string | null };
  guests: Guest[];
}

/** What pressing Invite gives back: a link that works once — or, in an office with no address set, text to paste. */
interface Made {
  guest: Guest;
  invite: string;
  link: boolean;
  expiresAt: string | null;
}

const ROLE_TONE: Record<string, Tone> = { owner: 'info', colleague: 'good', visitor: 'muted' };
const ROLE_TEXT: Record<string, string> = {
  visitor: 'Looks: the office, the people, tasks, and the terminals and documents of what is shared. Changes nothing.',
  colleague: 'Works on everything shared — talks and types to employees, hires, hands out tasks, answers and approves — and has a room for the sessions on their own computer. Does not run the office.',
  owner: "Everything: members, settings and policies, machines, the layout — and other members' own computers.",
};
const day = (iso: string) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });

/**
 * Access: who can come into the office, and as what. For an owner: the address people come to, inviting
 * someone with a link, and the members. For everyone else: what their own role lets them do, and who is here.
 */
function AccessPanel({ arg, onClose }: { arg: string | null; onClose: () => void }) {
  const me = useOffice((s) => s.me);
  const people = useOffice((s) => s.people);
  const clientId = useOffice((s) => s.clientId);
  const office = useOffice((s) => s.settings?.companyName ?? 'the office');
  const others = people.filter((p) => p.id !== clientId);
  const [tab, setTab] = useState<'members' | 'rent'>(arg === 'rent' ? 'rent' : 'members');
  useEffect(() => setTab(arg === 'rent' ? 'rent' : 'members'), [arg]);
  if (me?.kind === 'owner') {
    // Two ways in: members come into the office; clients of the Rent portal never do (docs/RENT.md).
    return (
      <Window kit flush title="Access" subtitle={tab === 'rent' ? `Employees ${office} rents out, and to whom` : `Who can come into ${office}, and as what`} onClose={onClose} width={760}>
        <Tabs<'members' | 'rent'>
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'members', label: 'Members', icon: <Glyph name="users" size={14} /> },
            { id: 'rent', label: 'Rent', icon: <Glyph name="key" size={14} /> },
          ]}
        />
        <div className="k-body access-body" data-access-tab={tab}>
          {tab === 'members' ? <OwnerAccess here={new Set(others.map((p) => p.memberId).filter((id): id is string => !!id))} /> : <RentTab />}
        </div>
      </Window>
    );
  }
  const role = me?.role ?? 'visitor';
  return (
    <Window kit title="Access" subtitle={`You are in ${office} as ${role === 'owner' ? 'an owner' : `a ${role}`}`} onClose={onClose} width={560}>
      <div className="col" style={{ gap: 14 }}>
        <div className="small">{ROLE_TEXT[role]}</div>
        <div>
          <div className="section-title">Here now</div>
          <div className="row row-wrap" style={{ gap: 8 }}>
            <span className="people-chip">
              <span className="strong">{me?.name ?? 'You'}</span> <Badge tone={ROLE_TONE[role]}>{role}</Badge> <span className="faint">you</span>
            </span>
            {others.map((p) => (
              <span key={p.id} className="people-chip" style={{ borderColor: `hsl(${p.hue} 70% 60%)` }}>
                <span className="strong">{p.name}</span> <Badge tone={ROLE_TONE[p.role]}>{p.role}</Badge>
              </span>
            ))}
          </div>
        </div>
      </div>
    </Window>
  );
}

/** The owner's side: where people come in, inviting them, what each may do, taking access away. */
function OwnerAccess({ here }: { here: Set<string> }) {
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('colleague');
  const [address, setAddress] = useState('');
  const [made, setMade] = useState<Made | null>(null);
  // Whose password is being set (the form opens under their row).
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [signInsOf, setSignInsOf] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  // (One's own needs the current one as well.)
  const [current, setCurrent] = useState('');
  const [busy, setBusy] = useState(false);
  const memorials = useOffice((s) => s.memorials);
  const me = useOffice((s) => s.me);
  /** An owner's status is theirs: only they, or someone at the office's own computer, may lower it or take it away. */
  const ownerOnlyThem = (g: { id: string; name: string; role: string }) => (g.role === 'owner' && me?.id !== 'owner' && me?.id !== g.id ? `${g.name} is an owner: only ${g.name}, or someone at the office's own computer, can change that` : undefined);
  const load = () =>
    api<Sharing>('GET', '/sharing').then((s) => {
      setSharing(s);
      setAddress((a) => a || s.wanted.address || '');
    }, () => undefined);
  useEffect(() => {
    void load();
    const t = window.setInterval(load, 5000);
    return () => window.clearInterval(t);
  }, []);
  if (!sharing) return <div className="small muted">Loading…</div>;
  const open = sharing.door.open;
  const saved = sharing.wanted.address ?? '';
  const run = async <T,>(fn: () => Promise<T>, ok?: string) => {
    setBusy(true);
    const res = await act(fn, ok);
    setBusy(false);
    void load();
    return res;
  };
  const active = sharing.guests.filter((g) => !g.revokedAt);
  const cannotInvite = !open ? 'Open the office first' : !saved ? 'Save the address people come to first' : undefined;
  // (Closed, there is nothing to invite into: the form is not shown. A new link for a member still says why it cannot be made.)
  const statusOf = (g: Guest) =>
    [
      g.inviteExpiresAt ? `invited · the link works until ${day(g.inviteExpiresAt)}` : g.lastSeenAt ? `here ${timeAgo(g.lastSeenAt)}` : 'has not come in yet',
      g.via ? `let in at the door (${g.via === 'knock-browser' ? 'browser' : 'app'})` : '',
      g.expiresAt ? `until ${new Date(g.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="k-stack" style={{ minWidth: 0 }}>
      {/* Whether people can come in, and where. */}
      <div className={`k-door ${open ? 'k-door-open' : ''}`} data-door>
        <div className="k-door-icon">
          <Glyph name="door" size={20} />
        </div>
        <div className="k-main">
          <div className="k-title">{open ? 'The office is open to the people you invite' : 'The office is closed'}</div>
          <div className="k-sub">{open ? (saved ? <span className="mono">{saved}</span> : 'Encrypted, each person with access of their own.') : 'It answers only on its own computer. Nobody is removed.'}</div>
        </div>
        <Button variant={open ? 'default' : 'primary'} disabled={busy} onClick={() => void run(() => api('POST', '/sharing', { open: !open }), open ? 'The office is closed to the network' : 'The office is open to its members')}>
          {open ? 'Close' : 'Open'}
        </Button>
      </div>
      {sharing.door.error && !open && <div className="small bad">{sharing.door.error}</div>}
      {open && (
        <More summary={saved ? 'The address people come to' : 'Set the address people come to'} startOpen={!saved}>
          <div className="col" style={{ gap: 6, paddingTop: 8 }}>
            <div className="row">
              <input className="mono" value={address} onChange={(ev) => setAddress(ev.target.value)} placeholder="https://office.example.com" spellCheck={false} aria-label="Address people come to" />
              <Button small disabled={busy || address.trim().replace(/\/+$/, '') === saved} onClick={() => void run(() => api('POST', '/sharing', { address: address.trim() }), 'Saved')}>
                Save
              </Button>
            </div>
            <div className="small faint">A domain that points here, a VPN name, or this computer's address on your network. Invitation links start with it.</div>
            {!saved && sharing.door.addresses.length > 0 && (
              <div className="small muted">
                No address of your own? This computer answers at{' '}
                {sharing.door.addresses.map((a) => (
                  <button key={a} type="button" className="fp-link mono" style={{ marginRight: 10 }} onClick={() => setAddress(a)}>
                    {a}
                  </button>
                ))}
              </div>
            )}
          </div>
        </More>
      )}

      {open && (
        <div className="col" style={{ gap: 8 }}>
          <div className="k-label">Invite someone</div>
          <form
            className="row"
            onSubmit={async (ev) => {
              ev.preventDefault();
              const res = await run(() => api<Made>('POST', '/guests', { name: name.trim(), role }));
              if (!res) return;
              setMade(res);
              setName('');
            }}
          >
            <input value={name} onChange={(ev) => setName(ev.target.value)} placeholder="Their name" maxLength={40} aria-label="Their name" />
            <Select value={role} onChange={(ev) => setRole(ev.target.value as Role)} aria-label="Role" style={{ width: 'auto' }}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r[0]!.toUpperCase() + r.slice(1)}
                </option>
              ))}
            </Select>
            <Button variant="primary" type="submit" disabled={busy || !name.trim() || !!cannotInvite} title={cannotInvite}>
              <Glyph name="plus" />
              Invite
            </Button>
          </form>
          {cannotInvite && <div className="small faint">{cannotInvite}: the invitation link starts with it.</div>}
          {made && (
            <div className="card col access-made" style={{ gap: 8 }}>
              <div className="strong">
                {made.link ? `Send this link to ${made.guest.name}.` : `Send this to ${made.guest.name}.`} In the Orchestrator app they choose “Connect to an office” and paste it.
              </div>
              <div className="small muted">{made.link && made.expiresAt ? `It works once, until ${day(made.expiresAt)}.` : `Anyone who has it can come in as ${made.guest.name}.`}</div>
              <div className="row">
                <input className="mono" readOnly value={made.invite} aria-label="Invitation" onFocus={(ev) => ev.currentTarget.select()} />
                <Button small variant="primary" onClick={() => void copyText(made.invite, made.link ? 'Link copied' : 'Invitation copied')}>
                  <Glyph name="copy" />
                  {made.link ? 'Copy link' : 'Copy'}
                </Button>
              </div>
              <div className="small faint">It is shown only now. If it gets lost, make another: Link for another computer, in their row. Nobody is signed out by it.</div>
            </div>
          )}
          {!made && saved && <div className="small faint">Or give them only the address: they type it into the app, and you let them in at the door.</div>}
        </div>
      )}

      <div className="col" style={{ gap: 8 }}>
        <div className="k-label">Members · {active.length}</div>
        {active.length === 0 ? (
          <div className="small faint">Nobody is invited.</div>
        ) : (
          <div className="k-group">
            {active.map((g) => (
              <div key={g.id} className="k-row k-row-sm k-member" data-member={g.name}>
                <span className={`k-initial ${here.has(g.id) ? 'k-initial-here' : ''}`} aria-hidden>
                  {g.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="k-main">
                  <div className="k-title">
                    {g.name}
                    {g.hasPassword && (
                      <span className="k-title-note" title="Can also sign in with a name and password">
                        <Glyph name="key" size={13} />
                      </span>
                    )}
                  </div>
                  <div className="k-sub">
                    {here.has(g.id) ? <span className="good">here now</span> : statusOf(g)}
                    {!!g.phones && (
                      <>
                        {' · '}
                        <button type="button" className="k-link" aria-expanded={signInsOf === g.id} onClick={() => setSignInsOf(signInsOf === g.id ? null : g.id)} data-member-phones>
                          signed in on {g.phones === 1 ? 'a phone' : `${g.phones} phones`}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <Select value={g.role} disabled={busy || !!ownerOnlyThem(g)} title={ownerOnlyThem(g)} aria-label={`Role of ${g.name}`} style={{ width: 'auto' }} onChange={(ev) => void run(() => api('PATCH', `/guests/${g.id}`, { role: ev.target.value }), `${g.name} is now a ${ev.target.value}`)}>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r[0]!.toUpperCase() + r.slice(1)}
                    </option>
                  ))}
                </Select>
                <ActionMenu
                  name={g.name}
                  label={`More for ${g.name}`}
                  items={[
                    {
                      label: 'Link for another computer',
                      icon: 'link',
                      disabled: busy || !!cannotInvite,
                      title: cannotInvite ?? `A one-time link that brings ${g.name} in on another computer, or again after a new install. Where they are in now stays as it is.`,
                      onClick: async () => {
                        const res = await run(() => api<Made>('POST', `/guests/${g.id}/reissue`, {}));
                        if (res) setMade(res);
                      },
                    },
                    { label: g.hasPassword ? 'Password ✓' : 'Password…', icon: 'key', disabled: busy, title: g.hasPassword ? `${g.name} can sign in with their name and a password. Set a new one, or remove it.` : `Let ${g.name} sign in at the office's address with their name and a password.`, onClick: () => setPasswordFor(passwordFor === g.id ? null : g.id) },
                    { label: 'Where they are signed in', icon: 'phone', disabled: busy, title: `Each browser, phone and app ${g.name} is in with, and signing one of them out, such as a lost phone`, onClick: () => setSignInsOf(signInsOf === g.id ? null : g.id) },
                    { label: 'Remember…', icon: 'flag', hidden: memorials.some((m) => m.memberId === g.id), disabled: busy, title: `${g.name} has left: keep their room in the office, with their picture, candles and flowers at the door`, onClick: () => void run(() => api('POST', '/memorials', { memberId: g.id, words: 'Forever in our hearts' }), `${g.name} is remembered in the office`) },
                    { label: 'Sign out everywhere…', icon: 'out', disabled: busy, title: `For a lost computer, or a link that went to the wrong place: ${g.name} stays a member and comes back with a new link`, onClick: () => void ask({ title: `Sign ${g.name} out everywhere?`, body: `Every computer and browser ${g.name} is in with is signed out at once${g.hasPassword ? ', and their password is removed' : ''}. They stay a member: Link for another computer brings them back.`, ok: 'Sign out everywhere', danger: true }).then((yes) => { if (yes) void run(() => api('POST', `/guests/${g.id}/sign-out`, {}), `${g.name} is signed out everywhere`); }) },
                    { label: 'Revoke…', icon: 'out', danger: true, disabled: busy || !!ownerOnlyThem(g), title: ownerOnlyThem(g), onClick: () => void ask({ title: `Take away ${g.name}'s access?`, body: 'They are disconnected at once and their invitation stops working.', ok: 'Take away access', danger: true }).then((yes) => { if (yes) void run(() => api('DELETE', `/guests/${g.id}`), `${g.name} can no longer come in`); }) },
                  ]}
                />
                {signInsOf === g.id && (
                  <div className="k-member-form">
                    <SignIns of={g} onChange={() => void load()} />
                  </div>
                )}
                {passwordFor === g.id && (
                  <form
                    className="row k-member-form"
                    onSubmit={async (ev) => {
                      ev.preventDefault();
                      const ok = await run(() => api('POST', `/guests/${g.id}/password`, { password, ...(g.id === me?.id ? { current } : {}) }), `${g.name} can sign in with that password`);
                      if (ok) {
                        setPassword('');
                        setCurrent('');
                        setPasswordFor(null);
                        await load();
                      }
                    }}
                  >
                    {g.id === me?.id && g.hasPassword && <input type="password" className="grow" value={current} maxLength={200} autoComplete="current-password" placeholder="Your current password" aria-label="Your current password" onChange={(ev) => setCurrent(ev.target.value)} style={{ minWidth: 220 }} />}
                    <input type="password" className="grow" value={password} minLength={8} maxLength={200} autoFocus autoComplete="new-password" placeholder={`A password for ${g.name} (8 characters or more)`} aria-label={`Password for ${g.name}`} onChange={(ev) => setPassword(ev.target.value)} style={{ minWidth: 220 }} />
                    <Button small variant="primary" type="submit" disabled={busy || password.length < 8 || (g.id === me?.id && !!g.hasPassword && !current)}>
                      {g.hasPassword ? 'Set the new password' : 'Set password'}
                    </Button>
                    {g.hasPassword && (
                      <Button
                        small
                        variant="ghost"
                        type="button"
                        disabled={busy || (g.id === me?.id && !current)}
                        onClick={async () => {
                          const ok = await run(() => api('DELETE', `/guests/${g.id}/password`, g.id === me?.id ? { current } : undefined), `${g.name} can no longer sign in with a password`);
                          if (ok) {
                            setCurrent('');
                            setPasswordFor(null);
                            await load();
                          }
                        }}
                      >
                        Remove password
                      </Button>
                    )}
                    <span className="small faint" style={{ flexBasis: '100%' }}>
                      {g.id === me?.id
                        ? `You sign in at the office's address with the name “${g.name}” and this password. Five wrong passwords in a row close the name for a while. The office does not show it again.`
                        : `They sign in at the office's address with the name “${g.name}” and this password, as ${g.role}. Five wrong passwords in a row close the name for a while. Tell them the password yourself; the office does not show it again.`}
                    </span>
                  </form>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <Remembered busy={busy} run={run} />
    </div>
  );
}

/**
 * Colleagues who left and are remembered in the office (docs/MEMORIAL.md): their room stays, dark and locked, and in
 * front of its door their picture, candles, flowers and a plate with a few words. Kept when their access is taken away.
 */
function Remembered({ busy, run }: { busy: boolean; run: <T>(fn: () => Promise<T>, ok?: string) => Promise<T | undefined> }) {
  const memorials = useOffice((s) => s.memorials);
  const [words, setWords] = useState<Record<string, string>>({});
  const [someone, setSomeone] = useState('');
  return (
    <More summary={`Remembered${memorials.length ? ` · ${memorials.length}` : ''}`}>
      <div className="small faint" style={{ margin: '8px 0 6px' }}>
        Everybody remembered has a grave in the little graveyard outside; a member also keeps their room, with their picture and candles at its door.
      </div>
      {memorials.map((m) => (
        <div key={m.id} className="col" style={{ padding: '6px 0', gap: 6 }} data-memorial={m.name}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="strong">🕯 {m.name}</span>
            <span className="small faint grow">{m.photo ? 'with their picture' : 'no picture yet: their colour and initial stand in the frame'}</span>
            <label className="btn btn-default btn-sm" style={{ cursor: busy ? 'default' : 'pointer' }}>
              {m.photo ? 'Change picture…' : 'Add picture…'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                disabled={busy}
                onChange={(ev) => {
                  const file = ev.target.files?.[0];
                  ev.target.value = '';
                  if (file) void run(async () => api('PUT', `/memorials/${m.id}/photo`, { data: await portraitOf(file) }), 'Their picture is in the frame');
                }}
              />
            </label>
            <Button small variant="ghost" disabled={busy} onClick={() => void ask({ title: `Take down ${m.name}'s memorial?`, body: 'The picture, the candles and the flowers go; their room goes with them if they no longer have access.', ok: 'Take it down', danger: true }).then((yes) => { if (yes) void run(() => api('DELETE', `/memorials/${m.id}`), 'Taken down'); })}>
              Take down…
            </Button>
          </div>
          <form
            className="row"
            style={{ gap: 6 }}
            onSubmit={(ev) => {
              ev.preventDefault();
              void run(() => api('PATCH', `/memorials/${m.id}`, { words: words[m.id] ?? m.words }), 'The plate says it now');
            }}
          >
            <input className="grow" maxLength={160} value={words[m.id] ?? m.words} aria-label={`Words for ${m.name}`} onChange={(ev) => setWords({ ...words, [m.id]: ev.target.value })} />
            <Button small type="submit" disabled={busy || (words[m.id] ?? m.words) === m.words}>
              Save words
            </Button>
          </form>
        </div>
      ))}
      <form
        className="row"
        style={{ gap: 6, paddingTop: 6 }}
        onSubmit={(ev) => {
          ev.preventDefault();
          const name = someone.trim();
          if (name) void run(() => api('POST', '/memorials', { name, words: 'Forever in our hearts' }), `${name} has a grave outside`).then(() => setSomeone(''));
        }}
      >
        <input className="grow" maxLength={40} value={someone} placeholder="Somebody who was not a member: their name" aria-label="Remember somebody by name" onChange={(ev) => setSomeone(ev.target.value)} />
        <Button small type="submit" disabled={busy || !someone.trim()}>
          Remember
        </Button>
      </form>
    </More>
  );
}

/** A picture made small enough for the frame (at most 720 px, JPEG), as base64. */
async function portraitOf(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bitmap.width * scale);
  c.height = Math.round(bitmap.height * scale);
  c.getContext('2d')!.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  return c.toDataURL('image/jpeg', 0.86);
}

registerPanel('people', AccessPanel);
