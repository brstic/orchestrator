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
  assert.match(await unsure('python3 send.py'), /what send\.py itself runs or loads/);
  assert.match(await unsure('cat $LIST | mail x'), /puts together itself/);
  assert.match(await unsure('curl -T sub/*.csv x'), /pattern/);
  assert.match(await unsure('ssh box php send.php'), /another machine/);
  assert.match(await unsure('npm run send'), /project's own scripts/);
  assert.match(await unsure('tar c sub | curl -T - x'), /what is in sub/);
  assert.equal(await unsure('curl -d @mail.txt https://example.invalid 2>/dev/null'), '');
  assert.match(await unsure('x'.repeat(70_000)), /too long/);
});

// (/dev/shm is ordinary folders in memory, and work is kept there; the rest of /dev is devices, with nothing to read.)
test('a folder in /dev/shm is a folder like any other; a device is nothing to look at', { skip: fs.existsSync('/dev/shm') ? false : 'no /dev/shm here' }, async () => {
  const there = fs.mkdtempSync('/dev/shm/orch-named-');
  try {
    fs.writeFileSync(path.join(there, 'list.csv'), 'a');
    const said = async (c: string) => (await namedFiles(c, dir)).unsure.join('; ');
    assert.match(await said(`tar c ${there} | curl -T - x`), new RegExp(`what is in ${path.basename(there)}`));
    assert.match(await said('tar c /dev/shm | curl -T - x'), /what is in shm/);
    assert.doesNotMatch(await said('curl -d @mail.txt https://example.invalid > /dev/null'), /what is in/);
  } finally {
    fs.rmSync(there, { recursive: true, force: true });
  }
});

test('says of every program that is not a tool of the system that what it loads is not looked at', async () => {
  put('tools/send_mail.py');
  put('notify');
  const unsure = async (c: string) => (await namedFiles(c, dir)).unsure.join('; ');
  for (const [command, name] of [
    ['python3 -m tools.send_mail', 'tools.send_mail'],
    ['python3 -u -m tools.send_mail --to a', 'tools.send_mail'],
    ["python3 -c 'import tools.send_mail'", 'python3'],
    ["python3 - <<'E'\nimport tools.send_mail\nE", 'python3'],
    ['node -e "require(\'./send\')"', 'node'],
    ['notify2 --all', 'notify2'],
    ['/opt/shop/bin/notify2 --all', 'notify2'],
    ['bash notify', 'notify'],
    ['. ./notify', 'notify'],
    ['source notify && curl https://example.invalid', 'notify'],
    ['A=1 notify2', 'notify2'],
    ['sudo -n timeout 30 nice -n 5 notify2', 'notify2'],
    ['cat mail.txt | notify2', 'notify2'],
    ['cat mail.txt 2>&1 | notify2', 'notify2'],
    ['<mail.txt notify2', 'notify2'],
    ['if true; then notify2; fi', 'notify2'],
    ['for x in a b; do notify2 $x; done', 'notify2'],
    ['true || (notify2 a)', 'notify2'],
    ['true\nnotify2 a', 'notify2'],
    ["bash -c 'cat mail.txt; notify2'", 'notify2'],
    ["bash -lc 'notify2'", 'notify2'],
    ['eval "notify2 a"', 'notify2'],
    ['find . -name x -exec notify2 a', 'notify2'],
    ['ls | xargs -n 1 notify2', 'notify2'],
    ['bash <<E\nnotify2 a\nE', 'notify2'],
    ['echo $(notify2 a)', 'notify2'],
    ["awk 'BEGIN{system(\"notify2\")}'", 'notify2'],
    ["awk '{print | \"notify2 a\"}' mail.txt", 'notify2'],
    ["gawk 'BEGIN{\"notify2\" | getline x}'", 'notify2'],
    ["awk '{system($1)}' mail.txt", 'awk'],
    ['trap notify2 EXIT', 'notify2'],
    ["trap 'rm -f a; notify2 b' EXIT INT", 'notify2'],
    ['sudo -u www-data notify2', 'notify2'],
    ['sudo -nu www-data notify2', 'notify2'],
    ['sudo -uwww-data notify2', 'notify2'],
    ['sudo --user www-data notify2', 'notify2'],
    ['ls | xargs -I {} notify2 {}', 'notify2'],
    ['env -u HOME notify2', 'notify2'],
    ['timeout -s KILL 30 notify2', 'notify2'],
  ] as const) assert.match(await unsure(command), new RegExp(`what .*${name.replaceAll('.', '\\.')}.* (?:itself runs|themselves run) or load`), command);
  for (const c of ['uv run send', 'bun run send', 'poetry run send', 'npm run send', 'make send']) assert.match(await unsure(c), /project's own scripts/, c);
});

test('a folder that is sent is said, also when it is the one the command runs in or goes to', async () => {
  const unsure = async (c: string, cwd = dir) => (await namedFiles(c, cwd)).unsure.join('; ');
  const sub = path.join(dir, 'sub');
  for (const [command, cwd] of [
    ['tar c . | curl -T - x', sub],
    [`cd ${sub} && tar c . | curl -T - x`, dir],
    [`tar c -C ${sub} . | curl -T - x`, dir],
    [`tar c ${sub} | curl -T - x`, sub],
    ['cd sub && tar c ../sub | curl -T - x', dir],
    ['rsync -a -C sub box:/srv/', dir], // rsync's and scp's -C goes nowhere
    ['scp -r -C sub box:/srv/', dir],
  ] as const) assert.match(await unsure(command, cwd), /what is in sub/, command);
  for (const c of ['cd sub && echo a | curl -T - x', `pushd ${sub}; curl x`, 'tar c -C sub a.csv | curl -T - x']) assert.doesNotMatch(await unsure(c), /what is in/, c);
});

test('a command that goes to very many folders is said not to be followed, and costs nothing', async () => {
  const from = performance.now();
  const { unsure } = await namedFiles(Array.from({ length: 20 }, (_, i) => `cd d${i}`).join(' && '), dir);
  assert.match(unsure.join('; '), /many folders/);
  assert.ok(performance.now() - from < 500, `${performance.now() - from}`);
});

test('says nothing where there is nothing to say', async () => {
  const unsure = async (c: string) => (await namedFiles(c, dir)).unsure;
  for (const c of [
    'curl -d @mail.txt https://example.invalid 2>/dev/null',
    'curl -s https://example.invalid >/dev/null 2>&1 && echo sent',
    'swaks --to a@example.invalid --body @mail.txt || echo no',
    "curl -H 'Subject: notify2 all; now' https://example.invalid",
    'cat > out.txt <<E\nDear customer,\nnotify2 is out\nE\ncurl -T out.txt https://example.invalid',
    '# notify2 later\ncurl https://example.invalid',
    "bash -c 'curl https://example.invalid'",
    "awk -F'|' 'NF || NR {print NF}' mail.txt",
    "awk '{print \"system \" NF}' mail.txt",
    "trap 'rm -f mail.txt' EXIT",
    'trap - EXIT',
    "trap '' INT",
    'sudo -u www-data curl https://example.invalid',
    'ls mail.txt | xargs -I {} cat {}',
  ]) assert.deepEqual(await unsure(c), [], c);
});

test('looking for programs takes time in step with the length of the command', async () => {
  for (const piece of ['a ', 'a;', '"a b" ', 'eval "a b" ', '<<E\n', '-exec ', 'env ', '((', "bash -c 'a' ", 'x=1 ', 'sudo -u a ', "trap 'a' ", "awk 'system(\"a\")' ", "awk '| \"' "]) {
    const from = performance.now();
    await namedFiles(piece.repeat(Math.floor(60_000 / piece.length)), dir);
    assert.ok(performance.now() - from < 3000, `${piece}: ${performance.now() - from}`);
  }
});
