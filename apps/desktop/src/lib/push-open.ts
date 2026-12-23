/** What a tap on a notification opens (`open` in apps/server/src/push.ts): a request, a ticket, or the talk with an employee. */
export interface Opens {
  kind: 'question' | 'task' | 'talk';
  id: string;
}

export function parseOpen(given: unknown): Opens | null {
  const m = /^(question|task|talk):([A-Za-z0-9_-]{1,80})$/.exec(typeof given === 'string' ? given : '');
  return m ? { kind: m[1] as Opens['kind'], id: m[2]! } : null;
}

/** Why this browser cannot have notifications now; null: it can. */
export function pushHurdle(b: { app: boolean; iphone: boolean; homeScreen: boolean; supported: boolean; permission: string }): 'app' | 'home-screen' | 'unsupported' | 'denied' | null {
  if (b.app) return 'app';
  if (b.iphone && !b.homeScreen) return 'home-screen';
  if (!b.supported) return 'unsupported';
  return b.permission === 'denied' ? 'denied' : null;
}
