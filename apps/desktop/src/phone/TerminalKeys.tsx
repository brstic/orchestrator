import { useRef, useState } from 'react';
import { connection } from '../lib/api.ts';
import { useOffice } from '../lib/store.ts';

/** What a phone's keyboard does not have and a terminal asks for. */
const KEYS: Array<{ label: string; name: string; data: string }> = [
  { label: 'Esc', name: 'Escape', data: '\x1b' },
  { label: '↑', name: 'Up', data: '\x1b[A' },
  { label: '↓', name: 'Down', data: '\x1b[B' },
  { label: 'Tab', name: 'Tab', data: '\t' },
  { label: '⏎', name: 'Enter', data: '\r' },
  { label: '⌃C', name: 'Control C', data: '\x03' },
];

/**
 * Typing into an employee's terminal on a phone (docs/PHONE.md): a line, written whole and then sent, and a few keys.
 * Only shown to whoever holds the keyboard — and the server refuses it from anybody else, whatever this does.
 */
export function TerminalKeys({ sessionId, name }: { sessionId: string; name: string }) {
  const [line, setLine] = useState('');
  const sending = useRef(false);
  const type = (data: string) => connection.send({ t: 'term.input', sessionId, data });
  const send = () => {
    if (sending.current || !line) return;
    sending.current = true;
    type(line);
    setLine('');
    // (Enter by itself, a moment later: text and Enter in one piece is taken for something pasted, and is not sent.)
    window.setTimeout(() => {
      sending.current = false;
      if (useOffice.getState().control[sessionId]?.you) type('\r');
    }, 150);
  };
  return (
    <div className="ph-keys">
      <div className="ph-keys-row">
        {KEYS.map((k) => (
          // (Pressed without taking the line's focus: the keyboard stays where it is.)
          <button key={k.name} type="button" className="ph-key" aria-label={k.name} onPointerDown={(e) => e.preventDefault()} onClick={() => type(k.data)}>
            {k.label}
          </button>
        ))}
      </div>
      <form
        className="ph-line"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input value={line} onChange={(e) => setLine(e.target.value)} aria-label={`A line for ${name}'s terminal`} placeholder="Type a line" enterKeyHint="send" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
        <button type="submit" className="btn btn-primary" disabled={!line}>
          Send
        </button>
      </form>
    </div>
  );
}
