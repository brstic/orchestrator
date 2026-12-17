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

## Tests

- `packages/orchestration/test/men.test.ts` — who gets it (a machine without it, a member's computer, SDK and Codex
  workers, rented, a website's, the owner's switch), and a session with MEN started again when its employee is rented
  out (only that one).
- `packages/execution/test/men-launch.test.ts` — the launch plan: MEN's hooks after the office's for every event, the
  events only MEN listens to, its tools, its store and words, nothing of it when not offered or not installed, older
  Claude Code versions; finding the program.

Not verified by a test: MEN's own behaviour inside a session (that is MEN's own suite). Seen on the server: see
`STATUS.md`.
