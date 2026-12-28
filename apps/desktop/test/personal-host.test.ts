/** What a member reads in My room when another agent already runs for this office on their computer (exit code 3). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);

test('another agent on this computer: its own sentence, without a code', { skip: process.platform === 'win32' ? 'runs in WSL there' : false }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-personal-'));
  process.env.ORCH_OFFICES_HOME = path.join(dir, 'offices');
  const { startPersonalHost, homeFor } = require('../electron/personal-host.cjs');
  const home = homeFor('AA:BB');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ hostId: 'h1', credential: 'c' }));
  const agentEntry = path.join(dir, 'agent.mjs');
  fs.writeFileSync(agentEntry, "console.error('error: Another host agent (process 7) is already running for /x. This one stops, and leaves it alone.');\nprocess.exit(3);\n");
  let host: { stop: () => void } | null = null;
  try {
    const reason = await new Promise<string>((resolve) => {
      host = startPersonalHost({ address: 'https://127.0.0.1:9', token: 't', fingerprint: 'AA:BB', node: process.execPath, agentEntry, PATH: process.env.PATH, onState: (s: { state: string; reason: string }) => s.state === 'unavailable' && resolve(s.reason) });
    });
    assert.equal(reason, 'Another host agent (process 7) is already running for /x. This one stops, and leaves it alone.');
  } finally {
    host!.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
