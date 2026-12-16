/**
 * Put live (docs/plans/BUILDERS.md, phase 5): a new version of the office, built on the server from a Builder's clone
 * of the repository and swapped in by `scripts/self-update.sh` — run as a transient service of its own, so that the
 * restart of the office does not stop it halfway. The office only starts it and reads what it writes.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Engine } from '@orchestrator/orchestration';
import { EngineError } from '@orchestrator/orchestration';

export interface ReleaseStatus {
  phase: 'building' | 'swapping' | 'checking' | 'live' | 'rolled-back' | 'failed';
  step: string;
  version: string;
  build: string;
  startedAt: string;
  endedAt: string | null;
}

/** The running program's folder (`<install>/app` on the server; the repository when run from source). */
export function programRoot(): string {
  // The bundle is <app>/apps/server/dist/orchestrator-server.mjs; the source <repo>/apps/server/src/release.ts.
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
}

/** The version the office runs, as the package wrote it (null when run from source). */
export function liveVersion(root = programRoot()): { version: string | null; build: string | null } {
  const read = (f: string) => {
    try {
      return fs.readFileSync(path.join(root, f), 'utf8').trim() || null;
    } catch {
      return null;
    }
  };
  return { version: read('VERSION'), build: read('BUILD') };
}

const UNDER_WAY = ['building', 'swapping', 'checking'];
/** A release that has said nothing for this long is not under way any more (its service died with the machine). */
const STALE_MS = 45 * 60_000;

export function releaseStatus(dataDir: string): { status: ReleaseStatus | null; log: string[] } {
  let status: ReleaseStatus | null = null;
  try {
    status = JSON.parse(fs.readFileSync(path.join(dataDir, 'release.json'), 'utf8'));
  } catch {
    /* none yet */
  }
  let log: string[] = [];
  try {
    log = fs.readFileSync(path.join(dataDir, 'release.log'), 'utf8').trimEnd().split('\n').slice(-40);
  } catch {
    /* none yet */
  }
  return { status, log };
}

export function underWay(s: ReleaseStatus | null, now = Date.now()): boolean {
  if (!s || !UNDER_WAY.includes(s.phase)) return false;
  const at = Date.parse(s.startedAt);
  return Number.isFinite(at) && now - at < STALE_MS;
}

/** Why Put live cannot be done here, or null. */
export function cannotRelease(engine: Engine, employeeId: string, dataDir: string): string | null {
  const e = engine.core.employees.get(employeeId);
  if (!e || e.archived) return 'No such employee.';
  if (e.roleKey !== 'builder') return `${e.name} is not a Builder: a version is put live from a Builder's clone of the office.`;
  const host = e.hostId ? engine.core.hosts.get(e.hostId) : undefined;
  if (!host?.local) return `${e.name} works on another machine: a version is put live from a clone on the office's own server (move them there first).`;
  if (process.platform !== 'linux') return 'Put live works where the office runs as a service (its server, Linux with systemd); here, deploy as before.';
  const repo = engine.core.projects.get(e.projectId ?? '')?.repoPath ?? e.workingDir;
  if (!repo || !fs.existsSync(path.join(repo, '.git'))) return `${e.name} has no clone of the repository to build from.`;
  if (!fs.existsSync(path.join(programRoot(), 'scripts', 'self-update.sh'))) return 'This version of the office has no self-update script: deploy once more from a computer.';
  try {
    execFileSync('systemd-run', ['--version'], { stdio: 'ignore' });
  } catch {
    return 'systemd-run is not there: Put live needs the office to run as a systemd user service.';
  }
  if (underWay(releaseStatus(dataDir).status)) return 'A version is being put live already.';
  return null;
}

/** Start Put live: the build and the swap run in a service of their own; the office goes on until it is restarted. */
export function startRelease(engine: Engine, employeeId: string, opts: { dataDir: string; port: number; actor: string }): ReleaseStatus {
  const why = cannotRelease(engine, employeeId, opts.dataDir);
  if (why) throw new EngineError(why, 409);
  const e = engine.core.employees.require(employeeId);
  const repo = engine.core.projects.get(e.projectId ?? '')?.repoPath ?? e.workingDir!;
  const root = programRoot();
  const statusFile = path.join(opts.dataDir, 'release.json');
  const first: ReleaseStatus = { phase: 'building', step: 'Starting', version: '', build: '', startedAt: new Date().toISOString(), endedAt: null };
  fs.writeFileSync(statusFile, JSON.stringify(first) + '\n');
  const env = [`HOME=${process.env.HOME ?? ''}`, `PATH=${process.env.PATH ?? ''}`, `ORCH_SELF_DIR=${path.dirname(root)}`, `ORCH_SELF_STATUS=${statusFile}`, `ORCH_SELF_URL=http://127.0.0.1:${opts.port}/`];
  if (process.env.ORCH_SELF_UNIT) env.push(`ORCH_SELF_UNIT=${process.env.ORCH_SELF_UNIT}`);
  const unit = `orch-release-${Date.now()}`;
  const child = spawn('systemd-run', ['--user', `--unit=${unit}`, '--collect', '--quiet', ...env.map((v) => `--setenv=${v}`), 'sh', path.join(root, 'scripts', 'self-update.sh'), 'release', repo], { stdio: 'ignore', detached: true });
  child.unref();
  engine.core.audit(opts.actor, 'office.release_started', e.id, { builder: e.name, repo, unit });
  engine.core.event({ type: 'office.release', source: 'owner', summary: `A new version of the office is being put live from ${e.name}'s clone`, employeeId: e.id, data: { unit } });
  return first;
}
