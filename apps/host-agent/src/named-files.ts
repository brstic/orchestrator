import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NamedFiles } from '@orchestrator/contracts';
import { withoutPlainReads } from './plain-reads.ts';

const MAX_FILES = 40;
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_COMMAND = 64 * 1024;
const MAX_FOLDERS = 8;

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

/** Tools of the system that load nothing of a project's: what they work on, the command names. */
const KNOWN = new Set(('[ awk base64 basename break bzip2 cat cd chmod chown clear cmp comm continue cp curl cut date dd df diff dig dirname du echo egrep exit export false fgrep file find gawk gh grep gunzip gzip head hostname id jq kill less ln local ls mail mailx md5sum mkdir mktemp msmtp mv nc openssl paste ping popd printf ps pushd pwd read readlink realpath return rm rmdir sed sendmail seq set sha1sum sha256sum shift shopt sleep sort stat swaks tail tar tee test touch tr trap true uname uniq unset unzip wait wc wget which whoami xxd xz yes zcat zip : done esac fi in for case function }').split(' '));
/** Words after which the program comes. */
const BEFORE = new Set('! { builtin command do doas elif else env eval exec if ionice nice nohup parallel setsid stdbuf sudo then time timeout until watch while xargs'.split(' '));
/** Their options whose value is the next word: a letter each, and the long ones (`sudo -u www-data notify2`). */
const TAKES: Record<string, [string, string[]]> = {
  sudo: ['CDghpRrTtUu', ['--user', '--group', '--host', '--prompt', '--chdir', '--chroot', '--role', '--type', '--other-user', '--close-from', '--command-timeout']],
  doas: ['Cu', []],
  xargs: ['EILPadns', ['--arg-file', '--delimiter', '--max-args', '--max-procs', '--max-chars', '--replace', '--max-lines', '--process-slot-var']],
  parallel: ['IajnNdS', ['--jobs', '--arg-file', '--delay', '--timeout', '--colsep', '--joblog', '--results']],
  env: ['CSu', ['--unset', '--chdir']],
  nice: ['n', ['--adjustment']],
  ionice: ['cnpPu', ['--class', '--classdata']],
  timeout: ['ks', ['--signal', '--kill-after']],
  stdbuf: ['eio', ['--input', '--output', '--error']],
  time: ['fo', ['--format', '--output']],
  watch: ['nq', ['--interval', '--equexit']],
  exec: ['a', []],
};
/** Does this option's value stand in the next word? (`-u www-data` and `-nu www-data` do; `-uwww-data` holds it.) */
function valueFollows(program: string, option: string): boolean {
  const takes = Object.hasOwn(TAKES, program) ? TAKES[program]! : null;
  if (!takes) return false;
  if (option.startsWith('--')) return takes[1].includes(option);
  for (let i = 1; i < option.length && i < 20; i++) if (takes[0].includes(option[i]!)) return i === option.length - 1;
  return false;
}
const AWK = /^[gmn]?awk$/;
const SHELL = /^(?:ba|z|da|k|fi)?sh$/;
const INTERPRETER = /^(?:(?:ba|z|da|k|fi)?sh|source|\.|python[\d.]*|pypy[\d.]*|node|nodejs|tsx|ts-node|ruby[\d.]*|perl[\d.]*|php[\d.]*|lua[\d.]*|java|Rscript|osascript|pwsh)$/;
const PROJECT = /^(?:npm|npx|pnpm|pnpx|yarn|bun|bunx|deno|uv|uvx|poetry|pipenv|pipx|pdm|hatch|rye|tox|make|just|task|rake|bundle|composer|cargo|go|gradle|gradlew|mvn|mvnw|ant)$/;
const ELSEWHERE = /^(?:ssh|scp|sftp|rsync|docker|podman|kubectl)$/;

/**
 * The programs a command starts that run or load something the command does not name: an interpreter's script or
 * module, and any program that is not a known tool of the system. One too many does no harm: it is only said.
 */
function programsOf(command: string, depth = 0): string[] {
  const out: string[] = [];
  let words: Array<{ text: string; quoted: boolean }> = [];
  let word = '';
  let quoted = false;
  let aside = false; // the word after `<` or `>` is a file, not a program
  const program = (from: number): void => {
    let runner = ''; // `sudo`, `xargs` …: whose options these are
    for (let i = from; i < words.length; i++) {
      const name = path.basename(words[i]!.text) || words[i]!.text;
      if (runner && words[i]!.text.startsWith('-')) {
        if (valueFollows(runner, words[i]!.text)) i++;
        continue;
      }
      if (BEFORE.has(name)) runner = name;
      if (/^\w+=/.test(name) || /^\w+=/.test(words[i]!.text) || /^-/.test(name) || /^\d+[smhd]?$/.test(name) || BEFORE.has(name)) continue;
      const rest = words.slice(i + 1);
      if (INTERPRETER.test(name)) {
        const inline = rest.findIndex((w) => (SHELL.test(name) ? /^-[a-z]*c$/ : /^(?:-c|-e|-p|-r|--eval|--print)$/).test(w.text));
        const module = rest.findIndex((w) => w.text === '-m');
        const script = rest.find((w) => !w.text.startsWith('-'));
        if (inline >= 0 && SHELL.test(name) && rest[inline + 1]) {
          if (depth < 3) out.push(...programsOf(rest[inline + 1]!.text, depth + 1));
        } else if (inline >= 0) out.push(name);
        else if (module >= 0 && !SHELL.test(name)) out.push(rest[module + 1]?.text ?? name);
        else out.push(script ? path.basename(script.text) : name);
      } else if (AWK.test(name)) {
        // What an awk program starts: `system("…")`, `… | "…"`, `"…" | getline`. Put together there, it is awk itself.
        for (const w of rest) {
          if (depth >= 3 || !/system|\|/.test(w.text)) continue;
          for (const m of w.text.matchAll(/system\s{0,8}\(\s{0,8}("((?:[^"\\]|\\.)*)"\s{0,8}\))?/g)) out.push(...(m[1] ? programsOf(m[2]!, depth + 1) : [name]));
          for (const m of w.text.matchAll(/(?<!\|)\|&?\s{0,8}"((?:[^"\\]|\\.)*)"|"((?:[^"\\]|\\.)*)"\s{0,8}\|&?\s{0,8}getline/g)) out.push(...programsOf(m[1] ?? m[2]!, depth + 1));
        }
      } else if (name === 'trap') {
        // `trap '…' EXIT`: the first word is a command, run later.
        const text = rest.find((w) => w.text !== '--')?.text ?? '';
        if (depth < 3 && !text.startsWith('-')) out.push(...programsOf(text, depth + 1));
      } else if (!KNOWN.has(name) && !PROJECT.test(name) && !ELSEWHERE.test(name) && !/[$`]/.test(name)) out.push(name);
      return;
    }
  };
  const next = () => {
    if (word || quoted) {
      if (!aside) words.push({ text: word, quoted });
      aside = false;
    }
    word = '';
    quoted = false;
  };
  const end = () => {
    next();
    aside = false;
    if (words.length) program(0);
    // `eval "…"`, `watch '…'`: the text is a command itself. `find … -exec …`: so is what follows.
    let takesText = false;
    let ran = 0;
    words.forEach((w, i) => {
      if (takesText && w.quoted && depth < 3 && /\s/.test(w.text)) out.push(...programsOf(w.text, depth + 1));
      if (/^(?:eval|watch|parallel|su)$/.test(w.text)) takesText = true;
      if (/^-(?:exec|execdir|ok|okdir)$/.test(w.text) && ++ran <= 20) program(i + 1);
    });
    words = [];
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
    } else if (c === '#' && !word && !quoted) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
    } else if (c === '<' || c === '>') {
      next();
      aside = true;
    } else if (c === '&' && /[<>]/.test(command[i - 1] ?? '')) continue; // `2>&1`
    else if (/[;|&()`\n]/.test(c)) end();
    else if (/\s/.test(c)) next();
    else word += c;
  }
  end();
  return out;
}

/** A text written into the command (`cat <<END … END`) is no command, unless a shell reads it. */
export function withoutTexts(command: string): string {
  const out: string[] = [];
  let until: string | null = null;
  for (const line of command.split('\n')) {
    if (until !== null) {
      if (line.trim() === until) until = null;
      continue;
    }
    out.push(line);
    const at = /<<-?[ \t]{0,8}(["']?)([A-Za-z_]\w{0,60})\1/.exec(line);
    if (at && !/(?:^|[\s;|&/(])(?:ba|z|da|k)?sh(?:\s|$)/.test(line)) until = at[2]!;
  }
  return out.join('\n');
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

/** Where the machine's own services write their logs, and who this agent is (another one in a test). */
export interface Logs {
  folder: string;
  uid: number | undefined;
}
const LOGS: Logs = { folder: '/var/log', uid: process.getuid?.() };

/**
 * A log of the machine's own services: under /var/log, named like a log, no link, and neither it nor a folder on the
 * way to it is this user's to write or to own. It is written to all the time, so it can never be "what it was", and an
 * employee cannot put another in its place: it is not compared, and the owner is told so. Any doubt: it is compared.
 */
export async function isSystemLog(file: string, logs: Logs = LOGS): Promise<boolean> {
  if (logs.uid === undefined || logs.uid === 0 || !file.startsWith(`${logs.folder}/`) || !/(?:\.log|\/(?:syslog|messages|secure|maillog))$/.test(file)) return false;
  try {
    if ((await fs.promises.realpath(file)) !== file || !(await fs.promises.stat(file)).isFile() || (await isProgram(file))) return false;
    for (let at = file; at.length >= logs.folder.length; at = path.dirname(at)) {
      if ((await fs.promises.stat(at)).uid === logs.uid || (await isWritable(at))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** How the owner and the employee are told of the logs that are not compared. */
export const notCompared = (files: string[]): string => `what ${files.map((f) => path.basename(f)).join(', ')} ${files.length > 1 ? 'say (logs' : 'says (a log'} the system writes to all the time)`;

/**
 * The files a held command names, each with its mark, so that a yes given later lets it run only while they are what
 * they were (docs/HELD-REQUESTS.md, "Not decided in 15 minutes"). Read from the command's text, like the fences: a
 * name the command puts together itself, or a file that a named script opens, is not seen. `unsure` says so in words
 * an owner reads. It never decides anything; a file too many is harmless, it only has to stay the same.
 */
export async function namedFiles(command: string, cwd: string, logs: Logs = LOGS): Promise<NamedFiles> {
  const unsure = new Set<string>();
  const files = new Map<string, string | null>();
  const systemLogs = new Set<string>();
  if (command.length > MAX_COMMAND) return { files: [], unsure: ['the command is too long to look through'] };
  const words = wordsOf(command);
  const plain = (p: string) => p.replace(/^~(?=\/|$)/, os.homedir()).replace(/^\$(HOME|\{HOME\})(?=\/|$)/, os.homedir());
  // Where a relative name may lead: the folder it runs in, and every folder the command goes to on the way.
  const bases = new Set([cwd]);
  const elsewhere = words.some((w) => ELSEWHERE.test(path.basename(w)));
  const sent: string[] = []; // every word but those that only say where to go
  words.forEach((w, i) => {
    const before = words[i - 1];
    const goes = before === 'cd' || before === 'pushd' || before === '-C';
    // (rsync's and scp's -C is another thing: the word after it is what they send.)
    if (!goes || (before === '-C' && elsewhere)) sent.push(w);
    if (!goes) return;
    for (const b of [...bases]) {
      const to = path.resolve(b, plain(w));
      if (bases.size < MAX_FOLDERS) bases.add(to);
      else if (!bases.has(to)) unsure.add('files in the many folders it goes to');
    }
  });
  const named = new Set(sent.flatMap(partsOf));
  if (/\$(?!HOME\b|\{HOME\})|`/.test(command)) unsure.add('names the command puts together itself ($…)');
  if (words.some((w) => /[*?]|\[.+\]|\{.*,.*\}/.test(w) && !w.includes('://'))) unsure.add('files it names by a pattern (*)');
  if (elsewhere) unsure.add('files on another machine or in a container');
  if (words.some((w) => PROJECT.test(path.basename(w)))) unsure.add("what the project's own scripts run");
  const loads = new Set(programsOf(withoutTexts(command)).map((n) => n.slice(0, 60)));
  // A log is left out only where the command does nothing but show it: named anywhere else, it may decide something.
  const decides = new Set(wordsOf(withoutPlainReads(command)).flatMap(partsOf).flatMap((p) => [...bases].map((b) => path.resolve(b, plain(p)))));
  for (const part of new Set(words.flatMap(partsOf))) {
    for (const base of bases) {
      const at = path.resolve(base, plain(part));
      if (files.has(at) || systemLogs.has(at)) continue;
      if (!decides.has(at) && (await isSystemLog(at, logs))) {
        systemLogs.add(at);
        continue;
      }
      if (files.size >= MAX_FILES) {
        unsure.add(`more than ${MAX_FILES} files`);
        break;
      }
      const print = await printOf(at);
      if (typeof print === 'string') {
        files.set(at, print);
        if (/\.(sh|bash|py|js|mjs|cjs|ts|php|rb|pl)$/i.test(at) || (await isProgram(at))) loads.add(path.basename(at));
      } else if (print === null && looksLikeFile(part)) files.set(at, null);
      else if (print === undefined && fs.existsSync(at) && !/^\/dev\/(?!shm(\/|$))/.test(at) && named.has(part)) unsure.add(`what is in ${path.basename(at) || at}`);
    }
  }
  const programs = [...loads];
  // (First: it is the one an owner has most use for.)
  const said = [...(programs.length ? [`what ${programs.slice(0, 5).join(', ')}${programs.length > 5 ? ` and ${programs.length - 5} more` : ''} ${programs.length > 1 ? 'themselves run' : 'itself runs'} or ${programs.length > 1 ? 'load' : 'loads'}`] : []), ...(systemLogs.size ? [notCompared([...systemLogs])] : []), ...unsure];
  return { files: [...files].map(([p, sha]) => ({ path: p, sha })).sort((a, b) => (a.path < b.path ? -1 : 1)), unsure: said.slice(0, 10) };
}

const isWritable = (file: string): Promise<boolean> => fs.promises.access(file, fs.constants.W_OK).then(() => true, () => false);
const isProgram = (file: string): Promise<boolean> => fs.promises.access(file, fs.constants.X_OK).then(() => true, () => false);
