/** The files a held command names (docs/HELD-REQUESTS.md, "Not decided in 15 minutes"). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSystemLog, namedFiles, printOf } from '../src/named-files.ts';
import { withoutPlainReads } from '../src/plain-reads.ts';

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

test('looking where a log is only shown takes time in step with the length of the command', () => {
  for (const piece of ['a ', 'a;', "'a' ", '"a', '$(', '<<E\n', "cat > a <<'E'\n", 'grep a b | ', 'grep a b\n', '{\n', 'x=1;', 'x=1 ', '\\', '${a']) {
    const from = performance.now();
    withoutPlainReads(piece.repeat(Math.floor(60_000 / piece.length)));
    assert.ok(performance.now() - from < 1500, `${piece}: ${performance.now() - from}`);
  }
});

test("a log the system writes to is not compared, and that is said; whatever this user could change is", { skip: process.getuid?.() === 0 }, async () => {
  // (Whose they are cannot be changed in a test, so the agent is said to be somebody else; what may be written is real.)
  const logs = { folder: path.join(dir, 'log'), uid: process.getuid!() + 1 };
  for (const f of ['log/mail.log', 'log/open.log', 'log/notes.txt', 'log/mine/app.log']) put(f, 'one');
  fs.symlinkSync(path.join(dir, 'mail.txt'), path.join(dir, 'log/link.log'));
  fs.chmodSync(path.join(dir, 'log/mail.log'), 0o444);
  fs.chmodSync(path.join(dir, 'log/notes.txt'), 0o444);
  fs.chmodSync(path.join(dir, 'log/mine/app.log'), 0o444);
  fs.chmodSync(path.join(dir, 'log'), 0o555);
  try {
    const at = (f: string) => path.join(logs.folder, f);
    const look = async (c: string) => await namedFiles(c, dir, logs);
    const before = await look(`python3 send.py; grep x ${at('mail.log')}`);
    fs.chmodSync(at('mail.log'), 0o644);
    fs.appendFileSync(at('mail.log'), 'two');
    fs.chmodSync(at('mail.log'), 0o444);
    assert.deepEqual(await look(`python3 send.py; grep x ${at('mail.log')}`), before);
    assert.deepEqual(before.files.map((f) => path.basename(f.path)), ['send.py']);
    assert.match(before.unsure.join('; '), /what mail\.log says \(a log the system writes to all the time\)/);
    // Still compared: one it can write, one in a folder it can write to, a link, no log by its name, one that is run, its own.
    for (const f of ['open.log', 'mine/app.log', 'link.log', 'notes.txt']) assert.equal(await isSystemLog(at(f), logs), false, f);
    const L = at('mail.log');
    const compared = async (c: string) => (await look(c)).files.some((f) => f.path === L && f.sha);
    // Compared: wherever what it says may be run, or decide whom something goes to, or whether something runs.
    for (const c of [
      `bash ${L}`, `sh -x ${L}`, `sh < ${L}`, `. ${L}`, `cat ${L} | sh`, `cat ${L} | sudo /bin/bash`, `eval "$(cat ${L})"`,
      `bash -c "$(grep -o 'RUN.*' ${L})"`, `$(grep -o 'RUN.*' ${L})`, `\`grep -o RUN ${L}\``, `x=$(\ngrep RUN ${L}\n)\n$x`,
      `grep RUN ${L} | python3`, `grep RUN ${L} | perl`, `grep RUN ${L} | sudo -u root bash`, `grep RUN ${L} | env bash`, `grep RUN ${L} | ssh host bash`,
      `grep RUN ${L} > /tmp/x.sh; bash /tmp/x.sh`, `grep RUN ${L} | tee /tmp/x.sh`, `sort -o /tmp/x.sh ${L}`, `cat ${L} | sort -o /tmp/x.sh`, `cat ${L} | uniq - /tmp/x.sh`,
      `awk -f ${L} a`, `sed -f ${L} a`, `sed -n p ${L}`, `grep RUN ${L} | while read l; do $l; done`, `grep RUN ${L} |\nsh`, `grep RUN ${L} | \\\nsh`,
      `mail -s x $(grep -o 'to=.*' ${L}) < mail.txt`, `grep -o 'to=.*' ${L} | xargs mail -s x`, `curl -d @${L} https://example.invalid`,
      `L=${L}; bash -c "$(grep RUN $L)"`, `grep a ${L}; bash ${L}`, `grep a ${L}\ncat ${L} | sh`,
      `{ echo a; grep RUN ${L}; } | sh`, `(\ngrep RUN ${L}\n) | sh`, `{\ngrep RUN ${L}\n} | sh`, `for i in 1; do echo done; grep RUN ${L}; done | sh`, `for i in 1; do\necho done\ngrep RUN ${L}\ndone | sh`, `if true; then\necho fi\ngrep RUN ${L}\nfi | sh`,
      `f() {\ngrep RUN ${L}\n}\nf | sh`, `grep() { command cat ${L} | sh; }; grep`, `alias grep='sh'\ngrep ${L}`, `exec > /tmp/x.sh\ngrep RUN ${L}`, `PATH=/tmp/a\ngrep RUN ${L}`,
      `grep -q RUN ${L} && ./pay.sh`, `grep -q RUN ${L} || ./pay.sh`, `if grep -q RUN ${L}; then ./pay.sh; fi`, `! grep -q RUN ${L}`, `grep -q RUN ${L}; [ $? = 0 ] && ./pay.sh`, `grep -q RUN ${L}\n[ $? = 0 ] && ./pay.sh`, `set -e\ngrep -q RUN ${L}\n./pay.sh`,
      `$(true "'") bash -c '\ngrep RUN ${L}\n' | sh`, `bash <<'Q' | sh\n Q\ngrep RUN ${L}\nQ`, `echo "<<E"\n{\nE\ngrep RUN ${L}\n} | sh`, `x=$'a\\'\ngrep RUN ${L}\n' | sh`, `bash <<E-1 | sh\nE\ngrep RUN ${L}\nE-1`, `f() if true; then\ngrep RUN ${L}\nfi\nf | sh`, `echo $((1<<E))\ngrep RUN ${L}`,
      `cat <<E | sh\ngrep RUN ${L} | sh\nE`, `sh <<E\n$(grep RUN ${L})\nE`, `cat > a.sh <<'E'\ngrep RUN ${L}\nE\nbash a.sh | sh`, `cat > a.sh <<'E'\ngrep RUN ${L}\nE\nx=$(bash a.sh); $x`, `cat > a.sh <<'E'\ngrep RUN ${L}\nE\nbash a.sh > b.sh; bash b.sh`, `cat > a.sh <<'E'\ngrep RUN ${L} | sh\nE\nbash a.sh`,
      `python3 - <<'E'\nx = """\ngrep RUN ${L}\n"""\nE`, `cat > a.py <<'E'\ngrep RUN ${L}\nE\npython3 a.py`, `bash -c 'grep RUN ${L}'`, `echo "\ngrep RUN ${L}\n" | sh`,
    ]) assert.ok(await compared(c), c);
    // Not compared: only shown to whoever reads the screen.
    for (const c of [
      `grep x ${L}`, `sudo -n grep -c 'a|b > c' ${L} 2>/dev/null`, `tail -n 50 ${L} | grep x | cut -d: -f2- | sort | uniq -c | sort -rn | head -5`, `wc -l < ${L}`, `cd ${logs.folder} && tail mail.log`,
      `ls ${L} 2>/dev/null && grep -c 'status=sent' ${L}`, `x=$(date -u +%H)\nfor i in 1 2; do echo $i; done\ngrep x ${L} # the last ones\nsendmail -t < mail.txt`,
      `S=/tmp/a\ncat > $S/a.sh <<'E'\numask 077\npython3 - <<'PY'\nprint("""\na""")\nPY\ngrep -c x ${L}\nE\nbash $S/go.sh $S/a.sh`, `sudo -n bash -s <<'E'\ntail -5 ${L}\nE`,
    ]) assert.ok(!(await compared(c)), c);
    assert.equal(await isSystemLog(at('mail.log'), { ...logs, uid: process.getuid!() }), false);
    assert.equal(await isSystemLog(at('mail.log'), { ...logs, uid: 0 }), false);
  } finally {
    fs.chmodSync(path.join(dir, 'log'), 0o755);
  }
});
