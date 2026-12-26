/** The key an owner's one-time yes is kept under (docs/HELD-REQUESTS.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantKey } from '../src/agent.ts';

test('a one-time yes is for exactly that call: only what describes a command is left out', () => {
  assert.equal(grantKey('Bash', { command: 'git push', description: 'one' }), grantKey('Bash', { command: 'git push ', description: 'two' }));
  const invite = (description: string, email = 'a@example.com') => grantKey('mcp__cal__invite_people', { event: { attendees: [{ email }] }, description });
  assert.equal(invite('one'), invite('one'));
  assert.notEqual(invite('one'), invite('two'), 'people receive it');
  assert.notEqual(invite('one'), invite('one', 'b@example.com'), 'what lies deeper counts too');
  assert.equal(grantKey('Edit', { a: 1, b: 2 }), grantKey('Edit', { b: 2, a: 1 }));
});
