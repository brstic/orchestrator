/**
 * External Rent's chat as it is drawn (`docs/EMBED.md`): the heading with the employee's face, the conversation, the box
 * to write in. One component for the chat on a website (`EmbedChat.tsx`) and for the owner's preview in Access → Rent →
 * Websites, so that what the owner sees while setting it up is what visitors get.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Avatar, Markdown } from '@orchestrator/ui';
import { LIVE_WORDS, stepsNow, tookFor } from '@orchestrator/contracts';
import { answering, inkOn, stateWords, waiting, type ChatConfig, type ChatLine, type ChatLive } from './protocol.ts';
import './embed.css';

export interface ChatViewProps {
  config: ChatConfig;
  lines: ChatLine[];
  /** Sends what the visitor wrote; resolves true when it went (the box is emptied then). */
  onSend: (text: string) => Promise<boolean>;
  /** A line the office says under the conversation (a limit reached, no connection). */
  error?: string | null;
  /** The close button in the heading (the round button's panel on a website). */
  onClose?: () => void;
  /** Drawn in the owner's window: nothing is sent, nothing takes the focus. */
  preview?: boolean;
  /** The whole page is the chat (its own address), not a frame on a website. */
  standalone?: boolean;
  /** The theme the visitor's device prefers, for `auto`. */
  dark?: boolean;
  /** Something sent from outside (the website's own page, `chat.send(…)`) is being sent. */
  busy?: boolean;
  /** How the employee's answer to this visitor goes, while it does (docs/LIVE.md, "Website chat"). */
  live?: ChatLive | null;
}

const MAX = 2000;

export function ChatView({ config, lines, onSend, error, onClose, preview, standalone, dark, busy, live }: ChatViewProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const typing = answering(lines, config.agent);
  const inLine = !typing && waiting(lines, config.agent);
  const theme = config.theme === 'auto' ? (dark ? 'dark' : 'light') : config.theme;
  const style = { '--oe-accent': config.color, '--oe-ink': inkOn(config.color) } as CSSProperties;
  const agent = config.agent;
  const closed = config.paused || !agent;

  // Kept at the newest line while the visitor is there; left alone when they scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines.length, typing, inLine, error, live?.steps, !!live]);
  // The box grows with what is written, up to a few lines.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // (Empty: the height the stylesheet gives it — measured before the stylesheet is there, it would stay too tall.)
    if (!text) return void (el.style.height = '');
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);
  useEffect(() => {
    if (!preview && !closed && window.matchMedia?.('(pointer: fine)').matches) box.current?.focus({ preventScroll: true });
  }, [preview, closed]);

  const send = async () => {
    const t = text.trim();
    if (!t || sending || preview || closed) return;
    setSending(true);
    stick.current = true;
    const ok = await onSend(t).catch(() => false);
    setSending(false);
    if (ok) setText('');
    box.current?.focus({ preventScroll: true });
  };

  return (
    <div className={`oe oe-${theme} ${standalone ? 'oe-standalone' : ''} ${preview ? 'oe-preview' : ''}`} style={style} data-embed-chat>
      <header className="oe-head">
        <span className="oe-face">
          {agent?.appearance ? <Avatar appearance={agent.appearance} size={34} /> : <span className="oe-face-blank" aria-hidden>?</span>}
          <i className={`oe-dot ${closed || agent?.state === 'away' ? 'oe-dot-off' : agent?.rest === 'asleep' ? 'oe-dot-rest' : ''}`} aria-hidden />
        </span>
        <div className="oe-head-main">
          <div className="oe-title">{config.title}</div>
          <div className="oe-sub" data-embed-state>
            {agent ? `${agent.name} · ` : ''}
            {stateWords(config, typing)}
          </div>
        </div>
        {onClose && (
          <button type="button" className="oe-x" onClick={onClose} aria-label="Close the chat" title="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </header>
      <div
        className="oe-body"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        aria-live="polite"
        data-embed-lines
      >
        <div className="oe-ai-note">You are talking to {agent ? agent.name : 'an AI employee'}, an AI employee of {config.office}. Answers can be wrong — check what matters.</div>
        {config.greeting && <Bubble from="agent" text={config.greeting} config={config} />}
        {lines.map((l) => (
          <Bubble key={l.id} from={l.from} text={l.text} config={config} delivery={l.delivery} />
        ))}
        {typing && (
          <div className="oe-row oe-row-agent">
            <span className="oe-mini">{agent?.appearance && <Avatar appearance={agent.appearance} size={22} />}</span>
            {live ? (
              <LiveBubble live={live} name={agent?.name ?? 'They'} />
            ) : (
              <div className="oe-bubble oe-bubble-agent oe-typing" aria-label={`${agent?.name ?? 'They'} is typing`} data-embed-typing>
                <i />
                <i />
                <i />
              </div>
            )}
          </div>
        )}
        {inLine && (
          <div className="oe-note oe-wait" data-embed-waiting>
            {agent!.name} is finishing something else — your message is next.
          </div>
        )}
        {error && (
          <div className="oe-error" role="alert" data-embed-error>
            {error}
          </div>
        )}
      </div>
      <form
        className="oe-compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={box}
          rows={1}
          value={text}
          maxLength={MAX}
          disabled={closed}
          placeholder={closed ? 'This chat is closed for now' : `Write to ${agent?.name ?? 'us'}…`}
          aria-label="Your message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          tabIndex={preview ? -1 : 0}
          data-embed-input
        />
        <button type="submit" className="oe-send" disabled={!text.trim() || sending || busy || closed || preview} aria-label="Send" title="Send" tabIndex={preview ? -1 : 0} data-embed-send>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
            <path d="M4 12l16-8-6 16-2.5-6.5L4 12z" fill="currentColor" />
          </svg>
        </button>
      </form>
      <div className="oe-foot">
        {text.length > MAX - 200 ? `${MAX - text.length} characters left` : <>Chat by {config.office}</>}
      </div>
    </div>
  );
}

/**
 * The answer as it goes, in the visitor's language: what they do, for how long, the kind of step in hand and the last
 * ones done — said plainly (never a file, a command or a thought: the server does not send them).
 */
function LiveBubble({ live, name }: { live: ChatLive; name: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const W = LIVE_WORDS[live.lang] ?? LIVE_WORDS.en;
  const { inHand, done } = stepsNow(live.trail, live.activity);
  const doing = live.activity && W.doing[live.activity] ? W.doing[live.activity]! : W.workingOnIt;
  return (
    <div className="oe-bubble oe-bubble-agent oe-live" aria-label={`${name}: ${doing}`} data-embed-typing data-embed-live data-live-lang={live.lang}>
      <div className="oe-live-head">
        <span className="oe-typing oe-live-dots" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        <b data-live-doing>{doing}</b>
        <span className="oe-live-time">{tookFor(now - Date.parse(live.since))}</span>
      </div>
      {inHand && (
        <div className="oe-live-hand" data-live-now>
          ▸ {W.plain[inHand.tool] ?? W.workingOnIt}
        </div>
      )}
      {done.length > 0 && (
        <ol className="oe-live-steps" data-live-steps>
          {done.slice(-3).map((step, i) => (
            <li key={`${i}-${step.tool}`}>✓ {W.plain[step.tool] ?? step.tool}</li>
          ))}
        </ol>
      )}
      {live.steps > 0 && <span className="oe-live-facts">{W.steps(live.steps)}</span>}
      {live.trouble && <span className="oe-live-trouble">{W.slow(name)}</span>}
    </div>
  );
}

function Bubble({ from, text, config, delivery }: { from: ChatLine['from']; text: string; config: ChatConfig; delivery?: string }) {
  if (from === 'note')
    return (
      <div className="oe-note" data-embed-line="note">
        {text}
      </div>
    );
  if (from === 'visitor')
    return (
      <div className="oe-row oe-row-visitor" data-embed-line="visitor">
        <div className="oe-bubble oe-bubble-visitor">
          <div className="oe-text">{text}</div>
        </div>
        {delivery === 'failed' && <div className="oe-tick oe-tick-bad">Not delivered</div>}
      </div>
    );
  return (
    <div className="oe-row oe-row-agent" data-embed-line="agent">
      <span className="oe-mini">{config.agent?.appearance && <Avatar appearance={config.agent.appearance} size={22} />}</span>
      <div className="oe-bubble oe-bubble-agent">
        <Markdown text={text} className="oe-md" />
      </div>
    </div>
  );
}
