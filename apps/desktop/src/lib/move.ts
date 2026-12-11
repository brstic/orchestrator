import type { EmployeeMoving, MoveStage } from '@orchestrator/contracts';

/** How far the step at hand is, 0..1 (0 when it is not known how much there is). */
const fraction = (s: MoveStage | null | undefined): number => (s && s.of > 0 ? Math.min(1, Math.max(0, s.done / s.of)) : 0);

/**
 * How far an employee's move to another machine is (`docs/MOVE.md`), for the profile and for the office, where it
 * stands over their head. Packing is the first 30 (listing, then the folder by its bytes, then checking the archive),
 * carrying it over 30–95 by what has been sent, unpacking on the other machine 95–99 — 100 is when they are there.
 * A move begun before machines said how far they are (no `stage`) counts packing as 0.
 */
export function movePercent(m: EmployeeMoving | null | undefined): number | null {
  if (!m || m.phase === 'failed') return null;
  const s = m.stage;
  const f = fraction(s);
  if (m.phase === 'packing') {
    switch (s?.kind) {
      case 'list':
        return 1;
      case 'pack':
        return Math.floor(2 + f * 24);
      case 'git':
        return 10;
      case 'check':
        return Math.floor(26 + f * 3);
      case 'conversation':
        return 29;
      default:
        return 0;
    }
  }
  if (m.phase === 'unpacking') return s?.kind === 'check' ? Math.floor(95 + f * 2) : s?.kind === 'unpack' ? Math.floor(97 + f * 2) : s?.kind === 'conversation' ? 99 : 95;
  return Math.min(95, 30 + Math.floor((m.total > 0 ? m.sent / m.total : 0) * 65));
}

export const size = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const count = (n: number) => n.toLocaleString('en-US');

/** A length of time in words: "45 s", "3 min 05 s", "1 h 12 min". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** The move in a line: what is being done, to where. */
export function moveLine(m: EmployeeMoving, toName: string): string {
  if (m.phase === 'failed') return `Moving to ${toName} failed: ${m.error ?? 'no reason was given'}`;
  if (m.phase === 'packing') return `Packing their desk for ${toName}…`;
  if (m.phase === 'unpacking') return `Unpacking on ${toName}…`;
  return `Carrying it to ${toName}: ${m.total > 0 ? Math.min(99, Math.floor((m.sent / m.total) * 100)) : 0} % (${size(m.sent)} of ${size(m.total)})`;
}

/**
 * The step at hand in detail, for the profile: how much of how much, how fast and about how long is left (when it is
 * counted in bytes and has gone on a few seconds). `now` in ms.
 */
export function stageDetail(s: MoveStage, now: number): string {
  const parts: string[] = [];
  if (s.of > 0) parts.push(s.unit === 'bytes' ? `${size(s.done)} of ${size(s.of)} (${Math.floor(fraction(s) * 100)} %)` : `${count(s.done)} of ${count(s.of)} files (${Math.floor(fraction(s) * 100)} %)`);
  else if (s.done > 0) parts.push(s.unit === 'bytes' ? size(s.done) : `${count(s.done)} files`);
  const took = now - Date.parse(s.since);
  if (s.unit === 'bytes' && s.done > 0 && took >= 3000) {
    const perSec = s.done / (took / 1000);
    parts.push(`${size(perSec)}/s`);
    if (s.of > s.done && perSec > 0) parts.push(`about ${duration(((s.of - s.done) / perSec) * 1000)} left`);
  }
  parts.push(`${duration(took)} on this step`);
  return parts.join(' · ');
}

export interface MoveStep {
  label: string;
  state: 'done' | 'now' | 'next';
}

/** The three parts of a move, and which of them it is at. */
export function moveSteps(m: EmployeeMoving, fromName: string, toName: string): MoveStep[] {
  const at = m.phase === 'packing' ? 0 : m.phase === 'sending' ? 1 : 2;
  return [`Pack on ${fromName}`, `Carry it to ${toName}`, `Unpack on ${toName}`].map((label, i) => ({ label, state: i < at ? 'done' : i === at ? 'now' : 'next' }));
}
