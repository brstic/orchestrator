import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
