import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldText, searchWords } from '@orchestrator/contracts';

/**
 * The office's own manual, for its employees (2026-12-17: colleagues kept asking the Builder how the office works —
 * where an owner clicks to rent an employee, how a phone is paired with a bot — all of it written in `docs/`). Read
 * from the `docs/` folder the office ships with (three levels up from the source file and from the built server
 * alike; `ORCH_DOCS_DIR` elsewhere): its pages split at their headings, the sections with most of the words asked
 * first. Plans, private notes and the record of decisions are left out: they say what was meant, not what is.
 */
export interface HelpSection {
  file: string;
  heading: string;
  text: string;
  score: number;
}

const SKIP = new Set(['DECISIONS.md', 'CHANGELOG.md', 'STATUS.md', 'HANDOVER.md']);

export function docsDir(): string {
  return process.env.ORCH_DOCS_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs');
}

let cache: { dir: string; at: number; sections: Array<Omit<HelpSection, 'score'> & { folded: string; head: string }> } | null = null;

function sections(dir: string) {
  if (cache && cache.dir === dir && Date.now() - cache.at < 10 * 60_000) return cache.sections;
  const out: NonNullable<typeof cache>['sections'] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !SKIP.has(f));
  } catch {
    /* no manual on this machine */
  }
  for (const file of files) {
    let body = '';
    try {
      body = fs.readFileSync(path.join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const title = /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? file;
    let heading = title;
    let lines: string[] = [];
    const flush = () => {
      const text = lines.join('\n').trim();
      if (text.length > 40) out.push({ file, heading, text, folded: foldText(`${heading}\n${text}`), head: foldText(`${title} ${heading}`) });
      lines = [];
    };
    for (const line of body.split('\n')) {
      const h = /^#{2,3}\s+(.+)$/.exec(line);
      if (h) {
        flush();
        heading = `${title} › ${h[1]!.trim()}`;
      } else lines.push(line);
    }
    flush();
  }
  cache = { dir, at: Date.now(), sections: out };
  return out;
}

/** The sections that answer it best (at most `max`), most of the words first, words in the heading counting double. */
export function officeHelp(query: string, max = 3, dir = docsDir()): HelpSection[] {
  const words = searchWords(query).filter((w) => w.length > 2);
  if (!words.length) return [];
  const need = Math.max(1, Math.ceil(words.length / 2));
  return sections(dir)
    .map((s) => {
      const found = words.filter((w) => s.folded.includes(w));
      const inHead = words.filter((w) => s.head.includes(w)).length;
      return { file: s.file, heading: s.heading, text: s.text, n: found.length, score: found.length * 2 + inHead * 2 - s.text.length / 20000 };
    })
    .filter((s) => s.n >= need)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(({ n: _n, ...s }) => s);
}
