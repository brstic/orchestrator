import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NamedFiles } from '@orchestrator/contracts';

const MAX_FILES = 40;
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_COMMAND = 64 * 1024;

/** The words of a command, quotes taken off; a quoted text with spaces in it (`bash -c '…'`) also gives its own words. */
function wordsOf(command: string, depth = 0): string[] {
  const out: string[] = [];
  let word = '';
  let quoted = false;
  const end = () => {
    if (word) out.push(word);
    if (word && quoted && depth < 3 && /[\s;|&<>()]/.test(word)) out.push(...wordsOf(word, depth + 1));
    word = '';
    quoted = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === "'" || c === '"') {
      quoted = true;
      let to = i + 1;
      while (to < command.length && command[to] !== c) {
        if (c === '"' && command[to] === '\\') to++;
        word += command[to] ?? '';
        to++;
      }
      i = to;
    } else if (c === '\\') {
      i++;
      if (command[i] !== '\n') word += command[i] ?? '';
    } else if (/[\s;|&<>()`]/.test(c)) end();
    else word += c;
  }
  end();
  return out;
}

/** What a word may name: itself, and what stands after `=` or `@` in it (`--file=a.json`, `-F mail=@a.txt`, `-d@a`). */
const partsOf = (word: string): string[] => [...new Set([word, word.slice(word.indexOf('=') + 1), word.slice(word.lastIndexOf('@') + 1), word.replace(/^-[a-zA-Z]/, '')])].filter((p) => p && !p.startsWith('-') && !p.includes('://') && !p.includes('\0') && p.length < 1024);

const looksLikeFile = (p: string): boolean => /\//.test(p) || /\.[a-z][a-z0-9]{0,4}$/i.test(p);

/** One file's mark: its sha256; `size:changed` for one too big to read; null: there is none. Undefined: not a plain file, or not readable. */
export async function printOf(file: string): Promise<string | null | undefined> {
  try {
    const st = await fs.promises.stat(file);
    if (!st.isFile()) return undefined;
    if (st.size > MAX_BYTES) return `${st.size}:${st.mtimeMs}`;
    return createHash('sha256').update(await fs.promises.readFile(file)).digest('hex');
  } catch (e) {
    return ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '') ? null : undefined;
  }
}

/**
 * The files a held command names, each with its mark, so that a yes given later lets it run only while they are what
 * they were (docs/HELD-REQUESTS.md, "Not decided in 15 minutes"). Read from the command's text, like the fences: a
 * name the command puts together itself, or a file that a named script opens, is not seen. `unsure` says so in words
 * an owner reads. It never decides anything; a file too many is harmless, it only has to stay the same.
 */
export async function namedFiles(command: string, cwd: string): Promise<NamedFiles> {
  const unsure = new Set<string>();
  const files = new Map<string, string | null>();
  if (command.length > MAX_COMMAND) return { files: [], unsure: ['the command is too long to look through'] };
  const words = wordsOf(command);
  const plain = (p: string) => p.replace(/^~(?=\/|$)/, os.homedir()).replace(/^\$(HOME|\{HOME\})(?=\/|$)/, os.homedir());
  // Where a relative name may lead: the folder it runs in, and every folder the command goes to on the way.
  const bases = [cwd];
  words.forEach((w, i) => {
    const to = words[i + 1];
    if ((w === 'cd' || w === 'pushd' || w === '-C') && to) for (const b of [...bases]) bases.push(path.resolve(b, plain(to)));
  });
  const from = [...new Set(bases)].slice(0, 8);
  if (/\$(?!HOME\b|\{HOME\})|`/.test(command)) unsure.add('names the command puts together itself ($…)');
  if (words.some((w) => /[*?]|\[.+\]|\{.*,.*\}/.test(w) && !w.includes('://'))) unsure.add('files it names by a pattern (*)');
  if (words.some((w) => /^(ssh|scp|sftp|rsync|docker|podman|kubectl)$/.test(path.basename(w)))) unsure.add('files on another machine or in a container');
  if (words.some((w) => /^(npm|npx|pnpm|yarn|make|just|composer|cargo|go)$/.test(path.basename(w)))) unsure.add("what the project's own scripts run");
  for (const part of new Set(words.flatMap(partsOf))) {
    for (const base of from) {
      const at = path.resolve(base, plain(part));
      if (files.has(at)) continue;
      if (files.size >= MAX_FILES) {
        unsure.add(`more than ${MAX_FILES} files`);
        break;
      }
      const print = await printOf(at);
      if (typeof print === 'string') {
        files.set(at, print);
        if (/\.(sh|bash|py|js|mjs|cjs|ts|php|rb|pl)$/i.test(at) || (await isProgram(at))) unsure.add(`what ${path.basename(at)} itself opens or loads`);
      } else if (print === null && looksLikeFile(part)) files.set(at, null);
      else if (print === undefined && fs.existsSync(at) && !at.startsWith('/dev/') && !bases.includes(at)) unsure.add(`what is in ${path.basename(at) || at}`);
    }
  }
  return { files: [...files].map(([p, sha]) => ({ path: p, sha })).sort((a, b) => (a.path < b.path ? -1 : 1)), unsure: [...unsure].slice(0, 10) };
}

const isProgram = (file: string): Promise<boolean> => fs.promises.access(file, fs.constants.X_OK).then(() => true, () => false);
