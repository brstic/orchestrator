import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { CodexModel } from '@orchestrator/contracts';

/**
 * ChatGPT on this machine, through the Codex CLI (docs/CODEX.md, "Connecting ChatGPT from the office"): where the
 * office installs Codex when the machine has none, and who is signed in to it.
 */

/** Where the office installs Codex: in the agent's own folder, never system-wide. */
export function ownCodexDir(agentHome: string): string {
  return path.join(agentHome, 'codex');
}

export function ownCodexBin(agentHome: string): string {
  return path.join(ownCodexDir(agentHome), 'node_modules', '.bin', process.platform === 'win32' ? 'codex.cmd' : 'codex');
}

/**
 * Which Codex the agent uses: the one named in its config (a path, not the default `codex`) while it is there, else
 * the one the office installed, else what was configured — `codex` from the PATH.
 */
export function resolveCodexBin(configured: string | null | undefined, agentHome: string): string {
  const set = configured?.trim() || 'codex';
  if (set !== 'codex' && fs.existsSync(set)) return set;
  const own = ownCodexBin(agentHome);
  return fs.existsSync(own) ? own : set;
}

export function codexHome(): string {
  return process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
}

/** A ChatGPT account of the office on a machine is a Codex home of its own: `~/.codex-2`, `~/.codex-work`… (null: the machine's own). */
export const CODEX_ACCOUNT = /^~\/\.codex-[A-Za-z0-9_-]{1,40}$/;

/** Where an account's Codex home is on this machine: null → the machine's own; else a folder `~/.codex-…` of this user. */
export function codexAccountPath(dir: string | null | undefined): string {
  if (!dir) return codexHome();
  if (!CODEX_ACCOUNT.test(dir)) throw new Error(`a ChatGPT account folder is ~/.codex-<name>, not ${dir}`);
  return path.join(os.homedir(), dir.slice(2));
}

function claimsOf(jwt: unknown): Record<string, unknown> | null {
  if (typeof jwt !== 'string') return null;
  const part = jwt.split('.')[1];
  if (!part) return null;
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Who is signed in to Codex here, from its own `auth.json`: the email and the ChatGPT plan in the ID token's claims,
 * or that an API key is set. Nothing else is read out of the file, and no token leaves this function.
 */
export function codexAuth(home = codexHome()): { signedIn: boolean; via: 'chatgpt' | 'api-key' | null; email: string | null; plan: string | null } {
  let file: Record<string, unknown>;
  try {
    file = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8'));
  } catch {
    return { signedIn: false, via: null, email: null, plan: null };
  }
  const tokens = file.tokens && typeof file.tokens === 'object' ? (file.tokens as Record<string, unknown>) : null;
  if (tokens && (tokens.refresh_token || tokens.access_token)) {
    const claims = claimsOf(tokens.id_token) ?? {};
    const profile = (claims['https://api.openai.com/profile'] ?? {}) as Record<string, unknown>;
    const auth = (claims['https://api.openai.com/auth'] ?? {}) as Record<string, unknown>;
    const email = typeof profile.email === 'string' ? profile.email : typeof claims.email === 'string' ? claims.email : null;
    const plan = typeof auth.chatgpt_plan_type === 'string' ? auth.chatgpt_plan_type : null;
    return { signedIn: true, via: 'chatgpt', email, plan };
  }
  if (typeof file.OPENAI_API_KEY === 'string' && file.OPENAI_API_KEY) return { signedIn: true, via: 'api-key', email: null, plan: null };
  return { signedIn: false, via: null, email: null, plan: null };
}

/** Is npm on this machine (so the agent can install Codex)? */
export function hasNpm(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { timeout: 5000 }, (error) => resolve(!error));
  });
}

/** What installs Codex into the agent's own folder: npm, with nothing system-wide and nothing global. */
export function installArgv(agentHome: string): string[] {
  return [process.platform === 'win32' ? 'npm.cmd' : 'npm', 'install', '--prefix', ownCodexDir(agentHome), '--no-audit', '--no-fund', '--loglevel=error', '@openai/codex@latest'];
}

/**
 * Codex's own sign-in with a device code: it prints a page and a one-time code, the person signs in on any computer,
 * and Codex finishes by itself — nothing to paste back, and no local port that the browser must reach. The login is
 * kept in Codex's file (`auth.json`), which the managed runtime reads.
 */
export function signInArgv(bin: string): string[] {
  return [bin, 'login', '--device-auth', '-c', 'cli_auth_credentials_store="file"'];
}

/** Codex's `model/list` answer, as the office keeps it: the models it shows, each with the efforts it takes. */
export function parseCodexModels(result: unknown): CodexModel[] {
  const data = (result as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '');
  const out: CodexModel[] = [];
  for (const raw of data.slice(0, 60)) {
    const m = (raw ?? {}) as Record<string, unknown>;
    const id = text(m.model ?? m.id, 100);
    // (Only a name the office would take for an employee's model: `cleanModel` on the server.)
    if (!/^[A-Za-z0-9][A-Za-z0-9._:\[\]@/-]{0,99}$/.test(id) || m.hidden === true) continue;
    const efforts = (Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : [])
      .map((x) => ({ value: text((x as Record<string, unknown>)?.reasoningEffort, 24).toLowerCase(), description: text((x as Record<string, unknown>)?.description, 160) }))
      .filter((x) => /^[a-z][a-z0-9_-]{0,23}$/.test(x.value));
    const def = text(m.defaultReasoningEffort, 24).toLowerCase();
    out.push({ id, name: text(m.displayName, 80) || id, description: text(m.description, 200), efforts, defaultEffort: efforts.some((x) => x.value === def) ? def : null, isDefault: m.isDefault === true });
  }
  return out;
}

/**
 * Which models this Codex offers to who is signed in, and the efforts each takes — asked of Codex itself
 * (`codex app-server`, `model/list`), so the office offers only what works on that machine and plan. Asked in a
 * folder of its own (`<agent home>/codex-models`) that shares the machine's login and nothing of its configuration.
 * An empty list when Codex does not answer in time.
 */
export function listCodexModels(bin: string, agentHome: string, loginHome = codexHome(), timeoutMs = 20_000): Promise<CodexModel[]> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      const home = path.join(agentHome, 'codex-models');
      fs.mkdirSync(home, { recursive: true, mode: 0o700 });
      const target = path.join(home, 'auth.json');
      const source = path.join(loginHome, 'auth.json');
      fs.rmSync(target, { force: true });
      if (fs.existsSync(source)) fs.symlinkSync(source, target);
      child = spawn(bin, ['app-server', '--listen', 'stdio://'], { cwd: home, env: { ...process.env, CODEX_HOME: home }, stdio: ['pipe', 'pipe', 'ignore'], shell: process.platform === 'win32' });
    } catch {
      resolve([]);
      return;
    }
    let done = false;
    const finish = (list: CodexModel[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        child.stdin?.end();
        child.kill();
      } catch {
        /* gone */
      }
      resolve(list);
    };
    const timer = setTimeout(() => finish([]), timeoutMs);
    child.on('error', () => finish([]));
    child.on('close', () => finish([]));
    const send = (m: object) => child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    readline.createInterface({ input: child.stdout! }).on('line', (line) => {
      let m: { id?: unknown; result?: unknown; error?: unknown };
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'model/list', params: {} });
      } else if (m.id === 2) finish(m.error ? [] : parseCodexModels(m.result));
    });
    child.stdin?.on('error', () => finish([]));
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'orchestrator', title: 'Orchestrator', version: '0.1.0' }, capabilities: { experimentalApi: false } } });
  });
}
