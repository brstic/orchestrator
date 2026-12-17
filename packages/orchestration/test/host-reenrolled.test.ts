import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, Host, HostInfo } from '@orchestrator/contracts';
import { Store } from '@orchestrator/database';
import { Engine, type AgentLink } from '../src/index.ts';

/**
 * A member's computer revoked and enrolled again (the live office, 2026-12-17: a member was made a visitor and back
 * an owner five seconds later; that revoked their computer, the app enrolled it again as a new machine, and their
 * twenty employees stayed on the revoked one — with no room, standing at the entrance). The same computer of the same
 * member coming back takes over what stayed on the revoked one: its employees, and the sessions still running there.
 */
const link: AgentLink = { rpc: () => Promise.reject(new Error('nothing runs here')), isOnline: () => true, respondHook: () => false, disconnect: () => undefined };
const info = (hostname: string): HostInfo => ({ hostname, platform: 'darwin', arch: 'arm64', agentVersion: '0.1.0', tmuxVersion: null, claudeVersion: null, cpus: 8, totalMemBytes: 1, user: 'b' });
const now = new Date().toISOString();

test("a member's computer enrolled again takes over the employees and running sessions left on its revoked self", () => {
  const eng = new Engine({ store: new Store(':memory:'), agents: link, publicUrl: 'http://127.0.0.1:1' }, { send: () => undefined });
  const old: Host = { id: 'h-old', name: "Mila's computer", status: 'revoked', info: info('milas-mac.local'), resources: null, enrolledAt: now, lastSeenAt: now, revokedAt: now, local: false, memberId: 'm-1', memberName: 'Mila' } as Host;
  const otherMachine: Host = { ...old, id: 'h-other', info: info('milas-studio.local') } as Host;
  const someoneElse: Host = { ...old, id: 'h-else', memberId: 'm-2', memberName: 'Nik' } as Host;
  for (const h of [old, otherMachine, someoneElse]) eng.core.put('host', h);
  const emp = (id: string, hostId: string) => eng.core.put('employee', { id, name: id, hostId, archived: false } as unknown as Employee);
  emp('e-1', 'h-old');
  emp('e-2', 'h-old');
  emp('e-3', 'h-other');
  emp('e-4', 'h-else');
  eng.core.put('session', { id: 's-1', employeeId: 'e-1', hostId: 'h-old', status: 'running' } as never);
  eng.core.put('session', { id: 's-2', employeeId: 'e-2', hostId: 'h-old', status: 'exited' } as never);

  const { token } = eng.hosts.createMemberEnrollment({ id: 'm-1', name: 'Mila' });
  const r = eng.hosts.authenticate({ enrollmentToken: token, info: info('milas-mac.local') }, false, true);
  assert.ok('host' in r, JSON.stringify(r));
  const fresh = r.host.id;
  const hostOf = (id: string) => eng.core.employees.require(id).hostId;
  assert.deepEqual([hostOf('e-1'), hostOf('e-2')], [fresh, fresh], 'the employees of the same computer come back with it');
  assert.equal(hostOf('e-3'), 'h-other', "another computer's are left where they are");
  assert.equal(hostOf('e-4'), 'h-else', "another member's are left where they are");
  assert.equal(eng.core.sessions.require('s-1').hostId, fresh, 'a session still running there reports from the new machine');
  // Its ended sessions too: the same computer still reports them when it connects, and each was refused as another
  // machine's (seen live: 21 refused at every reconnect).
  assert.equal(eng.core.sessions.require('s-2').hostId, fresh, 'an ended session goes with its computer');
  assert.doesNotThrow(() => eng.sessions.onReport(fresh, { sessionId: 's-2', alive: false } as never));
  assert.ok(eng.core.store.queryEvents({ types: ['host.taken_over'] as never }).some((e) => /2 employees/.test(e.summary)));
});
