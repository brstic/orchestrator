/**
 * Where a command only shows a file to whoever reads the screen: `grep x /var/log/mail.log | tail -5`. What such a
 * file says decides nothing the command does. Used for the logs of the system (named-files.ts): only a log named
 * nowhere but in such places is left out of the comparison.
 *
 * It lists what is known to be harmless, never what is dangerous: whatever is not recognised stays in the command.
 */

const READER = /^(?:cat|cut|egrep|fgrep|grep|head|nl|sort|tail|tr|uniq|wc)$/;
/** What a word begins with that opens or closes a compound command, and what may stand before one. */
const OPENS = /^(?:if|for|while|until|case|select|\{)$/;
const CLOSES = /^(?:fi|done|esac|\})$/;
const LEADS = /^(?:do|then|else|elif|!|time)$/;
/** With one of these anywhere, a plain-looking line may be something else: nothing is taken out. */
const CHANGES = /\b(?:alias|enable|exec|trap|eval|function|coproc|errexit|pipefail|BASH_ENV|ENV|PATH)\b|\bset\s+-\w*e|\b(?:cat|cut|egrep|fgrep|grep|head|ls|nl|sort|sudo|tail|timeout|tr|uniq|wc)\s*\(\s*\)/;
const ASKS_HOW_IT_WENT = /\$\?|PIPESTATUS/;

interface Part {
  text: string;
  /** What stands after it: `;`, `&&`, `||`, or nothing at the end of the line. */
  then: string;
}

/** A line's commands, or null for a line that does not stand for itself (an open quote or bracket, `$(…)`, `&`, a line that goes on). */
function partsOfLine(line: string): Part[] | null {
  const parts: Part[] = [];
  let from = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "'") {
      if (line[i - 1] === '$') return null;
      i = line.indexOf("'", i + 1);
      if (i < 0) return null;
    } else if (c === '"') {
      for (i++; i < line.length && line[i] !== '"'; i++) {
        if (line[i] === '`' || (line[i] === '$' && line[i + 1] === '(')) return null;
        if (line[i] === '\\') i++;
      }
      if (i >= line.length) return null;
    } else if (c === '\\') {
      if (++i >= line.length) return null;
    } else if (c === '#' && (i === 0 || /[\s;]/.test(line[i - 1]!))) {
      line = line.slice(0, i);
    } else if (/[()`]/.test(c)) return null;
    else if (c === ';') {
      if (line[i + 1] === ';') return null;
      parts.push({ text: line.slice(from, i), then: ';' });
      from = i + 1;
    } else if ((c === '&' || c === '|') && line[i + 1] === c) {
      parts.push({ text: line.slice(from, i), then: c + c });
      from = ++i + 1;
    } else if (c === '&' && !/[<>]/.test(line[i - 1] ?? '') && line[i + 1] !== '>') return null;
  }
  const last = line.slice(from);
  if (!last.trim() && /^(?:&&|\|\|)$/.test(parts.at(-1)?.then ?? '')) return null;
  if (/\|&?\s*$/.test(last)) return null;
  parts.push({ text: last, then: '' });
  return parts;
}

/** The words of one simple command as they are written; a quoted one keeps its quotes. */
const rawWords = (text: string): string[] => text.match(/(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s'"\\])+/g) ?? [];

/** Known readers one after the other, the last one's output on the screen. */
function isPlainRead(text: string): boolean {
  // (Quoted texts are out of the way first, so that a `|` or `>` in a pattern is not taken for one of the shell's.)
  const bare = text.replace(/'[^']*'|"(?:[^"\\]|\\.)*"|\\./g, 'Q').replace(/(?:\s|^)(?:[12]?>|&>)\s*\/dev\/null(?=\s|$|\|)|\s2>&1(?=\s|$|\|)/g, ' ');
  if (/[>`(){}]|<[<>&]|\|&/.test(bare)) return false;
  return bare.split('|').every((one) => {
    const words = rawWords(one.replace(/^\s*(?:sudo(?:\s+-n)?\s+)?(?:timeout\s+\d+s?\s+)?/, ''));
    const [name, ...rest] = words;
    if (!name || !READER.test(name)) return false;
    // sort and uniq can write to a file.
    if (name === 'sort') return rest.every((w) => /^-[bdfgiMhnRrVuk\d.,]+$/.test(w));
    if (name === 'uniq') return rest.every((w) => /^-[cdiu]+$/.test(w));
    return true;
  });
}

/** `ls` says of a file that it is there, not what is in it. */
const isListing = (text: string): boolean => /^\s*ls(?:\s+-[a-zA-Z\d]+)*(?:\s+[\w./~-]+)+(?:\s+2>\s*\/dev\/null)?\s*$/.test(text);

/** A script written out in the command: into a file, or straight to a shell; its end marked so that nothing in it is put in. */
const SCRIPT = /^\s*(?:cat\s*>\s*["']?[\w./~$-]+["']?|(?:sudo\s+(?:-n\s+)?)?(?:ba)?sh\s+-s)\s*<<\s*(["'])([A-Za-z_]\w{0,60})\1\s*$/;
const TEXT = /(?<!<)<<(-?)[ \t]{0,8}(["']?)([A-Za-z_]\w{0,60})\2(?=[\s;|&)]|$)/g;
/** What may stand around such a script: nothing there takes up what the script says, or how it ended. */
const AROUND = /^\s*(?:#.*|(?:\w+=[\w./~$-]*\s*;?\s*)+|(?:(?:ba)?sh|cd|chmod|echo|mkdir|rm|sleep|umask)\s[^|&<>`()]*)?$/;
const quietAround = (line: string): boolean => AROUND.test(line) && !/\$\?|\s-\w*c\b/.test(line);

/** The line with its quoted parts emptied, but for the end of a text (`<<'END'`). */
const unquoted = (line: string): string => line.replace(/(<<-?[ \t]{0,8})(["']?)([A-Za-z_]\w{0,60})\2|'[^']*'|"(?:[^"\\]|\\.)*"|\\./g, (all, before?: string) => (before ? all : 'Q'));

function takeOut(lines: string[], depth: number): string[] {
  const out: string[] = [];
  /** Compound commands open at this line. -1: lost count, and nothing more is taken out. */
  let open = 0;
  const scripts: Array<{ at: number; inner: string[]; line: number }> = [];
  const around: string[] = [];
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!;
    const texts = [...line.matchAll(TEXT)].map((m) => ({ tabs: !!m[1], until: m[3]! }));
    // A `<<` that is not a text's beginning (in quotes, a sum, an end written another way): from there on nothing is sure.
    if ((line.replace(TEXT, ' ').match(/<</g) ?? []).length || texts.length !== [...unquoted(line).matchAll(TEXT)].length) open = -1;
    if (texts.length) {
      const first = n;
      const script = open === 0 && texts.length === 1 && SCRIPT.test(line);
      const inner: string[] = [];
      out.push(line);
      for (const { tabs, until } of texts) {
        while (++n < lines.length && (tabs ? lines[n]!.replace(/^\t+/, '') : lines[n]) !== until) (inner.push(lines[n]!), out.push(lines[n]!));
        if (n < lines.length) out.push(lines[n]!);
      }
      if (script && depth < 3) scripts.push({ at: out.length - inner.length - (n < lines.length ? 1 : 0), inner, line: first });
      else around.push(line);
      if (!script) {
        const parts = partsOfLine(line.replace(TEXT, ' '));
        if (!parts || parts.some((p) => OPENS.test(rawWords(p.text)[0] ?? '') || LEADS.test(rawWords(p.text)[0] ?? ''))) open = -1;
      }
      continue;
    }
    around.push(line);
    const parts = open < 0 ? null : partsOfLine(line);
    if (!parts) {
      // `x=$(date)` on a line of its own is whole again at its end; anything less sure is not looked into.
      if (open >= 0 && !isWhole(line)) open = -1;
      out.push(line);
      continue;
    }
    const before = open;
    for (const p of parts) {
      let words = rawWords(p.text);
      while (words[0] && LEADS.test(words[0])) words = words.slice(1);
      if (words[0] && OPENS.test(words[0])) open++;
      else if (words[0] && CLOSES.test(words[0])) open--;
      if (open < 0) break;
    }
    if (before !== 0 || open !== 0 || parts.some((p) => OPENS.test(rawWords(p.text)[0] ?? ''))) {
      out.push(line);
      continue;
    }
    out.push(
      parts
        .map((p, i) => {
          const after = parts[i + 1]?.text ?? lines[n + 1] ?? '';
          const decides = p.then === '&&' || p.then === '||' || ASKS_HOW_IT_WENT.test(after);
          return (isListing(p.text) || (!decides && isPlainRead(p.text)) ? ' ' : p.text) + p.then;
        })
        .join(' '),
    );
  }
  // One script, and nothing around it that takes up its words: then it is looked into like the command itself.
  if (scripts.length === 1 && around.every(quietAround)) {
    const { at, inner } = scripts[0]!;
    out.splice(at, inner.length, ...takeOut(inner, depth + 1));
  }
  return out;
}

/** Whether every quote and bracket opened on this line is closed on it, and the line does not go on in the next. */
function isWhole(line: string): boolean {
  if (/(?:\\|\||&&)\s*$/.test(line) || /`|;;|\$'|\$\{[^}]*['"]|(?:^|[\s;&|()])[{}](?=[\s;|&)]|$)/.test(line)) return false;
  if (/(?:^|[;&|()])\s*(?:if|for|while|until|case|select|do|then|else|elif|fi|done|esac|[{}])(?=\s|;|$)/.test(line)) return false;
  const inside: string[] = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    const at = inside.at(-1);
    if (c === '\\') i++;
    else if (at === '"') {
      if (c === '"') inside.pop();
      else if (c === '$' && line[i + 1] === '(') (inside.push('('), i++);
    } else if (c === "'") {
      i = line.indexOf("'", i + 1);
      if (i < 0) return false;
    } else if (c === '"') inside.push('"');
    else if (c === '(') inside.push('(');
    else if (c === ')') {
      if (inside.pop() !== '(') return false;
    } else if (c === '#' && /[\s;(]/.test(line[i - 1] ?? ' ')) return !inside.length;
  }
  return !inside.length;
}

/** The command without the places that only show a file. What a file is named in after that may decide something. */
export function withoutPlainReads(command: string): string {
  if (CHANGES.test(command)) return command;
  return takeOut(command.split('\n'), 0).join('\n');
}
