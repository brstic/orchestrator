import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactSecrets, type ScriptFinding } from '@orchestrator/contracts';
import { withoutTexts } from './named-files.ts';

/**
 * What only an owner may decide is recognised in a command's own text. The same text in a script the command starts is
 * read here (docs/HELD-REQUESTS.md, "In a script"): which files the command starts, and where one of them says it.
 * Read from the text, like the fences — what is not seen is listed on that page.
 */

const MAX_COMMAND = 64 * 1024;
/** This much of a script is read. */
const MAX_BYTES = 1024 * 1024;
const MAX_SCRIPTS = 20;
/** A script that starts a script that starts a script. */
const MAX_DEPTH = 3;
const MAX_FINDINGS = 3;

interface Word {
  text: string;
  quoted: boolean;
}
interface Simple {
  words: Word[];
  /** What it reads: `< file`. */
  input: string[];
  /** What it writes: `> file`. */
  output: string[];
  /** Its input is what the one before it says (`a | b`). */
  piped: boolean;
}

/** A command taken apart into its simple commands; what stands in `$(…)` or backquotes, in quotes too, is among them. */
function simpleCommands(command: string, depth = 0): Simple[] {
  const out: Simple[] = [];
  let now: Simple = { words: [], input: [], output: [], piped: false };
  let word = '';
  let has = false;
  let quoted = false;
  let aside: '' | '<' | '>' | 'text' = '';
  const inner: string[] = [];
  const next = () => {
    if (has) {
      if (aside === '<') now.input.push(word);
      else if (aside === '>') now.output.push(word);
      else if (!aside) now.words.push({ text: word, quoted });
      aside = '';
    }
    word = '';
    has = quoted = false;
  };
  const end = (piped = false) => {
    next();
    aside = '';
    if (now.words.length || now.input.length || now.output.length) out.push(now);
    now = { words: [], input: [], output: [], piped };
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === "'" || c === '"') {
      has = quoted = true;
      let to = i + 1;
      let text = '';
      while (to < command.length && command[to] !== c) {
        if (c === '"' && command[to] === '\\') to++;
        text += command[to] ?? '';
        to++;
      }
      if (c === '"' && /\$\(|`/.test(text)) inner.push(text);
      word += text;
      i = to;
    } else if (c === '\\') {
      i++;
      if (command[i] !== '\n') {
        word += command[i] ?? '';
        has = true;
      }
    } else if (c === '#' && !has) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
    } else if (c === '$' && command[i + 1] === '(') {
      end();
      i++;
    } else if (c === '<' || c === '>') {
      if (/^\d+$/.test(word)) {
        word = '';
        has = false;
      }
      next();
      if (c === '<' && command[i + 1] === '<') {
        // `<<END`, `<<<text`: no file.
        while (command[i + 1] === '<') i++;
        aside = 'text';
      } else if (command[i + 1] !== '(') aside = c;
    } else if (c === '&' && /[<>]/.test(command[i - 1] ?? '')) continue; // `2>&1`
    else if (c === '|' && command[i + 1] !== '|' && command[i - 1] !== '|') end(true);
    else if (/[;|&()`\n]/.test(c)) end();
    else if (/\s/.test(c)) next();
    else {
      word += c;
      has = true;
    }
  }
  end();
  if (depth < 3) for (const t of inner) for (const m of t.matchAll(/\$\(([^]*)|`([^`]*)/g)) out.push(...simpleCommands(m[1] ?? m[2] ?? '', depth + 1));
  return out;
}

const SHELL = /^(?:ba|z|da|k)?sh$/;
const INTERPRETER = /^(?:(?:ba|z|da|k)?sh|source|\.|python[\d.]*|pypy[\d.]*|node|nodejs|tsx|ts-node|deno|bun|ruby[\d.]*|perl[\d.]*|php[\d.]*|lua[\d.]*|pwsh)$/;
/** Words after which the program comes. */
const BEFORE = new Set('! { [ builtin command do doas elif else env eval exec if ionice nice nohup flock parallel run setsid stdbuf sudo then time timeout until watch while xargs npx bunx pnpx pnpm npm yarn uv poetry pipenv find'.split(' '));
/** The program text is in the command itself, which is read anyway. */
const INLINE = /^(?:-c|-e|-p|-r|-pe|-ne|-ple|-nle|-lne|--eval|--print|-m)$/;
/** It is only looked at, not run. */
const ONLY_CHECKS = /^(?:-n|-l|-c|--check|--syntax-check)$/;
/** A file of tests, run by a test runner: what it names is what it tests with. */
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]*\.py|_test\.py)$/;

/** What one look at a command keeps: which paths are files, and what the command itself writes before it starts it. */
interface Look {
  known: Map<string, boolean>;
  written: Set<string>;
}

const isFile = (p: string, { known, written }: Look): boolean => {
  if (written.has(p)) return true;
  let is = known.get(p);
  if (is === undefined) {
    try {
      is = fs.statSync(p).isFile();
    } catch {
      is = false;
    }
    known.set(p, is);
  }
  return is;
};

const runs = (p: string): boolean => {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** Where the program stands after `sudo -u x`, `timeout 30`, `if !`, `find … -exec`; -1: nowhere. */
function programAfter(words: Word[], at: number): number {
  if (words[at]!.text === 'find') {
    const exec = words.findIndex((w, i) => i > at && /^-(?:exec|execdir|ok|okdir)$/.test(w.text));
    return exec < 0 || exec + 1 >= words.length ? -1 : exec + 1;
  }
  const lock = path.basename(words[at]!.text) === 'flock';
  for (let i = at + 1; i < words.length; i++) {
    const t = words[i]!.text;
    if (/^-|^\w+=|^\d+(?:\.\d+)?[smhd]?$/.test(t) || BEFORE.has(path.basename(t))) continue;
    if (lock && i === at + 1) continue;
    // What an option before it is given (`-u nobody`), unless it is a program of the kind.
    if (/^-[aougCDId]$/.test(words[i - 1]!.text)) continue;
    if (/^-\w$/.test(words[i - 1]!.text) && !INTERPRETER.test(path.basename(t)) && !/^\.{0,2}\//.test(t)) continue;
    return i;
  }
  return -1;
}

/** The scripts a command starts, as files that are there. */
function startedIn(command: string, cwd: string, depth = 0, known: Look = { known: new Map(), written: new Set() }): string[] {
  const out = new Set<string>();
  const vars = new Map<string, string[]>([['HOME', [os.homedir()]], ['PWD', [cwd]]]);
  /** A word with the variables the command itself sets put in: every value a loop gives them. */
  const values = (text: string): string[] => {
    let all = [text.replace(/^~(?=\/|$)/, os.homedir())];
    for (let n = 0; n < 6; n++) {
      const m = all.map((t) => /\$(?:\{(\w+)\}|(\w+))/.exec(t)).find((x) => x && vars.has(x[1] ?? x[2]!));
      if (!m) break;
      all = all.flatMap((t) => (t.includes(m[0]) ? vars.get(m[1] ?? m[2]!)!.map((v) => t.replace(m[0], () => v)) : [t])).slice(0, 20);
    }
    return all.length ? all : [text];
  };
  let bases = [cwd];
  const files = (text: string): string[] => values(text).flatMap((v) => bases.map((b) => path.resolve(b, v))).filter((p) => !p.includes('\0') && isFile(p, known));
  let before: Simple | null = null;
  for (const s of simpleCommands(withoutTexts(command))) {
    const words = s.words;
    const from = s.piped ? before : null;
    before = s;
    for (const w of words) {
      const m = /^(\w+)=([^]*)$/.exec(w.text);
      if (!m) {
        if (/^(?:export|local|declare|readonly|env)$/.test(w.text)) continue;
        break;
      }
      vars.set(m[1]!, values(m[2]!));
    }
    for (const w of [...s.output, ...(words[0]?.text === 'tee' ? words.slice(1).map((x) => x.text) : [])]) for (const v of values(w)) for (const b of bases) known.written.add(path.resolve(b, v));
    if (words[0]?.text === 'for' && words[2]?.text === 'in') vars.set(words[1]!.text, words.slice(3, 23).flatMap((w) => values(w.text)).slice(0, 20));
    if ((words[0]?.text === 'cd' || words[0]?.text === 'pushd') && words.length) {
      const to = words.slice(1).find((w) => !w.text.startsWith('-'));
      // (Where it came from stays: a `cd` in brackets, or one that failed.)
      bases = [...new Set([...values(to?.text ?? os.homedir()).flatMap((v) => bases.map((b) => path.resolve(b, v))), ...bases])].filter((b) => b.length < 1024).slice(0, 8);
      continue;
    }
    // The program: the first word, or after `sudo -u x`, `timeout 30`, `find … -exec` the first that is one.
    let at = 0;
    while (at < words.length && /^\w+=/.test(words[at]!.text)) at++;
    if (words[at] && BEFORE.has(path.basename(words[at]!.text))) {
      if (depth < MAX_DEPTH) for (const w of words) if (w.quoted && /\s/.test(w.text)) for (const p of startedIn(w.text, cwd, depth + 1, known)) out.add(p);
      const first = programAfter(words, at);
      if (first < 0) continue;
      at = first;
    }
    const program = words[at];
    if (!program) continue;
    const name = path.basename(values(program.text)[0]!);
    const rest = words.slice(at + 1);
    if (!INTERPRETER.test(name)) {
      if (values(program.text).some((v) => v.includes('/'))) {
        // (Not made to be run, and not made so here: it would not start.)
        for (const p of files(program.text)) if (known.written.has(p) || runs(p) || /\b(?:chmod|install)\b/.test(command)) out.add(p);
      }
      // `ssh there 'bash -s' < here.sh`: the text is this machine's.
      else if (/^(?:ssh|docker|podman|kubectl)$/.test(name) && rest.some((w) => /(?:^|[\s/])(?:(?:ba|z|da)?sh|python[\d.]*|node|php)(?:\s|$)/.test(w.text))) for (const f of s.input) for (const p of files(f)) out.add(p);
      continue;
    }
    let fromInput = SHELL.test(name) && rest.some((w) => /^-[a-z]*s$/.test(w.text));
    const options = rest.filter((w) => w.text.startsWith('-')).map((w) => w.text);
    if (SHELL.test(name)) {
      const inline = rest.findIndex((w) => /^-[a-z]*c$/.test(w.text));
      if (inline >= 0) {
        if (depth < MAX_DEPTH && rest[inline + 1]) for (const p of startedIn(values(rest[inline + 1]!.text)[0]!, cwd, depth + 1, known)) out.add(p);
        continue;
      }
      if (options.includes('-n')) continue;
    } else if (name !== 'source' && name !== '.') {
      const script = rest.findIndex((w) => !w.text.startsWith('-') && files(w.text).length > 0);
      const own = rest.slice(0, script < 0 ? undefined : script).map((w) => w.text);
      // (`python3 - a b <<END`: its program is what it reads.)
      if (own.includes('-')) fromInput = true;
      if (own.some((o) => INLINE.test(o)) || (own.some((o) => ONLY_CHECKS.test(o)) && !/^python/.test(name))) continue;
      // (`deno check x.ts`, `bun build x.ts`: nothing of it runs.)
      if (/^(?:deno|bun)$/.test(name) && /^(?:check|lint|fmt|cache|info|doc|bundle|build|compile|install|add|remove)$/.test(own.find((o) => !o.startsWith('-')) ?? '')) continue;
      if (own.includes('--test') || (/^(?:deno|bun)$/.test(name) && own.includes('test'))) {
        for (const w of rest) if (!w.text.startsWith('-')) for (const p of files(w.text)) if (!TEST_FILE.test(p)) out.add(p);
        continue;
      }
    }
    const script = fromInput ? undefined : rest.find((w) => !w.text.startsWith('-') && files(w.text).length > 0);
    if (script) for (const p of files(script.text)) out.add(p);
    else {
      // Its program comes in: `bash < x.sh`, `cat x.sh | bash`.
      for (const f of s.input) for (const p of files(f)) out.add(p);
      if (from && /^(?:cat|tee|head|tail|sed|envsubst)$/.test(path.basename(from.words[0]?.text ?? ''))) for (const w of [...from.words.slice(1).map((x) => x.text), ...from.input]) for (const p of files(w)) out.add(p);
    }
  }
  return [...out];
}

/** The beginning of a script as text; null for a program that is no text. */
function textOf(file: string): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(MAX_BYTES, fs.fstatSync(fd).size));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, Math.min(n, 8192)).includes(0) ? null : buf.toString('utf8', 0, n);
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

type Kind = 'shell' | 'hash' | 'slash' | 'both' | 'other';
function kindOf(file: string, text: string): Kind {
  const first = /^#![^\n]*/.exec(text)?.[0] ?? '';
  if (/\.(?:sh|bash|zsh)$/.test(file) || /\b(?:ba|z|da|k)?sh\b/.test(first)) return 'shell';
  if (/\.(?:py|rb|pl)$/.test(file) || /python|ruby|perl/.test(first)) return 'hash';
  if (/\.php$/.test(file) || /php/.test(first)) return 'both';
  if (/\.[cm]?[jt]sx?$/.test(file) || /node|deno|bun|tsx/.test(first)) return 'slash';
  return first ? 'other' : 'shell';
}

/** Programs that only show or look for a text: a line of a shell script with nothing else in it reaches nobody. */
const ONLY_SHOWS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'echo', 'printf', ':']);

/** The lines of a script that count, each with its number: comments, and in a shell script what is only shown, are not among them. */
function linesOf(text: string, kind: Kind): Array<{ n: number; text: string }> {
  const out: Array<{ n: number; text: string }> = [];
  let comment = false;
  text.split('\n').forEach((raw, i) => {
    let line = raw;
    if (kind === 'slash' || kind === 'both') {
      if (!comment && /^\s*\/\*/.test(line)) comment = true;
      if (comment) {
        const ends = line.indexOf('*/', /^\s*\/\*/.test(line) ? line.indexOf('/*') + 2 : 0);
        if (ends < 0) return;
        comment = false;
        line = line.slice(ends + 2);
      }
      if (/^\s*\/\//.test(line)) return;
    }
    if (kind !== 'slash' && /^\s*#/.test(line)) return;
    if (line.trim()) out.push({ n: i + 1, text: line });
  });
  return out;
}

const onlyShows = (line: string): boolean => {
  const all = simpleCommands(line);
  return all.length > 0 && all.every((s) => ONLY_SHOWS.has(s.words[0]?.text ?? ''));
};

/**
 * Where a script the command starts says what only an owner may decide; empty: nowhere that is seen. A script that a
 * shell script starts is read too. Up to three places, one for each thing it does. `read`: every script it looked into.
 */
export function inStartedScripts(command: string, cwd: string, patterns: string[]): { found: ScriptFinding[]; read: string[] } {
  if (!patterns.length || command.length > MAX_COMMAND) return { found: [], read: [] };
  const list = patterns.flatMap((p) => {
    try {
      return [{ pattern: p, re: new RegExp(p, 'i') }];
    } catch {
      return [];
    }
  });
  const found: ScriptFinding[] = [];
  const seen = new Set<string>();
  const scan = (file: string, body: string, kind: Kind): void => {
    // (The whole first: most scripts say nothing of the kind.)
    const says = list.filter((l) => l.re.test(body));
    if (!says.length) return;
    for (const line of linesOf(body, kind)) {
      for (const l of says) {
        if (found.length >= MAX_FINDINGS || found.some((f) => f.path === file && f.pattern === l.pattern) || !l.re.test(line.text)) continue;
        if (kind === 'shell' && onlyShows(line.text)) continue;
        found.push({ path: file, line: line.n, text: redactSecrets(line.text.trim()).replace(/\b[srp]k_(?:live|test)_\w+/g, '[REDACTED]').slice(0, 300), pattern: l.pattern });
      }
    }
  };
  const look = (text: string, depth: number): void => {
    const at: Look = { known: new Map(), written: new Set() };
    for (const file of startedIn(text, cwd, 0, at)) {
      if (seen.has(file) || seen.size >= MAX_SCRIPTS || found.length >= MAX_FINDINGS) continue;
      seen.add(file);
      // (Written by the very command that starts it: what it will say stands in the command.)
      if (at.written.has(file) && depth === 1) scan(file, text, 'other');
      const body = textOf(file);
      if (body === null) continue;
      const kind = kindOf(file, body);
      scan(file, body, kind);
      if (kind === 'shell' && depth < MAX_DEPTH) look(body.slice(0, MAX_COMMAND), depth + 1);
    }
  };
  look(command, 1);
  return { found, read: [...seen] };
}
