/**
 * The long memory by its words. What employees ask for is mostly names, ticket numbers and exact terms; comparing
 * meanings (MemPalace) misses those often and answers a question about nothing here with something every time. So the
 * office keeps an index of the words of its own records, in memory: BM25, the title counting three times, letters
 * without their marks (č = c, đ = dj), longer words by their beginning (so an ending does not matter, in Serbian or
 * English). It also says how much of the question a record covers, which is what "nothing on that" is decided by.
 */

const STOP = new Set(
  (
    'a an the and or of in on to for from by at as is are was were be been it its that this these those with who what how why when where which did does do has have had not no we i you they he she there any anybody about already yet ' +
    'u na za da li je su sa se od iz po ne ni ili ali o s k sto sta kako ko koji koja koje kad kada gde zasto nije nisu smo ste sam si bi ce cemo vec jos ima nema neko'
  ).split(' '),
);

const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/\p{M}/gu, '');
/** A word as it is compared: a longer one by its beginning; one with a digit in it (T-742, 7.2, a port) whole. */
const stem = (w: string) => (w.length <= 5 || /\d/.test(w) ? w : w.slice(0, Math.max(5, Math.ceil(w.length * 0.7))));
const WORD = /[a-z]+-\d+|[\p{L}\p{N}]+/gu;

/** The words of a text as they are compared, without the ones that say nothing. */
export function wordsOf(text: string): string[] {
  return (fold(text).match(WORD) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
}

export interface WordHit {
  id: string;
  score: number;
  /** How much of what the question asks about is in the record (0…1): rare words count for more than common ones. */
  covered: number;
}

const K = 1.2;
const B = 0.6;
const TITLE_EXTRA = 2;
/** Counted as if there were this many more records: among the first few of a new office a word that is in most of them still says something. */
const SOME = 1000;

export class WordIndex {
  private ids: Array<string | null> = [];
  private lengths: number[] = [];
  private total = 0;
  private known = new Set<string>();
  /** Per word: the record's number and how often, one after the other. */
  private postings = new Map<string, number[]>();
  /** A ticket's key, as its own record's title begins with it, to that record. */
  private tickets = new Map<string, string>();

  get size(): number {
    return this.known.size;
  }

  /** A record written again: what it said before is not found any more. */
  renew(id: string, text: string): void {
    // (Its words stay in the lists under a number that has no record: they are skipped, and gone after a restart.)
    const n = this.known.has(id) ? this.ids.indexOf(id) : -1;
    if (n >= 0) this.ids[n] = null;
    this.known.delete(id);
    this.add(id, text);
  }

  /** A record, once: its first line is its title. */
  add(id: string, text: string): void {
    if (this.known.has(id)) return;
    this.known.add(id);
    const ticket = /^# ([a-z]+-\d+) /i.exec(text)?.[1];
    if (ticket) this.tickets.set(ticket.toLowerCase(), id);
    const count = new Map<string, number>();
    for (const w of wordsOf(text)) count.set(w, (count.get(w) ?? 0) + 1);
    for (const w of wordsOf(text.split('\n', 1)[0]!)) count.set(w, (count.get(w) ?? 0) + TITLE_EXTRA);
    const n = this.ids.push(id) - 1;
    let length = 0;
    for (const [w, c] of count) {
      length += c;
      const list = this.postings.get(w);
      if (list) list.push(n, c);
      else this.postings.set(w, [n, c]);
    }
    this.lengths.push(length);
    this.total += length;
  }

  /** The records of the tickets a question names by their key, in the question's order. */
  named(question: string): string[] {
    const keys = new Set(question.toLowerCase().match(/\b[a-z]+-\d+\b/g) ?? []);
    return [...keys].flatMap((k) => this.tickets.get(k) ?? []);
  }

  /** How much a word says: one that is in few records says more. */
  weight(word: string): number {
    const n = (this.postings.get(word)?.length ?? 0) / 2;
    return Math.log(1 + (this.ids.length + SOME - n + 0.5) / (n + 0.5));
  }

  search(question: string, results: number, only: (id: string) => boolean = () => true): WordHit[] {
    const words = [...new Set(wordsOf(question))];
    if (!words.length || !this.ids.length) return [];
    const average = this.total / this.ids.length;
    let all = 0;
    const found = new Map<number, { score: number; covered: number }>();
    for (const w of words) {
      const weight = this.weight(w);
      all += weight;
      const list = this.postings.get(w) ?? [];
      for (let i = 0; i < list.length; i += 2) {
        const n = list[i]!;
        if (this.ids[n] === null) continue;
        const c = list[i + 1]!;
        const hit = found.get(n) ?? { score: 0, covered: 0 };
        hit.score += (weight * c * (K + 1)) / (c + K * (1 - B + (B * this.lengths[n]!) / average));
        hit.covered += weight;
        found.set(n, hit);
      }
    }
    return [...found]
      .map(([n, h]) => ({ id: this.ids[n]!, score: h.score, covered: h.covered / all }))
      .filter((h) => only(h.id))
      .sort((a, b) => b.score - a.score)
      .slice(0, results);
  }

  /** The part of a record, at most `chars` long, that has most of what the question asks about. */
  passage(question: string, text: string, chars: number): string {
    if (text.length <= chars) return text;
    const wanted = new Set(wordsOf(question));
    // (Matched on the text as it stands, so the places are the text's own.)
    const places: Array<{ at: number; word: string }> = [];
    for (const m of text.matchAll(/[A-Za-z]+-\d+|[\p{L}\p{N}]+/gu)) {
      const word = stem(fold(m[0]));
      if (wanted.has(word)) places.push({ at: m.index, word });
    }
    let best = { at: 0, worth: 0 };
    for (let i = 0; i < places.length; i++) {
      const seen = new Set<string>();
      let worth = 0;
      for (let j = i; j < places.length && places[j]!.at < places[i]!.at + chars * 0.8; j++) {
        // A word met again still counts a little: a part about the subject before one that names it in passing.
        worth += this.weight(places[j]!.word) * (seen.has(places[j]!.word) ? 0.1 : 1);
        seen.add(places[j]!.word);
      }
      if (worth > best.worth) best = { at: places[i]!.at, worth };
    }
    let from = Math.max(0, Math.min(best.at - Math.round(chars * 0.15), text.length - chars));
    if (from > 0) from += /\s/.exec(text.slice(from))?.index ?? 0;
    let part = text.slice(from, from + chars);
    if (from + chars < text.length) part = part.replace(/\s+\S*$/, '');
    return `${from > 0 ? '…' : ''}${part.trim()}${from + chars < text.length ? '…' : ''}`;
  }
}
