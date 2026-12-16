import { useEffect, useRef, useState } from 'react';
import type { CodexLogin, Host } from '@orchestrator/contracts';
import { Badge, Button } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { useOffice } from '../../lib/store.ts';
import { useAccess } from '../../lib/access.ts';
import { chatgptLine, deviceSignIn, planName } from '../../lib/chatgpt.ts';
import { copyText } from './company-shared.tsx';

/**
 * ChatGPT in Company → AI Providers (docs/CODEX.md, "Connecting ChatGPT from the office"): on each machine one may set
 * up — every machine for an owner (the office's, theirs and members' computers: the owner's word of 2026-12-16), one's
 * own computer for a member — whether ChatGPT is
 * connected, and **Connect ChatGPT…**: Codex installed by the office if it is missing, then Codex's own sign-in with
 * a code, all from this window.
 */
export function ChatGPTAccounts() {
  const hosts = useOffice((s) => s.hosts);
  const can = useAccess();
  const [open, setOpen] = useState<string | null>(null);
  if (can.visitor) return null;
  const mine = (h: Host) => !!can.me?.id && h.memberId === can.me.id;
  const rank = (h: Host) => (!h.memberId ? 0 : mine(h) ? 1 : 2);
  const list = Object.values(hosts)
    .filter((h) => h.status !== 'revoked' && (can.admin || mine(h)))
    // The office's machines, then one's own computer, then members' computers; online first.
    .sort((a, b) => rank(a) - rank(b) || Number(b.status === 'online') - Number(a.status === 'online') || a.name.localeCompare(b.name));
  const host = open ? hosts[open] : undefined;
  return (
    <section className="k-section" data-chatgpt>
      <div className="k-label section-title" style={{ margin: 0 }}>
        ChatGPT
      </div>
      <div className="k-sub" style={{ whiteSpace: 'normal' }}>
        Employees who think with your ChatGPT subscription, through OpenAI&apos;s Codex. Connect it once on a machine, then hire for it there.
      </div>
      {list.length === 0 ? (
        <div className="k-sub">{can.admin ? 'No machine of the office is in the office yet.' : 'Your computer is not in the office yet: set it up under My room first.'}</div>
      ) : (
        <div className="k-group">
          {list.map((h) => {
            const line = chatgptLine(h);
            const online = h.status === 'online';
            const canHire = line.state === 'connected' && !!h.info?.runtimes?.includes('codex_managed');
            return (
              <div key={h.id} className="k-row k-row-sm" data-chatgpt-host={h.id} data-chatgpt-state={line.state}>
                <span className="k-main">
                  <span className="k-title k-title-sm">
                    {h.name}
                    {mine(h) ? <span className="k-sub"> · your computer</span> : h.memberId && !(h.memberName && h.name.includes(h.memberName)) ? <span className="k-sub"> · {h.memberName ? `${h.memberName}'s computer` : "a member's computer"}</span> : null}
                    {!online ? <span className="k-sub"> · offline</span> : null}
                  </span>
                  <span className="k-sub">{line.text}</span>
                </span>
                <span className="row" style={{ gap: 6, flexShrink: 0 }}>
                  {line.state === 'connected' && <Badge tone="good">connected</Badge>}
                  {canHire && (
                    <Button small onClick={() => useOffice.getState().openPanel('team', `hire-chatgpt:${h.id}`, 'root')} data-chatgpt-hire>
                      Hire
                    </Button>
                  )}
                  <Button
                    small
                    variant={line.state === 'connected' ? undefined : 'primary'}
                    disabled={!online || line.state === 'unknown'}
                    title={!online ? `${h.name} is offline` : line.state === 'unknown' ? line.text : undefined}
                    onClick={() => setOpen(h.id)}
                    data-chatgpt-connect
                  >
                    {line.state === 'connected' ? 'Sign in again…' : 'Connect ChatGPT…'}
                  </Button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {host && <ConnectChatGPT key={host.id} host={host} onClose={() => setOpen(null)} />}
    </section>
  );
}

/**
 * Connecting ChatGPT on one machine. Codex missing: one button installs it (into the agent's own folder, with npm).
 * Then Codex's own device-code sign-in runs there: this shows the page and the code; the person signs in on the
 * page, Codex finishes by itself, and the machine can take ChatGPT employees at once.
 */
function ConnectChatGPT({ host, onClose }: { host: Host; onClose: () => void }) {
  const [login, setLogin] = useState<CodexLogin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The sign-in starts by itself once: when this opens on a machine with Codex and nobody signed in, or when the install ends.
  const started = useRef(false);
  const step = async (op: 'install' | 'start') => {
    setBusy(true);
    try {
      setLogin(await api<CodexLogin>('POST', `/hosts/${host.id}/codex/login`, { op }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = async () => {
      try {
        const res = await api<CodexLogin>('GET', `/hosts/${host.id}/codex/login`);
        if (over) return;
        setLogin(res);
        if (!started.current && res.codex.installed && !res.codex.signedIn && !res.running) {
          started.current = true;
          void step('start');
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
      void api('DELETE', `/hosts/${host.id}/codex/login`).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host.id]);

  const c = login?.codex;
  const installing = login?.what === 'install' && login.running;
  const signingIn = login?.what === 'sign-in';
  const { link, code } = deviceSignIn(signingIn ? login!.lines : []);
  // Signed in, and no sign-in running (one started for another account shows its steps until it ends).
  const connected = !!c?.signedIn && !login?.running;
  const signInEnded = signingIn && !login!.running && !c?.signedIn;
  const installFailed = login?.what === 'install' && !login.running && !c?.installed;
  const terminal = (login?.lines ?? []).filter((l, i, all) => l.trim() || (all[i - 1] ?? '').trim()).slice(-12).join('\n');

  return (
    <div className="k-sheet" data-chatgpt-connect-sheet={host.id} style={{ marginTop: 10 }}>
      <div className="k-sheet-head">
        <div className="k-title">Connect ChatGPT on {host.name}</div>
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
            <b>{c!.via === 'api-key' ? 'An OpenAI API key' : c!.email ?? 'Your ChatGPT account'}</b> is signed in{planName(c!.plan) ? ` (${planName(c!.plan)})` : ''}. {host.name} can now take employees who work with ChatGPT.
          </div>
          <div className="row" style={{ gap: 6 }}>
            <Button small variant="primary" onClick={() => useOffice.getState().openPanel('team', `hire-chatgpt:${host.id}`, 'root')} data-chatgpt-hire-now>
              Hire a ChatGPT employee
            </Button>
            <Button small variant="ghost" disabled={busy} onClick={() => void step('start')} data-chatgpt-other>
              Sign in with another account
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
                <Button small variant="primary" disabled={busy || installing} onClick={() => void step('install')} data-chatgpt-install>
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
              <b>Open the sign-in page</b> in your browser and sign in with your ChatGPT account.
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
              <Button small disabled={busy} onClick={() => void step('start')} data-chatgpt-restart>
                {signInEnded ? 'Start the sign-in again' : 'Start the sign-in'}
              </Button>
            )}
            {c?.installed && c.canInstall && !login.running && (
              <Button small variant="ghost" disabled={busy} title="Installs the newest Codex into the office's folder on that machine (an old Codex may not know the sign-in with a code)" onClick={() => void step('install')}>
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
