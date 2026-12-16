import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexAuth, installArgv, ownCodexBin, resolveCodexBin, signInArgv } from '../src/codex-account.ts';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'codex-acct-'));

test('who is signed in to Codex: the email and plan from the ID token, nothing else', () => {
  const home = tmp();
  const idToken = `${b64({ alg: 'none' })}.${b64({ 'https://api.openai.com/profile': { email: 'a@example.test' }, 'https://api.openai.com/auth': { chatgpt_plan_type: 'pro' } })}.x`;
  fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { id_token: idToken, access_token: 'A', refresh_token: 'R' } }));
  const got = codexAuth(home);
  assert.deepEqual(got, { signedIn: true, via: 'chatgpt', email: 'a@example.test', plan: 'pro' });
  assert.equal(JSON.stringify(got).includes('"R"'), false);
});

test('an API key login, no login, and a damaged file', () => {
  const home = tmp();
  assert.deepEqual(codexAuth(home), { signedIn: false, via: null, email: null, plan: null });
  fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'sk-x' }));
  assert.deepEqual(codexAuth(home), { signedIn: true, via: 'api-key', email: null, plan: null });
  fs.writeFileSync(path.join(home, 'auth.json'), '{ not json');
  assert.equal(codexAuth(home).signedIn, false);
  fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens: { refresh_token: 'R', id_token: 'garbage' } }));
  assert.deepEqual(codexAuth(home), { signedIn: true, via: 'chatgpt', email: null, plan: null });
});

test('which Codex: a configured path that is there wins; else the one the office installed; else codex on the PATH', () => {
  const agentHome = tmp();
  const configured = path.join(agentHome, 'elsewhere', 'codex');
  assert.equal(resolveCodexBin(configured, agentHome), configured);
  assert.equal(resolveCodexBin('codex', agentHome), 'codex');
  assert.equal(resolveCodexBin(undefined, agentHome), 'codex');
  fs.mkdirSync(path.dirname(ownCodexBin(agentHome)), { recursive: true });
  fs.writeFileSync(ownCodexBin(agentHome), '');
  assert.equal(resolveCodexBin('codex', agentHome), ownCodexBin(agentHome));
  // A configured Codex that is gone: the office's own is used.
  assert.equal(resolveCodexBin(configured, agentHome), ownCodexBin(agentHome));
  fs.mkdirSync(path.dirname(configured), { recursive: true });
  fs.writeFileSync(configured, '');
  assert.equal(resolveCodexBin(configured, agentHome), configured);
});

test('the install stays in the agent\'s own folder; the sign-in is the device-code one, kept in a file', () => {
  const argv = installArgv('/home/u/.orchestrator');
  assert.deepEqual(argv.slice(1, 4), ['install', '--prefix', path.join('/home/u/.orchestrator', 'codex')]);
  assert.equal(argv.includes('-g') || argv.includes('--global'), false);
  assert.deepEqual(signInArgv('codex'), ['codex', 'login', '--device-auth', '-c', 'cli_auth_credentials_store="file"']);
});
