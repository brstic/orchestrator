#!/usr/bin/env node
// A stand-in for the Codex CLI's version and device-code sign-in (tests/e2e/66-connect-chatgpt.test.ts):
// `--version`; `app-server` (tests/fixtures/fake-codex.mjs); `login --device-auth` prints the page and a one-time code like Codex 0.155 does, waits a moment
// (the person signing in on the page), then writes a file-backed login to $CODEX_HOME/auth.json and ends.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
// An employee's turn: the App Server stand-in of the Codex runtime test.
if (args[0] === 'app-server') {
  await import('./fake-codex.mjs');
} else if (args[0] === '--version') {
  console.log('codex-cli 9.9.9');
  process.exit(0);
} else if (args[0] === 'login' && args.includes('--device-auth')) {
  if (!args.includes('cli_auth_credentials_store="file"')) {
    console.error('expected a file-backed login');
    process.exit(2);
  }
  console.log('\nWelcome to Codex [v9.9.9]\nOpenAI\'s command-line coding agent\n');
  console.log('Follow these steps to sign in with ChatGPT using device code authorization:\n');
  console.log('1. Open this link in your browser and sign in to your account');
  console.log('   https://auth.openai.com/codex/device\n');
  console.log('2. Enter this one-time code (expires in 15 minutes)');
  console.log('   TEST-CODE1\n');
  setTimeout(() => {
    const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    fs.mkdirSync(home, { recursive: true });
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const idToken = `${b64({ alg: 'none' })}.${b64({ 'https://api.openai.com/profile': { email: `${path.basename(home).replace(/^\./, '')}@example.test` }, 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } })}.sig`;
    fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: idToken, access_token: 'secret-access', refresh_token: 'secret-refresh', account_id: 'acct' } }), { mode: 0o600 });
    console.log('Successfully logged in');
    process.exit(0);
  }, Number(process.env.FAKE_CODEX_LOGIN_MS || 2500));
} else {
  console.error(`fake codex: ${args.join(' ')}`);
  process.exit(1);
}
