# A script that writes a line on a ticket

A cron job on the office's own machine can put one line of text on one ticket: "a site is down", "the backup failed".
The line stands in the ticket's conversation under the key's name, marked **script**, and the employees chosen with the
key are told of it. The office can also expect a line every few hours, and says so on the ticket when they stop.

To tell an *employee* something, with no ticket, a service uses `POST /system/notify` instead (`SYSTEM-NOTIFY.md`). That
token is broader: it writes to any employee and may ask whose session a process is.

## Making a key

On the office's machine, as the user the script runs as:

```sh
ORCH_SERVER_HOME=~/.orchestrator-office/server node scripts/office-admin.mjs \
  note-key "Site check" --ticket T-12 --tell "Ops,Ana" --every 3
```

It makes `<data dir>/note-keys/site-check.key` (0600, folder 0700) and prints where it is, never the key. The office
keeps only its hash, so a lost key is replaced, not found. This file is the named exception to "no keys in files"
(`DECISIONS.md`): one copy, on the office's machine only; the original goes into the vault. `note-keys` lists them.

**Stopping one:** *Revoke* under the ticket's conversation (owners, from anywhere), or `note-revoke "Site check"` on the
machine, which also removes the file. It works at once; what was written stays.

## Writing a line

```sh
printf 'Authorization: Bearer %s' "$(cat <the key file>)" |
  curl -sS --fail-with-body -H @- -H 'content-type: text/plain' --data-raw "$LINE" http://127.0.0.1:4600/api/notes
```

A job that runs in an employee's session does not read that file: the office's own files are closed to employees. It
takes the key from the vault, where the original is: `$("$ORCH_VAULT" get <name>)` in place of `$(cat …)`.

(The key goes through standard input, so it is on no command line.) JSON `{ "text": "…" }` is taken too. The answer is
`{"ok":true}` or an error, and nothing of the office.

- **`ok`** on its own is not shown. It only says that the script ran.
- **One line, 500 characters.** Line breaks become spaces, a longer text is cut, credentials in it are masked, also on a line of their own.
- **6 shown lines an hour** per key. More are refused (429) and the office says so once on the ticket. A refused line
  still counts as a sign that the script runs; `ok` is never refused for the limit.
- A ticket keeps the last 50 lines of one script, so that it does not push out what people wrote.
- 401: no such key, or revoked. 400: no text. 410: the ticket is gone. 404: not reached over the office's local port.

## A line expected

With `--every N` (1 to 168 hours) the office writes on the ticket once when nothing has come for N hours, and once when
it comes again, and tells the same employees. Choose N longer than the script's own interval: for an hourly job, 3. Time
in which the office itself was not running does not count. The office checks once a minute.

Each alarm is told on its own. One that could not be written on its ticket is tried again a minute later; one that is
written is not written again, and a colleague who could not be told does not keep it from the others (the office's log
says who). The exception is a fault of the office's own database (a full disk, say): while it cannot be written to, an
alarm can be lost and is not tried again.

## Going back to a version without this

Tried once on a test office's data (2026-12-22): the version before starts, and shows the lines on the ticket under the
script's name. Its address answers 404, so scripts fail and no alarm is raised. Two things are weaker there for lines
already written: links in them can be clicked, and an employee who reads the ticket is not told that they are data. The
keys stay in the office's data and work again when this version is back; revoke first where they must not.

## What a key cannot do

- Read anything, or write on another ticket: the ticket is the key's, and one named in the request is not looked at.
- Tag anybody: an `@name` in the text is only text. Who is told was chosen when the key was made.
- Give an instruction: whoever is told, or reads the ticket later, reads that it is a script's line and data. The window
  shows it as plain text, without links or pictures.
- Be used from the internet: the address answers only where the office's local port is reached and does not exist through
  the door. That is this machine **and every server linked over SSH** (the link's tunnel leads to that port, for the
  agent there). A process on a linked server that has a key can use it, which is one more reason for the one copy of the
  key to stay on the office's machine. Keys are made only there too, with an owner's token.

What it does not protect from: another program of the same user on this machine can read the file, as it can the
office's other files. The most it can do with it is six lines an hour on that ticket, and "ok" in the script's name.

## Where it is

`apps/server/src/script-notes.ts` (`ScriptNotes`), the routes in `server.ts`, `TaskTalk.byScript` / `byOffice`
(`task-talk.ts`), `ScriptKeys` in `task-view.tsx`, the commands in `scripts/office-admin.mjs`. Tests:
`apps/server/test/script-notes.test.ts`, `tests/e2e/90-script-notes.test.ts`.
