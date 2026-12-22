/** Whom `scripts/renew-sessions.mjs` must not cut off: what runs below a session's pane, read from `ps`. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error a plain script, without types
import { busyWith } from '../../../scripts/renew-sessions-busy.mjs';

const CLAUDE = `
  100     1 claude --settings /home/office/agent/sessions/1.json --append-system-prompt When you deploy, first make a backup.
  101   100 /home/office/.local/bin/men mcp --men-managed
  102   100 /usr/bin/node /home/office/browser/node_modules/@playwright/mcp/cli.js --headless
  103   100 /usr/bin/node /srv/tools/deploy-mcp/server.js`;
const below = (...lines: string[]) => busyWith([CLAUDE, ...lines].join('\n'), 100);
const shell = (command: string) => `  200   100 /bin/bash -c source /home/office/snapshot.sh 2>/dev/null || true && \\builtin eval '${command}'`;

test('Claude Code and its tool servers are not work, whatever their arguments say', () => {
  assert.equal(below(), null);
  assert.equal(below(shell('npm test'), '  201   200 node --test'), null);
});

test('a folder with "mcp" in its name hides nothing', () => {
  assert.equal(below(shell('rsync -a build/ host:/srv/shop/')), 'rsync');
  assert.equal(below(shell('rsync -a build/ host:/srv/shop-mcp/')), 'rsync');
  assert.equal(below('  200   100 /bin/bash -c cd shop-mcp; ./go', '  201   200 rsync -a build/ host:/srv/shop-mcp/'), 'rsync');
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 mysqldump --mcp-config x'), 'mysqldump');
});

test('a word far along in a long command is seen', () => {
  assert.match(below(shell(`echo ${'x'.repeat(2000)} && ./deploy.sh`)) ?? '', /^deploy/);
});

test('work on another machine is work, whatever it is; a tunnel, or a shared connection, is not', () => {
  assert.equal(below(shell('cd app && git pull --ff-only origin master')), 'git pull');
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 ssh -o BatchMode=yes -p 22 box cd /srv/app && ./go'), 'ssh');
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 /usr/bin/scp a box:b'), 'scp');
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 ssh box head -N 5 log'), 'ssh');
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 ssh -i key -fN -L 8080:localhost:80 box'), null);
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 ssh -NL 8080:localhost:80 box'), null);
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 ssh -oNumberOfPasswordPrompts=0 -iN box ./go'), 'ssh');
  assert.equal(below('  200   100 /bin/bash -c ./go', '  201   200 ssh: /home/office/.ssh/box.sock [mux]'), null);
});

test('what the session itself says it waits for counts too', () => {
  assert.equal(busyWith(CLAUDE, 100, ["wait for tonight's backup"]), 'backup');
});
