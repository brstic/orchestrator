/**
 * What only an owner may decide is found in a script a command starts as it is in the command itself
 * (docs/HELD-REQUESTS.md, "In a script"). Nothing here is run: the texts are only read.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OWNER_ONLY_PATTERNS } from '../../../packages/orchestration/src/prompts.ts';
import { inStartedScripts } from '../src/started-scripts.ts';

let dir = '';
const put = (name: string, text: string | Buffer) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text, { mode: 0o755 });
};
const look = (command: string) => inStartedScripts(command, dir, OWNER_ONLY_PATTERNS).found;

before(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orch-scripts-')));
  put('send.sh', '#!/bin/bash\n# sends the offer\nTO=$1\n\nswaks --to "$TO" --server 127.0.0.1\n');
  put('send.py', 'import json\nimport smtplib\nsmtplib.SMTP("x")\n');
  put('pay.mjs', "const at = 'https://api.stripe.com/v1/charges';\nawait fetch(at);\n");
  put('post.php', '<?php\n$c = curl_init("https://hooks.slack.com/services/x");\n');
  put('outer.sh', 'set -e\ncd .\npython3 send.py "$1"\n');
  put('plain.sh', 'echo hello\nls\n');
  put('plain.py', 'print(1)\n');
  put('data.jsonl', '{"text":"import smtplib and https://api.stripe.com/v1"}\n');
  put('dir with space/send.sh', 'swaks --to a@example.invalid\n');
  put('bare', 'swaks --to a@example.invalid\n');
  put('mail.test.mjs', "import test from 'node:test';\ntest('x', () => 'https://api.stripe.com/v1');\n");
  put('test_mail.py', 'URL = "https://api.stripe.com/v1"\n');
  put('looks.sh', '#!/bin/bash\n# swaks --to somebody\ngrep -rn "smtplib\\|nodemailer" src | head -3\necho "no swaks here; uses api.stripe.com"\n'.replace(' | head -3', ''));
  put('comments.mjs', "// https://api.stripe.com is not called here\n/*\n * swaks\n */\nconsole.log(1);\n");
  put('prog.bin', Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0]), Buffer.from('smtplib')]));
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a script that is started is read, however it is started', () => {
  for (const c of [
    'bash send.sh a@example.invalid',
    './send.sh a@example.invalid',
    '. ./send.sh',
    'source send.sh',
    'sh -x send.sh',
    'bash -o pipefail send.sh',
    'python3 send.py',
    'python3 -u -W ignore send.py',
    'node --no-warnings pay.mjs',
    'node --import ./plain.sh pay.mjs || node pay.mjs',
    'php -d display_errors=1 post.php',
    'cd /tmp; cd - ; bash send.sh',
    `cd ${'$'}HOME && python3 DIR/send.py`,
    'sudo -u nobody bash send.sh',
    'timeout 30 nice -n 19 python3 send.py',
    'nohup ./send.sh x >/dev/null 2>&1 &',
    'env -u A B=1 python3 send.py',
    'npx tsx pay.mjs',
    'pnpm exec node pay.mjs',
    'D=DIR; python3 $D/send.py',
    'export D=DIR\npython3 "${D}/send.py"',
    'for f in plain.sh send.sh; do bash $f; done',
    'if true; then bash send.sh; fi',
    'bash -c "bash send.sh"',
    "bash -lc 'cd . && ./send.sh'",
    'echo "$(python3 send.py)"',
    'X=`python3 send.py`',
    'ls | xargs -n1 bash send.sh',
    'find . -name "x" -exec bash send.sh {} \\;',
    'uv run python send.py',
    'time timeout -k 5 1m env X=1 ./send.sh',
    'if ! ./send.sh; then ls; fi',
    'while ./send.sh; do sleep 1; done',
    'cat list.txt | while read -r l; do ./send.sh "$l"; done',
    'flock /tmp/x.lock bash send.sh',
    'eval "bash send.sh"',
    'bash < send.sh',
    'python3 - < send.py',
    'cat send.sh | bash',
    "ssh there 'bash -s' < send.sh",
    'bash "dir with space/send.sh"',
    'bash bare',
    './bare',
    'bash outer.sh a@example.invalid',
    'bash plain.sh; ./outer.sh',
    'node --test send.sh',
    'deno run -A pay.mjs',
    'deno test pay.mjs',
    'cat > note.txt <<END\nbash plain.sh\nEND\nbash send.sh',
    "bash <<'END'\nbash send.sh\nEND",
    "cat > new.sh <<'END'\nswaks --to a@example.invalid\nEND\nchmod +x new.sh; ./new.sh",
    "printf 'swaks --to a@example.invalid' > new.sh && bash new.sh",
    "echo 'swaks --to a@example.invalid' | tee new.sh; sh new.sh",
  ]) assert.ok(look(c.replaceAll('DIR', dir)).length, `found: ${c}`);
});

test('it says which line of which file', () => {
  assert.deepEqual(look('bash send.sh x')[0], { path: path.join(dir, 'send.sh'), line: 5, text: 'swaks --to "$TO" --server 127.0.0.1', pattern: OWNER_ONLY_PATTERNS[0] });
  assert.equal(look('bash outer.sh')[0]!.path, path.join(dir, 'send.py'), 'the script that a script starts');
  const { read } = inStartedScripts('bash outer.sh', dir, OWNER_ONLY_PATTERNS);
  assert.deepEqual(read.map((p) => path.basename(p)), ['outer.sh', 'send.py'], 'both are to stay what they were');
  put('key.sh', `curl https://api.stripe.com/v1/charges -u ${['sk', 'live', 'abcdefghijklmnopqrstuvwx'].join('_')}:\n`);
  assert.doesNotMatch(look('bash key.sh')[0]!.text, /abcdefghijkl/, 'no key goes along');
});

test('what only names, reads, checks or tests such a file is left alone', () => {
  for (const c of [
    'cat send.sh',
    'grep -n smtplib send.py',
    'sha256sum send.sh send.py && ls -la send.sh',
    'sed -i s/a/b/ send.py',
    'git add send.sh && git diff send.py',
    'bash -n send.sh',
    'node --check pay.mjs',
    'php -l post.php',
    'python3 -m py_compile send.py',
    "python3 -c \"import ast; ast.parse(open('send.py').read())\" send.py",
    "node -e 'require(\"fs\").readFileSync(\"pay.mjs\")' pay.mjs",
    'node --test mail.test.mjs',
    'timeout 100 deno check --no-lock pay.mjs',
    'deno test mail.test.mjs',
    'pytest test_mail.py',
    'bash plain.sh',
    'bash looks.sh',
    'node comments.mjs',
    './prog.bin',
    'cp send.sh copy.txt',
    'echo "bash send.sh"',
    'bash not-there.sh',
    "python3 - ./data.jsonl <<'END'\nprint(1)\nEND",
    'timeout 30 grep -c x ./data.jsonl',
    'find ./data.jsonl -newer ./send.sh | head',
    'while read -r l; do echo "$l"; done < ./data.jsonl',
    'nice -n 19 wc -l ./send.py',
    'xargs -a ./send.sh ls',
    'if grep -q x ./send.py; then ls ./send.sh; fi',
    'cat ./data.jsonl | bash plain.sh',
    'cat ./data.jsonl | python3 -c "print(1)"',
    'python3 plain.py ./send.py',
    'bash -s ./data.jsonl < plain.sh',
    "cat > note.txt <<'END'\nbash send.sh\nEND",
    "cat > new.sh <<'END'\nswaks --to a@example.invalid\nEND",
    'grep -rn api.stripe.com . > out.txt; bash plain.sh',
    '# bash send.sh',
    'for f in ; do $f x; bash $f; done',
    '"" x; $; ${; $(; `; <; bash',
  ]) assert.deepEqual(look(c), [], `left alone: ${c}`);
});

test('it takes little time', () => {
  put('long.mjs', `${'const a = "x y z"; // aaaa bbbb\n'.repeat(33_000)}`);
  const t = performance.now();
  look('node long.mjs');
  assert.ok(performance.now() - t < 400, 'a script of a megabyte');
  const u = performance.now();
  look(`bash plain.sh ${'"a $( b ` c" '.repeat(5000)}`);
  look(`${'$A'.repeat(20_000)}; bash plain.sh`);
  look(`${'cd a; '.repeat(3000)} bash plain.sh`);
  assert.ok(performance.now() - u < 1500, 'a command of 60 kB');
});
