/**
 * A one-time link to a vault value an owner asked an employee for (`/reveal#<ticket>`, docs/VAULT.md "To an owner,
 * through an employee"). The ticket is in the hash, which the browser never sends, and is taken out of the address at
 * once. The owner signs in here if this browser is not signed in (it is often a phone, from Telegram); the value is
 * shown once, for a minute, and is not kept anywhere on the page after that.
 */
import { useEffect, useRef, useState } from 'react';
import { ApiError, api, hasToken, serverBase, setToken } from '../lib/api.ts';

const SHOW_SECONDS = 60;

const page: React.CSSProperties = { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', background: '#0d1118', color: '#e8ecf3', font: '16px/1.5 system-ui, sans-serif', boxSizing: 'border-box' };
const card: React.CSSProperties = { width: '100%', maxWidth: '26rem', background: '#151b26', border: '1px solid #262f40', borderRadius: 12, padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' };
const input: React.CSSProperties = { font: 'inherit', padding: '0.6rem 0.75rem', borderRadius: 8, border: '1px solid #33405a', background: '#0d1118', color: 'inherit' };
const button: React.CSSProperties = { font: 'inherit', fontWeight: 600, padding: '0.6rem 1rem', borderRadius: 8, border: 'none', background: '#ffd166', color: '#1a1404', cursor: 'pointer' };
const quiet: React.CSSProperties = { color: '#94a0b4', margin: 0, fontSize: '0.92rem' };

export function RevealPage() {
  // Taken out of the address at once: it is not left in history, a screenshot, or a copied link.
  const ticket = useRef(window.location.hash.slice(1));
  useEffect(() => {
    if (window.location.hash) window.history.replaceState({}, '', '/reveal');
  }, []);
  const [signedIn, setSignedIn] = useState(hasToken());
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ name: string; value: string } | null>(null);
  const [left, setLeft] = useState(SHOW_SECONDS);
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState(false);

  const open = async () => {
    if (!ticket.current) return setError('This link has no ticket in it. Open the link exactly as it was sent to you.');
    setBusy(true);
    setError('');
    try {
      const got = await api<{ name: string; value: string }>('POST', '/vault/reveal-ticket', { ticket: ticket.current });
      ticket.current = '';
      setShown(got);
      setLeft(SHOW_SECONDS);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setSignedIn(false);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const signIn = async () => {
    if (busy || !username.trim() || !password) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${serverBase}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: username.trim(), password }) });
      const a = await res.json().catch(() => ({}));
      if (!res.ok || !a.token || a.kind === 'client') throw new Error(a?.error ?? 'That did not sign you in.');
      setPassword('');
      setToken(a.token);
      setSignedIn(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // The value is on the page for a minute, then gone.
  useEffect(() => {
    if (!shown) return;
    if (left <= 0) {
      setShown(null);
      setDone(true);
      return;
    }
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [shown, left]);

  const copy = async () => {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(shown.value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div style={page}>
      <main style={card} data-reveal>
        <h1 style={{ margin: 0, fontSize: '1.2rem' }}>From the office's vault</h1>
        {shown ? (
          <>
            <p style={quiet}>
              <strong style={{ color: '#e8ecf3' }}>{shown.name}</strong> — shown once, for {left} s more.
            </p>
            <code data-reveal-value style={{ display: 'block', padding: '0.75rem', borderRadius: 8, background: '#0d1118', border: '1px solid #ffd166', wordBreak: 'break-all', userSelect: 'all', fontSize: '1rem' }}>
              {shown.value}
            </code>
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button type="button" style={button} onClick={() => void copy()}>
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button type="button" style={{ ...button, background: '#262f40', color: '#e8ecf3' }} onClick={() => (setShown(null), setDone(true))}>
                Hide
              </button>
            </div>
          </>
        ) : done ? (
          <p style={quiet}>Hidden. The link is used up; to see it again, ask again or open the vault in the office.</p>
        ) : !signedIn ? (
          <form
            style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}
            onSubmit={(e) => {
              e.preventDefault();
              void signIn();
            }}
          >
            <p style={quiet}>Sign in as yourself to open it: it opens only for the owner who asked.</p>
            <input style={input} autoComplete="username" placeholder="Name" value={username} onChange={(e) => setUsername(e.target.value)} />
            <input style={input} type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="submit" style={button} disabled={busy}>
              Sign in
            </button>
          </form>
        ) : (
          <>
            <p style={quiet}>A value you asked an employee for. It opens once, for you only, and is on the record.</p>
            <button type="button" style={button} disabled={busy} onClick={() => void open()}>
              Show it
            </button>
          </>
        )}
        {error && (
          <p role="alert" style={{ margin: 0, color: '#ff8a80' }}>
            {error}
          </p>
        )}
      </main>
    </div>
  );
}
