import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatGPTAccountRow, CodexLogin, Host } from '@orchestrator/contracts';
import { Avatar, Badge, Button } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { useOffice } from '../../lib/store.ts';
import { useAccess } from '../../lib/access.ts';
import { chatgptAccountName, chatgptLine, deviceSignIn, planName } from '../../lib/chatgpt.ts';
import { copyText } from './company-shared.tsx';
import { useAction } from './tasks.tsx';

type Sheet = { hostId: string; dir: string | null; fresh: boolean; again: boolean };

/**
 * Company → AI Providers → ChatGPT (docs/CODEX.md, "Connecting ChatGPT from the office"): the ChatGPT accounts of every
 * machine one may set up — every machine for an owner (the office's, theirs and members' computers: the owner's word
 * of 2026-12-16), one's own computer for a member — the way the Claude tab shows Claude accounts: on each machine its
 * own Codex login and the accounts the office added (`~/.codex-2`, …), who is signed in, who works on each; **Add an
 * account…**, **Sign in…**, **Move … to …**, **Remove from the list**; Codex installed by the office where it is missing.
 */
export function ChatGPTAccounts() {
  const hosts = useOffice((s) => s.hosts);
  const employees = useOffice((s) => s.employees);
  const can = useAccess();
  const [busy, run] = useAction();
  const [rows, setRows] = useState<Record<string, ChatGPTAccountRow[]>>({});
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [lending, setLending] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const mine = (h: Host) => !!can.me?.id && h.memberId === can.me.id;
  const rank = (h: Host) => (!h.memberId ? 0 : mine(h) ? 1 : 2);
  const list = Object.values(hosts)
    .filter((h) => h.status !== 'revoked' && (can.admin || mine(h)))
    // The office's machines, then one's own computer, then members' computers; online first.
    .sort((a, b) => rank(a) - rank(b) || Number(b.status === 'online') - Number(a.status === 'online') || a.name.localeCompare(b.name));
  const ids = list.map((h) => `${h.id}:${h.status}:${h.info?.codex?.installed ? 1 : 0}`).join(',');
  const load = useCallback(async () => {
    const got = await Promise.all(list.map(async (h) => [h.id, await api<ChatGPTAccountRow[]>('GET', `/hosts/${h.id}/codex/accounts`).catch(() => [] as ChatGPTAccountRow[])] as const));
    setRows(Object.fromEntries(got));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);
  useEffect(() => {
    void load();
  }, [load]);
  const then = async <T,>(fn: () => Promise<T>, ok: string) => {
    const r = await run(fn, ok);
    await load();
    return r;
  };
  if (can.visitor) return null;

  return (
    <div className="col" style={{ gap: 14 }} data-chatgpt>
      <div className="k-sub" style={{ whiteSpace: 'normal' }}>
        Employees who think with a ChatGPT subscription, through OpenAI&apos;s Codex. A machine can have several ChatGPT accounts; each ChatGPT employee works on one (chosen when you hire them, and in their Settings).
      </div>
      {list.length === 0 && <div className="k-sub">{can.admin ? 'No machine is in the office yet.' : 'Your computer is not in the office yet: set it up under My room first.'}</div>}
      {list.map((h) => {
        const line = chatgptLine(h);
        const online = h.status === 'online';
        const installed = !!h.info?.codex?.installed;
        const accounts = rows[h.id] ?? [];
        const whose = mine(h) ? 'your computer' : h.memberId && !(h.memberName && h.name.includes(h.memberName)) ? (h.memberName ? `${h.memberName}'s computer` : "a member's computer") : null;
        const version = h.info?.codex?.version?.replace(/^codex-cli\s*/, '');
        return (
          <div key={h.id} data-chatgpt-host={h.id} data-chatgpt-state={line.state}>
            <div className="row" style={{ marginBottom: 6, gap: 8 }}>
              <span className={`dot${online ? ' dot-good' : ''}`} />
              <span className="strong">{h.name}</span>
              <span className="small faint grow">{[whose, !online ? 'offline' : null, installed ? `Codex${version ? ` ${version}` : ''}` : line.text].filter(Boolean).join(' · ')}</span>
              {installed && accounts.some((a) => a.signedIn) && (
                <Button small onClick={() => useOffice.getState().openPanel('team', `hire-chatgpt:${h.id}`, 'root')} data-chatgpt-hire>
                  Hire
                </Button>
              )}
              {installed ? (
                <Button small disabled={!online} title={!online ? `${h.name} is offline` : 'Another ChatGPT account on this machine, signed in to from here'} onClick={() => (setOpen(null), setSheet({ hostId: h.id, dir: null, fresh: true, again: false }))} data-chatgpt-add>
                  Add an account…
                </Button>
              ) : (
                <Button small variant="primary" disabled={!online || line.state === 'unknown'} title={!online ? `${h.name} is offline` : line.state === 'unknown' ? line.text : undefined} onClick={() => setSheet({ hostId: h.id, dir: null, fresh: false, again: false })} data-chatgpt-connect>
                  Connect ChatGPT…
                </Button>
              )}
            </div>
            {sheet?.hostId === h.id && <ConnectChatGPT key={`${sheet.dir ?? 'own'}-${sheet.fresh}-${sheet.again}`} host={h} dir={sheet.dir} fresh={sheet.fresh} again={sheet.again} onSignedIn={() => void load()} onClose={() => (setSheet(null), void load())} />}
            {installed && (
              <div className="cl-table">
                <div className="cl-row cl-head cl-row-chatgpt">
                  <span>Account</span>
                  <span>Plan</span>
                  <span>Employees</span>
                  <span />
                </div>
                {accounts.length === 0 && (
                  <div className="cl-row cl-row-chatgpt">
                    <span className="small muted">{online ? 'Asking the machine…' : 'Offline: not known now.'}</span>
                  </div>
                )}
                {accounts.map((a) => {
                  const key = `${h.id}|${a.dir ?? 'own'}`;
                  const isOpen = open === key;
                  const who = a.employeeIds.map((id) => employees[id]).filter((e): e is NonNullable<typeof e> => !!e);
                  const others = accounts.filter((x) => x.dir !== a.dir && x.signedIn);
                  // Lent to this machine by an owner (docs/ACCOUNTS.md, "Lending an account to another machine").
                  const lentHere = a.dir ? h.lent?.[a.dir] : undefined;
                  const borrowers = Object.values(hosts).filter((x) => x.id !== h.id && x.status === 'online').sort((x, y) => x.name.localeCompare(y.name));
                  return (
                    <div key={key} className={`claude-account${isOpen ? ' cl-open' : ''}`} data-chatgpt-account={a.dir ?? 'own'}>
                      <div className="cl-row cl-row-chatgpt cl-click" role="button" tabIndex={0} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)} onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && (ev.preventDefault(), setOpen(isOpen ? null : key))}>
                        <div style={{ minWidth: 0 }}>
                          <div className="row" style={{ gap: 6 }}>
                            <span className="strong truncate">{chatgptAccountName(a)}</span>
                            {!a.signedIn && !a.unknown && <Badge tone="warn">nobody signed in</Badge>}
                          </div>
                          <div className="small faint truncate">{a.dir ?? "the machine's own Codex login"}</div>
                        </div>
                        <span className="small">{a.unknown ? <span className="muted">not known now</span> : planName(a.plan) ?? (a.via === 'api-key' ? 'API key' : '—')}</span>
                        <div className="cl-people" title={who.map((e) => e.name).join(', ') || 'Nobody is on this account'}>
                          {who.slice(0, 5).map((e) => (
                            <Avatar key={e.id} appearance={e.appearance} size={22} />
                          ))}
                          <span className={`small ${who.length ? 'muted' : 'faint'}`}>{who.length > 5 ? `+${who.length - 5}` : who.length === 0 ? 'nobody' : ''}</span>
                        </div>
                        <span className="cl-chevron" aria-hidden />
                      </div>
                      {isOpen && (
                        <div className="cl-detail col" style={{ gap: 6 }}>
                          <div className="small">
                            <span className="muted">Used by</span> {who.length ? who.map((e) => e.name).join(', ') : 'nobody'}
                          </div>
                          {a.error && <div className="small warn">{a.error}</div>}
                          {lentHere && (
                            <div className="small" data-lent-from>
                              <span className="muted">Lent from</span> {lentHere.fromHost}{lentHere.email ? ` (${lentHere.email})` : ''}. A login of this machine&apos;s own, with that account&apos;s allowance; <em>Return</em> deletes it here.
                            </div>
                          )}
                          {can.admin && lending === key && (
                            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-lend-to>
                              <span className="small muted">Lend to</span>
                              {borrowers.length === 0 && <span className="small faint">no other machine is online</span>}
                              {borrowers.map((b) => (
                                <Button key={b.id} small disabled={busy} title={`${b.name} signs in to this ChatGPT account with a device code of its own; its people can then work on it`} onClick={() => void then(() => api<{ dir: string }>('POST', `/hosts/${b.id}/accounts/lend`, { service: 'chatgpt', fromHostId: h.id, fromDir: a.dir }), `Lent to ${b.name}: sign in there`).then((r) => { setLending(null); if (r) setSheet({ hostId: b.id, dir: r.dir, fresh: false, again: false }); })}>
                                  {b.name}
                                </Button>
                              ))}
                            </div>
                          )}
                          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <Button small variant={a.signedIn ? undefined : 'primary'} disabled={!online || busy} onClick={() => setSheet({ hostId: h.id, dir: a.dir, fresh: false, again: true })} data-chatgpt-sign-in>
                              {a.signedIn ? 'Sign in again…' : 'Sign in…'}
                            </Button>
                            {who.length > 0 &&
                              others.map((o) => (
                                <Button key={o.dir ?? 'own'} small disabled={busy} title="Puts everybody on this account on that one; their sessions start again there" onClick={() => void then(() => api('POST', `/hosts/${h.id}/codex/accounts/move`, { from: a.dir, to: o.dir }), 'Moved to another account')} data-chatgpt-move>
                                  Move {who.length === 1 ? who[0]!.name : `these ${who.length}`} to {chatgptAccountName(o)}
                                </Button>
                              ))}
                            {can.admin && !lentHere && a.signedIn && (
                              <Button small variant="ghost" disabled={busy} aria-expanded={lending === key} title="Let another machine of the office use this account too: it signs in to it with a login of its own" onClick={() => setLending(lending === key ? null : key)} data-lend-open>
                                Lend to…
                              </Button>
                            )}
                            {can.admin && lentHere && (
                              <Button small variant="ghost" disabled={busy} title="Its people go back to this machine's own login, and this machine's login to the account is deleted" onClick={() => void then(() => api('POST', `/hosts/${h.id}/accounts/return`, { dir: a.dir }), 'Returned')} data-lend-return>
                                Return
                              </Button>
                            )}
                            {a.listed && !lentHere && who.length === 0 && (
                              <Button small variant="ghost" disabled={busy} title="Takes the account off the office's list. Nothing on the machine is deleted." onClick={() => void then(() => api('DELETE', `/hosts/${h.id}/codex/accounts?dir=${encodeURIComponent(a.dir!)}`), 'Account removed from the list')} data-chatgpt-remove>
                                Remove from the list
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      <div className="small faint">ChatGPT reports no allowance to the office, so there are no meters here and nobody is moved to another account by themselves: use Move when an account runs out.</div>
    </div>
  );
}

/**
 * Connecting one ChatGPT account on a machine: Codex installed first if the machine has none (into the agent's own
 * folder, with npm), then Codex's own device-code sign-in for that account — the page and the code shown here; the
 * person signs in on the page and Codex finishes by itself. `fresh`: a new account, whose folder the office chooses;
 * `again`: sign in to an account that may be signed in already.
 */
function ConnectChatGPT({ host, dir, fresh, again, onClose, onSignedIn }: { host: Host; dir: string | null; fresh: boolean; again: boolean; onClose: () => void; onSignedIn?: () => void }) {
  const [login, setLogin] = useState<CodexLogin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The sign-in starts by itself once, when Codex is there; after that, until it ends, its steps are shown.
  const started = useRef(false);
  const [begun, setBegun] = useState(false);
  const at = useRef<string | null>(dir);
  const q = () => (at.current ? `?dir=${encodeURIComponent(at.current)}` : '');
  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await api<CodexLogin>('POST', `/hosts/${host.id}/codex/login`, body);
      if (body.op === 'start') {
        at.current = res.account?.dir ?? at.current;
        setBegun(true);
      }
      setLogin(res);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const start = (first: boolean) => post({ op: 'start', dir: at.current, fresh: first && fresh && !at.current });
  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = async () => {
      try {
        const res = await api<CodexLogin>('GET', `/hosts/${host.id}/codex/login${q()}`);
        if (over) return;
        setLogin(res);
        if (!started.current && res.codex.installed && !res.running) {
          started.current = true;
          if (fresh || again || !res.account?.signedIn) void start(true);
        }
      } catch (e) {
        if (!over) setError((e as Error).message);
      }
      if (!over) timer = setTimeout(look, 1500);
    };
    void look();
    return () => {
      over = true;
      if (timer) clearTimeout(timer);
      void api('DELETE', `/hosts/${host.id}/codex/login${q()}`).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host.id]);

  const c = login?.codex;
  const account = login?.account;
  const installing = login?.what === 'install' && login.running;
  const signingIn = login?.what === 'sign-in';
  const { link, code } = deviceSignIn(signingIn ? login!.lines : []);
  // Signed in, and no sign-in of this sheet running (none was asked for when the account was signed in already).
  const connected = !!account?.signedIn && !login?.running && (begun || !(fresh || again));
  const signInEnded = signingIn && !login!.running && !account?.signedIn;
  const installFailed = login?.what === 'install' && !login.running && !c?.installed;
  const terminal = (login?.lines ?? []).filter((l, i, all) => l.trim() || (all[i - 1] ?? '').trim()).slice(-12).join('\n');
  // The table under the sheet says so too, as soon as it is true.
  useEffect(() => {
    if (connected) onSignedIn?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);
  const title = fresh ? `A new ChatGPT account on ${host.name}` : dir ? `Sign in to ${dir} on ${host.name}` : `ChatGPT on ${host.name}`;

  return (
    <div className="k-sheet" data-chatgpt-connect-sheet={host.id} style={{ marginBottom: 10 }}>
      <div className="k-sheet-head">
        <div className="k-title">{title}</div>
        <Button small variant="ghost" onClick={onClose}>
          {connected ? 'Done' : 'Cancel'}
        </Button>
      </div>
      {error && <div className="k-note k-bad">{error}</div>}
      {!login ? (
        !error && <div className="k-text">Looking at {host.name}…</div>
      ) : connected ? (
        <div className="col" style={{ gap: 10 }} data-chatgpt-connected>
          <div className="k-text">
            <b>{account!.via === 'api-key' ? 'An OpenAI API key' : account!.email ?? 'A ChatGPT account'}</b> is signed in{planName(account!.plan) ? ` (${planName(account!.plan)})` : ''}{account!.dir ? `, in ${account!.dir}` : ''}. {host.name} can take employees who work with it.
          </div>
          <div className="row" style={{ gap: 6 }}>
            <Button small variant="primary" onClick={() => useOffice.getState().openPanel('team', `hire-chatgpt:${host.id}${account!.dir ? `:${account!.dir}` : ''}`, 'root')} data-chatgpt-hire-now>
              Hire a ChatGPT employee
            </Button>
          </div>
        </div>
      ) : !c!.installed ? (
        <ol className="cl-steps">
          <li className="cl-step-on">
            <span>
              <b>Install Codex</b>, OpenAI&apos;s coding agent that runs ChatGPT employees. The office installs it into its own folder on {host.name}; nothing system-wide changes.
            </span>
            {c!.canInstall ? (
              <span className="row" style={{ gap: 6 }}>
                <Button small variant="primary" disabled={busy || installing} onClick={() => void post({ op: 'install' })} data-chatgpt-install>
                  {installing ? 'Installing…' : installFailed ? 'Try again' : 'Install Codex'}
                </Button>
              </span>
            ) : (
              <span className="k-sub" style={{ whiteSpace: 'normal' }}>
                {host.name} has no npm, so the office cannot install it. Install Codex there (<span className="mono">npm install -g @openai/codex</span>), then come back: the sign-in is from here.
              </span>
            )}
          </li>
          <li>
            <span>
              <b>Sign in with your ChatGPT account</b> — next, from here.
            </span>
          </li>
        </ol>
      ) : (
        <ol className="cl-steps">
          <li className={link ? 'cl-step-on' : ''}>
            <span>
              <b>Open the sign-in page</b> in your browser and sign in with the ChatGPT account you want here.
            </span>
            {link ? (
              <span className="row" style={{ gap: 6 }}>
                <a className="btn btn-primary btn-sm" href={link} target="_blank" rel="noopener noreferrer" data-chatgpt-link>
                  Open the sign-in page
                </a>
                <Button small variant="ghost" onClick={() => void copyText(link, 'Link copied')}>
                  Copy the link
                </Button>
              </span>
            ) : (
              <span className="k-sub">{signInEnded ? 'The sign-in ended before it gave a page — see below.' : 'Waiting for Codex to give the page…'}</span>
            )}
          </li>
          <li className={code ? 'cl-step-on' : ''}>
            <span>
              <b>Enter this code</b> on that page.
            </span>
            {code ? (
              <span className="row" style={{ gap: 8 }}>
                <span className="mono" style={{ fontSize: 20, letterSpacing: '.08em', fontWeight: 600 }} data-chatgpt-code>
                  {code}
                </span>
                <Button small variant="ghost" onClick={() => void copyText(code, 'Code copied')}>
                  Copy
                </Button>
              </span>
            ) : null}
          </li>
          <li>
            <span>
              <b>That is all</b> — {login.running ? 'this window sees it as soon as you have signed in.' : 'start again if it ended.'}
            </span>
          </li>
        </ol>
      )}
      {login && !connected && (
        <div>
          <div className="k-label">What Codex shows on {host.name}</div>
          <pre className="cl-term" data-chatgpt-screen aria-live="polite">
            {terminal || (login.running ? '…' : 'Nothing is running.')}
          </pre>
          <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            {c?.installed && !login.running && (
              <Button small disabled={busy} onClick={() => void start(false)} data-chatgpt-restart>
                {signInEnded ? 'Start the sign-in again' : 'Start the sign-in'}
              </Button>
            )}
            {c?.installed && c.canInstall && !login.running && (
              <Button small variant="ghost" disabled={busy} title="Installs the newest Codex into the office's folder on that machine (an old Codex may not know the sign-in with a code)" onClick={() => void post({ op: 'install' })}>
                Install the newest Codex
              </Button>
            )}
          </div>
          <div className="k-sub" style={{ whiteSpace: 'normal', marginTop: 8 }}>
            The sign-in is Codex&apos;s own, on {host.name}: the login stays on that machine and the office keeps none of it. If the page refuses the code, your ChatGPT account or workspace may have signing in with a code switched off in its security settings.
          </div>
        </div>
      )}
    </div>
  );
}

/** Which ChatGPT account of their machine a ChatGPT employee works on (hiring, and their Settings). '' = the machine's own login. */
export function ChatGPTAccountField({ hostId, value, onChange }: { hostId: string; value: string; onChange: (dir: string) => void }) {
  const [accounts, setAccounts] = useState<ChatGPTAccountRow[] | null>(null);
  useEffect(() => {
    let over = false;
    void api<ChatGPTAccountRow[]>('GET', `/hosts/${hostId}/codex/accounts`).then(
      (r) => !over && setAccounts(r),
      () => !over && setAccounts([]),
    );
    return () => {
      over = true;
    };
  }, [hostId]);
  const choices = (accounts ?? []).filter((a) => a.signedIn || (a.dir ?? '') === value);
  if (!choices.some((a) => (a.dir ?? '') === value)) choices.unshift({ hostId, dir: value || null, listed: false, signedIn: false, via: null, email: null, plan: null, employeeIds: [], unknown: true });
  return (
    <div className="field">
      <span className="field-label">ChatGPT account</span>
      <select value={value} onChange={(ev) => onChange(ev.target.value)} aria-label="ChatGPT account" data-chatgpt-account-field>
        {choices.map((a) => (
          <option key={a.dir ?? 'own'} value={a.dir ?? ''}>
            {chatgptAccountName(a)}
            {a.dir ? '' : " (the machine's own)"}
          </option>
        ))}
      </select>
      <span className="field-hint">Accounts are added and signed in to in Company → AI Providers → ChatGPT.</span>
    </div>
  );
}
