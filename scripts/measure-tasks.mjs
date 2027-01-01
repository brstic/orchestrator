#!/usr/bin/env node
/**
 * What a finished task cost before and after a moment, on every computer of the office (docs/EFFICIENCY.md): from
 * `Task.spent` in the office's store, so it also sees members' own computers, which `measure-usage.mjs` does not.
 * Prints numbers only, no name and no title. Reads only; asks no model.
 *
 *   node --no-warnings scripts/measure-tasks.mjs --cut <ISO> [--from <ISO>] [--until <ISO>] [--db <orchestrator.db>]
 *
 * Tokens are weighted as `TOKEN_WEIGHTS` in packages/orchestration/src/learning/outcomes.ts. The range behind a change
 * is a 95% bootstrap interval: one that holds 0 shows no difference.
 */
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TOKEN_WEIGHTS } from '../packages/orchestration/src/learning/outcomes.ts';

const arg = (name, or) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : or);
const when = (name, or) => {
  const at = Date.parse(arg(name, or));
  if (!Number.isFinite(at)) throw new Error(`${name} takes a date`);
  return at;
};
const cut = when('--cut', '');
const from = when('--from', '1970-01-01');
const until = when('--until', new Date().toISOString());
const db = new DatabaseSync(arg('--db', path.join(os.homedir(), '.orchestrator-office/server/orchestrator.db')), { readOnly: true });

const tasks = db
  .prepare("select data from docs where kind = 'task'")
  .all()
  .map((r) => JSON.parse(r.data))
  .filter((t) => t.spent && t.status === 'DONE' && Date.parse(t.startedAt) >= from && Date.parse(t.startedAt) < until)
  .map((t) => ({
    who: t.assigneeId,
    after: Date.parse(t.startedAt) >= cut,
    cost: Object.entries(TOKEN_WEIGHTS).reduce((n, [k, w]) => n + (t.spent[k] || 0) * w, 0) / 1e6,
    sentBack: (t.friction?.reviewRejections ?? 0) > 0,
    blocked: (t.friction?.blockers ?? 0) > 0,
  }));

const sorted = (a) => [...a].sort((x, y) => x - y);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const median = (a) => {
  const s = sorted(a);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};
const typical = (a) => Math.exp(mean(a.map((x) => Math.log(Math.max(x, 0.001)))));
const percent = (x) => `${(100 * x).toFixed(1)}%`;
const range = (a, b, f) => {
  const again = (x) => x.map(() => x[Math.floor(Math.random() * x.length)]);
  const r = sorted(Array.from({ length: 2000 }, () => f(again(b)) / f(again(a)) - 1));
  return `${percent(r[50])} to ${percent(r[1949])}`;
};

const before = tasks.filter((t) => !t.after);
const after = tasks.filter((t) => t.after);
console.log(`finished tasks with a measured cost: ${before.length} before, ${after.length} after`);
if (!before.length || !after.length) process.exit(0);
const costs = [before, after].map((g) => g.map((t) => t.cost));
console.log(`median, M weighted tokens: ${median(costs[0]).toFixed(2)} -> ${median(costs[1]).toFixed(2)} (${range(...costs, median)})`);
console.log(`mean: ${mean(costs[0]).toFixed(2)} -> ${mean(costs[1]).toFixed(2)} (${range(...costs, mean)})`);
const top = (a) => sorted(a).slice(-Math.ceil(a.length / 10)).reduce((x, y) => x + y, 0) / a.reduce((x, y) => x + y, 0);
console.log(`share of the dearest tenth: ${percent(top(costs[0]))} -> ${percent(top(costs[1]))}`);
for (const [name, k] of [['sent back by a reviewer', 'sentBack'], ['blocked at least once', 'blocked']])
  console.log(`${name}: ${percent(before.filter((t) => t[k]).length / before.length)} -> ${percent(after.filter((t) => t[k]).length / after.length)}`);

const people = Map.groupBy(tasks, (t) => t.who);
const changes = [...people.values()]
  .map((own) => [own.filter((t) => !t.after).map((t) => t.cost), own.filter((t) => t.after).map((t) => t.cost)])
  .filter(([a, b]) => a.length >= 5 && b.length >= 5)
  .map(([a, b]) => Math.log(typical(b) / typical(a)));
if (changes.length)
  console.log(`the same employees (5 or more tasks on both sides): ${changes.length}, cheaper ${changes.filter((c) => c < 0).length}, dearer ${changes.filter((c) => c > 0).length}, on average ${percent(Math.exp(mean(changes)) - 1)}`);
