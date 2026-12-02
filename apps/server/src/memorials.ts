import { MEMORIAL_LIMITS, newId, nowIso, type Memorial } from '@orchestrator/contracts';
import type { Storage } from '@orchestrator/database';

const KV = 'memorials';
const photoKey = (id: string) => `memorial.photo.${id}`;

/** A picture as it is kept: its kind and its bytes. */
export interface MemorialPhoto {
  type: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Buffer;
}

/** What a picture's first bytes say it is — only the kinds a window draws; anything else is not a picture. */
export function photoType(data: Buffer): MemorialPhoto['type'] | null {
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length > 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The words on a plaque: one line of plain text. */
export function cleanWords(input: unknown): string {
  const words = String(input ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MEMORIAL_LIMITS.wordsChars);
  return words || 'Forever in our hearts';
}

/** A name remembered without a member: one line of plain text, not empty. */
export function cleanName(input: unknown): string {
  const name = String(input ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MEMORIAL_LIMITS.nameChars)
    .trim();
  if (!name) throw Object.assign(new Error('Whom to remember: a name is needed.'), { statusCode: 400 });
  return name;
}

/**
 * The colleagues remembered in the office (docs/MEMORIAL.md): one memorial per member, its picture kept beside it in
 * the office's store. Changes are told to every window (`onChange`).
 */
export class Memorials {
  private list: Memorial[];
  private store: Storage;
  private onChange: (list: Memorial[]) => void;

  constructor(store: Storage, onChange: (list: Memorial[]) => void) {
    this.store = store;
    this.onChange = onChange;
    this.list = store.kvGet<Memorial[]>(KV, []);
  }

  all(): Memorial[] {
    return this.list;
  }

  get(id: string): Memorial {
    const m = this.list.find((x) => x.id === id);
    if (!m) throw Object.assign(new Error('There is no such memorial.'), { statusCode: 404 });
    return m;
  }

  /**
   * Put one up for a member, or for somebody by name alone (`id` null); when there is one already for them, its words
   * change.
   */
  add(member: { id: string | null; name: string }, words: unknown, by: string): Memorial {
    const name = member.id ? member.name : cleanName(member.name);
    const had = this.list.find((x) => (member.id ? x.memberId === member.id : !x.memberId && x.name.toLowerCase() === name.toLowerCase()));
    if (had) return this.update(had.id, words);
    const m: Memorial = { id: newId(), memberId: member.id, name, words: cleanWords(words), photo: 0, createdAt: nowIso(), by };
    this.list = [...this.list, m];
    this.save();
    return m;
  }

  update(id: string, words: unknown): Memorial {
    const m = this.get(id);
    m.words = cleanWords(words);
    this.save();
    return m;
  }

  /** Their picture: a JPEG, PNG or WebP, at most `MEMORIAL_LIMITS.photoBytes`. */
  setPhoto(id: string, data: Buffer): Memorial {
    const m = this.get(id);
    if (data.length > MEMORIAL_LIMITS.photoBytes) throw Object.assign(new Error('The picture is too large (1.5 MB at most).'), { statusCode: 400 });
    const type = photoType(data);
    if (!type) throw Object.assign(new Error('That is not a picture (JPEG, PNG or WebP).'), { statusCode: 400 });
    this.store.kvSet(photoKey(id), { type, data: data.toString('base64') });
    m.photo = (m.photo || 0) + 1;
    this.save();
    return m;
  }

  photo(id: string): MemorialPhoto | null {
    this.get(id);
    const kept = this.store.kvGet<{ type: MemorialPhoto['type']; data: string } | null>(photoKey(id), null);
    return kept ? { type: kept.type, data: Buffer.from(kept.data, 'base64') } : null;
  }

  remove(id: string): Memorial {
    const m = this.get(id);
    this.list = this.list.filter((x) => x.id !== id);
    this.store.kvSet(photoKey(id), null);
    this.save();
    return m;
  }

  private save(): void {
    this.store.kvSet(KV, this.list);
    this.onChange(this.list);
  }
}
