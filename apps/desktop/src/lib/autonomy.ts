/**
 * The one sentence the Hire form shows about how much a new employee may do (docs/UI-REDESIGN.md, flow A): read from
 * the office's real settings, so what it says stays on is what is on. (The levels themselves: docs/SECURITY.md.)
 */
export type Level = 'standard' | 'auto' | 'unrestricted';

export interface GateSettings {
  autoAsksHighRisk?: boolean;
  unrestrictedAsksHighRisk?: boolean;
}

export function autonomySentence(level: Level, s: GateSettings | null | undefined, codex = false): string {
  if (codex) return 'Codex works in this folder through the office’s file tools only: no shell, nothing to approve.';
  const autoHolds = s?.autoAsksHighRisk !== false;
  const unrestrictedHolds = s?.unrestrictedAsksHighRisk ?? autoHolds;
  if (level === 'standard') return 'Edits and routine commands run; anything else asks you first.';
  if (level === 'auto')
    return autoHolds
      ? 'Works on their own: Claude Code’s safety check decides what runs, and high-risk commands (push, sudo, deploy…) still ask you.'
      : 'Works on their own: Claude Code’s safety check decides what runs. High-risk commands are not held for you (switched off in Settings → Employees).';
  return unrestrictedHolds
    ? 'Claude Code checks nothing. Still on: high-risk commands wait for your answer, the project’s deny rules, and the fence around the office’s own files.'
    : 'Claude Code checks nothing, and high-risk commands are not held (switched off in Settings → Employees). Still on: the project’s deny rules and the fence around the office’s own files.';
}
