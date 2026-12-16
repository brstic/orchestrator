import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatgptAccountName, chatgptLine, deviceSignIn, planName } from '../src/lib/chatgpt.ts';

test('the page and the one-time code, read from what Codex prints', () => {
  const lines = ['Welcome to Codex [v0.155.1]', "OpenAI's command-line coding agent", '', 'Follow these steps to sign in with ChatGPT using device code authorization:', '1. Open this link in your browser and sign in to your account', '   https://auth.openai.com/codex/device', '', '2. Enter this one-time code (expires in 15 minutes)', '   4R9Q-EXYGP', '', 'Continue only if you started this login in Codex.'];
  assert.deepEqual(deviceSignIn(lines), { link: 'https://auth.openai.com/codex/device', code: '4R9Q-EXYGP' });
  // Before it has printed them; and a code-like text before the code line is not taken.
  assert.deepEqual(deviceSignIn(['Welcome to Codex [v0.155.1]']), { link: null, code: null });
  assert.equal(deviceSignIn(['ABCD-EFGH', 'Enter this one-time code']).code, null);
});

test('who is signed in, in one line', () => {
  const host = (codex: unknown, info = true) => ({ info: info ? { codex } : null }) as never;
  assert.deepEqual(chatgptLine(host({ installed: true, signedIn: true, via: 'chatgpt', email: 'a@b.test', plan: 'plus' })), { state: 'connected', text: 'Signed in as a@b.test · Plus' });
  assert.equal(chatgptLine(host({ installed: true, signedIn: true, via: 'api-key', email: null, plan: null })).text, 'Signed in with an OpenAI API key');
  assert.equal(chatgptLine(host({ installed: true, signedIn: false })).state, 'signed-out');
  assert.equal(chatgptLine(host({ installed: false, canInstall: true })).text, 'Codex is not installed — the office can install it');
  assert.equal(chatgptLine(host(undefined)).state, 'unknown');
  assert.deepEqual([planName('pro'), planName('team'), planName('plus'), planName(null)], ['Pro', 'Team', 'Plus', null]);
});

test('a ChatGPT account is called by who is signed in to it', () => {
  assert.equal(chatgptAccountName({ dir: '~/.codex-2', signedIn: true, via: 'chatgpt', email: 'b@x.test' }), 'b@x.test');
  assert.equal(chatgptAccountName({ dir: null, signedIn: true, via: 'api-key', email: null }), 'An OpenAI API key');
  assert.equal(chatgptAccountName({ dir: '~/.codex-3', signedIn: false, via: null, email: null }), 'Not signed in yet');
  assert.equal(chatgptAccountName({ dir: '~/.codex-3', signedIn: false, via: null, email: null, unknown: true }), '~/.codex-3');
});

test('why an employee cannot be put on ChatGPT, in words — or nothing when they can', async () => {
  const { chatgptRefusal } = await import('../src/lib/chatgpt.ts');
  const host = (runtimes: string[] | null) => ({ name: 'Box', info: runtimes ? { runtimes } : null }) as never;
  assert.equal(chatgptRefusal({ selfDriven: false }, host(['interactive_cli', 'codex_managed'])), null);
  assert.match(chatgptRefusal({ selfDriven: true }, host(['codex_managed']))!, /takes work by themselves/);
  assert.match(chatgptRefusal({ selfDriven: false }, host(['interactive_cli']))!, /Box has no ChatGPT.*AI Providers/);
  assert.match(chatgptRefusal({ selfDriven: false }, undefined)!, /machine first/);
});
