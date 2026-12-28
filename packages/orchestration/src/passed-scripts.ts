import type { Employee, NamedFiles, PassedScript, Question, ScriptFinding } from '@orchffice/contracts';
import { hideSecrets } from './vault-detect.ts';

/**
 * One script passed on (docs/HELD-REQUESTS.md, "One script passed on"): an owner lets Project Managers decide one
 * script of one employee that the office holds as Money or contact. It is a narrow exception to "always the owner's",
 * so the command is read strictly here, and whatever is not understood is an owner's: the one script, started in a way
 * the owner saw, and beside it only commands that look.
 */
export type Passable = NonNullable<Question['passable']>;

/** Commands that only look, or only say something. (What they write to is looked at apart: nowhere but the screen.) */
const LOOKS = new Set(['cd', 'pwd', 'test', '[', 'echo', 'printf', 'true', 'exit', 'sleep', 'date', 'ls', 'cat', 'head', 'tail', 'grep', 'wc', 'cut', 'basename', 'dirname', 'readlink', 'stat', 'sha256sum', 'git', 'set', 'tee']);
const GIT_LOOKS = new Set(['rev-parse', 'status', 'log', 'diff', 'show']);
/** The machine lists at most three places in scripts: with three there may be more it does not say. */
const MOST_FOUND = 2;

interface Part {
  words: string[];
  /** Files it writes to (`>`), the screen and /dev/null left out. */
  writes: string[];
  /** Whether it takes what the part before it says. */
  piped: boolean;
  /** Something in it is only known when it runs (`$…`). */
  open: boolean[];
}

/** A command in its parts; null: something in it is not understood. What stands in `$(…)` is read as parts of its own (`inner`). */
function partsOf(command: string, inner: Part[], depth = 0): Part[] | null {
  if (depth > 3) return null;
  const out: Part[] = [];
  let part: Part = { words: [], writes: [], piped: false, open: [] };
  let word: string | null = null;
  let open = false;
  let writes = false;
  const endWord = (): boolean => {
    if (word === null) return !writes;
    if (writes) {
      if (word !== '/dev/null') part.writes.push(word);
      writes = false;
    } else {
      part.words.push(word);
      part.open.push(open);
    }
    word = null;
    open = false;
    return true;
  };
  const endPart = (needed: boolean): boolean => {
    if (!endWord()) return false;
    if (part.words.length) out.push(part);
    else if (needed || part.writes.length) return false;
    part = { words: [], writes: [], piped: false, open: [] };
    return true;
  };
  /** `$(…)` from its `(`: read, and where it ends. */
  const substitution = (i: number): number | null => {
    let level = 0;
    let quote = '';
    for (let j = i; j < command.length; j++) {
      const c = command[j]!;
      if (quote) {
        if (c === quote) quote = '';
        // (A quote or another `$(` inside double quotes in here: not followed.)
        else if (quote === '"' && (c === '\\' || c === '(' || c === '`')) return null;
        continue;
      }
      if (c === "'" || c === '"') quote = c;
      else if (c === '\\') return null;
      else if (c === '(') level++;
      else if (c === ')' && --level === 0) {
        const parts = partsOf(command.slice(i + 1, j), inner, depth + 1);
        if (!parts?.length) return null;
        inner.push(...parts);
        return j;
      }
    }
    return null;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    const next = command[i + 1];
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? '') + command.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      word ??= '';
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j++) {
        const d = command[j]!;
        if (d === '`') return null;
        if (d === '\\') word += command[++j] ?? '';
        else if (d === '$') {
          open = true;
          if (command[j + 1] === '(') {
            const end = substitution(j + 1);
            if (end === null) return null;
            j = end;
          } else word += d;
        } else word += d;
      }
      if (j >= command.length) return null;
      i = j;
    } else if (c === '$') {
      open = true;
      word ??= '';
      if (next === '(') {
        const end = substitution(i + 1);
        if (end === null) return null;
        i = end;
      } else if (next === "'" || next === '"') return null;
      else if (next === '?') {
        word += '$?';
        i++;
      }
      else word += c;
    } else if (c === ' ' || c === '\t') {
      if (word !== null && !endWord()) return null;
    } else if (c === '\n' || c === ';') {
      if (!endPart(c === ';')) return null;
    } else if (c === '&') {
      if (next !== '&' || !endPart(true)) return null;
      i++;
    } else if (c === '|') {
      if (next === '&' || !endPart(true)) return null;
      if (next === '|') i++;
      else part.piped = true;
    } else if (c === '>') {
      // `2>&1` and the like: one output into the other.
      if (word !== null && /^[12]$/.test(word)) word = null;
      if (word !== null || writes) return null;
      if (next === '&') {
        if (!/^[12](?=[\s;|&)]|$)/.test(command.slice(i + 2))) return null;
        i += 2;
        continue;
      }
      if (next === '>') i++;
      writes = true;
    } else if ('`<(){}\\#!*?~'.includes(c)) {
      // (Read as themselves inside quotes only. A name put together by `*` or `~` is not one an owner saw.)
      return null;
    } else word = (word ?? '') + c;
  }
  return endPart(false) ? out : null;
}

const SETS = /^([A-Za-z_]\w*)=/;
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

/** Whether a part only looks. `after`: it takes what the script says, so it may keep that in a file (`tee`). */
function looks(p: Part, after: boolean): boolean {
  if (p.writes.length) return false;
  // Settings of its own for the rest of the line — not one that changes how a program starts.
  if (p.words.every((w) => SETS.test(w))) return p.words.every((w) => /^(?!.*proxy)(?:[A-Z]|LOG|OUT|DIR|[a-z_]+)$/.test(SETS.exec(w)![1]!));
  const [program, ...rest] = p.words;
  if (p.open[0] || !LOOKS.has(program!)) return false;
  if (program === 'tee') return after;
  if (program === 'git') {
    const at = rest[0] === '-C' ? 2 : 0;
    return !p.open[at + 1] && GIT_LOOKS.has(rest[at] ?? '') && !rest.some((w) => w.startsWith('--output') || w.startsWith('--ext-diff'));
  }
  if (program === 'set') return rest.every((w) => /^-[eux]+$|^-e?u?x?o$|^pipefail$/.test(w));
  return true;
}

/** How the script is started, as it is compared: settings before it, the program, the script's name, the words after it. */
function formOf(p: Part, script: string): string | null {
  const words = [...p.words];
  const open = [...p.open];
  if (open.some(Boolean)) return null;
  const sets: string[] = [];
  while (words.length && SETS.test(words[0]!)) sets.push(words.shift()!);
  if (words[0] === 'timeout' && /^\d+[smh]?$/.test(words[1] ?? '')) words.splice(0, 2);
  // Run by its own path, or given to its program as the first word: nothing loaded before it.
  const at = nameOf(words[0] ?? '') === script ? 0 : 1;
  if (nameOf(words[at] ?? '') !== script || (at === 1 && !/^[\w.-]+$/.test(words[0]!))) return null;
  const said = [...sets, ...words.slice(0, at), script, ...words.slice(at + 1)];
  // (Kept, shown and compared as text: so only plain words, and nothing that looks like a credential.)
  if (said.some((w) => !/^[\w.,:=/@+-]*$/.test(w))) return null;
  const form = said.join(' ');
  return hideSecrets(form) === form ? form : null;
}

/**
 * Whether a held command is one that an owner may pass on, and what would be passed on; null: it stays an owner's. The
 * command itself must say nothing of the owner-only list (the caller has looked): all of it is in the script.
 */
export function passableCall(command: string, found: ScriptFinding[] | undefined, files: NamedFiles | undefined): Passable | null {
  if (!Array.isArray(found) || !found.length || found.length > MOST_FOUND || !Array.isArray(files?.files)) return null;
  const inner: Part[] = [];
  const parts = partsOf(command, inner);
  if (!parts || !inner.every((p) => looks(p, false))) return null;
  const names = new Set(found.map((f) => nameOf(String(f.path))));
  const at = parts.findIndex((p) => !looks(p, false) && !(p.words[0] === 'tee' && p.piped) && p.words.some((w) => names.has(nameOf(w))));
  if (at < 0) return null;
  const script = parts[at]!.words.map(nameOf).find((w) => names.has(w))!;
  const form = formOf(parts[at]!, script);
  if (!form) return null;
  // Beside it only what looks; what it says itself may be kept in a file, but not over a script.
  let after = false;
  for (const [i, p] of parts.entries()) {
    after = i === at || (after && p.piped);
    if (i !== at && !looks(p, after)) return null;
  }
  const kept = [...parts[at]!.writes, ...parts.filter((p) => p.words[0] === 'tee').flatMap((p) => p.words.slice(1).filter((w) => w !== '-a'))];
  if (kept.some((f) => !/\.(?:txt|log|out)$/.test(f))) return null;
  // Every copy of it the machine looked at, and every file something was found in, with its print.
  const paths = new Set(found.map((f) => String(f.path)));
  const theirs = files!.files.filter((f) => paths.has(f.path) || nameOf(f.path) === script);
  if (theirs.some((f) => !f.sha) || [...paths].some((p) => !theirs.some((f) => f.path === p))) return null;
  return { script, form, shas: [...new Set(theirs.map((f) => f.sha!))].sort(), patterns: [...new Set(found.map((f) => String(f.pattern)))] };
}

/** The entry by which an owner passed exactly this on, if there is one. */
export function passedBy(employee: Pick<Employee, 'passedScripts'> | null | undefined, call: Passable | null | undefined): PassedScript | null {
  if (!call) return null;
  return (employee?.passedScripts ?? []).find((p) => p.script === call.script && p.forms.includes(call.form) && call.shas.every((s) => p.shas.includes(s)) && call.patterns.every((x) => p.patterns.includes(x))) ?? null;
}

/** Words an owner lets follow the script as well (`--rollback`): options only. */
export function alsoWith(call: Passable, also: string | null | undefined): string[] {
  const words = String(also ?? '').trim().replace(/\s+/g, ' ');
  if (!words) return [];
  if (!/^--?[A-Za-z][\w-]*(?: --?[A-Za-z][\w-]*)*$/.test(words)) throw new Error('The words after it must be options, for example --rollback.');
  const base = call.form.slice(0, call.form.lastIndexOf(call.script) + call.script.length);
  return [`${base} ${words}`];
}
