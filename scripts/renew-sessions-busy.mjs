/** Whom `renew-sessions.mjs` does not cut off. When in doubt it says "busy": that costs a wait, the other way costs somebody's release. */

/** What nobody is cut off in the middle of. */
const HANDS_OFF = /\b(deploy\S*|migrat\S*|backup\S*|restore\S*|rsync|mysqldump|pg_dump|mysql|wp db|git (?:push|pull|merge|rebase)|put_live|self-update)\b/i;
const program = (args) => (args.split(' ')[0] ?? '').split('/').pop() ?? '';
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish']);
/** The options of ssh that take a value: the rest of the word, or the next one. */
const WITH_VALUE = 'BbcDEeFIiJLlmOopQRSWw';

/** ssh, scp and sftp at work on another machine. Not a tunnel (`-N`: nothing runs over there) nor a shared connection left open. */
function remote(args) {
  const name = program(args);
  if (name === 'scp' || name === 'sftp') return name;
  if (name !== 'ssh') return null;
  const words = args.split(/\s+/).slice(1);
  for (let i = 0; i < words.length && words[i].startsWith('-'); i++) {
    const letters = [...words[i].slice(1)];
    const value = letters.findIndex((l) => WITH_VALUE.includes(l));
    if ((value < 0 ? letters : letters.slice(0, value)).includes('N')) return null;
    if (value === letters.length - 1 && value >= 0) i++;
  }
  return 'ssh';
}

/**
 * What the session in this pane is in the middle of, in a word; null: nothing that has to finish first.
 * `table`: `ps -eo pid=,ppid=,args=`. `said`: what the session itself says it does or waits for.
 *
 * Claude Code is the pane's own process, and its arguments are prose. Its tool servers are what it starts itself without a
 * shell; every command of the employee's goes through one. So those two are known by their place, never by a word in them.
 */
export function busyWith(table, pane, said = []) {
  const children = new Map();
  for (const line of table.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
    if (m) children.set(Number(m[2]), [...(children.get(Number(m[2])) ?? []), { pid: Number(m[1]), args: m[3] }]);
  }
  const commands = [];
  const walk = (parent) => {
    for (const { pid, args } of children.get(parent) ?? []) {
      if (parent !== pane || SHELLS.has(program(args))) commands.push(args);
      walk(pid);
    }
  };
  walk(pane);
  for (const c of commands) {
    const why = c.match(HANDS_OFF)?.[0] ?? remote(c);
    if (why) return why;
  }
  return said.map((s) => s.match(HANDS_OFF)?.[0]).find(Boolean) ?? null;
}
