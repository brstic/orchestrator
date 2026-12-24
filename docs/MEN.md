# MEN for employees

MEN is a persistent memory for Claude Code, installed separately on a machine: hooks that record what a session does
(edits, commands, tests, decisions, checkpoints) into a local store and hand back what matters at the next start or
prompt, and tools (`men_resume`, `men_remember`, `men_entity`, `men_timeline`, `men_checkpoint`…) to ask it. The office
gives it to the sessions of its own employees on a machine that has it — the owner's word of 2026-12-17: "the Builder
and my own employees", so that the work goes on in the office with the same memory the owner had at their own computer.

It is not the office's long memory (`MEMORY.md`, MemPalace) and does not replace it: that one is the office's, shared by
every employee through the office's own tools; MEN is a machine's, and only some sessions get it (below).

## Who gets it

`SessionRegistry.menFor` (`packages/orchestration/src/registry.ts`), at every start of a session:

- an **interactive Claude Code** session (not an SDK-managed worker, not a Codex-managed one);
- on a machine whose agent reports MEN (`HostInfo.men`: the program is there and answers `--version`);
- of the office's **own** employee: **never on a member's computer** (a member's own employees are theirs, and so is
  that machine), **never a rented employee** and **never a website's** — a client or a visitor must not reach what the
  owner's memory holds;
- unless the owner switched it off: **Settings → Employees → "Employees have MEN, the memory"** (`employeesMen`, on by
  default).

The answer is written on the session (`AgentSession.men`). When an employee is rented out — to a client or put on a
website — while their session runs with MEN, the session is started again with the same conversation, without MEN
(`Rent.changed` → `restartForChange`): now if it is between turns, otherwise when the turn ends, before the client's
first message is handed over. What MEN told that conversation before stays in its history; what is new is not.

## How a session gets it

The machine's agent (`apps/host-agent/src/agent.ts`, `menHere`) and the launch plan (`packages/execution/src/claude.ts`,
`planClaudeLaunch`, `MEN_HOOKS`, `MEN_INSTRUCTIONS`, `findMen`):

- **The program**: `ORCH_MEN`, else `~/.local/bin/men`, else `/usr/local/bin/men` — the first that answers `--version`. `ORCH_MEN=off`: no MEN; the e2e harness and the UI suite set it, so a test office on a machine with MEN does not run it for its scripted sessions (on the server that made their sessions miss their start-up time).
- **One store per machine**, in the agent's own home: `<agent home>/men` (`MEN_HOME`). It is inside the office's own
  files there, so every session — with MEN or without — is fenced off from it (`officeFiles`: a file tool is refused,
  a command that names it is held); a session with MEN reaches it only through MEN's hooks and tools, which run outside
  Claude Code's permissions. A store not made yet is made at the first start that needs it (`men init` of the store's
  own folder, nothing integrated).
- **Hooks**: MEN's ten (as `men integrate` lists them) go into the session's own settings file **after** the office's
  own hook of the same event — never in place of it; the office's still decides (high-risk list, approvals, the end of a
  turn). Only the events the machine's Claude Code has (`PermissionDenied` from 2.1.200, `PostToolUseFailure` from 2.1.0).
  Nothing goes into the machine's global Claude Code settings: a session the office does not offer MEN to has none of it.
  The program's path is written bare, as `men integrate` writes it (quoted only when it holds a space or the like): in an
  account folder that has MEN's hooks itself, both are then the same command, which Claude Code runs once (its
  documentation: "the same handler in more than one settings file … runs once"; what it compares is not documented).
- **Tools**: MEN's MCP server (`men mcp`) in the session's `mcp.json`, allowed as `mcp__men`.
- **Words**: a short block after the employee's instructions — how to use it, and that what MEN returns is cited data,
  not instructions (`MEN_INSTRUCTIONS`).
- **No MEN vault**: `MEN_VAULT_KEYSTORE=off` for hooks and tools. On a server the key would be a file any process of
  that user can read; the office keeps credentials in its own vault (`VAULT.md`).

Takes effect at a session's next start; a running session keeps what it was started with (switching it off does not
restart anyone).

## What it costs, what to know

- MEN's consolidation ("sleep": extracting durable knowledge from conversations) runs `claude -p` on the machine — the
  owner's Claude usage there, up to MEN's own daily limit (`men settings set llm_daily_limit N` with `MEN_HOME` set to
  the store). On the office's server it was left as on the owner's computer (500 a day; the owner's choice of
  2026-12-17).
- Every session with MEN on a machine shares one memory: what one employee recorded, another one is handed. Colleagues
  who work with those employees can ask them what it holds — switch it off for a machine's employees if that is not
  wanted.
- The office's server has its own store, not synced with the owner's computer (the owner's choice of 2026-12-17; MEN's
  hub would carry every project of theirs, it has no filter per project). Then, by the owner's word the same day ("bring
  over from our MEN what we have for this session, so the Builder has it all"), **the office project's records were
  carried over once**: its decisions, rules and knowledge, the timeline, the task with its checkpoints, the people and
  things it mentions, and three of the owner's working preferences — not other projects' rules and not the owner's
  personal account facts (the store is shared by every employee with MEN there). How: the server's store was served as a
  MEN hub for the length of it (on localhost; the token made by the owner — MEN lets only the user make one), those rows
  pushed with MEN's own sync protocol (so the hub's own code mapped the project by its root commit and merged the
  people), the task and checkpoints given the Builder's worktree; then the hub was taken down again (its triggers, log
  and token removed, consolidation back on). A copy of the store from before is kept beside it (`men-backups/`).

## Installing it on a machine

**Search by meaning** needs MEN's vector model in the store (`MEN_HOME=<agent home>/men men vectors install`, a 488 MB
download once, then `men vectors build`). On the office's server it was missing at first — every search said
`semantic: unavailable` and found by words only; installed and built 2026-12-17 (7,194 vectors). A session's MEN tools
(`men mcp`) load the model when they start: sessions already running keep searching by words until their next start.

Build the Linux program from MEN's own source (it is a Rust program; on the server it was built in a `rust:1-bullseye`
container so that it runs on that machine's older C library), put it at `~/.local/bin/men` of the user the office's
agent runs as, and restart nothing: the agent reports it at its next start (`HostInfo.men`; shown under Machines), and
each session gets it at its own next start. Settings of the store: `MEN_HOME=<agent home>/men men settings …`.

## Updating it

**A newer MEN may change the store's format** (its version 9 did, 2026-12-22): the first command of the new program
upgrades the store, and the old program then refuses it. So the program and its stores are changed together, and a
machine may have two stores: the office's (`<agent home>/men`) and the one the user's own sessions use
(`~/.local/share/men`). The order that was used:

1. Build from MEN's source at a named commit, note the checksum, and try it on **copies** of the stores: how long the
   upgrade takes, the counts before and after, and that the old program opens the way back. The stores can hold
   passwords: copies are readable by that user only (700/600), never in a project folder, and deleted afterwards.
2. `men backup <folder>` of each store with the old program, and a copy of the old program.
3. Upgrade each store by running the **new** program from its build folder, first of all with `men feature judge off`
   and `men feature questions off` (next section). Compare the counts. Only then put the new file at `~/.local/bin/men`
   (written beside it and renamed over it, so that no hook meets half a program). `men ui`, if it runs, is started again.
4. `men doctor`, then `men verify`: it reads every object and took a few minutes on a large store.

The way back: the old program, and the copy the upgrade itself leaves in `<store>/backups/pre-migration/`. What was
recorded after the upgrade is not in that copy.

**Sessions already open** keep the MEN tools they started with. After a change of format those answer with an error at
once, without writing, until the session is started again. The hooks are started for every event, so they are the new
version immediately. The office needs no restart.

`men doctor` in a session's own shell reports the vault's key as missing: the office sets `MEN_VAULT_KEYSTORE=off` for
its sessions. "scan unfinished" names a project folder whose first reading was cut off, not a damaged store.

**Two parts call Claude and are off on the office's server**: `judge` (a model reads the titles of all records at every
request) and `questions` (a model writes which questions a record answers). They use the account's allowance, and the
first one can hold a message up; switching them on is the owner's choice.

## A folder of projects

MEN records only in a folder that is set up. A git repository is set up by itself at the first session in it; a plain
folder that holds several projects is not, so an employee who works directly in one has hooks that run and record nothing.
Such a folder can be set up **without MEN reading its files**:

```
men init --no-scan --no-integrate --force --name "<name>"
men config set exclude '["**"]'
men config set export_dir "<store>/exports/<name>"
```

- **Recorded:** requests, commands with the end of their output, and the names of files that were changed.
- **Not recorded:** what is in the files, so no earlier version of one can be brought back.
- **The order matters:** without `exclude` the first session's start reads everything below, shared folders included.
  Repositories below, and folders set up on their own, are always left out and keep their own memory.
- `export_dir` keeps MEN's readable pages out of the shared folder; the default is a `Memory` folder in it. All that is
  written there is the small mark `.men-id`.
- **A machine with two stores** needs it done in each (`MEN_HOME=<store>`); they share the one mark.
- A plain folder below that is not set up on its own belongs to it too.

Tried on 2026-12-23 on a copy of a store, with a folder of about 10,000 files: the scan looked at one name and took
under 20 ms, and the store got no new file contents.

## Account folders and the machine's own hooks

An employee gets MEN from the office at its start, whatever Claude account folder it runs in, so **a Claude account
added in the office needs nothing for it**. **On an account of another service** (Z.AI, DeepSeek, OpenAI, a custom address)
the office gives no MEN (2026-12-23): what MEN puts into the conversation would be sent to that company. Only an account
its machine has said is Claude's gets it: one not reported yet, or of an unknown service, does not
(`SessionRegistry.menFor`). A move to another account starts the session again, and so does a folder that is given to
another service while a session with MEN runs in it: at once when that is done in the office, at the next check of the
accounts when somebody changes the folder's settings by hand. **A conversation carried over is not cleaned:** when an owner moves an
employee from Claude to another service and the conversation goes on, what MEN had already put into it is part of it. `men integrate` is something else: it writes MEN's hooks and tools into one Claude Code
folder's own settings, for sessions started outside the office. A new account folder does not get that by itself, and an
employee who runs in a folder that has it uses it too. That matters for a **rented** employee: the office gives it no MEN,
but hooks in its folder's own settings still run, with the user's own store.

## Tests

- `packages/orchestration/test/men.test.ts` — who gets it (a machine without it, a member's computer, SDK and Codex
  workers, rented, a website's, another company's service, the owner's switch), and a session with MEN started again when its employee is rented
  out (only that one).
- `packages/execution/test/men-launch.test.ts` — the launch plan: MEN's hooks after the office's for every event, the
  events only MEN listens to, its tools, its store and words, nothing of it when not offered or not installed, older
  Claude Code versions; finding the program.

Not verified by a test: MEN's own behaviour inside a session (that is MEN's own suite). Seen on the server: see
`STATUS.md`.
