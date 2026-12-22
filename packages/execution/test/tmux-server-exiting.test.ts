/**
 * tmux ends its server with the last session. A command that reaches it in that moment is answered "server exited
 * unexpectedly": the office must ask again, not refuse to start somebody.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Tmux } from '../src/tmux.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-tmux-exit-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A tmux that answers each call with the next of these messages, and the last one from then on. */
function saying(name: string, messages: string[]): { tmux: Tmux; asked: () => number } {
  const count = path.join(dir, `${name}.count`);
  const bin = path.join(dir, name);
  const cases = messages.map((m, i) => `${i === messages.length - 1 ? '*' : i + 1}) echo '${m}' >&2 ;;`).join('\n');
  fs.writeFileSync(bin, `#!/bin/sh\necho x >> '${count}'\nn=$(wc -l < '${count}' | tr -d ' ')\ncase $n in\n${cases}\nesac\nexit 1\n`, { mode: 0o755 });
  return { tmux: new Tmux({ bin }), asked: () => fs.readFileSync(count, 'utf8').split('\n').filter(Boolean).length };
}

test('a server that is just ending is asked again: no server is no panes', async () => {
  for (const message of ['server exited unexpectedly', 'server exited', 'lost server']) {
    const { tmux, asked } = saying(message.replace(/ /g, '-'), [message, 'no server running on /tmp/x']);
    assert.deepEqual(await tmux.listPanes(), [], message);
    assert.equal(asked(), 2, message);
  }
});

test('one that goes on saying so is reported, not taken for an empty machine', async () => {
  const { tmux, asked } = saying('goes-on', ['server exited unexpectedly']);
  await assert.rejects(tmux.listPanes(), /server exited unexpectedly/);
  assert.equal(asked(), 5);
});

test('any other failure is reported at once', async () => {
  const { tmux, asked } = saying('other', ['unknown option']);
  await assert.rejects(tmux.listPanes(), /unknown option/);
  assert.equal(asked(), 1);
});
