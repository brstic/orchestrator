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
const INTERPRETER = /^(?:(?:ba|z|da|k)?sh|source|\.|python[\d.]*|pypy[\d.]*|node|nodejs|nodemon|tsx|ts-node(?:-\w+)?|deno|bun|ruby[\d.]*|perl[\d.]*|php[\d.]*|lua[\d.]*|pwsh)$/;
/** Words after which the program comes. */
const BEFORE = new Set(
  ('! { builtin command do doas elif else env eval exec if ionice nice nohup flock parallel run setsid stdbuf sudo then time timeout until watch while xargs npx bunx pnpx pnpm npm yarn uv poetry pipenv find ' +
    'systemd-run systemd-inhibit tmux screen su runuser taskset chrt numactl unshare strace ltrace script unbuffer busybox cgexec caffeinate xvfb-run dbus-run-session faketime pipx pdm hatch rye conda mamba micromamba cross-env dotenv pm2').split(' '),
);
/** What tmux and pm2 are told to do before the program comes; anything else of theirs starts nothing. */
const TMUX_STARTS = /^(?:new|new-session|neww|new-window|splitw|split-window|respawnp|respawn-pane|respawnw|respawn-window|send|send-keys|run|run-shell|popup|display-popup|if|if-shell|pipep|pipe-pane)$/;
/** After an option these are the program, not what the option is given: they look at files and run none. */
const LOOKS_AT = new Set('[ [[ cat ls grep egrep fgrep rg sed awk head tail wc stat file diff cmp sort sha256sum md5sum git cp mv rm ln chmod chown mkdir touch test tee less journalctl systemctl docker rsync scp tar ruff black mypy pytest eslint prettier tsc'.split(' '));
/** Named like a script. */
const SCRIPT_NAME = /\.(?:[cm]?[jt]sx?|pyw?|rb|pl|php\d?|phtml|sh|bash|zsh|lua|ps1)$/i;

/** What the options of an interpreter mean, up to the script: the same letter is another thing in the next one. */
interface Options {
  is: RegExp;
  /** Given a file, or a module, that runs before the script. */
  loads?: RegExp;
  /** Given something that does not run. */
  value?: RegExp;
  /** The program text is in the command itself, which is read anyway. */
  inline?: RegExp;
  /** The script is only looked at, not run. */
  checks?: RegExp;
  /** Names the script itself. */
  script?: RegExp;
  /** It has more options than are listed here: a file after one of those may be the script or not. */
  open?: true;
}
const NODE_VALUE = '--env-file|--env-file-if-exists|-C|--conditions|--input-type|--title|--test-name-pattern|--test-skip-pattern|--test-reporter|--test-reporter-destination|--test-concurrency|--test-timeout|--experimental-config-file|--openssl-config|--icu-data-dir|--diagnostic-dir|--redirect-warnings|--disable-warning|--watch-path|--unhandled-rejections';
const NODE_LOADS = '-r|--require|--import|--loader|--experimental-loader';
const OPTIONS: Options[] = [
  { is: SHELL, loads: /^--(?:rcfile|init-file)$/, value: /^[-+][a-z]*[oO]$/, checks: /^-[a-z]*n[a-z]*$/ },
  { is: /^(?:python|pypy)/, value: /^(?:-[WX]|--check-hash-based-pycs|--jit)$/, inline: /^-[bBdEhiIOPqRsSuvx]*[cm]$/ },
  { is: /^(?:node|nodejs)$/, loads: new RegExp(`^(?:${NODE_LOADS})$`), value: new RegExp(`^(?:${NODE_VALUE})$`), inline: /^(?:-e|-p|-pe|--eval|--print)$/, checks: /^(?:-c|--check)$/, open: true },
  { is: /^nodemon$/, loads: new RegExp(`^(?:${NODE_LOADS})$`), value: /^(?:-w|--watch|-i|--ignore|-e|--ext|--config|--delay|-d|--signal|-s|--cwd|-C)$/, open: true },
  { is: /^tsx$/, loads: new RegExp(`^(?:${NODE_LOADS})$`), value: new RegExp(`^(?:${NODE_VALUE}|--tsconfig)$`), inline: /^(?:-e|-p|-pe|--eval|--print)$/, checks: /^(?:-c|--check)$/, open: true },
  // (`-p` is "print", the project is `-P`: easily mixed up, so only `-e` says that there is no script.)
  { is: /^ts-node/, loads: /^(?:-r|--require|--loader)$/, value: /^(?:-P|--project|-C|--compiler|-O|--compiler-options|-I|--ignore|-D|--ignore-diagnostics|--cwd|--dir|--scope-dir)$/, inline: /^(?:-e|-pe|--eval)$/, open: true },
  { is: /^deno$/, loads: /^(?:--preload|--import|--require)$/, value: /^(?:-c|--config|--import-map|--lock|--cert|--env-file|--location|-L|--log-level|--seed|--ext|--port|--host|--conditions)$/, open: true },
  { is: /^bun$/, loads: /^(?:-r|--preload|--require|--import)$/, value: /^(?:-c|--config|--cwd|--env-file|--tsconfig-override|-d|--define|-l|--loader|--port|--conditions|--filter|-F)$/, inline: /^(?:-e|-p|--eval|--print)$/, open: true },
  { is: /^ruby/, loads: /^-r$/, value: /^-[ICEFKTW]$/, inline: /^-[a-hj-z]*e$/, checks: /^(?:-c|--check)$/ },
  { is: /^perl/, value: /^-I$/, inline: /^-[a-hj-zA-Z0-9]*[eE]$/, checks: /^-c$/ },
  { is: /^php/, value: /^(?:-[cdStz]|--php-ini|--define|--server|--docroot|--zend-extension)$/, inline: /^(?:-[rBRE]|--run|--process-begin|--process-code|--process-end)$/, checks: /^(?:-[lsw]|--syntax-check|--syntax-highlight|--strip)$/, script: /^(?:-[fF]|--file|--process-file)$/ },
  { is: /^lua/, loads: /^-l$/, value: /^-e$/ },
  { is: /^pwsh$/, value: /^-(?:ExecutionPolicy|ep|ex|WorkingDirectory|wd|InputFormat|OutputFormat|ConfigurationName|WindowStyle)$/i, open: true },
];

interface Read {
  /** Files that run: what an option loads, and the script (more than one where it cannot be told which). */
  runs: string[];
  /** The script, or its text in the command, was found. */
  found: boolean;
  /** Its program is what it reads (`-`, `bash -s`). */
  fromInput: boolean;
  /** The command a shell is given (`bash -c '…'`). */
  command: string | null;
  checks: boolean;
  /** The words before the script that are neither an option nor given to one (`run`, `test`). */
  said: string[];
}

/** An interpreter's own words, read as it reads them: up to the script; what comes after is the script's. */
function readOptions(name: string, rest: string[], files: (w: string) => string[]): Read {
  const o = OPTIONS.find((x) => x.is.test(name)) ?? { is: /^/ };
  const shell = SHELL.test(name);
  const out: Read = { runs: [], found: false, fromInput: false, command: null, checks: false, said: [] };
  let given = false; // `bash -c`: the first word that is no option is the command.
  let unsure = false; // After an option that is not known here.
  let options = true;
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i]!;
    if (options && (w === '--' || (w === '-' && shell))) {
      options = unsure = false;
      continue;
    }
    if (options && w === '-') {
      out.fromInput = true;
      return out;
    }
    if (options && /^[-+]./.test(w)) {
      const eq = w.startsWith('--') ? w.indexOf('=') : -1;
      const opt = eq < 0 ? w : w.slice(0, eq);
      const value = () => (eq < 0 ? rest[++i] : w.slice(eq + 1)) ?? '';
      unsure = false;
      if (shell && /^-[a-z]*c[a-z]*$/.test(w)) given = true;
      else if (shell && /^-[a-z]*s[a-z]*$/.test(w)) out.fromInput = true;
      if (o.checks?.test(opt)) out.checks = true;
      if (o.loads?.test(opt)) out.runs.push(...files(value()));
      else if (/^ruby/.test(name) && /^-r./.test(w)) out.runs.push(...files(w.slice(2)));
      else if (o.script?.test(opt)) {
        out.runs.push(...files(value()));
        out.found = true;
        return out;
      } else if (o.value?.test(opt)) value();
      else if (o.inline?.test(opt)) {
        out.found = true;
        return out;
      } else unsure = !!o.open && eq < 0;
      continue;
    }
    if (given) {
      out.command = w;
      return out;
    }
    if (out.fromInput) return out; // (`bash -s a b`: what it is given.)
    const here = files(w);
    if (!here.length) {
      if (!unsure) out.said.push(w);
      unsure = false;
      continue;
    }
    out.runs.push(...here);
    if (!unsure || SCRIPT_NAME.test(w)) {
      out.found = true;
      return out;
    }
    unsure = false;
  }
  out.found = out.runs.length > 0;
  return out;
}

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

/** Where the program stands after `sudo -u x`, `timeout 30`, `if !`, `find … -exec`; -1: nowhere. `starts`: a file that can be started so. */
function programAfter(words: Word[], at: number, starts: (w: string, python: boolean) => boolean, value: (w: string) => string): number {
  const first = path.basename(words[at]!.text);
  if (first === 'find') {
    const exec = words.findIndex((w, i) => i > at && /^-(?:exec|execdir|ok|okdir)$/.test(w.text));
    return exec < 0 || exec + 1 >= words.length ? -1 : exec + 1;
  }
  let python = false;
  let told = first !== 'tmux' && first !== 'pm2';
  for (let i = at; i < words.length; i++) {
    const t = value(words[i]!.text);
    const name = path.basename(t);
    const last = i > at ? words[i - 1]!.text : '';
    if (/^(?:uv|poetry|pipenv|pipx|pdm|hatch|rye|conda|mamba|micromamba)$/.test(name)) python = true;
    // (`command -v x` only asks where it is.)
    if (/^-[vV]$/.test(t) && last === 'command') return -1;
    if (i === at || /^-|^\w+=|^(?:0x[\da-f]+|[\d.,-]*\d[smhd]?)$/i.test(t) || (BEFORE.has(name) && told)) continue;
    if (path.basename(last) === 'flock') continue;
    const option = last.startsWith('-') && last !== '--' && !last.includes('=') && !/^-[a-zA-Z]\d+$/.test(last); // (`-c3` has its own.)
    if (!told) {
      if (option) continue;
      if (first === 'tmux' ? !TMUX_STARTS.test(t) : !/^(?:start|restart|reload)$/.test(t)) return -1;
      told = true;
      if (first === 'pm2') return i;
      continue;
    }
    if (INTERPRETER.test(name) || (python && starts(t, true))) return i;
    // What an option before it is given (`-u nobody`, `--unit offer`), unless it can be started.
    if (option && !LOOKS_AT.has(name) && !(t.includes('/') && !/^-[aougCDI]$/.test(last) && starts(t, false))) continue;
    return i;
  }
  return -1;
}

/** The scripts a command starts, as files that are there. */
function startedIn(command: string, cwd: string, depth = 0, known: Look = { known: new Map(), written: new Set() }): string[] {
  const out = new Set<string>();
  const MAX_VALUE = 4096;
  const vars = new Map<string, string[]>([['HOME', [os.homedir()]], ['PWD', [cwd]]]);
  /** A word with the variables the command itself sets put in: every value a loop gives them. */
  const values = (text: string): string[] => {
    let all = [text.replace(/^~(?=\/|$)/, os.homedir())];
    for (let n = 0; n < 6; n++) {
      const m = all.map((t) => /\$(?:\{(\w+)\}|(\w+))/.exec(t)).find((x) => x && vars.has(x[1] ?? x[2]!));
      if (!m) break;
      all = all.flatMap((t) => (t.includes(m[0]) ? vars.get(m[1] ?? m[2]!)!.map((v) => t.replace(m[0], () => v)) : [t])).slice(0, 20).map((t) => t.slice(0, Math.max(MAX_VALUE, text.length)));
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
      vars.set(m[1]!, values(m[2]!).map((v) => v.slice(0, MAX_VALUE)));
    }
    for (const w of [...s.output, ...(words[0]?.text === 'tee' ? words.slice(1).map((x) => x.text) : [])]) for (const v of values(w)) for (const b of bases) known.written.add(path.resolve(b, v));
    if (words[0]?.text === 'for' && words[2]?.text === 'in') vars.set(words[1]!.text, words.slice(3, 23).flatMap((w) => values(w.text)).slice(0, 20).map((v) => v.slice(0, MAX_VALUE)));
    if ((words[0]?.text === 'cd' || words[0]?.text === 'pushd') && words.length) {
      const to = words.slice(1).find((w) => !w.text.startsWith('-'));
      // (Where it came from stays: a `cd` in brackets, or one that failed.)
      bases = [...new Set([...values(to?.text ?? os.homedir()).flatMap((v) => bases.map((b) => path.resolve(b, v))), ...bases])].filter((b) => b.length < 1024).slice(0, 8);
      continue;
    }
    // The program: the first word, or after `sudo -u x`, `timeout 30`, `find … -exec` the first that is one.
    let at = 0;
    let python = false;
    while (at < words.length && /^\w+=/.test(words[at]!.text)) at++;
    if (words[at] && BEFORE.has(path.basename(words[at]!.text))) {
      if (depth < MAX_DEPTH) for (const w of words) if (w.quoted && /\s/.test(w.text)) for (const p of startedIn(w.text, cwd, depth + 1, known)) out.add(p);
      for (const [i, w] of words.entries()) {
        // Where it is to work: `env -C there`, `systemd-run --working-directory=there`.
        const dir = /^(?:--(?:working-directory|chdir|directory|cwd|project)(?:=([^]+))?|-[CD])$/.exec(w.text);
        const to = dir && (dir[1] ?? words[i + 1]?.text);
        if (to) bases = [...new Set([...bases, ...values(to).flatMap((v) => bases.map((b) => path.resolve(b, v)))])].filter((b) => b.length < 1024).slice(0, 8);
      }
      const first = programAfter(words, at, (w, py) => (py ? /\.pyw?$/.test(w) && files(w).length > 0 : files(w).some((p) => known.written.has(p) || runs(p))), (w) => values(w)[0]!);
      if (first < 0) continue;
      python = /\.pyw?$/.test(words[first]!.text) && words.slice(at, first).some((w) => /^(?:uv|poetry|pipenv|pipx|pdm|hatch|rye|conda|mamba|micromamba)$/.test(path.basename(w.text)));
      at = first;
    }
    const program = words[at];
    if (!program) continue;
    // (`pm2 start x.js` stands here as `start`.)
    const name = path.basename(words[0]!.text) === 'pm2' && at > 0 ? 'node' : path.basename(values(program.text)[0]!);
    const rest = words.slice(at + 1);
    // `uv run x.py`
    if (python) {
      for (const p of files(program.text)) out.add(p);
      continue;
    }
    if (!INTERPRETER.test(name)) {
      if (values(program.text).some((v) => v.includes('/'))) {
        // (Not made to be run, and not made so here: it would not start.)
        for (const p of files(program.text)) if (known.written.has(p) || runs(p) || /\b(?:chmod|install)\b/.test(command)) out.add(p);
      }
      // `ssh there 'bash -s' < here.sh`: the text is this machine's.
      else if (/^(?:ssh|docker|podman|kubectl)$/.test(name) && rest.some((w) => /(?:^|[\s/])(?:(?:ba|z|da)?sh|python[\d.]*|node|php)(?:\s|$)/.test(w.text))) for (const f of s.input) for (const p of files(f)) out.add(p);
      continue;
    }
    if (name === 'source' || name === '.') {
      if (rest[0]) for (const p of files(rest[0].text)) out.add(p);
      continue;
    }
    const r = readOptions(name, rest.map((w) => w.text), files);
    if (r.checks) continue;
    if (r.command !== null) {
      if (depth < MAX_DEPTH) for (const p of startedIn(values(r.command)[0]!, cwd, depth + 1, known)) out.add(p);
    }
    if (/^(?:deno|bun)$/.test(name)) {
      // (`deno check x.ts`, `bun build x.ts`: nothing of it runs.)
      if (/^(?:check|lint|fmt|cache|info|doc|bundle|build|compile|install|add|remove|eval)$/.test(r.said[0] ?? '')) continue;
    }
    if (rest.some((w) => w.text === '--test') || (/^(?:deno|bun)$/.test(name) && r.said[0] === 'test')) {
      for (const p of [...r.runs, ...rest.filter((w) => !w.text.startsWith('-')).flatMap((w) => files(w.text))]) if (!TEST_FILE.test(p)) out.add(p);
      continue;
    }
    for (const p of r.runs) out.add(p);
    if (r.found || r.command !== null) continue;
    // Its program comes in: `bash < x.sh`, `cat x.sh | bash`.
    for (const f of s.input) for (const p of files(f)) out.add(p);
    if (from && /^(?:cat|tee|head|tail|sed|envsubst)$/.test(path.basename(from.words[0]?.text ?? ''))) for (const w of [...from.words.slice(1).map((x) => x.text), ...from.input]) for (const p of files(w)) out.add(p);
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
