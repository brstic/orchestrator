#!/usr/bin/env node
/**
 * Running an office from a terminal on the machine it lives on:  pnpm office <command>
 *
 *   status                               is it open, at which addresses, who is a member
 *   open [--port 4610] [--address <url>] open the door to members (TLS) and remember it
 *   close                                close it
 *   invite <name> [--role owner|colleague|visitor]   make an invitation link (printed once)
 *   reinvite <name>                      a new link for a member's other computer; nothing they are in with stops working
 *   signout <name>                       sign a member out everywhere (lost computer); they stay a member
 *   password <name> [--remove]           let a member sign in with a name and password (the password is read from standard input)
 *   role <name> <role>                   change what a member may do
 *   revoke <name>                        take a member's access away
 *   service [--door 4610] [--address <url>]   print a systemd unit that keeps the office running (Linux)
 *   system-token <service>               a lasting token for a service on this machine that tells employees things
 *                                        (POST /system/notify, docs/SYSTEM-NOTIFY.md); prints where it is kept
 *   note-key <name> --ticket <T-12> [--tell "A,B"] [--every <hours>]   a key for a script on this machine that writes one
 *                                        line on that ticket (POST /api/notes, docs/SCRIPT-NOTES.md); prints where it is kept
 *   note-keys                            the scripts that may write on tickets
 *   note-revoke <name>                   stop one: its key works no more
 *
 * It speaks to the office on this machine with the office's own owner token, which never leaves
 * this machine. That is how the first owner gets in: `pnpm office invite Ana --role owner`.
 *
 *   --port-local <n>   the office's local port (default 4600, or ORCH_PORT)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const command = args[0];
const positional = [];
const opts = {};
for (let i = 1; i < args.length; i++) {
  if (args[i].startsWith('--')) opts[args[i].slice(2)] = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
  else positional.push(args[i]);
}
const die = (msg) => {
  console.error(msg);
  process.exit(1);
};
const ROLES = ['owner', 'colleague', 'visitor'];
const WHAT = { owner: 'runs the office: everything', colleague: 'works on everything shared, and on their own computer', visitor: 'looks; changes nothing' };

const serverHome = process.env.ORCH_SERVER_HOME ?? path.join(os.homedir(), '.orchestrator', 'server');
const base = `http://127.0.0.1:${opts['port-local'] ?? process.env.ORCH_PORT ?? 4600}`;

/** Where a script's key is kept: in the office's own folder, never in a project or the home folder itself. */
const noteFile = (name) => path.join(serverHome, 'note-keys', `${name.toLowerCase().replace(/[^\p{L}\p{N}._-]+/gu, '-')}.key`);

const api = (method, route, body) => call(method, route, body).catch((e) => die(e.message));

/** As `api`, for a caller that has something to put right before it stops: it throws. */
async function call(method, route, body) {
  let token;
  try {
    token = fs.readFileSync(path.join(serverHome, 'owner-token'), 'utf8').trim();
  } catch {
    throw new Error(`No office has been started on this machine yet (no ${path.join(serverHome, 'owner-token')}). Start one with: pnpm serve`);
  }
  let res;
  try {
    res = await fetch(`${base}/api${route}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error(`The office is not running on this machine (${base}). Start it with: pnpm serve`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `the office answered ${res.status}`);
  return json;
}

const member = async (name) => {
  if (!name) die('Which member? Give their name.');
  const { guests } = await api('GET', '/sharing');
  const found = guests.filter((g) => !g.revokedAt && g.name.toLowerCase() === String(name).toLowerCase());
  if (found.length !== 1) die(`There is no member called "${name}". Members: ${guests.filter((g) => !g.revokedAt).map((g) => g.name).join(', ') || 'none'}`);
  return found[0];
};

function printInvite(made) {
  console.log(`\n${made.guest.name} is invited as ${made.guest.role} (${WHAT[made.guest.role]}).`);
  if (made.link) {
    console.log('Send them this link. In the Orchestrator app they choose "Connect to an office" and paste it.');
    console.log(`It works once, until ${String(made.expiresAt).slice(0, 10)}. It is shown only now.\n`);
  } else {
    console.log('Send them this. In the Orchestrator app they choose "Connect to an office" and paste it.');
    console.log('Whoever has it can come in as them, so send it privately. It is shown only now.');
    console.log('(With the office\'s address set — pnpm office open --address https://… — an invitation is a short link instead.)\n');
  }
  console.log(made.invite);
  console.log('');
}

switch (command) {
  case 'status': {
    const s = await api('GET', '/sharing');
    console.log(s.door.open ? `Open to members on port ${s.door.port}` : `Closed to the network${s.door.error ? ` (${s.door.error})` : ''}`);
    if (s.door.open) console.log(`Addresses: ${[s.wanted.address, ...s.door.addresses].filter(Boolean).join('   ') || 'none found'}\nCertificate: ${s.door.fingerprint}`);
    const active = s.guests.filter((g) => !g.revokedAt);
    console.log(active.length ? `\nMembers:` : '\nNo members yet. Invite the first owner:  pnpm office invite <name> --role owner');
    for (const g of active) console.log(`  ${g.name.padEnd(20)} ${g.role.padEnd(10)} ${g.lastSeenAt ? `last here ${g.lastSeenAt}` : 'has not come in yet'}`);
    break;
  }
  case 'open': {
    const s = await api('POST', '/sharing', { open: true, ...(opts.port ? { port: Number(opts.port) } : {}), ...(opts.address ? { address: String(opts.address) } : {}) });
    if (!s.door.open) die(`The door could not be opened: ${s.door.error}`);
    console.log(`Open on port ${s.door.port}: ${[s.wanted.address, ...s.door.addresses].filter(Boolean).join('   ')}`);
    break;
  }
  case 'close':
    await api('POST', '/sharing', { open: false });
    console.log('Closed to the network. Members cannot come in until it is opened again; nobody was removed.');
    break;
  case 'invite': {
    const role = opts.role === true || opts.role === undefined ? 'colleague' : String(opts.role);
    if (!ROLES.includes(role)) die(`A role is one of: ${ROLES.join(', ')}`);
    if (!positional[0]) die('Who? pnpm office invite <name> --role owner|colleague|visitor');
    printInvite(await api('POST', '/guests', { name: positional.join(' '), role }));
    break;
  }
  case 'reinvite':
    printInvite(await api('POST', `/guests/${(await member(positional.join(' '))).id}/reissue`, {}));
    break;
  case 'signout': {
    const g = await member(positional.join(' '));
    await api('POST', `/guests/${g.id}/sign-out`, {});
    console.log(`${g.name} is signed out on every computer and browser (a password too). They stay a member: \`reinvite\` brings them back.`);
    break;
  }
  case 'role': {
    const role = positional.pop();
    if (!ROLES.includes(role)) die(`pnpm office role <name> <${ROLES.join('|')}>`);
    const g = await api('PATCH', `/guests/${(await member(positional.join(' '))).id}`, { role });
    console.log(`${g.name} is now ${g.role}: ${WHAT[g.role]}. They are reconnected with the new role.`);
    break;
  }
  case 'password': {
    // The password comes on standard input, so that it is neither in the shell's history nor in the process list:
    //   printf '%s' 'the password' | pnpm office password <name>        (--remove takes it away)
    const g = await member(positional.join(' '));
    if (opts.remove) {
      await api('DELETE', `/guests/${g.id}/password`);
      console.log(`${g.name} can no longer sign in with a password.`);
      break;
    }
    if (process.stdin.isTTY) die(`Give the password on standard input:  printf '%s' '…' | pnpm office password ${JSON.stringify(g.name)}`);
    let pw = '';
    for await (const chunk of process.stdin) pw += chunk;
    pw = pw.replace(/\r?\n$/, '');
    await api('POST', `/guests/${g.id}/password`, { password: pw });
    console.log(`${g.name} (${g.role}) can now sign in at the office's address with the name "${g.name}" and that password.`);
    break;
  }
  case 'revoke': {
    const g = await api('DELETE', `/guests/${(await member(positional.join(' '))).id}`);
    console.log(`${g.name} can no longer come in. Their invitation and their own computer's place in the office are gone.`);
    break;
  }
  case 'service': {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const door = opts.door === true || opts.door === undefined ? '4610' : String(opts.door);
    const unit = `[Unit]
Description=Orchestrator office
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=%h
Environment=PATH=${path.dirname(process.execPath)}:%h/.local/bin:/usr/local/bin:/usr/bin:/bin
${['ORCH_SERVER_HOME', 'ORCH_AGENT_HOME', 'ORCH_PORT'].filter((k) => process.env[k]).map((k) => `Environment=${k}=${process.env[k]}\n`).join('')}ExecStart=${process.execPath} ${path.join(root, 'scripts', 'start-local.mjs')} --door ${door}${opts.address ? ` --address ${opts.address}` : ''}
Restart=always
RestartSec=5
# Employees' tmux sessions outlive a restart of the office.
KillMode=process

[Install]
WantedBy=default.target
`;
    console.log(unit);
    console.error(`# Save as ~/.config/systemd/user/orchestrator.service, then:
#   systemctl --user daemon-reload && systemctl --user enable --now orchestrator
#   loginctl enable-linger $USER      # keep it running when you log out
#   journalctl --user -u orchestrator -f`);
    break;
  }
  case 'system-token': {
    // (As `SystemInbox.makeToken` in apps/server/src/system-inbox.ts: a file the office reads at each call.)
    const name = positional[0] ?? '';
    if (!/^[a-z0-9][a-z0-9._-]{0,39}$/i.test(name)) die('Which service? pnpm office system-token <name> (letters, digits, . _ -)');
    const dir = path.join(serverHome, 'system-tokens');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${name}.token`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, `orch_system_${crypto.randomBytes(24).toString('base64url')}\n`, { mode: 0o600 });
    console.log(`The token for ${name} is in ${file} (only this user and root can read it).`);
    console.log(`Give it to the service; take the file away to revoke it. Example:`);
    console.log(`  curl -s -X POST http://127.0.0.1:${opts['port-local'] ?? process.env.ORCH_PORT ?? 4600}/system/notify -H "Authorization: Bearer $(cat ${file})" -H 'content-type: application/json' -d '{"to":"<employee>","text":"…","dedupe_key":"…"}'`);
    break;
  }
  case 'note-key': {
    const name = positional.join(' ');
    if (!name || typeof opts.ticket !== 'string') die('Which script, and which ticket? pnpm office note-key "<name>" --ticket T-12 [--tell "A,B"] [--every 3]');
    if (opts.tell === true || opts.every === true) die('--tell needs names, --every a number of hours.');
    const file = noteFile(name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // The file first, open to this user only and never over another one: a key nobody could keep is not made.
    let fd;
    try {
      fd = fs.openSync(file, 'wx', 0o600);
    } catch (e) {
      die(e.code === 'EEXIST' ? `${file} is there already. Revoke that key first: pnpm office note-revoke "${name}"` : e.message);
    }
    let made;
    try {
      made = await call('POST', '/notes/keys', { name, task: opts.ticket, tell: opts.tell ? opts.tell.split(',').map((s) => s.trim()).filter(Boolean) : [], everyHours: opts.every ? Number(opts.every) : null });
      fs.writeSync(fd, `${made.key}\n`);
      fs.closeSync(fd);
    } catch (e) {
      fs.rmSync(file, { force: true });
      die(e.message);
    }
    console.log(`"${name}" may write on ${made.note.taskKey}${made.note.tell.length ? `; told: ${made.note.tell.join(', ')}` : ''}${made.note.everyHours ? `; a line is expected every ${made.note.everyHours} h` : ''}.`);
    console.log(`Its key is in ${file} (only this user and root can read it). Example, with the key on no command line:`);
    console.log(`  printf 'Authorization: Bearer %s' "$(cat '${file}')" | curl -sS --fail-with-body -H @- -H 'content-type: text/plain' --data-raw 'ok' ${base}/api/notes`);
    break;
  }
  case 'note-keys': {
    const keys = (await api('GET', '/notes/keys')).filter((k) => !k.revokedAt);
    for (const k of keys) console.log(`${k.name} → ${k.taskKey ?? 'a ticket that is gone'}${k.tell.length ? `, tells ${k.tell.join(', ')}` : ''}${k.everyHours ? `, expected every ${k.everyHours} h${k.silent ? ' (LATE)' : ''}` : ''}, last heard from ${k.lastAt ?? 'never'}`);
    if (!keys.length) console.log('No script may write on a ticket.');
    break;
  }
  case 'note-revoke': {
    const name = positional.join(' ');
    if (!name) die('Which script? pnpm office note-revoke "<name>"');
    // By the file's spelling as well ("disk-watch" for "Disk watch"): the file must never go while its key still works.
    const keys = (await api('GET', '/notes/keys')).filter((x) => !x.revokedAt && noteFile(x.name) === noteFile(name));
    for (const k of keys) await api('DELETE', `/notes/keys/${encodeURIComponent(k.id)}`);
    // (Revoked in the office's window earlier: only the file is left to take away.)
    const file = noteFile(name);
    const left = fs.existsSync(file);
    if (left) fs.rmSync(file);
    if (!keys.length && !left) die(`There is no key called "${name}". See: pnpm office note-keys`);
    if (!keys.length) console.log(`No key called "${name}" is in use; the file it left is removed.`);
    for (const k of keys) console.log(`The key of "${k.name}" is revoked${left ? ', and its file is removed' : ''}.`);
    break;
  }
  default:
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 21).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
    process.exit(command ? 1 : 0);
}
