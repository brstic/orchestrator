import { useEffect, useMemo, useRef, useState } from 'react';
import type { AccountInfo, AccountLogin, Host, OrchestratorEvent } from '@orchestrator/contracts';
import { Avatar, Badge, Button, Empty, Progress, Provenance, Stat, clock, timeAgo } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { loadAccounts, useOffice } from '../../lib/store.ts';
import { useAccess } from '../../lib/access.ts';
import { limitText } from '../../lib/views.ts';
import { NOT_SIGNED_IN, accountName, providerName, signInLink } from '../../lib/accounts.ts';
import { More } from './kit.tsx';
import { NOT_AVAILABLE, copyText, eventTone, fmtInt, isLoudEvent } from './company-shared.tsx';
import { useAction } from './tasks.tsx';

/** The parts of the Company window that came from the CEO's desk: projects, usage, what happened. */

export function Portfolio() {
  const projectsById = useOffice((s) => s.projects);
  const tasks = useOffice((s) => s.tasks);
  const projects = useMemo(
    () =>
      Object.values(projectsById)
        .filter((p) => p.status !== 'archived')
        .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || a.name.localeCompare(b.name)),
    [projectsById],
  );
  if (projects.length === 0) return <Empty title="No projects yet">Create a project at the project board to see it here.</Empty>;
  return (
    <div className="grid2" style={{ gap: 10 }}>
      {projects.map((p) => {
        // Review tasks are bookkeeping for the work under review, so they do not count as deliverables.
        const ts = Object.values(tasks).filter((t) => t.projectId === p.id && t.kind !== 'review');
        const done = ts.filter((t) => t.status === 'DONE').length;
        const inProgress = ts.filter((t) => t.status === 'IN_PROGRESS').length;
        const blocked = ts.filter((t) => t.status === 'BLOCKED').length;
        const review = ts.filter((t) => t.status === 'REVIEW').length;
        return (
          <button key={p.id} className="card card-click pc-cardbtn col" style={{ gap: 6, borderLeft: `3px solid ${p.color}` }} onClick={() => useOffice.getState().openPanel('projects', p.id)}>
            <span className="row">
              <span className="strong grow truncate">{p.name}</span>
              {p.deliveredAt && (
                <Badge tone="good" title={`Every released task was verified done ${timeAgo(p.deliveredAt)}`}>
                  delivered
                </Badge>
              )}
              <Badge tone={p.status === 'active' ? 'info' : 'muted'}>{p.status}</Badge>
            </span>
            <span className="row" style={{ gap: 8 }}>
              <Progress value={ts.length ? (done / ts.length) * 100 : 0} tone={p.deliveredAt ? 'good' : 'info'} />
              <span className="small mono muted pc-nowrap">
                {done}/{ts.length} done
              </span>
            </span>
            <span className="row row-wrap small" style={{ gap: 10 }}>
              <span className="muted">{inProgress} in progress</span>
              <span className="muted">{review} in review</span>
              <span className={blocked ? 'feed-bad' : 'muted'}>{blocked} blocked</span>
              {ts.length === 0 && <span className="faint">no tasks yet</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function Usage({ untitled }: { untitled?: boolean } = {}) {
  const sessions = useOffice((s) => s.sessions);
  const all = Object.values(sessions);
  const measured = all.filter((s) => s.usage !== null);
  const sum = measured.reduce(
    (acc, s) => ({
      input: acc.input + s.usage!.inputTokens,
      output: acc.output + s.usage!.outputTokens,
      cacheRead: acc.cacheRead + s.usage!.cacheReadTokens,
      cacheWrite: acc.cacheWrite + s.usage!.cacheCreationTokens,
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  );
  const has = measured.length > 0;
  // Only SDK-managed workers come with a cost figure, and it is the SDK's own estimate.
  const costed = measured.filter((s) => typeof s.usage!.costUsdEstimate === 'number');
  const cost = costed.reduce((acc, s) => acc + (s.usage!.costUsdEstimate ?? 0), 0);
  const value = (n: number) => (has ? fmtInt(n) : <span className="muted">{NOT_AVAILABLE}</span>);
  return (
    <div>
      {!untitled && (
        <div className="row" style={{ margin: '14px 0 6px' }}>
          <div className="section-title" style={{ margin: 0 }}>
            Token usage
          </div>
          {has && <Provenance kind="measured" />}
        </div>
      )}
      <div className="card col" style={{ gap: 8 }}>
        <dl className="kv">
          <dt>Input tokens</dt>
          <dd className="mono">{value(sum.input)}</dd>
          <dt>Output tokens</dt>
          <dd className="mono">{value(sum.output)}</dd>
          <dt>Cache-read tokens</dt>
          <dd className="mono">{value(sum.cacheRead)}</dd>
          <dt>Cache-write tokens</dt>
          <dd className="mono">{value(sum.cacheWrite)}</dd>
          <dt>Cost</dt>
          <dd>
            {costed.length ? (
              <span className="mono" title="Reported by the Claude Agent SDK for SDK-managed workers, since each worker process started. The SDK describes it as an estimate, not a bill.">
                ≈ ${cost.toFixed(4)} <span className="faint">(SDK estimate, {costed.length} SDK-managed session{costed.length === 1 ? '' : 's'})</span>
              </span>
            ) : (
              <span className="muted">{NOT_AVAILABLE}</span>
            )}
          </dd>
        </dl>
        <div className="small faint">
          {has
            ? `Measured from the Claude Code transcripts on the machines, summed over ${measured.length} of ${all.length} recorded session${all.length === 1 ? '' : 's'}${
                all.length - measured.length > 0 ? `; for the other ${all.length - measured.length} usage is not available, so the real total may be higher` : ''
              }.`
            : `Usage is measured from Claude Code transcripts on the machines. ${all.length ? `None of the ${all.length} recorded session${all.length === 1 ? ' has' : 's have'} a measurement` : 'There are no sessions yet'}, so no totals are shown.`}{' '}
          {costed.length
            ? 'The cost figure is the Claude Agent SDK’s own running estimate for SDK-managed workers only; interactive Claude Code sessions expose no cost, so it is not a total.'
            : 'Cost is not available because interactive Claude Code does not expose it; nothing here is estimated.'}
        </div>
      </div>
    </div>
  );
}

export function Timeline({ onClose }: { onClose: () => void }) {
  const events = useOffice((s) => s.events);
  const shown = useMemo(() => events.filter(isLoudEvent).slice(-40).reverse(), [events]);
  const go = (e: OrchestratorEvent) => {
    const st = useOffice.getState();
    if (e.taskId && st.tasks[e.taskId]) st.openPanel('task', e.taskId);
    else if (e.employeeId && st.employees[e.employeeId]) {
      st.focusEmployee(e.employeeId);
      onClose();
    }
  };
  return (
    <div>
      <div className="section-title">What happened</div>
      <div className="card pc-timeline" style={{ padding: '6px 0' }}>
        {shown.length === 0 && <div className="feed-item muted">Nothing has happened yet.</div>}
        {shown.map((e) => (
          <button key={e.id} className="feed-item" onClick={() => go(e)} title={`${e.summary}\n${e.type} · source: ${e.source.kind} · ${new Date(e.ts).toLocaleString()}`}>
            <span className="feed-time">{clock(e.ts)}</span>
            <span className={`feed-text ${eventTone(e)}`}>{e.summary}</span>
          </button>
        ))}
      </div>
      {shown.length > 0 && (
        <div className="small faint" style={{ marginTop: 4 }}>
          The last {shown.length} recorded event{shown.length === 1 ? '' : 's'}, newest first. Each comes from a hook, an employee's tool call, a machine observation or your own action.
        </div>
      )}
    </div>
  );
}

/** One window of an account as a bar with its figure above it. */
function Meter({ w, label }: { w: { usedPercent: number; resetsAt: string | null } | null; label: string }) {
  if (!w) return <span className="small muted">{NOT_AVAILABLE}</span>;
  const resets = (limitText(w) ?? '').split('·')[1]?.trim();
  return (
    <div className="cl-meter" title={w.resetsAt ? `Resets ${new Date(w.resetsAt).toLocaleString()}` : undefined}>
      <div className="cl-meter-top">
        <span>
          <span className="mono strong">{Math.round(w.usedPercent)}%</span>
          {/* Shown where the table has no header row (a narrow window). */}
          <span className="faint cl-meter-label"> {label}</span>
        </span>
        {resets && <span className="faint">{resets}</span>}
      </div>
      <Progress value={w.usedPercent} tone={w.usedPercent >= 90 ? 'bad' : w.usedPercent >= 70 ? 'warn' : 'good'} />
    </div>
  );
}

type Account = ReturnType<typeof useOffice.getState>['accounts'][number];

/**
 * The Claude accounts of the office, machine by machine: how much of each is used, who is on it, and — for an
 * owner — adding an account to a machine and moving people off one. A row opens for the details.
 */
export function ClaudeAccounts() {
  const accounts = useOffice((s) => s.accounts);
  const employees = useOffice((s) => s.employees);
  const hosts = useOffice((s) => s.hosts);
  const settings = useOffice((s) => s.settings);
  const can = useAccess();
  const [busy, run] = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [signing, setSigning] = useState<{ hostId: string; dir: string | null } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [lending, setLending] = useState<string | null>(null);
  useEffect(() => {
    void loadAccounts();
  }, []);
  const then = async <T,>(fn: () => Promise<T>, ok?: string) => {
    const r = await run(fn, ok);
    await loadAccounts();
    return r;
  };
  const ready = (a: Account) => !a.exhausted && a.loggedIn !== false;
  const used = (a: Account) => Math.max(a.fiveHour?.usedPercent ?? 0, a.sevenDay?.usedPercent ?? 0);
  // The office's own machines first, then members' computers; in a machine, the accounts people are on first.
  const groups = useMemo(() => {
    const byHost = new Map<string, Account[]>();
    for (const a of accounts) byHost.set(a.hostId, [...(byHost.get(a.hostId) ?? []), a]);
    return [...byHost.entries()]
      .map(([hostId, list]) => ({ host: hosts[hostId], hostId, list: [...list].sort((x, y) => Number(y.employeeIds.length > 0) - Number(x.employeeIds.length > 0) || used(y) - used(x)) }))
      .sort((x, y) => Number(!!x.host?.memberId) - Number(!!y.host?.memberId) || (x.host?.name ?? '').localeCompare(y.host?.name ?? ''));
  }, [accounts, hosts]);
  const people = new Set(accounts.flatMap((a) => a.employeeIds)).size;
  const spent = accounts.filter((a) => a.exhausted);
  const waiting = spent.reduce((n, a) => n + a.employeeIds.length, 0);

  if (accounts.length === 0) return <div className="card small muted">No employee is placed on a machine yet, so there is no Claude account to show.</div>;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="pc-stats">
        <Stat label="Accounts" value={accounts.length} />
        <Stat label="With room" value={accounts.filter(ready).length} />
        <Stat label="Used up" value={spent.length} tone={spent.length ? 'bad' : undefined} />
        <Stat label="Employees" value={people} />
      </div>
      {waiting > 0 && (
        <div className="pc-note">
          {waiting} employee{waiting === 1 ? ' is' : 's are'} on an account that is used up.{' '}
          {settings?.accountFailover === false ? 'Moving them by itself is switched off (Settings → Employees).' : 'They are moved as soon as another account on the same machine has room and somebody logged in.'}
        </div>
      )}

      {groups.map(({ host, hostId, list }) => (
        <div key={hostId}>
          <div className="row" style={{ marginBottom: 6 }}>
            <span className={`dot${host?.status === 'online' ? ' dot-good' : ''}`} />
            <span className="strong">{host?.name ?? 'Unknown machine'}</span>
            <span className="small faint grow">
              {list.length} account{list.length === 1 ? '' : 's'}
              {host?.status !== 'online' ? ' · offline' : ''}
            </span>
            {can.admin && host && !host.memberId && adding !== hostId && (
              <Button small disabled={host.status !== 'online'} title={host.status !== 'online' ? `${host.name} is offline` : 'Another Claude account for this machine, with an allowance of its own'} onClick={() => (setSigning(null), setAdding(hostId))}>
                Add an account…
              </Button>
            )}
          </div>
          {adding === hostId && host && <div style={{ marginBottom: 10 }}><AddAccount host={host} onClose={() => setAdding(null)} /></div>}
          {signing?.hostId === hostId && host && <div style={{ marginBottom: 10 }}><SignIn key={signing.dir ?? 'default'} host={host} dir={signing.dir} onClose={() => setSigning(null)} /></div>}
          <div className="cl-table">
            <div className="cl-row cl-head">
              <span>Account</span>
              <span>5 hours used</span>
              <span>This week used</span>
              <span>Employees</span>
              <span />
            </div>
            {list.map((a) => {
              const who = a.employeeIds.map((id) => employees[id]).filter((e): e is NonNullable<typeof e> => !!e);
              const added = !!a.configDir && !!host?.claudeAccounts?.includes(a.configDir);
              // Lent to this machine by an owner (docs/ACCOUNTS.md, "Lending an account to another machine").
              const lentHere = a.configDir ? host?.lent?.[a.configDir] : undefined;
              const borrowers = Object.values(hosts).filter((x) => x.id !== a.hostId && x.status === 'online').sort((x, y) => x.name.localeCompare(y.name));
              const others = list.filter((x) => x.key !== a.key && ready(x));
              const isOpen = open === a.key;
              // Signing in from here: a Claude login on one of the office's own machines that is in the office now.
              const canSignIn = !providerName(a) && !!host && !host.memberId && host.status === 'online';
              const name = accountName(a, host);
              const service = providerName(a);
              return (
                <div key={a.key} className={`claude-account${isOpen ? ' cl-open' : ''}`}>
                  <div className="cl-row cl-click" role="button" tabIndex={0} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : a.key)} onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && (ev.preventDefault(), setOpen(isOpen ? null : a.key))}>
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span className="strong truncate">{name}</span>
                        {a.exhausted && <Badge tone="bad">used up</Badge>}
                        {a.loggedIn === false && name !== NOT_SIGNED_IN && <Badge tone="warn">{service ? 'no key' : 'nobody signed in'}</Badge>}
                      </div>
                      <div className="small faint truncate">{[service && service !== name ? service : null, service ? 'with an API key' : null, a.organization, a.configDir ?? 'the machine\'s default login'].filter((x) => !!x && x !== name).join(' · ')}</div>
                    </div>
                    {a.reportedAt ? (
                      <>
                        <Meter w={a.fiveHour} label="of 5 hours" />
                        <div className="col" style={{ gap: 4, minWidth: 0 }}>
                          <Meter w={a.sevenDay} label="of the week" />
                          {/* A model's own week (Fable's): beside the week for all models, when anything is known of it. */}
                          {Object.entries(a.modelWeeks ?? {}).map(([family, w]) => (
                            <div key={family} className={`cl-model-week${w.usedPercent >= 99 ? ' bad' : w.usedPercent >= 80 ? ' warn' : ''}`} data-model-week={family} title={`${w.from === 'refused' ? `Claude refused a turn for the limit of ${family}; until it lifts, those who think with ${family} on this account go on with the next model.` : `The limit of ${family} alone, as Claude Code reports it.`}${w.resetsAt ? ` Resets ${new Date(w.resetsAt).toLocaleString()}.` : ''}`}>
                              <span className="cl-model-name">{family[0]!.toUpperCase() + family.slice(1)} limit</span>
                              <span className="mono">{w.usedPercent >= 99 ? 'used up' : `${Math.round(w.usedPercent)}%`}</span>
                              <span className="faint">{(limitText(w) ?? '').split('·')[1]?.trim() ?? ''}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <span className="small muted cl-span2" title="The figures come from Claude Code in a running session; they appear the next time an employee on this account starts one.">
                        {service ? 'An API key: no allowance is reported' : a.loggedIn === false ? 'Waiting for somebody to sign in' : 'Not reported yet'}
                      </span>
                    )}
                    <div className="cl-people" aria-label={who.length ? `used by ${who.map((e) => e.name).join(', ')}` : 'used by nobody'} title={who.map((e) => e.name).join(', ') || 'Nobody is on this account'}>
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
                      <div className="small faint">
                        {a.reportedAt
                          ? `Reported ${timeAgo(a.reportedAt)}${a.reportedBy && employees[a.reportedBy] ? ` by ${employees[a.reportedBy]!.name}'s session` : ''}.`
                          : a.loggedIn === false
                            ? 'Nobody is logged in to Claude Code in this folder yet. Nobody is moved here before somebody is.'
                            : 'Not reported yet. The figures appear the next time an employee on this account starts a session.'}
                      </div>
                      {can.admin && moving === a.key && who.length > 0 && (
                        <MoveTo
                          from={a}
                          targets={list.filter((x) => x.key !== a.key)}
                          who={who}
                          host={host}
                          onDone={() => (setMoving(null), void loadAccounts())}
                        />
                      )}
                      {a.spentUntil && Date.parse(a.spentUntil) > Date.now() && <div className="small warn">Claude refused a turn on this account for its limit; it counts as used up until {new Date(a.spentUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</div>}
                      {lentHere && (
                        <div className="small" data-lent-from>
                          <span className="muted">Lent from</span> {lentHere.fromHost}{lentHere.email ? ` (${lentHere.email})` : ''}, {timeAgo(lentHere.at)}. A login of this machine&apos;s own, with that account&apos;s allowance; <em>Return</em> deletes it here.
                        </div>
                      )}
                      {can.admin && lending === a.key && (
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-lend-to>
                          <span className="small muted">Lend to</span>
                          {borrowers.length === 0 && <span className="small faint">no other machine is online</span>}
                          {borrowers.map((b) => (
                            <Button
                              key={b.id}
                              small
                              disabled={busy}
                              title={`${b.name} signs in to this account in a folder of its own (you sign in once, on the page it gives); its people can then work on it`}
                              onClick={() =>
                                void then(() => api<{ dir: string }>('POST', `/hosts/${b.id}/accounts/lend`, { service: 'claude', fromHostId: a.hostId, fromDir: a.configDir }), `Lent to ${b.name}: sign in there`).then((r) => {
                                  setLending(null);
                                  if (r) setSigning({ hostId: b.id, dir: r.dir });
                                })
                              }
                            >
                              {b.name}
                            </Button>
                          ))}
                        </div>
                      )}
                      {can.admin && (
                        <div className="row" style={{ gap: 6 }}>
                          {!lentHere && a.loggedIn !== false && (
                            <Button small variant="ghost" disabled={busy} aria-expanded={lending === a.key} title="Let another machine of the office use this account too: it signs in to it with a login of its own" onClick={() => setLending(lending === a.key ? null : a.key)} data-lend-open>
                              Lend to…
                            </Button>
                          )}
                          {lentHere && (
                            <Button small variant="ghost" disabled={busy} title="Its people go back to this machine's own login, and this machine's login to the account is deleted" onClick={() => void then(() => api<{ moved: number; deleted: boolean }>('POST', `/hosts/${a.hostId}/accounts/return`, { dir: a.configDir }), 'Returned')} data-lend-return>
                              Return
                            </Button>
                          )}
                          {canSignIn && (
                            <Button small variant={a.loggedIn === false ? 'primary' : undefined} disabled={busy} title="Claude Code's own sign-in, on that machine, shown here: a link to open and a code to paste" onClick={() => (setAdding(null), setSigning({ hostId: a.hostId, dir: a.configDir }))} data-sign-in-open>
                              {a.loggedIn === false ? 'Sign in…' : 'Sign in again…'}
                            </Button>
                          )}
                          {who.length > 0 && list.length > 1 && (
                            <Button small variant={moving === a.key ? 'primary' : undefined} disabled={busy} aria-expanded={moving === a.key} title="Choose the account to put them on" onClick={() => setMoving(moving === a.key ? null : a.key)} data-move-open>
                              Move {who.length === 1 ? who[0]!.name : `these ${who.length}`} to…
                            </Button>
                          )}
                          {who.length > 0 && others.length > 0 && (
                            <Button small variant="ghost" disabled={busy} title="The office puts each of them on the account of this machine with the most room, spread over them, and starts their sessions again there" onClick={() => void then(() => api<{ moved: number }>('POST', `/hosts/${a.hostId}/accounts/move`, { from: a.configDir }), 'Moved to the accounts with the most room')}>
                              Let the office choose
                            </Button>
                          )}
                          {added && !lentHere && who.length === 0 && (
                            <Button small variant="ghost" disabled={busy} title="Takes the account off the office's list. Nothing on the machine is deleted." onClick={() => void then(() => api('DELETE', `/hosts/${a.hostId}/accounts?dir=${encodeURIComponent(a.configDir!)}`), 'Account removed from the list')}>
                              Remove from the list
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <div className="small faint">
        The percentages are Claude Code's own for a subscription account; an account billed by API key reports none.{' '}
        {settings?.accountFailover === false ? 'An employee whose account runs out waits for it to reset (Settings → Employees).' : 'When an account runs out, its employees go on working on another account of the same kind on the same machine.'}
      </div>
    </div>
  );
}

/**
 * Choosing where the people of an account go (T-1572, docs/ACCOUNTS.md "Moving people by hand"): who of them (all
 * ticked at first), and the account — each of the machine's other accounts with who is signed in, its 5 hours and its
 * week with when they reset, and who is on it already. One click on an account moves them there; their sessions start
 * again on it between turns, with the same conversation.
 */
function MoveTo({ from, targets, who, host, onDone }: { from: Account; targets: Account[]; who: Array<{ id: string; name: string }>; host: Host | undefined; onDone: () => void }) {
  const [pick, setPick] = useState<Set<string>>(() => new Set(who.map((e) => e.id)));
  const [busy, run] = useAction();
  const employees = useOffice((s) => s.employees);
  const pct = (w: Account['fiveHour']) => (w ? `${Math.round(w.usedPercent)}%` : '–');
  const resets = (w: Account['fiveHour']) => (w ? ((limitText(w) ?? '').split('·')[1]?.trim() ?? '') : '');
  const sorted = [...targets].sort((x, y) => Number(!!x.exhausted) - Number(!!y.exhausted) || Math.max(x.fiveHour?.usedPercent ?? 70, x.sevenDay?.usedPercent ?? 70) - Math.max(y.fiveHour?.usedPercent ?? 70, y.sevenDay?.usedPercent ?? 70));
  const names = who.filter((e) => pick.has(e.id)).map((e) => e.name);
  return (
    <div className="cl-move col" data-move-to>
      <div className="small strong">Move {names.length === who.length && who.length > 1 ? `all ${who.length}` : names.join(', ') || 'nobody'} from {accountName(from, host)} to:</div>
      {who.length > 1 && (
        <div className="cl-move-who" role="group" aria-label="Who to move">
          {who.map((e) => (
            <label key={e.id} className="cl-move-person">
              <input type="checkbox" checked={pick.has(e.id)} onChange={(ev) => setPick((p) => { const n = new Set(p); if (ev.target.checked) n.add(e.id); else n.delete(e.id); return n; })} />
              <span>{e.name}</span>
            </label>
          ))}
        </div>
      )}
      <div className="cl-targets">
        {sorted.map((t) => {
          const on = t.employeeIds.map((id) => employees[id]?.name).filter(Boolean) as string[];
          const service = providerName(t);
          return (
            <button
              key={t.key}
              type="button"
              className={`cl-target${t.exhausted ? ' cl-target-out' : ''}`}
              disabled={busy || !pick.size}
              data-move-target={t.configDir ?? 'default'}
              onClick={() => void run(() => api<{ moved: number }>('POST', `/hosts/${from.hostId}/accounts/move`, { to: t.configDir, employeeIds: [...pick] }), `${names.join(', ')} → ${accountName(t, host)}`).then(onDone)}
            >
              <span className="cl-target-name">
                <span className="strong truncate">{accountName(t, host)}</span>
                {t.exhausted && <Badge tone="bad">used up</Badge>}
                {t.loggedIn === false && <Badge tone="warn">{service ? 'no key' : 'nobody signed in'}</Badge>}
                {service && <Badge>{service}</Badge>}
              </span>
              <span className="small faint truncate">{t.configDir ?? "the machine's default login"}</span>
              <span className="cl-target-figures small">
                <span>
                  5 h <b className="mono">{pct(t.fiveHour)}</b> <span className="faint">{resets(t.fiveHour)}</span>
                </span>
                <span>
                  week <b className="mono">{pct(t.sevenDay)}</b> <span className="faint">{resets(t.sevenDay)}</span>
                </span>
              </span>
              {t.reportedAt && Date.now() - Date.parse(t.reportedAt) > 2 * 3600_000 && (
                <span className="small warn" title="Figures come from sessions running on the account; nobody has run on it since. They may be much higher now.">
                  As of {timeAgo(t.reportedAt)} — may be out of date
                </span>
              )}
              <span className="small muted truncate">{on.length ? `On it: ${on.join(', ')}` : 'Nobody on it'}</span>
            </button>
          );
        })}
      </div>
      <div className="small faint">Their sessions start again on the account you choose, between turns, with the same conversation.</div>
    </div>
  );
}

/** The three steps of a sign-in, read from what its terminal shows: a link to open, a code to give back, done. */
const KEYS: Array<[string, string, string]> = [['up', '↑', 'Up'], ['down', '↓', 'Down'], ['enter', 'Enter', 'Enter'], ['escape', 'Esc', 'Escape']];

/**
 * Signing in to a Claude account without leaving the office (docs/ACCOUNTS.md, "Signing in from the office").
 * Claude Code's own sign-in runs on the machine; this shows what it shows and passes on what is typed here: it gives
 * a link, the link is opened in this computer's browser, and the code that page gives is pasted back.
 * `dir` null with `fresh`: a new account, whose folder the office chooses; `dir` null without it: the machine's default login.
 */
function SignIn({ host, dir, fresh = false, onClose }: { host: Host; dir: string | null; fresh?: boolean; onClose: () => void }) {
  const [login, setLogin] = useState<AccountLogin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const wasSignedIn = useRef(false);
  const where = login?.dir ?? dir;
  const q = where ? `?dir=${encodeURIComponent(where)}` : '';
  // Started once, when the sheet opens; from then on its terminal is looked at every second and a half.
  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let at: string | null = dir;
    const look = async () => {
      try {
        const res = await api<AccountLogin>('GET', `/hosts/${host.id}/accounts/login${at ? `?dir=${encodeURIComponent(at)}` : ''}`);
        if (over) return;
        setLogin(res);
        setError(null);
      } catch (e) {
        if (!over) setError((e as Error).message);
      }
      if (!over) timer = setTimeout(look, 1500);
    };
    void (async () => {
      try {
        const res = await api<AccountLogin>('POST', `/hosts/${host.id}/accounts/login`, { dir, fresh });
        if (over) return;
        at = res.dir;
        wasSignedIn.current = res.account.loggedIn;
        setLogin(res);
        void loadAccounts();
        timer = setTimeout(look, 1200);
      } catch (e) {
        if (!over) setError((e as Error).message);
      }
    })();
    return () => {
      over = true;
      if (timer) clearTimeout(timer);
      // Whatever was left of the sign-in is put away with the sheet.
      void api('DELETE', `/hosts/${host.id}/accounts/login${at ? `?dir=${encodeURIComponent(at)}` : ''}`).catch(() => undefined);
      void loadAccounts();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host.id, dir, fresh]);
  const send = async (payload: { text?: string; key?: string }) => {
    setSending(true);
    try {
      setLogin(await api<AccountLogin>('POST', `/hosts/${host.id}/accounts/login/input`, { dir: where, ...payload }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(false);
  };
  const link = login ? signInLink(login.lines) : null;
  // Signed in: somebody is, now — and, for an account somebody was signed in to already when this began (signing in
  // again), only once the sign-in itself has finished.
  const signedIn = !!login?.account.loggedIn && (wasSignedIn.current ? !login.running : true);
  const stopped = !!login && !login.running && !signedIn;
  // The list under the sheet says so too, as soon as it is true.
  useEffect(() => {
    if (signedIn) void loadAccounts();
  }, [signedIn]);
  return (
    <div className="k-sheet" data-sign-in={where ?? 'default'}>
      <div className="k-sheet-head">
        <div className="k-title">{fresh ? `A new Claude account on ${host.name}` : `Sign in to Claude on ${host.name}`}</div>
        <Button small variant="ghost" onClick={onClose}>
          {signedIn ? 'Done' : 'Cancel'}
        </Button>
      </div>
      {error && <div className="k-note k-bad">{error}</div>}
      {signedIn ? (
        <div className="k-text" data-signed-in>
          <b>{login!.account.email ?? 'Somebody'}</b> is signed in{login!.account.organization ? ` (${login!.account.organization})` : ''}. The account is ready: put an employee on it in their settings, and when another account of this machine runs out its employees go on working here.
        </div>
      ) : !login ? (
        !error && <div className="k-text">Starting the sign-in on {host.name}…</div>
      ) : (
        <>
          <ol className="cl-steps">
            <li className={link ? 'cl-step-on' : ''}>
              <span>
                <b>Open the sign-in page</b> in your browser and sign in with the Claude account you want here.
              </span>
              {link ? (
                <span className="row" style={{ gap: 6 }}>
                  <a className="btn btn-primary btn-sm" href={link} target="_blank" rel="noopener noreferrer" data-sign-in-link>
                    Open the sign-in page
                  </a>
                  <Button small variant="ghost" onClick={() => void copyText(link, 'Link copied')}>
                    Copy the link
                  </Button>
                </span>
              ) : (
                <span className="k-sub">{stopped ? 'The sign-in ended before it gave a link — see below.' : 'Waiting for Claude Code to give the link…'}</span>
              )}
            </li>
            <li>
              <span>
                <b>Paste the code</b> the page gives you when you have signed in.
              </span>
              <form
                className="row"
                style={{ gap: 6 }}
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (!code.trim()) return;
                  void send({ text: code.trim(), key: 'enter' });
                  setCode('');
                }}
              >
                <input className="mono grow" value={code} onChange={(ev) => setCode(ev.target.value)} placeholder="The code from the page" spellCheck={false} autoComplete="off" aria-label="Sign-in code" style={{ minWidth: 200 }} />
                <Button small type="submit" disabled={sending || !code.trim() || !login.running}>
                  Send
                </Button>
              </form>
            </li>
          </ol>
          <div>
            <div className="k-label">What Claude Code shows on {host.name}</div>
            <pre className="cl-term" data-sign-in-screen aria-live="polite">
              {login.lines.filter((l, i, all) => l.trim() || (all[i - 1] ?? '').trim()).slice(-14).join('\n') || (login.running ? '…' : 'Nothing: the sign-in is not running.')}
            </pre>
            <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              <span className="k-sub">If it asks you to choose something:</span>
              {KEYS.map(([key, label, name]) => (
                <button key={key} type="button" className="k-quiet" disabled={sending || !login.running} onClick={() => void send({ key })} aria-label={`Press ${name}`}>
                  {label}
                </button>
              ))}
              {stopped && (
                <Button small onClick={() => void api<AccountLogin>('POST', `/hosts/${host.id}/accounts/login`, { dir: where }).then(setLogin, (e) => setError((e as Error).message))}>
                  Start the sign-in again
                </Button>
              )}
            </div>
          </div>
          <div className="k-sub" style={{ whiteSpace: 'normal' }}>
            The sign-in is Claude Code&apos;s own, on {host.name}; the office passes on what you type and keeps none of it.{where ? ` The account's folder there is ${where}.` : ''}
          </div>
        </>
      )}
    </div>
  );
}

type Service = 'zai' | 'deepseek' | 'openai';
/** What the window says about each service an account can run on (Claude Code with another service's models). */
const SERVICES: Record<Service, { name: string; what: string; keyFrom: { href: string; label: string } | null; proxy: boolean; modelHint: string; models: string }> = {
  zai: { name: 'Z.AI', what: "Claude Code can run on Z.AI's GLM models instead of Anthropic's (their GLM Coding Plan).", keyFrom: { href: 'https://z.ai/manage-apikey/apikey-list', label: 'z.ai → API keys' }, proxy: false, modelHint: "a model's name at Z.AI", models: 'Z.AI chooses when these are empty' },
  deepseek: { name: 'DeepSeek', what: "Claude Code can run on DeepSeek's models: DeepSeek answers Claude Code itself (its Anthropic-compatible API).", keyFrom: { href: 'https://platform.deepseek.com/api_keys', label: 'platform.deepseek.com → API keys' }, proxy: false, modelHint: 'deepseek-chat, deepseek-reasoner…', models: 'deepseek-chat for all three when these are empty' },
  openai: { name: 'OpenAI', what: "Claude Code can run on OpenAI's models through a proxy on the machine that speaks Anthropic's API to Claude Code and OpenAI's to OpenAI — LiteLLM or claude-code-router, set up there with your OpenAI key. The office points the account at it.", keyFrom: null, proxy: true, modelHint: 'the model name the proxy knows (gpt-…)', models: 'the proxy chooses when these are empty' },
};

/**
 * An account on another service's models — Z.AI's GLM Coding Plan, DeepSeek, or OpenAI through a proxy: Claude Code
 * on that account talks to that service with an API key instead of a Claude login. The key is written into the
 * account's own folder on the machine and nowhere else. Everything the office gives an employee (hooks, tools, the
 * central context) is Claude Code's, so it is the same on any of these.
 */
function ServiceAccount({ host, service, onClose }: { host: Host; service: Service; onClose: () => void }) {
  const about = SERVICES[service];
  const [token, setToken] = useState('');
  const [baseUrl, setBaseUrl] = useState(about.proxy ? 'http://127.0.0.1:4000' : '');
  const [models, setModels] = useState({ opus: '', sonnet: '', haiku: '' });
  const [made, setMade] = useState<AccountInfo | null>(null);
  const [busy, run] = useAction();
  const add = async () => {
    const named = models.opus.trim() || models.sonnet.trim() || models.haiku.trim();
    const res = await run(() => api<AccountInfo>('POST', `/hosts/${host.id}/accounts/provider`, { provider: service, token: token.trim(), ...(about.proxy ? { baseUrl: baseUrl.trim() } : {}), ...(named ? { models } : {}) }));
    if (res) {
      setMade(res);
      setToken('');
    }
    await loadAccounts();
  };
  const ready = !!token.trim() && (!about.proxy || !!baseUrl.trim());
  return (
    <div className="k-sheet" data-zai-account={service === 'zai' ? '' : undefined} data-service-account={service}>
      <div className="k-sheet-head">
        <div className="k-title">
          A {about.name} account on {host.name}
        </div>
        <Button small variant="ghost" onClick={onClose}>
          {made ? 'Done' : 'Cancel'}
        </Button>
      </div>
      {made ? (
        <div className="k-text" data-zai-made={service === 'zai' ? '' : undefined} data-service-made={service}>
          The account is there (<span className="mono">{made.dir}</span>). Put an employee on it in their settings — <b>Claude account → {about.name}</b>: their session then runs on {about.name}&apos;s models, with the same tools and the same central context. Nobody is moved onto it or off it by the office itself.
        </div>
      ) : (
        <form
          className="k-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (ready) void add();
          }}
        >
          <div className="k-text">
            {about.what}{' '}
            {about.keyFrom ? (
              <>
                It needs an API key from{' '}
                <a href={about.keyFrom.href} target="_blank" rel="noopener noreferrer">
                  {about.keyFrom.label}
                </a>
                .{' '}
              </>
            ) : null}
            The key is written into the account&apos;s folder on {host.name} and is not kept in the office.
          </div>
          {about.proxy && (
            <label className="field">
              <span className="field-label">The proxy&apos;s address on {host.name}</span>
              <input className="mono" value={baseUrl} onChange={(ev) => setBaseUrl(ev.target.value)} placeholder="http://127.0.0.1:4000" spellCheck={false} aria-label="Proxy address" data-service-url />
            </label>
          )}
          <label className="field">
            <span className="field-label">{about.proxy ? "The proxy's key" : 'API key'}</span>
            <input type="password" className="mono" value={token} onChange={(ev) => setToken(ev.target.value)} placeholder={about.proxy ? 'The key the proxy expects (its master key)' : `Your ${about.name} API key`} spellCheck={false} autoComplete="off" aria-label={`${about.name} API key`} />
          </label>
          <More summary={`Which models (${about.models})`}>
            <div className="grid3" style={{ marginTop: 10 }}>
              {(['opus', 'sonnet', 'haiku'] as const).map((k) => (
                <label key={k} className="field">
                  <span className="field-label">Instead of {k}</span>
                  <input className="mono" value={models[k]} onChange={(ev) => setModels({ ...models, [k]: ev.target.value })} placeholder={about.modelHint} spellCheck={false} aria-label={`Model instead of ${k}`} />
                </label>
              ))}
            </div>
            <div className="k-sub" style={{ whiteSpace: 'normal', marginTop: 8 }}>
              An employee&apos;s model in the office is still called opus, sonnet or haiku; here you can say which of {about.name}&apos;s models each of those means.
            </div>
          </More>
          <div className="k-actions">
            <Button small variant="primary" type="submit" disabled={busy || !ready}>
              Add the account
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Another account for a machine: a Claude subscription signed in to from here, or another service's models with an API key. */
function AddAccount({ host, onClose }: { host: Host; onClose: () => void }) {
  const [kind, setKind] = useState<'claude' | Service | null>(null);
  if (kind === 'claude') return <SignIn host={host} dir={null} fresh onClose={onClose} />;
  if (kind) return <ServiceAccount host={host} service={kind} onClose={onClose} />;
  return (
    <div className="k-sheet" data-add-account>
      <div className="k-sheet-head">
        <div className="k-title">Add an account to {host.name}</div>
        <Button small variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
      <div className="k-options">
        <button className="k-option" onClick={() => setKind('claude')} data-add-claude>
          <strong>A Claude account</strong>
          <span>A subscription with an allowance of its own (Pro, Max, Team). You sign in right here: open a link, sign in, paste the code. Nothing to do on the machine.</span>
        </button>
        <button className="k-option" onClick={() => setKind('zai')} data-add-zai>
          <strong>Z.AI — GLM Coding Plan</strong>
          <span>Claude Code running on Z.AI&apos;s models, with an API key from z.ai. For employees you choose to put on it.</span>
        </button>
        <button className="k-option" onClick={() => setKind('deepseek')} data-add-deepseek>
          <strong>DeepSeek</strong>
          <span>Claude Code running on DeepSeek&apos;s models, with an API key from DeepSeek. For employees you choose to put on it.</span>
        </button>
        <button className="k-option" onClick={() => setKind('openai')} data-add-openai>
          <strong>OpenAI — through a proxy</strong>
          <span>Claude Code running on OpenAI&apos;s models through LiteLLM or claude-code-router on that machine, with an OpenAI API key. For a ChatGPT subscription, use <b>Connect ChatGPT</b> above instead.</span>
        </button>
      </div>
    </div>
  );
}
