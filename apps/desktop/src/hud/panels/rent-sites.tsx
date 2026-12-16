/**
 * Access → Rent → Websites (`docs/EMBED.md`): the owner puts an employee on a website — as a chat button in the
 * corner, a chat in a place of the page, a JavaScript API or a plain HTTP API — and anybody who visits talks to them.
 *
 * Here: the websites (one line each); putting an employee on one (who, where, what for, how it looks — with the chat as
 * visitors will see it, drawn beside the form); and, opening a website, the code to paste, its look, its limits, what
 * the employee may do there, who came and what was said, pausing it, a new key, taking it down.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Appearance, RentLine, RentPerms, RentSite, RentVisitor } from '@orchestrator/contracts';
import { Avatar, Button, Markdown, clock, timeAgo } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { act, ask } from '../core.tsx';
import { Glyph } from '../glyph.tsx';
import { Select } from '../select.tsx';
import { copyText, onActivate } from './company-shared.tsx';
import { ActionMenu, EmptyArt, More } from './kit.tsx';
import { Perms } from './rent.tsx';
import { ChatView } from '../../embed/ChatView.tsx';
import type { ChatConfig, ChatLine } from '../../embed/protocol.ts';
import { TurnLive } from './turn-live.tsx';
import './rent-sites.css';

interface SiteAgent {
  employeeId: string;
  since: string;
  perms: RentPerms;
  name: string;
  title: string;
  appearance: Appearance | null;
  workingDir: string | null;
  state: string;
  online?: boolean;
}
export interface SiteRow {
  id: string;
  name: string;
  note: string;
  createdAt: string;
  revokedAt: string | null;
  lastLineAt: string | null;
  lines: number;
  visitors?: number;
  site?: RentSite | null;
  agents: SiteAgent[];
}
export interface SiteEmployee {
  id: string;
  name: string;
  title: string;
  appearance: Appearance;
  cannotSite?: string | null;
}

/** What may be switched for an employee on a website: never Teamwork, Files, Office work or a visitor's approval. */
const SITE_PERMS: Array<keyof RentPerms> = ['commands', 'edit', 'web', 'memory', 'vault', 'anywhere', 'autonomous'];
const SITE_ABOUT: Partial<Record<keyof RentPerms, string>> = {
  commands: 'Run shell commands in their folder — because a visitor asked. Off unless the site is for that',
  edit: 'Change files in their folder because a visitor asked. Off unless the site is for that',
  web: 'Fetch pages and search the web to answer visitors',
  memory: "Read and write the office's long memory — what visitors say could end up in it",
  vault: "Use the office's credentials while answering strangers",
  anywhere: 'Past their folder: the whole machine. Strangers steer it — think twice',
  autonomous: 'What the switches allow runs without your approval. Off: a step that needs approval waits for you (or a project manager), and the visitor sees that they are waiting',
};
const SWATCHES = ['#7c5cff', '#2f6fed', '#0ea5a4', '#16a34a', '#e8590c', '#e11d48', '#111827', '#d4a017'];

/** The look of a website's chat, as the form edits it. */
type Look = Pick<RentSite, 'title' | 'greeting' | 'color' | 'position' | 'theme' | 'launcher'>;

const SAMPLE: ChatLine[] = [
  { id: 's1', from: 'visitor', text: 'Hi! Do you ship to Germany?', ts: new Date().toISOString() },
  { id: 's2', from: 'agent', text: 'We do — orders to Germany arrive in **2–4 working days**, and shipping is free over €50.', ts: new Date().toISOString() },
];

/** The chat as visitors will see it, drawn from the form as it is now: the panel, and the round button under it. */
export function SitePreview({ look, agent, office }: { look: Look; agent: { name: string; title: string; appearance: Appearance | null } | null; office: string }) {
  const config: ChatConfig = { name: '', ...look, paused: false, office, agent: agent ? { ...agent, state: 'available', busy: false, doing: null, rest: null } : null };
  const [dark, setDark] = useState(() => !!window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  return (
    <div className={`site-preview site-preview-${look.position}`} data-site-preview>
      <div className="site-preview-bar">
        <span />
        <span />
        <span />
        <em>Preview</em>
        {look.theme === 'auto' && (
          <button type="button" className="site-preview-theme" onClick={() => setDark((d) => !d)} title="Auto follows the visitor's device: see it light or dark">
            {dark ? 'Dark device' : 'Light device'}
          </button>
        )}
      </div>
      <div className="site-preview-page">
        <div className="site-preview-panel">
          <ChatView config={config} lines={SAMPLE} onSend={async () => false} preview dark={dark} onClose={() => undefined} />
        </div>
        <div className="site-preview-launcher">
          {look.launcher && <span className="site-preview-pill">{look.launcher}</span>}
          <span className="site-preview-button" style={{ background: look.color }}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </span>
        </div>
      </div>
    </div>
  );
}

/** The fields of the look: heading, first words, colour, corner, light or dark, the words by the button. */
function LookFields({ look, set }: { look: Look; set: (l: Look) => void }) {
  return (
    <div className="k-stack site-look" style={{ gap: 12 }}>
      <label className="field">
        <span className="field-label">Heading</span>
        <input value={look.title} maxLength={60} onChange={(e) => set({ ...look, title: e.target.value })} aria-label="Heading" data-site-title />
      </label>
      <label className="field">
        <span className="field-label">First words</span>
        <textarea rows={2} value={look.greeting} maxLength={400} onChange={(e) => set({ ...look, greeting: e.target.value })} aria-label="First words" placeholder="Hi! How can I help?" data-site-greeting />
        <span className="field-hint">What a visitor sees first, from the employee.</span>
      </label>
      <div className="field">
        <span className="field-label">Colour</span>
        <div className="site-swatches" role="radiogroup" aria-label="Colour">
          {SWATCHES.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={look.color === c} className={`site-swatch ${look.color === c ? 'site-swatch-on' : ''}`} style={{ background: c }} onClick={() => set({ ...look, color: c })} aria-label={c} />
          ))}
          <label className={`site-swatch site-swatch-own ${SWATCHES.includes(look.color) ? '' : 'site-swatch-on'}`} title="Your own colour" style={SWATCHES.includes(look.color) ? undefined : { background: look.color }}>
            <input type="color" value={look.color} onChange={(e) => set({ ...look, color: e.target.value })} aria-label="Your own colour" />
            {SWATCHES.includes(look.color) && <Glyph name="palette" size={14} />}
          </label>
        </div>
      </div>
      <div className="rent-two">
        <div className="field">
          <span className="field-label">Corner (bottom)</span>
          <div className="k-filters">
            {(['left', 'right'] as const).map((p) => (
              <button key={p} type="button" className={look.position === p ? 'k-filter-on' : ''} onClick={() => set({ ...look, position: p })} aria-pressed={look.position === p}>
                {p === 'left' ? 'Left' : 'Right'}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">Light or dark</span>
          <div className="k-filters">
            {(['auto', 'light', 'dark'] as const).map((t) => (
              <button key={t} type="button" className={look.theme === t ? 'k-filter-on' : ''} onClick={() => set({ ...look, theme: t })} aria-pressed={look.theme === t} title={t === 'auto' ? "As the visitor's device is" : undefined}>
                {t === 'auto' ? 'Auto' : t === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>
      </div>
      <label className="field">
        <span className="field-label">Words by the button (optional)</span>
        <input value={look.launcher} maxLength={30} onChange={(e) => set({ ...look, launcher: e.target.value })} placeholder="Questions? Ask us" aria-label="Words by the button" />
      </label>
    </div>
  );
}

/** The websites as the owner types them, one per line or by commas. */
const sitesText = (origins: string[]) => origins.map((o) => (o === '*' ? '*' : o.replace(/^https:\/\//, ''))).join(', ');

/** Putting an employee on a website. */
function NewSite({ employees, office, onMade, onClose }: { employees: SiteEmployee[]; office: string; onMade: (s: SiteRow) => void; onClose: () => void }) {
  const free = employees.filter((e) => !e.cannotSite);
  const [employeeId, setEmployeeId] = useState(free[0]?.id ?? '');
  const emp = employees.find((e) => e.id === employeeId) ?? null;
  const [name, setName] = useState('');
  const [origins, setOrigins] = useState('');
  const [any, setAny] = useState(false);
  const [brief, setBrief] = useState('');
  const [look, setLook] = useState<Look>({ title: '', greeting: '', color: SWATCHES[0]!, position: 'right', theme: 'auto', launcher: '' });
  const [busy, setBusy] = useState(false);
  // The heading and the first words follow the employee chosen, until the owner writes their own.
  const [touched, setTouched] = useState({ title: false, greeting: false });
  const shown: Look = { ...look, title: touched.title ? look.title : emp ? `Ask ${emp.name}` : 'Ask us', greeting: touched.greeting ? look.greeting : emp ? `Hi! I'm ${emp.name}. How can I help?` : '' };
  const ready = !!employeeId && !!name.trim() && (any || !!origins.trim());
  return (
    <form
      className="k-sheet"
      data-site-new
      onSubmit={async (ev) => {
        ev.preventDefault();
        if (busy || !ready) return;
        setBusy(true);
        const made = await act(() => api<SiteRow>('POST', '/rent/sites', { name: name.trim(), employeeId, origins: any ? ['*'] : origins, brief, ...shown }), `${emp?.name ?? 'The employee'} is on ${name.trim()}`);
        setBusy(false);
        if (made) onMade(made);
      }}
    >
      <div className="k-sheet-head">
        <div className="k-title">Put an employee on a website</div>
        <Button small variant="ghost" type="button" onClick={onClose}>
          Cancel
        </Button>
      </div>
      <div className="site-new">
        <div className="k-stack" style={{ gap: 14, minWidth: 0 }}>
          <div className="rent-two">
            <div className="field">
              <span className="field-label">Who answers</span>
              <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} aria-label="Who answers" data-site-employee>
                {!free.length && <option value="">Nobody is free</option>}
                {free.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} — {e.title}
                  </option>
                ))}
              </Select>
              <span className="field-hint">{free.length ? 'Somebody nobody rents: on a website they work only there.' : 'Everyone is rented already — release somebody, or hire.'}</span>
            </div>
            <label className="field">
              <span className="field-label">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Shop support" aria-label="Name" autoFocus data-site-name />
              <span className="field-hint">For you, and the employee is told it.</span>
            </label>
          </div>
          <label className="field">
            <span className="field-label">The website</span>
            <input value={any ? '' : origins} disabled={any} onChange={(e) => setOrigins(e.target.value)} placeholder="shop.example.com, www.example.com" aria-label="The website" className="mono" data-site-origins />
            <span className="field-hint">
              <label className="site-any">
                <input type="checkbox" checked={any} onChange={(e) => setAny(e.target.checked)} data-site-any /> Any website
              </label>{' '}
              — only these may show the chat; the browser holds them to it.
            </span>
          </label>
          <label className="field">
            <span className="field-label">What {emp?.name ?? 'they'} is there for</span>
            <textarea rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={4000} placeholder={'You answer questions about our shop: products, sizes, shipping and returns. Be short and friendly. For an order problem, ask for the order number and tell them support will write within a day.'} aria-label="What they are there for" data-site-brief />
            <span className="field-hint">Told to them with every visitor's message. Visitors never see it.</span>
          </label>
          <More summary="How it looks">
            <LookFields
              look={shown}
              set={(l) => {
                setTouched({ title: touched.title || l.title !== shown.title, greeting: touched.greeting || l.greeting !== shown.greeting });
                setLook(l);
              }}
            />
          </More>
        </div>
        <SitePreview look={shown} agent={emp ? { name: emp.name, title: emp.title, appearance: emp.appearance } : null} office={office} />
      </div>
      <div className="k-text">They start with nothing but reading their own folder and answering: no commands, no changes, no web — switch more on once it is made. Nobody signs in; each visitor has a conversation of their own.</div>
      <div className="k-actions">
        <Button variant="primary" type="submit" disabled={busy || !ready} data-site-create>
          {busy ? 'Putting them on…' : 'Put them on the website'}
        </Button>
      </div>
    </form>
  );
}

/** The ways to put it on a site, each with its code to copy. */
function Install({ address, site, agent }: { address: string; site: RentSite; agent: string }) {
  const [way, setWay] = useState<'button' | 'inline' | 'js' | 'api' | 'link'>('button');
  const key = site.key;
  const src = `${address}/embed.js`;
  const code = useMemo(() => {
    switch (way) {
      case 'button':
        return `<script src="${src}" data-key="${key}" async></script>`;
      case 'inline':
        return `<div id="chat" style="max-width:420px"></div>\n<script src="${src}" data-key="${key}"\n  data-mode="inline" data-target="#chat" data-height="560" async></script>`;
      case 'js':
        return `<script src="${src}" data-key="${key}" async></script>\n<script>\n  window.addEventListener('orchestrator-chat:ready', function (e) {\n    var chat = e.detail;\n    chat.setName('Ana');                  // the visitor's name, if your site knows it\n    chat.on('message', function (m) {     // every answer\n      console.log('${agent}:', m.text);\n    });\n    document.querySelector('#help').onclick = function () {\n      chat.send('I need help with my order');   // opens the chat and sends it\n    };\n  });\n</script>`;
      case 'api':
        return `# 1. A visitor (once; keep the token)\ncurl -X POST ${address}/embed/v1/${key}/visitors \\\n  -H 'content-type: application/json' -d '{"name":"Ana"}'\n# → {"token":"ov1.…","visitor":{…}}\n\n# 2. Write\ncurl -X POST ${address}/embed/v1/${key}/chat \\\n  -H 'authorization: Bearer ov1.…' \\\n  -H 'content-type: application/json' -d '{"text":"Hi!"}'\n\n# 3. Read — ask again every few seconds until the answer is there\ncurl ${address}/embed/v1/${key}/chat?after=<last line id> \\\n  -H 'authorization: Bearer ov1.…'`;
      case 'link':
        return `${address}/embed/${key}`;
    }
  }, [way, src, key, address, agent]);
  const about = {
    button: 'A round button in the corner of every page; a click opens the chat. Paste it before </body>.',
    inline: 'The chat in a place of your page — a help page, a product page. It takes the width of the place.',
    js: "Your page's own script opens it, sends words, gives the visitor's name, and hears every answer.",
    api: 'For a chat of your own (an app, your server): plain HTTP and JSON. From a browser, only the websites above may call it.',
    link: 'The chat at its own address — to send, or to open in a browser and try it now as a visitor.',
  }[way];
  return (
    <div className="site-install" data-site-install>
      <div className="k-filters" role="tablist" aria-label="How to put it on the site">
        {(
          [
            ['button', 'Chat button'],
            ['inline', 'In the page'],
            ['js', 'JavaScript'],
            ['api', 'HTTP API'],
            ['link', 'Link'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={way === id} className={way === id ? 'k-filter-on' : ''} onClick={() => setWay(id)} data-site-way={id}>
            {label}
          </button>
        ))}
      </div>
      <div className="k-text">{about}</div>
      <div className="k-code site-code" data-site-code={way}>
        <pre>{code}</pre>
        <Button small onClick={() => void copyText(code, way === 'link' ? 'Link copied' : 'Code copied')} data-site-copy>
          Copy
        </Button>
      </div>
      {way === 'link' && (
        <div className="k-actions">
          <Button small onClick={() => window.open(code, '_blank', 'noopener')} data-site-try>
            Open it and try
          </Button>
        </div>
      )}
    </div>
  );
}

/** What one visitor and the employee said: read-only, asked for again while open. */
function VisitorTalk({ siteId, visitor, agent }: { siteId: string; visitor: RentVisitor; agent: string }) {
  const [lines, setLines] = useState<RentLine[] | null>(null);
  // The employee's turn in hand is this visitor's: it is drawn as it goes, under the conversation.
  const [answering, setAnswering] = useState<string | null>(null);
  useEffect(() => {
    const load = () =>
      api<{ lines: RentLine[]; answering?: boolean; employeeId?: string | null }>('GET', `/rent/sites/${siteId}/visitors/${visitor.id}`).then(
        (r) => (setLines(r.lines), setAnswering(r.answering && r.employeeId ? r.employeeId : null)),
        () => undefined,
      );
    void load();
    const t = window.setInterval(load, 2000);
    return () => window.clearInterval(t);
  }, [siteId, visitor.id]);
  if (!lines) return <div className="k-text rent-convo">Loading…</div>;
  if (!lines.length) return <div className="k-text rent-convo">They opened the chat and wrote nothing.</div>;
  const who = visitor.name ?? `Visitor ${visitor.id.slice(0, 6).toUpperCase()}`;
  return (
    <div className="rent-convo" data-site-talk={visitor.id}>
      {lines.slice(-120).map((l) => (
        <div key={l.id} className={`rent-line rent-line-${l.from}`}>
          <div className="rent-line-who">
            {l.from === 'client' ? who : l.from === 'agent' ? agent : 'The office'} <span>{clock(l.ts)}</span>
          </div>
          {l.from === 'agent' ? <Markdown text={l.text} /> : <div className="pre">{l.text}</div>}
        </div>
      ))}
      {answering && <TurnLive employeeId={answering} name={agent} />}
    </div>
  );
}

function Visitors({ siteId, agent }: { siteId: string; agent: string }) {
  const [list, setList] = useState<RentVisitor[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const load = () => api<{ visitors: RentVisitor[] }>('GET', `/rent/sites/${siteId}/visitors`).then((r) => setList(r.visitors), () => undefined);
    void load();
    const t = window.setInterval(load, 6000);
    return () => window.clearInterval(t);
  }, [siteId]);
  if (!list) return <div className="k-text">Loading…</div>;
  const talked = list.filter((v) => v.lines > 0);
  if (!talked.length) return <div className="k-text">Nobody has written yet. When somebody does, their conversation is here.</div>;
  const shown = all ? talked : talked.slice(0, 12);
  return (
    <div className="k-group" data-site-visitors>
      {shown.map((v) => {
        const who = v.name ?? `Visitor ${v.id.slice(0, 6).toUpperCase()}`;
        let from = '';
        try {
          from = v.page ? new URL(v.page).host + new URL(v.page).pathname.replace(/\/$/, '') : (v.origin ?? '').replace(/^https?:\/\//, '');
        } catch {
          from = v.origin ?? '';
        }
        return (
          <div key={v.id} data-site-visitor={v.id}>
            <div className="k-row k-row-sm k-row-click" role="button" tabIndex={0} aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)} onKeyDown={(ev) => ev.target === ev.currentTarget && onActivate(() => setOpen(open === v.id ? null : v.id))(ev)}>
              <span className="rent-initial site-visitor-initial" aria-hidden>
                {v.name ? v.name.slice(0, 1) : <Glyph name="user" size={13} />}
              </span>
              <div className="k-main">
                <div className="k-title-sm">{who}</div>
                <div className="k-sub">
                  {v.lines} line{v.lines === 1 ? '' : 's'} · {timeAgo(v.lastLineAt ?? v.lastSeenAt)}
                  {from ? ` · ${from}` : ''}
                </div>
              </div>
              <span className="k-chev" aria-hidden />
            </div>
            {open === v.id && <VisitorTalk siteId={siteId} visitor={v} agent={agent} />}
          </div>
        );
      })}
      {talked.length > 12 && (
        <button type="button" className="k-link site-more" onClick={() => setAll((a) => !a)}>
          {all ? 'Fewer' : `All ${talked.length} visitors`}
        </button>
      )}
    </div>
  );
}

/** One website: a line, and on a click everything about it. */
function SiteLine({ s, address, office, open, onToggle, reload }: { s: SiteRow; address: string | null; office: string; open: boolean; onToggle: () => void; reload: () => void }) {
  const site = s.site!;
  const a = s.agents[0];
  const [look, setLook] = useState<Look>(site);
  const [origins, setOrigins] = useState(sitesText(site.origins));
  const [brief, setBrief] = useState(site.brief);
  const [limits, setLimits] = useState({ perVisitorHour: site.perVisitorHour, perDay: site.perDay });
  useEffect(() => {
    setLook(site);
    setOrigins(sitesText(site.origins));
    setBrief(site.brief);
    setLimits({ perVisitorHour: site.perVisitorHour, perDay: site.perDay });
  }, [site.key, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = JSON.stringify([look.title, look.greeting, look.color, look.position, look.theme, look.launcher, origins, brief, limits]) !== JSON.stringify([site.title, site.greeting, site.color, site.position, site.theme, site.launcher, sitesText(site.origins), site.brief, { perVisitorHour: site.perVisitorHour, perDay: site.perDay }]);
  const run = async <T,>(fn: () => Promise<T>, ok?: string) => {
    const r = await act(fn, ok);
    reload();
    return r;
  };
  const where = site.origins.includes('*') ? 'any website' : site.origins.map((o) => o.replace(/^https?:\/\//, '')).join(', ');
  return (
    <div data-site={s.name}>
      <div className="k-row k-row-click" role="button" tabIndex={0} aria-expanded={open} onClick={onToggle} onKeyDown={(ev) => ev.target === ev.currentTarget && onActivate(onToggle)(ev)}>
        <span className="site-icon" style={{ background: site.color }} aria-hidden>
          <Glyph name="globe" size={16} />
        </span>
        <div className="k-main">
          <div className="k-title">
            {s.name}
            {site.paused && <span className="k-title-note k-warn"> paused</span>}
          </div>
          <div className="k-sub">
            {a ? a.name : 'nobody'} · {where} · {s.visitors ?? 0} visitor{s.visitors === 1 ? '' : 's'}
            {s.lastLineAt ? ` · last word ${timeAgo(s.lastLineAt)}` : ''}
          </div>
        </div>
        {a?.appearance && <Avatar appearance={a.appearance} size={24} offline={a.state === 'away'} />}
        <span className="k-chev" aria-hidden />
      </div>
      {open && (
        <div className="k-detail">
          <div className="k-section">
            <span className="k-label">Put it on your site</span>
            {address ? <Install address={address} site={site} agent={a?.name ?? 'the employee'} /> : <div className="k-note">Save the address people come to first (the Members tab): the code points to it.</div>}
          </div>
          <div className="k-section">
            <span className="k-label">Who came</span>
            <Visitors siteId={s.id} agent={a?.name ?? 'The employee'} />
          </div>
          <div className="k-section">
            <span className="k-label">How it looks</span>
            <div className="site-new">
              <LookFields look={look} set={setLook} />
              <SitePreview look={look} agent={a ? { name: a.name, title: a.title, appearance: a.appearance } : null} office={office} />
            </div>
          </div>
          <div className="k-section">
            <span className="k-label">Where, what for, how much</span>
            <label className="field">
              <span className="field-label">The website</span>
              <input value={origins} onChange={(e) => setOrigins(e.target.value)} className="mono" aria-label="The website" placeholder="shop.example.com, or * for any" data-site-origins-edit />
              <span className="field-hint">Only these may show the chat (and call its API from a browser). * — any website.</span>
            </label>
            <label className="field">
              <span className="field-label">What {a?.name ?? 'they'} is there for</span>
              <textarea rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={4000} aria-label="What they are there for" data-site-brief-edit />
            </label>
            <div className="rent-two">
              <label className="field">
                <span className="field-label">Messages a visitor may send in an hour</span>
                <input type="number" min={1} max={200} value={limits.perVisitorHour} onChange={(e) => setLimits({ ...limits, perVisitorHour: Number(e.target.value) })} aria-label="Messages a visitor may send in an hour" />
              </label>
              <label className="field">
                <span className="field-label">Messages of everybody in a day</span>
                <input type="number" min={1} max={20000} value={limits.perDay} onChange={(e) => setLimits({ ...limits, perDay: Number(e.target.value) })} aria-label="Messages of everybody in a day" />
                <span className="field-hint">Past it the chat says to come back later, and you are told.</span>
              </label>
            </div>
          </div>
          {changed && (
            <div className="k-actions site-save">
              <span className="k-sub">Not saved yet.</span>
              <span className="grow" />
              <Button small variant="ghost" onClick={() => (setLook(site), setOrigins(sitesText(site.origins)), setBrief(site.brief), setLimits({ perVisitorHour: site.perVisitorHour, perDay: site.perDay }))}>
                Undo
              </Button>
              <Button small variant="primary" onClick={() => void run(() => api('PATCH', `/rent/sites/${s.id}`, { ...look, origins, brief, ...limits }), 'Saved — visitors see it at once')} data-site-save>
                Save
              </Button>
            </div>
          )}
          {a && (
            <div className="k-section">
              <span className="k-label">What {a.name} may do here</span>
              <Perms value={a.perms} name={a.name} only={SITE_PERMS} about={SITE_ABOUT} onChange={(perms) => void run(() => api('PATCH', `/rent/clients/${s.id}/agents/${a.employeeId}`, { perms }), `${a.name}: changed now`)} />
              <span className="field-hint">Strangers write to them: what is switched on, anybody on the internet can ask for. Teamwork, files, office work and approving stay off on a website.</span>
            </div>
          )}
          <div className="k-actions">
            <Button small onClick={() => void run(() => api('PATCH', `/rent/sites/${s.id}`, { paused: !site.paused }), site.paused ? 'The chat is open again' : 'Paused: the chat says it is closed for now')} data-site-pause>
              <Glyph name={site.paused ? 'play' : 'pause'} /> {site.paused ? 'Open the chat again' : 'Pause the chat'}
            </Button>
            <span className="grow" />
            <ActionMenu
              name={s.name}
              items={[
                {
                  label: 'New key…',
                  icon: 'key',
                  onClick: async () => {
                    if (!(await ask({ title: `A new key for ${s.name}?`, body: 'Every page with the old code stops showing the chat, and every visitor starts anew. Paste the new code where the old one was.', ok: 'Make a new key' }))) return;
                    await run(() => api('POST', `/rent/sites/${s.id}/key`, {}), 'A new key — paste the new code on the site');
                  },
                },
                {
                  label: 'Take it down…',
                  icon: 'trash',
                  danger: true,
                  onClick: async () => {
                    if (!(await ask({ title: `Take ${s.name} down?`, body: `The chat stops working on every page, for good. ${a ? `${a.name} is the office's again.` : ''} What visitors said stays here to read under ended rentals.`, ok: 'Take it down', danger: true }))) return;
                    await run(() => api('DELETE', `/rent/clients/${s.id}`), `${s.name} is down`);
                  },
                },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** The Websites part of the Rent tab. */
export function SitesView({ sites, employees, address, office, reload }: { sites: SiteRow[]; employees: SiteEmployee[]; address: string | null; office: string; reload: () => void }) {
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const live = sites.filter((s) => !s.revokedAt);
  const down = sites.filter((s) => s.revokedAt);
  const [showDown, setShowDown] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  return (
    <div className="k-stack" data-sites>
      <div className="rent-top">
        <div className="col" style={{ gap: 6 }}>
          <div className="k-text">Put an employee on any website: a chat button, a chat in the page, or an API. Visitors need no account.</div>
          <More summary="Before you put one on a public site">
            <div className="k-text">
              Strangers talk to them, so they start locked down — they only read their own folder and answer — and they work only there. Each visitor has their own conversation, but the employee is one session: tell them in “what they are there for” what they may say. Answers spend the Claude account the employee works on; a public chatbot is best on an account meant for it (an API key), not your own subscription.
            </div>
          </More>
        </div>
        {!creating && (
          <Button variant="primary" onClick={() => setCreating(true)} data-site-open-new>
            <Glyph name="plus" /> Put on a website
          </Button>
        )}
      </div>
      {creating && (
        <NewSite
          employees={employees}
          office={office}
          onClose={() => setCreating(false)}
          onMade={(s) => {
            setCreating(false);
            setOpen(s.id);
            reload();
          }}
        />
      )}
      {/* (Taken down: what visitors said, to read.) */}
      {live.length === 0 && !creating ? (
        <div className="k-empty">
          <EmptyArt name="globe" />
          <div className="k-title">No employee on a website yet</div>
          <div className="k-text">Choose one, say what they are there for, and paste one line of code on your site.</div>
        </div>
      ) : (
        live.length > 0 && (
          <div className="k-section">
            <span className="k-label">
              {live.length} website{live.length === 1 ? '' : 's'} · {((n) => `${n} visitor${n === 1 ? '' : 's'}`)(live.reduce((n, s) => n + (s.visitors ?? 0), 0))}
            </span>
            <div className="k-group">
              {live.map((s) => (
                <SiteLine key={s.id} s={s} address={address} office={office} open={open === s.id} onToggle={() => setOpen((o) => (o === s.id ? null : s.id))} reload={reload} />
              ))}
            </div>
          </div>
        )
      )}
      {down.length > 0 && (
        <div>
          <button type="button" className="k-link" onClick={() => setShowDown((x) => !x)}>
            {showDown ? 'Hide' : 'Show'} {down.length} website{down.length === 1 ? '' : 's'} taken down
          </button>
          {showDown && (
            <div className="k-group" style={{ marginTop: 8 }}>
              {down.map((s) => (
                <div key={s.id}>
                  <div className="k-row k-row-sm">
                    <span className="site-icon site-icon-down" aria-hidden>
                      <Glyph name="globe" size={14} />
                    </span>
                    <div className="k-main">
                      <div className="k-title-sm">{s.name}</div>
                      <div className="k-sub">
                        taken down {new Date(s.revokedAt!).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {s.visitors ?? 0} visitor{s.visitors === 1 ? '' : 's'} · {s.lines} lines said
                      </div>
                    </div>
                    <Button small variant="ghost" onClick={() => setReading(reading === s.id ? null : s.id)}>
                      {reading === s.id ? 'Hide' : 'Who came'}
                    </Button>
                  </div>
                  {reading === s.id && (
                    <div className="k-detail">
                      <Visitors siteId={s.id} agent={s.agents[0]?.name ?? 'The employee'} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
