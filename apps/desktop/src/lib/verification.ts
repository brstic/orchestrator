/**
 * How a task's checks stand, in the words of docs/UI-REDESIGN.md (flow D): what is shown on a task's row and in the
 * Verification section of its detail. Only what the office has a record of: a check the office ran (measured), what
 * the employee says it ran (reported), or that nothing could be checked — never a step, percentage or time it does
 * not have. "Checking" while the office's own `task.verifying` is newer than its last result.
 */

export type CheckTone = 'good' | 'bad' | 'attn' | 'muted' | 'busy';

export interface CheckWord {
  word: string;
  tone: CheckTone;
  /** Where it comes from: "The office ran npm test", "Reported by Ana". */
  source: string;
}

interface VerificationLike {
  ts: string;
  command: string | null;
  exitCode: number | null;
  passed: boolean | null;
  outputTail: string;
  provenance: 'measured' | 'reported' | 'unavailable';
  kind?: 'command' | 'syntax';
}
interface TaskLike {
  id: string;
  status: string;
  evidence: { verification: VerificationLike | null; reportedTests: string | null; summary: string | null };
}
interface EventLike {
  type: string;
  taskId: string | null;
  ts: string;
}

/** The office started checking this task after its last result: the check is running now. */
export function checking(task: TaskLike, events: EventLike[]): boolean {
  const last = task.evidence.verification ? Date.parse(task.evidence.verification.ts) : 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.taskId !== task.id || e.type !== 'task.verifying') continue;
    return Date.parse(e.ts) > last;
  }
  return false;
}

/**
 * The checks of a task in one word, with where it comes from; null when there is nothing to say yet. `events`: the
 * office's, or whether it is being checked right now, by who has asked already.
 */
export function checkWord(task: TaskLike, events: EventLike[] | boolean, reporter: string): CheckWord | null {
  if (typeof events === 'boolean' ? events : checking(task, events)) return { word: 'Checking', tone: 'busy', source: 'The office is running the check now' };
  const v = task.evidence.verification;
  if (v?.provenance === 'measured') {
    if (v.passed === false) return { word: v.kind === 'syntax' ? 'A file does not parse' : 'Tests failed', tone: 'bad', source: `The office ran ${v.command ?? 'the check'}` };
    if (v.kind === 'syntax') return { word: 'Only parsed', tone: 'attn', source: 'The office checked that the changed files parse; the project has no tests to run' };
    return { word: 'Checks passed', tone: 'good', source: `The office ran ${v.command ?? 'the check'}` };
  }
  if (task.evidence.reportedTests) return { word: `Reported by ${reporter}`, tone: 'muted', source: `What ${reporter} says was run; the office did not run it` };
  if (v?.provenance === 'unavailable') return { word: 'Not checked', tone: 'attn', source: v.command ? `The office could not run ${v.command}` : 'The project has no check the office could run' };
  if (task.status === 'DONE' || task.status === 'REVIEW') return { word: 'Not checked', tone: 'attn', source: 'There is no record of a check' };
  return null;
}

const FAILED_LINE = /(✖|✗|×|FAIL\b|FAILED|failed|Error:|error:|AssertionError|not ok\b|Traceback|SyntaxError|Parse error|exit code [1-9])/;

/**
 * Why a check failed, in at most a few lines picked from the end of its output: the lines that say what failed
 * (a test runner's ✖ / FAIL / not ok, an error). The whole output stays behind "Show log".
 */
export function failureReason(tail: string, most = 3): string[] {
  const lines = tail
    .split('\n')
    .map((l) => l.replace(/\u001b\[[0-9;]*m/g, '').trim())
    .filter(Boolean);
  const hits = lines.filter((l) => FAILED_LINE.test(l));
  const unique = [...new Set(hits)].slice(0, most).map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l));
  if (unique.length) return unique;
  return lines.slice(-Math.min(most, lines.length));
}
