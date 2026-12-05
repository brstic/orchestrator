import type { Employee, Project } from '@orchestrator/contracts';
import { DEFAULT_HIGH_RISK_PATTERNS } from './prompts.ts';

/**
 * "Always allow" on a high-risk request (docs/HELD-REQUESTS.md, "Always allow"): an owner says that for this one
 * employee, commands that are high-risk only for these reasons (the patterns of the office's high-risk list they
 * match — `sudo`, `git push`, …) are not to be asked about again. The office then answers such a held command at once
 * and writes it down. Never for the office's own files, never for the release gate, never set by anybody but an owner.
 */

/** What each of the default patterns is about, in a few words (in the order of `DEFAULT_HIGH_RISK_PATTERNS`). */
export const HIGH_RISK_LABELS = [
  'deleting a whole folder tree (rm -rf on /, ~ or ..)',
  'git push',
  'git reset --hard',
  'git clean -f',
  'switching to main, master or develop',
  'removing git worktrees',
  'dropping or truncating a table or database',
  'kubectl / helm changes',
  'terraform apply / destroy',
  'publishing a package',
  'docker push',
  'piping a download into a shell',
  'sudo',
  'chmod -R 777',
  'deploying or releasing to production',
  'reading key or credential files',
];

export interface Risk {
  pattern: string;
  label: string;
}

/** The high-risk patterns that stand in front of this employee: the office's list and their project's own. */
export function riskPatternsFor(project: Pick<Project, 'policy'> | undefined): string[] {
  return [...DEFAULT_HIGH_RISK_PATTERNS, ...(project?.policy.highRiskPatterns ?? [])];
}

/** Every pattern a command matches (as the machine matches them: case ignored), with what it is about. */
export function risksOf(command: string, patterns: string[]): Risk[] {
  const out: Risk[] = [];
  for (const pattern of patterns) {
    let re: RegExp;
    try {
      re = new RegExp(pattern, 'i');
    } catch {
      continue;
    }
    if (!re.test(command)) continue;
    const i = DEFAULT_HIGH_RISK_PATTERNS.indexOf(pattern);
    out.push({ pattern, label: i >= 0 ? HIGH_RISK_LABELS[i]! : `the project's pattern ${pattern}` });
  }
  return out;
}

/** Has an owner always allowed every reason this command is high-risk, for this employee? (Nothing matched: no.) */
export function alwaysAllows(employee: Pick<Employee, 'alwaysAllowed'> | null | undefined, risks: Risk[]): boolean {
  if (!employee?.alwaysAllowed?.length || !risks.length) return false;
  const allowed = new Set(employee.alwaysAllowed.map((a) => a.pattern));
  return risks.every((r) => allowed.has(r.pattern));
}
