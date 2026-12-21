import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentSession, Host } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * Two changes of an employee's model within two seconds (2026-12-21): the second restart stopped the session before it
 * had shown a sign of life, and that was taken for a conversation Claude Code could not continue. The employee came up
 * in a new one. A session stopped on purpose says nothing about its conversation.
 */
const SEEN = '2026-12-21T10:00:00.000Z';
function office() {
  const link: AgentLink = { rpc: async () => ({}) as any, isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  eng.core.put('host', { id: 'h', name: 'h', status: 'online', info: null, resources: null, enrolledAt: SEEN, lastSeenAt: null, revokedAt: null, local: true } as Host);
  const e = eng.employees.create({ name: 'Ava', roleKey: 'backend', hostId: 'h', workingDir: '/tmp/ava' });
  eng.core.put('session', { id: 's', employeeId: e.id, hostId: 'h', origin: 'managed', mode: 'interactive_cli', status: 'running', inTurn: false, activity: 'idle', startedAt: SEEN, lastEventAt: SEEN, claudeSessionId: 'c' } as unknown as AgentSession);
  // Just started as a continuation; nothing heard from it yet.
  (eng.sessions as any).resumeProbes.set('s', SEEN);
  return { eng, e, lastEventAt: () => eng.core.sessions.require('s').lastEventAt };
}

test('stopped on purpose right after it was started again: the conversation is kept', async () => {
  const o = office();
  await o.eng.sessions.stop(o.e.id, { actor: 'office', reason: 'started again for a change of settings' });
  assert.equal(o.lastEventAt(), SEEN);
});

test('ended by itself before a sign of life: the next start begins a new conversation, as before', () => {
  const o = office();
  o.eng.sessions.onGone('h', 's', 'the process ended');
  assert.equal(o.lastEventAt(), null);
});
