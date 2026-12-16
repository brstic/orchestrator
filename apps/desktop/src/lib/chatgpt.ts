import type { CodexAccount, CodexAccountLogin, Host } from '@orchestrator/contracts';

/**
 * What Codex's device-code sign-in shows, read from its terminal: the page to open and the one-time code to enter
 * there (docs/CODEX.md, "Connecting ChatGPT from the office"). Codex 0.155 prints the page on the line after "Open this
 * link" and the code on the line after "one-time code"; any OpenAI address and any code of that shape are taken.
 */
export function deviceSignIn(lines: string[]): { link: string | null; code: string | null } {
  const text = lines.join('\n');
  const link = /https:\/\/auth\.openai\.com\/[^\s'"<>]+/.exec(text)?.[0] ?? null;
  const after = text.split(/one-time code/i)[1] ?? '';
  const code = /\b[A-Z0-9]{4,5}-[A-Z0-9]{4,6}\b/.exec(after)?.[0] ?? null;
  return { link, code };
}

/** A ChatGPT plan as people say it: "plus" → "Plus". */
export function planName(plan: string | null | undefined): string | null {
  if (!plan) return null;
  return plan[0]!.toUpperCase() + plan.slice(1);
}

/** One line about ChatGPT on a machine, for the AI Providers tab. */
export function chatgptLine(host: Host): { state: 'connected' | 'signed-out' | 'missing' | 'unknown'; text: string } {
  const c: CodexAccount | undefined = host.info?.codex;
  if (!c) return { state: 'unknown', text: host.info ? 'Its app is too old to say — update the app there to connect ChatGPT from here' : 'Not known yet: the machine has not been in the office since this was added' };
  if (c.signedIn) {
    const who = c.via === 'api-key' ? 'with an OpenAI API key' : `as ${c.email ?? 'a ChatGPT account'}`;
    return { state: 'connected', text: `Signed in ${who}${planName(c.plan) ? ` · ${planName(c.plan)}` : ''}` };
  }
  if (c.installed) return { state: 'signed-out', text: 'Codex is installed; nobody is signed in' };
  return { state: 'missing', text: c.canInstall ? 'Codex is not installed — the office can install it' : 'Codex is not installed, and there is no npm to install it with' };
}

/** A ChatGPT account by who is signed in to it, as Claude accounts are called by their e-mail address. */
export function chatgptAccountName(a: Pick<CodexAccountLogin, 'dir' | 'signedIn' | 'via' | 'email'> & { unknown?: boolean }): string {
  if (a.signedIn) return a.via === 'api-key' ? 'An OpenAI API key' : a.email ?? 'A ChatGPT account';
  if (a.unknown) return a.dir ?? "The machine's own login";
  return 'Not signed in yet';
}

/**
 * Why an employee cannot be put on ChatGPT (their profile's "Thinks with"), or null when they can. A self-driven
 * employee picks up work by themselves, which a ChatGPT employee does not do; and the machine must have ChatGPT
 * connected. (The office refuses the same on saving; a rented employee is refused there, in its words.)
 */
export function chatgptRefusal(e: { selfDriven?: boolean }, host: Pick<Host, 'name' | 'info'> | undefined): string | null {
  if (e.selfDriven) return 'This employee takes work by themselves; a ChatGPT employee works only on what they are given. Turn that off first.';
  if (!host) return 'Choose the machine first.';
  if (!host.info?.runtimes?.includes('codex_managed')) return `${host.name} has no ChatGPT connected: connect it in Company → AI Providers.`;
  return null;
}
