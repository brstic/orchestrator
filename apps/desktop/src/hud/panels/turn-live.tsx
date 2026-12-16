/**
 * How a turn goes, as Telegram shows it (docs/LIVE.md): drawn under a Rent conversation or a website visitor's in the
 * owner's window while the employee's turn in hand is that conversation's — what they do this moment, what they wrote
 * meanwhile, their newest thought, the steps done, the clock and the counts. Everything comes from the session the
 * office already sends this window (`AgentSession.pulse`), so it is as current as Talk; the conversation only says
 * whether the turn is its own (`answering`).
 */
import { useEffect, useState } from 'react';
import { LIVE_WORDS, kiloOf, stepWords, stepsNow, tookFor, type PulseStep } from '@orchestrator/contracts';
import { sessionOfEmployee, useOffice } from '../../lib/store.ts';
import { Glyph } from '../glyph.tsx';

const W = LIVE_WORDS.en;

function StepWords({ step }: { step: PulseStep }) {
  const w = stepWords(step, 'en');
  if (!w) return <>{step.text}</>;
  return (
    <>
      {w.verb} {w.quoted ? `“${w.target}”` : <code>{w.target}</code>}
    </>
  );
}

export function TurnLive({ employeeId, name }: { employeeId: string; name: string }) {
  const session = useOffice((s) => sessionOfEmployee(s.sessions, employeeId));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const pulse = session?.pulse ?? null;
  const activity = session?.activity ?? null;
  const { inHand, done } = stepsNow(pulse?.recent ?? [], activity);
  const doing = activity && W.doing[activity] ? W.doing[activity]! : W.workingOnIt;
  const since = pulse ? Date.parse(pulse.since) : NaN;
  const facts = [pulse?.steps ? W.steps(pulse.steps) : '', pulse?.line?.tokens ? W.tokens(kiloOf(pulse.line.tokens, 'en')) : '', pulse?.line?.phase && !/^(thinking|(ran|running) tool .*)$/.test(pulse.line.phase) ? pulse.line.phase : ''].filter(Boolean);
  return (
    <div className="turn-live" data-turn-live aria-label={`${name} is answering this conversation`}>
      <div className="turn-live-head">
        <span className="turn-live-dot" aria-hidden />
        <b>
          {name} · {doing}
        </b>
        {!Number.isNaN(since) && <span className="turn-live-time">{tookFor(now - since)}</span>}
      </div>
      {inHand && (
        <div className="turn-live-hand" data-turn-live-now>
          ▸ <StepWords step={inHand} />
        </div>
      )}
      {session?.saying && <div className="turn-live-said">💬 {session.saying}</div>}
      {pulse?.thought && (
        <div className="turn-live-thought" data-turn-live-thought title={`What ${name} last thought, read from their session (only you see it, not the person they answer)`}>
          <Glyph name="sparkle" size={12} /> {pulse.thought}
        </div>
      )}
      {done.length > 0 && (
        <ol className="turn-live-steps">
          {done.slice(-4).map((step, i) => (
            <li key={`${i}-${step.at}`}>
              ✓ <StepWords step={step} />
            </li>
          ))}
        </ol>
      )}
      {facts.length > 0 && <div className="turn-live-facts">{facts.join(' · ')}</div>}
      {pulse?.trouble && <div className="turn-live-trouble">The API is failing: {pulse.trouble}</div>}
    </div>
  );
}
