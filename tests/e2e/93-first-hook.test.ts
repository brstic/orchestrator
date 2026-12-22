/**
 * A session that reports in while the machine's agent is still finishing its start is heard: until 2026-12-22 the agent
 * did not know the session yet, turned its first hook away, and the office showed it as starting although it stood ready.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, waitFor, sleep, type Harness } from './harness.ts';

let h: Harness;
before(async () => {
  h = await createHarness({});
});
after(async () => {
  await h.cleanup();
});

test('the first hook comes before the start is finished', async () => {
  const projectId = (await h.project('Ledger', h.makeRepo('ledger'))).id;
  // The process runs, and the agent takes a second more (a slow disk, a busy machine).
  const tmux = (h.agent as any).tmux;
  const real = tmux.newSession.bind(tmux);
  tmux.newSession = async (o: unknown) => {
    const pane = await real(o);
    await sleep(1000);
    return pane;
  };
  const ines = await h.employee('Ines', 'backend', { projectId });
  await h.api('POST', `/employees/${ines.id}/start`, {});
  await waitFor(async () => (await h.session(ines.id))!.inTurn === false, { label: 'ready', timeout: 8000 });
  assert.equal((await h.session(ines.id))!.status, 'running');
});
