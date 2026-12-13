/**
 * What an employee says out loud, over its head (docs/OFFICE-CHAT.md): a few words at a time, as subtitles — never a
 * paragraph across the screen. The whole line is in the chat.
 */

/** At most this many characters in the bubble at once. */
export const BUBBLE_CHARS = 64;

/** The line cut into bubbles: by sentence, and a long sentence by words, each at most `max` characters. */
export function bubbleParts(text: string, max = BUBBLE_CHARS): string[] {
  const out: string[] = [];
  // Whether the last bubble is a whole sentence (a short one may take the next sentence with it).
  let whole = false;
  const sentences = text.replace(/\s+/g, ' ').trim().match(/[^.!?…]+[.!?…]*["')\]]*\s*/g) ?? [];
  for (const s of sentences.map((x) => x.trim()).filter(Boolean)) {
    if (s.length <= max) {
      // Two short sentences go together when they fit.
      const last = out.at(-1);
      if (whole && last && last.length + 1 + s.length <= max && last.length < max / 2) out[out.length - 1] = `${last} ${s}`;
      else out.push(s);
      whole = true;
      continue;
    }
    whole = false;
    let cur = '';
    for (const w of s.split(' ')) {
      const word = w.length > max ? `${w.slice(0, max - 1)}…` : w;
      if (cur && cur.length + 1 + word.length > max) {
        out.push(`${cur} …`.slice(0, max + 2));
        cur = word;
      } else cur = cur ? `${cur} ${word}` : word;
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** How long one bubble stays: long enough to read it. */
export const bubbleMs = (part: string): number => 1800 + part.length * 45;

/** The bubble to show `elapsed` ms after the line was said, or null once all of it has been shown. */
export function bubbleAt(parts: string[], elapsed: number): string | null {
  let t = elapsed;
  for (const p of parts) {
    const d = bubbleMs(p);
    if (t < d) return p;
    t -= d;
  }
  return null;
}
