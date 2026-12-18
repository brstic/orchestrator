/**
 * Alive v2, shared by the office and every window (docs/ALIVE-V2.md, "Personality" and "How much"): an employee's
 * style — four values that make one colleague come over more, gesture more or say less than another — and how much the
 * office lets them do on their own. The style is the owner's plan's four values; nothing here is a feeling (no mood, no
 * tiredness: the owner, 2026-12-16), and nobody is told they are angry, sad or tired.
 */

export interface Personality {
  /** How readily they go over to people (0 rarely … 1 gladly). */
  sociability: number;
  /** How much the body says: gestures, nods, looks (0 little … 1 a lot). */
  expressiveness: number;
  /** How much work holds their attention (0 easily distracted … 1 deep in it). */
  focus: number;
  /** How few words they use (0 talkative … 1 terse). */
  conciseness: number;
}

/** How much the employees do on their own (Settings → Employees, with Alive v2). Absent: `natural`. */
export const ALIVE_INTENSITIES = ['calm', 'natural', 'social'] as const;
export type AliveIntensity = (typeof ALIVE_INTENSITIES)[number];

/** Per intensity: a new visit at most this often in the office, and turns of the employees' own model per hour. */
export const ALIVE_PACE: Record<AliveIntensity, { startEveryMs: number; turnsPerHour: number }> = {
  calm: { startEveryMs: 60_000, turnsPerHour: 0 },
  natural: { startEveryMs: 15_000, turnsPerHour: 24 },
  social: { startEveryMs: 10_000, turnsPerHour: 48 },
};

function unit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Roles lean a little one way (a reviewer terse and focused, a PM sociable): the rest comes from who they are. */
const ROLE_LEAN: Record<string, Partial<Personality>> = {
  pm: { sociability: 0.15, conciseness: -0.1 },
  lead: { sociability: 0.1 },
  reviewer: { conciseness: 0.15, focus: 0.1 },
  qa: { focus: 0.1 },
  security: { focus: 0.15, sociability: -0.1 },
  designer: { expressiveness: 0.15 },
  frontend: { expressiveness: 0.05 },
};

export const PERSONALITY_KEYS = ['sociability', 'expressiveness', 'focus', 'conciseness'] as const satisfies ReadonlyArray<keyof Personality>;

/** What of a style an owner set is kept: only the four values, each a number held to 0…1 (anything else is left out). */
export function cleanPersonality(v: unknown): Partial<Personality> {
  const out: Partial<Personality> = {};
  if (!v || typeof v !== 'object') return out;
  for (const k of PERSONALITY_KEYS) {
    const n = (v as Record<string, unknown>)[k];
    if (typeof n === 'number' && Number.isFinite(n)) out[k] = Math.max(0, Math.min(1, n));
  }
  return out;
}

/**
 * An employee's style: the same in the office and in every window, for the same employee always (from its id and role)
 * — and, for each value an owner set (`Employee.personality`), that value instead.
 */
export function personalityOf(id: string, roleKey = '', set?: Partial<Personality> | null): Personality {
  const lean = ROLE_LEAN[roleKey] ?? {};
  const chosen = cleanPersonality(set);
  const v = (k: keyof Personality) => chosen[k] ?? Math.max(0, Math.min(1, 0.2 + 0.6 * unit(`${id}:${k}`) + (lean[k] ?? 0)));
  return { sociability: v('sociability'), expressiveness: v('expressiveness'), focus: v('focus'), conciseness: v('conciseness') };
}

/** How well two know each other from the visits they had: each visit counts 1, halving every 14 days. */
export const PAIR_HALF_LIFE_MS = 14 * 86400_000;
export function familiarity(visits: number[], now: number): number {
  let f = 0;
  for (const at of visits) f += Math.pow(0.5, Math.max(0, now - at) / PAIR_HALF_LIFE_MS);
  return f;
}

/** A style in words — only what stands out ("even-keeled" otherwise); never a feeling. */
export function styleWords(p: Personality): string {
  const say = (v: number, hi: string, lo: string) => (v >= 0.62 ? hi : v <= 0.38 ? lo : null);
  const words = [say(p.sociability, 'sociable', 'keeps to themselves'), say(p.expressiveness, 'expressive', 'reserved'), say(p.focus, 'deep in their work', 'easily looks up'), say(p.conciseness, 'a person of few words', 'likes to talk')].filter(Boolean);
  return words.length ? words.join(' · ') : 'even-keeled';
}
