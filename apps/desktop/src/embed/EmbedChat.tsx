/**
 * External Rent's chat page (`docs/EMBED.md`): `/embed/<key>` — what the loader on a website puts in a frame, or a page
 * of its own when the address is opened directly (a link to the chat).
 *
 * The visitor is a token the office gives the first time they write (`POST /embed/v1/:key/visitors`). In a frame the
 * website's page keeps it (the loader, in the site's own storage: a browser may keep nothing for a frame of another
 * site) and hands it over on `init`; at its own address the page keeps it itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatView } from './ChatView.tsx';
import { isToChat, mergeLines, withDelivery, type ChatConfig, type ChatLine, type ChatLive, type FromChat, type ToChat } from './protocol.ts';

const keyOf = () => decodeURIComponent(window.location.pathname.split('/')[2] ?? '');
const store = (k: string) => `orch.embed.${k}`;
const read = (k: string): string | null => {
  try {
    return localStorage.getItem(store(k));
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v) localStorage.setItem(store(k), v);
    else localStorage.removeItem(store(k));
  } catch {
    /* a frame of another site may keep nothing */
  }
};

class Failed extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<T> {
  const res = await fetch(`/embed/v1/${encodeURIComponent(keyOf())}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Failed(res.status, data.error ?? 'Something went wrong. Please try again.');
  return data;
}

export function EmbedChat() {
  const key = keyOf();
  const framed = window.parent !== window;
  const [config, setConfig] = useState<ChatConfig | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(!framed);
  const [mode, setMode] = useState<'bubble' | 'inline'>('inline');
  const [ready, setReady] = useState(!framed);
  const [dark, setDark] = useState(() => !!window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<ChatLive | null>(null);
  const token = useRef<string | null>(null);
  const name = useRef<string | null>(null);
  const page = useRef<string | null>(framed ? null : window.location.href);
  const last = useRef<string>('');
  const unread = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;

  const tell = useCallback((m: FromChat) => {
    if (framed) window.parent.postMessage(m, '*');
  }, [framed]);

  const setToken = useCallback(
    (t: string | null) => {
      token.current = t;
      write(key, t);
      tell({ orch: 'token', token: t });
    },
    [key, tell],
  );

  // The page around it (the loader) says who the visitor is and how the chat is shown; alone, it starts by itself.
  useEffect(() => {
    document.documentElement.classList.add('oe-page');
    if (!framed) document.documentElement.classList.add('oe-page-alone');
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onScheme = () => setDark(!!mq?.matches);
    mq?.addEventListener?.('change', onScheme);
    if (!framed) {
      token.current = read(key);
      return () => mq?.removeEventListener?.('change', onScheme);
    }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || !isToChat(e.data)) return;
      const m = e.data as ToChat;
      if (m.orch === 'init') {
        token.current = m.token ?? read(key);
        name.current = m.name;
        page.current = m.page;
        setMode(m.mode);
        setOpen(m.open || m.mode === 'inline');
        setReady(true);
      } else if (m.orch === 'open') setOpen(true);
      else if (m.orch === 'close') setOpen(false);
      else if (m.orch === 'name') {
        name.current = m.name;
        if (token.current) void call('PATCH', '/visitor', { name: m.name }, token.current).catch(() => undefined);
      } else if (m.orch === 'send') void sendRef.current(m.text);
    };
    window.addEventListener('message', onMessage);
    tell({ orch: 'ready' });
    // A page that never says anything (opened in a frame by something else than the loader): it starts by itself.
    const alone = window.setTimeout(() => setReady((r) => (r ? r : ((token.current = read(key)), true))), 1500);
    return () => {
      window.removeEventListener('message', onMessage);
      mq?.removeEventListener?.('change', onScheme);
      window.clearTimeout(alone);
    };
  }, [framed, key, tell]);

  // How it looks and who answers; asked again now and then (whether they are free, resting, closed).
  useEffect(() => {
    let gone = false;
    const load = () =>
      call<ChatConfig>('GET', '/config').then(
        (c) => {
          if (gone) return;
          setConfig(c);
          setMissing(null);
          document.title = c.title;
        },
        (e: Failed) => !gone && e.status === 404 && setMissing(e.message),
      );
    void load();
    const t = window.setInterval(load, 30_000);
    return () => {
      gone = true;
      window.clearInterval(t);
    };
  }, []);

  // The conversation: asked for often while it is open, seldom while it is shut (an answer still comes, marked unread).
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    let timer = 0;
    const pull = async () => {
      if (gone) return;
      if (token.current) {
        try {
          const r = await call<{ agent: ChatConfig['agent']; live?: ChatLive | null; paused: boolean; lines: ChatLine[]; pending: ChatLine[]; whole: boolean }>('GET', `/chat?after=${encodeURIComponent(last.current)}${page.current ? `&page=${encodeURIComponent(page.current.slice(0, 400))}` : ''}`, undefined, token.current);
          if (gone) return;
          const fresh = r.lines;
          if (fresh.length) last.current = fresh[fresh.length - 1]!.id;
          setLines((shown) => withDelivery(mergeLines(shown, fresh, r.whole), r.pending));
          setConfig((c) => (c ? { ...c, agent: r.agent, paused: r.paused } : c));
          setLive(r.live ?? null);
          // (What came while the chat was shut is counted for the round button; the first answer of all is not news.)
          const theirs = fresh.filter((l) => l.from !== 'visitor');
          if (!r.whole) for (const l of theirs) tell({ orch: 'message', line: { from: l.from as 'agent' | 'note', text: l.text, ts: l.ts } });
          if (!r.whole && theirs.length && !openRef.current) {
            unread.current += theirs.length;
            tell({ orch: 'unread', count: unread.current });
          }
        } catch (e) {
          if ((e as Failed).status === 401) {
            setToken(null);
            setLines([]);
            last.current = '';
          }
        }
      }
      timer = window.setTimeout(pull, document.hidden ? 15_000 : openRef.current ? 1500 : 6000);
    };
    void pull();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [ready, setToken, tell]);

  useEffect(() => {
    if (open && unread.current) {
      unread.current = 0;
      tell({ orch: 'unread', count: 0 });
    }
  }, [open, tell]);

  useEffect(() => {
    if (config) tell({ orch: 'config', color: config.color, position: config.position, title: config.title });
  }, [config?.color, config?.position, config?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      setError(null);
      setBusy(true);
      try {
        if (!token.current) {
          const v = await call<{ token: string }>('POST', '/visitors', { name: name.current, page: page.current });
          setToken(v.token);
        }
        const line = await call<ChatLine>('POST', '/chat', { text }, token.current);
        last.current = line.id;
        setLines((shown) => mergeLines(shown, [line], false));
        return true;
      } catch (e) {
        if ((e as Failed).status === 401) setToken(null);
        setError(e instanceof Failed ? e.message : 'No connection. Please try again.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [setToken],
  );
  const sendRef = useRef(send);
  sendRef.current = send;

  if (missing) return <div className="oe-missing">{missing}</div>;
  if (!config) return null;
  const chat = <ChatView config={config} lines={lines} live={live} onSend={send} error={error} dark={dark} busy={busy} standalone={!framed} onClose={framed && mode === 'bubble' ? () => (setOpen(false), tell({ orch: 'close' })) : undefined} />;
  return framed ? chat : <div className="oe-alone-wrap">{chat}</div>;
}
