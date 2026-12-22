/** The files a held command names (docs/HELD-REQUESTS.md, "Not decided in 15 minutes"). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { namedFiles, printOf } from '../src/named-files.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orch-named-')));
const put = (name: string, text = name) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};
for (const f of ['send.py', 'mail.txt', 'a b.json', 'sub/list.csv', 'sub/run.sh', 'plain']) put(f);
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const names = async (c: string) => (await namedFiles(c, dir)).files.filter((f) => f.sha !== null).map((f) => path.relative(dir, f.path));

test('finds the files however they are named', async () => {
  assert.deepEqual(await names('python3 send.py < mail.txt'), ['mail.txt', 'send.py']);
  assert.deepEqual(await names('curl -d@mail.txt -F "file=@a b.json" --config=plain https://example.invalid/send.py'), ['a b.json', 'mail.txt', 'plain']);
  assert.deepEqual(await names("bash -c 'python3 send.py; cat sub/list.csv'"), ['send.py', 'sub/list.csv']);
  assert.deepEqual(await names('cd sub && ./run.sh list.csv'), ['sub/list.csv', 'sub/run.sh']);
  assert.deepEqual(await names(`python3 ${dir}/send.py>out.txt`), ['send.py']);
  assert.deepEqual(await names('python3 \\\n  send.py'), ['send.py']);
});

test('marks the content; one that is not there is known as not there', async () => {
  const { files } = await namedFiles('python3 send.py missing.json', dir);
  assert.deepEqual(files, [{ path: path.join(dir, 'missing.json'), sha: null }, { path: path.join(dir, 'send.py'), sha: sha('send.py') }]);
  assert.equal(await printOf(dir), undefined);
});

test('says what it cannot look at', async () => {
  const unsure = async (c: string) => (await namedFiles(c, dir)).unsure.join('; ');
  assert.match(await unsure('python3 send.py'), /what send\.py itself opens or loads/);
  assert.match(await unsure('cat $LIST | mail x'), /puts together itself/);
  assert.match(await unsure('curl -T sub/*.csv x'), /pattern/);
  assert.match(await unsure('ssh box php send.php'), /another machine/);
  assert.match(await unsure('npm run send'), /project's own scripts/);
  assert.match(await unsure('tar c sub | curl -T - x'), /what is in sub/);
  assert.equal(await unsure('curl -d @mail.txt https://example.invalid 2>/dev/null'), '');
  assert.match(await unsure('x'.repeat(70_000)), /too long/);
});
