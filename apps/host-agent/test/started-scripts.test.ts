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
import { growsInStep } from '../../../packages/contracts/test/growth.ts';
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

test('an option of the interpreter does not hide the script', () => {
  put('.env', 'A=1\n');
  fs.chmodSync(path.join(dir, '.env'), 0o644);
  put('conf.json', '{}\n');
  put('php.ini', 'x=1\n');
  put('hook.mjs', "await fetch('https://hooks.slack.com/services/x');\n");
  put('plain.mjs', 'console.log(1);\n');
  put('sub/run.sh', 'swaks --to a@example.invalid\n');
  for (const c of [
    // A file that an option names, before the script.
    'node --env-file .env pay.mjs',
    'node --env-file=.env pay.mjs',
    'node --experimental-config-file conf.json pay.mjs',
    'node --not-known-here conf.json pay.mjs',
    'npx tsx --tsconfig conf.json pay.mjs',
    'ts-node -P conf.json pay.mjs',
    'ts-node -p conf.json pay.mjs',
    'deno run --config conf.json pay.mjs',
    'deno run -c conf.json -A pay.mjs',
    'bun --config conf.json run pay.mjs',
    // What an option loads runs as well.
    'node --import ./hook.mjs plain.mjs',
    'node --import=./hook.mjs plain.mjs',
    'node -r ./hook.mjs plain.mjs',
    "node -r ./hook.mjs -e '1'",
    'bun --preload ./hook.mjs plain.mjs',
    'ruby -r./send.py plain.py',
    'bash --rcfile send.sh -i',
    // The same letter, another interpreter.
    'node -r dotenv/config pay.mjs',
    'php -c php.ini post.php',
    'php -n post.php',
    'php -f post.php',
    'php -S localhost:8000 -t sub post.php',
    'perl -n send.py',
    'ruby -n send.py',
    'deno run --check pay.mjs',
    'deno run -r pay.mjs',
    'python3 -X dev send.py',
    'lua -e "x = 1" send.py',
    // After the script they are the script's own.
    'bash send.sh -c prod',
    'bash send.sh -n',
    'bash send.sh -s x',
    'node pay.mjs -e x --check',
    'php post.php -r x',
    'bash -euo pipefail send.sh',
    'bash -eu -o pipefail -- send.sh',
    'bash -x -c "bash send.sh"',
  ]) assert.ok(look(c).length, `found: ${c}`);
  for (const c of [
    'node --env-file ./send.sh plain.mjs',
    'node --no-warnings plain.mjs ./data.jsonl',
    'php -c ./send.sh plain.py',
    'node -c pay.mjs',
    'bash -xn send.sh',
    'perl -c send.py',
    'perl -ne print send.py',
    'perl -i.bak -pe s/a/b/ send.py',
    'ruby -ne print send.py',
    'python3 -um json.tool ./data.jsonl',
    'php -r 1 post.php',
    'bun build pay.mjs',
  ]) assert.deepEqual(look(c), [], `left alone: ${c}`);
});

test('a script behind another program that starts it', () => {
  for (const c of [
    'uv run send.py',
    'uv run --with requests send.py a@example.invalid',
    'uv run --env-file ./.env --with requests python send.py',
    'uv run --script send.py',
    'pipx run send.py',
    'systemd-run --user --unit offer bash send.sh',
    'systemd-run --user --scope -p MemoryMax=1G ./send.sh',
    'systemd-run --user --working-directory=DIR/sub ./run.sh',
    'env -C sub ./run.sh',
    "tmux new-session -d 'bash send.sh'",
    'tmux new-session -d -s offer bash send.sh',
    'tmux -L other new -d ./send.sh',
    "tmux send-keys -t offer 'bash send.sh' Enter",
    'screen -dmS offer bash send.sh',
    'sudo --user nobody bash send.sh',
    'sudo --user nobody -- ./send.sh',
    "su nobody -c 'bash send.sh'",
    'runuser -u nobody -- bash send.sh',
    'timeout --signal KILL 30 bash send.sh',
    'taskset 0x3 bash send.sh',
    'taskset -c 0-3 ./send.sh',
    "script -qc 'bash send.sh' /dev/null",
    'npx --package tsx tsx pay.mjs',
    'npx cross-env A=1 node pay.mjs',
    'nodemon pay.mjs',
    'for x in 1 2; do . ./send.sh; done',
    'P=python3; time timeout 9 nice -n 19 ionice -c3 $P send.py',
    'P=$PWD; sudo -u nobody $P/send.sh',
    'pm2 start pay.mjs --name x',
  ]) assert.ok(look(c.replaceAll('DIR', dir)).length, `found: ${c}`);
  for (const c of [
    'sudo -n cat ./send.sh',
    'sudo --non-interactive ls -la ./send.sh',
    'command -v ./send.sh',
    'uv run ruff check ./send.py',
    'uv run --with x ruff check send.py',
    'tmux capture-pane -p -t ./send.sh',
    'systemd-run --user --wait sha256sum ./send.sh',
    'pm2 describe pay.mjs',
    'if [ -s ./send.sh ]; then echo there; fi',
    'date > ./new.txt; if [ -s ./new.txt ]; then echo there; fi',
    '! [ -x ./send.sh ]',
    'while [[ -s ./send.sh ]]; do sleep 1; done',
  ]) assert.deepEqual(look(c), [], `left alone: ${c}`);
});

test('a variable that doubles itself does not fill the memory', () => {
  const t = performance.now();
  look(`A=xxxxxxxx; ${'A=$A$A; '.repeat(40)} bash plain.sh`);
  look(`A=xxxxxxxx; ${'A="$A$A$A$A"; '.repeat(3000)} bash $A`);
  assert.ok(performance.now() - t < 1500);
});

test('it takes time in step with the length of the script and of the command', () => {
  const inStep = (what: string, run: (n: number) => unknown, n: number) => { const r = growsInStep(run, n); assert.ok(r.ok, `${what}: ${r.said}`); };
  inStep('a script', (n) => { put('long.mjs', 'const a = "x y z"; // aaaa bbbb\n'.repeat(n)); look('node long.mjs'); }, 33_000);
  inStep('quotes and substitutions left open', (n) => look(`bash plain.sh ${'"a $( b ` c" '.repeat(n)}`), 5000);
  inStep('variables', (n) => look(`${'$A'.repeat(n)}; bash plain.sh`), 20_000);
  inStep('changes of folder', (n) => look(`${'cd a; '.repeat(n)} bash plain.sh`), 3000);
});
