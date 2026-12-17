# Builders — developing the office from inside the office

The owner, 2026-12-16: a new room where the main **Builder** sits, with small Builders beside it (its subagents) — and
the Builder is the very Claude Code conversation the office has been built with until now, carried over to the server
and available there like any other employee. "So I can develop the office from the office itself — everything as
orderly as here."

This page is the plan. Each phase ends with something the owner can use, and is ticked here when it is shipped.

## What the owner gets

1. A **Builders room** in the office: one big desk for the main Builder (several screens), a bench of small desks
   beside it for its helpers, a wall screen with what is being built (branch, checks, the version that is live).
2. The **main Builder**: an employee on the office's server whose folder is a clone of this repository. It works the
   way this conversation works: reads `CLAUDE.md` and the docs, changes code, runs the checks, commits, pushes, and puts
   a new version live — through the office's own gates.
3. **Small Builders**: every subagent the Builder starts (Claude Code's Agent tool) appears as a small person at the
   bench, with what it was sent to do above its head; it goes when it is done. (This works for every employee; the
   Builders room shows it best.)
4. A **Builder window** that reads like this chat: what the owner wrote, what the Builder answered, each tool call
   folded (a command and its output, an edit as a diff), the subagents' parts, the todo list — and a box to write in,
   Esc to interrupt. The live terminal stays one tab away.
5. **This conversation, carried over**: its whole history and Claude Code's memory of the folder, so the Builder on the
   server goes on from exactly here (`claude --resume` of the same conversation).
6. **Put live** from the office: the Builder prepares a version; the owner (or the Builder, if the owner allows) puts
   it live; the office checks that it came up and goes back to the previous version by itself if it did not.

## Phases

### Phase 1 — small Builders: subagents seen as people (any employee)
- The hooks already report `SubagentStart` / `SubagentStop` (`agent_id`, `agent_type`) and the Agent tool's input
  (`description`). Keep the running ones on the session: `AgentSession.subagents: { id, type, description, since }[]`
  (at most 8; cleared at the end of a turn and when the session ends, so none is left behind).
- The window passes them to the scene (`PersonView.helpers`); the scene draws each as a small person (about 0.6 of a
  grown-up) beside the employee's desk — at the Builders' bench when the employee is a Builder — with the description
  as its label; it walks in when started and walks off when stopped.
- Tests first: hooks → session (started, stopped, turn ended, session ended, the cap); the view; a dev-office capture.

### Phase 2 — the Builder role and the Builders room
- A role `builder` in the catalogue ("Builder — develops the office itself"). Hiring one: owners only. Its folder is a
  clone of the office's repository on the office's machine.
- The room: placed by the member-room machinery (a wall slot, or the wing), a closed room: only owners go in, see its
  screens, open its terminal or its window. A colleague sees a closed door; a visitor sees nothing of it.
  *Changed 2026-12-17 — see "The Builders' room, as the owner wants it" below. What holds now: the room is always
  there, like the CEO's; a colleague **and a visitor** see it from outside with its door shut (a closed door with a bar,
  the plaque "Owners only"), and nobody but an owner can walk in or reach the Builder's conversation, terminal or Put
  live. A visitor does see the room and the Builder at the desk, as they see the CEO's office — "a visitor sees nothing
  of it" never held (it was a closed room for every non-owner from phase 2 on).*
- Desk set: one large desk with three screens for the main Builder, a bench of six small desks for helpers, a wall
  screen (branch, last check, live version).

### Phase 3 — the Builder window (the chat, as here)
- The machine's agent already reads Claude Code transcripts (usage, the last thought). It tails the Builder's
  transcript and sends entries to the server, which keeps the last part and streams it to owners only.
- The window: messages, folded tool calls, diffs, subagent sections, the todo list, the input box (a message to the
  employee, as Talk does), Esc (interrupt), and the held requests in place. Long outputs folded; secrets redacted as
  everywhere (`redact`).
- Works for any employee's conversation (an owner may open it for anyone they may read), shown first for Builders.

### Phase 4 — carrying this conversation over
- **Adopt a conversation**: on a machine of the office (the owner's own computer, connected as their room), pick a
  Claude Code conversation of a folder (`~/.claude/projects/<folder>/<id>.jsonl`) and make an employee of it — its next
  session resumes that conversation. Useful by itself: any chat with Claude Code can become an employee.
- **Move it to the server** with the existing move (`docs/MOVE.md`): the repository with every branch (a git bundle —
  not the folder: the office's own folder holds builds and releases of many GB that git ignores), the conversation and
  Claude Code's memory of the folder, paths rewritten. Uncommitted changes stay where they are (decided while building
  it: the folder is the owner's too, the office does not commit for them).
- What does not go: the owner's personal `~/.claude/CLAUDE.md` and other tools' memories on the computer; git-ignored
  deployment settings (a self-deploy on the server does not need them).

### Phase 5 — putting a version live from the office
- `scripts/self-update.sh` on the server: unpack a built package beside the running one, swap, restart, wait until the
  office answers, and swap back if it does not — run as its own transient service, so restarting the office does not
  stop it halfway. The Builder's own session survives the restart (tmux is outside the service: `KillMode=process`).
- **Put live** (`POST /builders/release`): owners only by default; an optional switch lets a Builder put live by itself
  (as this conversation has the owner's standing go-ahead). Audited. The office's own program folder stays fenced: the
  Builder never swaps it by hand, only through Put live.
- The desktop apps: a server version reaches every window at once; a new Mac or Windows download still needs a Mac (or
  a CI job) to build — shown as "app build waiting" until it is there.

### Phase 6 — Git and the checks on the server
- Push rights for the server's clone: a deploy key with write access, made by the owner and kept in the vault. The
  release gate stood at first (pushing `main` waited for the owner); since 2026-12-17 the office's own Builder is held by
  nothing of the office's, the release gate included (see *Rules that do not change*).
- The checks: `pnpm check:changed` and the unit tests run on the server as they do here; the UI suite needs a virtual
  display (Xvfb) and Electron's libraries — installed once; the dev office uses its own ports so it never meets the
  live office.

## Rules that do not change
- The repository's `CLAUDE.md` is the Builder's instructions as much as ours: public repository, no private details,
  docs kept true, a bug fix starts with a failing test, no real `claude` in tests, commit/push/deploy only as allowed.
- ~~The fence around the office's own files, the deny rules and the high-risk gate stand in front of the Builder as in
  front of every employee.~~ Changed by the owner on 2026-12-17 ("he has to have ALL permissions and do everything"):
  the office's own Builder on the office's own machine is held by nothing of the office's — not the high-risk list, not
  the release gate, not the fence around the office's own files (`SessionRegistry.unheldBuilder`). The project's deny
  rules the owner set still apply. Its autonomy level is the owner's choice (Unrestricted, as they put it).
- Never kill the office's tmux server or `orch-*` sessions; the Builder restarts the office only through Put live.

## Carried over — 2026-12-17
The conversation that built all this was carried to the server as the employee **Builder** (Builders room, autonomy
Unrestricted — the owner's answer): made on the owner's Mac on a project of the repository, *Go on with this* on the
conversation, then moved — the repository as a git bundle (1 GB carried in all, mostly the conversation), the
conversation of 1.35 GB with every path rewritten, and Claude Code's memory of the folder. Two faults of moves came to
light on the way and were fixed first, each with a test: a conversation over 512 MB could not be rewritten (read as
one string), and the Mac's tar added `._` files. On the server the clone got `origin` (through the deploy key), the
branch follows `origin/main`, and a repo-local git user.

**Put live, run for real — 2026-12-17 08:16–08:17 UTC**: from the Builder's clone on the server, building (install,
typecheck, build) → swapping → checking → live, version 2026.1217.816, in 54 s; the office came back and the Builder's
own tmux session lived through the restart. The way back (an office that does not answer) has not been needed live; it
is covered by `apps/server/test/self-update.test.ts`.

## The Builders' room, as the owner wants it — 2026-12-17
The owner, after seeing it as a member-style room: not a room like a member's office, but one like the CEO's — wholly
its own and always there; it looks unlike every other room, with things of a building site; and the Builder never
sleeps — always at work, drawing, designing.
- **Its own place, always there** (`packages/office-3d/src/member-rooms.ts`, `MemberHost.builders`): west of the CEO's
  office, against that office's west wall and as long as it, its door through that wall (clear of the armchairs). It
  stands with no Builder too. The members' rooms on the west wall begin beyond it; the wing, when the walls are full,
  never stands on it. An office whose CEO's office is not on the west wall gets it as the first room on the walls.
  Still shut to everyone but owners. Tests: `office-3d/test/builders-room.test.ts` (place, door into the CEO's office,
  walkable, no member's room or the wing on it for 1–16 members).
- **A building site** (`packages/office-3d/src/BuildersSite.tsx`): bare concrete with saw cuts and a yellow-and-black
  hazard band round the edge, sprayed set-out marks; scaffolding with a plank deck against the back wall; a stack of
  steel I-beams with hard hats on it; traffic cones; a striped barrier; a work light on a tripod; a blueprint of this
  very office (its rooms and desks, a title block) on the side wall; a drawing sheet on every desk; the door's plaque
  says *Under construction*. The room's colour is a site's yellow.
- **Never sleeps**: the office's sleep never stops a Builder's session (`orchestration/src/sleep.ts`: "a Builder never
  sleeps"; test `orchestration/test/builder-awake.test.ts`). In the scene a Builder at their desk with nothing of their
  work to show — no session, between turns, waiting — is at the drawing board (a new pose, `drawing`: the pencil moves
  over the sheet in strokes, the other hand holds it, now and then they sit back to look it over; test
  `office-3d/test/drawing.test.ts`), never asleep and never greyed out; with no session the label says *Session
  stopped*, not *Sleeping*. Their real work (coding, reading, a question…) is shown as for everyone.
- Checked as each role in the dev office (2026-12-17): **owner** — the door open, the Builder drawing, the room's props;
  **colleague** and **visitor** — the same room from outside, the door shut with a bar, the plaque "Owners only"; the
  server answers them 403 for the Builder's conversations, an interrupt and Put live (owner: 200). The Builder at the
  server: the office restarted for this version and the Builder's tmux session lived on.

## The Builders' room, second pass — 2026-12-17
The owner, seeing the first site: the room "looks awful"; the Builder should sit alone; a bench where the small
subagents sit, like workers the Builder sends off to build and fix whatever is needed around the office; builders wear
the hard hats engineers wear on a site; much better models, lots of boxes, tools, computers, parts, electronics; the
board shows what the Builder is doing; and the room not beside the CEO's — asked where, they chose **the opposite end of
the building**. What the code does now (the section above stays as the history of the first pass; its place and its
props are replaced by this):
- **Its place** (`member-rooms.ts`, `buildersSlot`): outside the east wall, at the end of the long hall that starts at
  the CEO's office — the CEO's office at one end of the hall, the Builders' room at the other, its door the hall's end.
  8.4 m deep (`SITE_DEPTH`), 6.8 m along the wall. No desk of the office moved. The members' rooms and the wing never
  stand on it. Test: `office-3d/test/builders-room.test.ts` (east, the hall's end, the CEO's office at the other end;
  no member's room or the wing on it for 1–16 members).
- **The Builder alone**: one desk for each Builder (one when there is none yet) in the middle of the room, facing the
  door, a white engineer's hard hat (`Character` prop `hardHat`).
- **The crew's bench** (`builders-site.ts` `siteLayout`, `BuilderCrew.tsx`, `crew.ts`): a slatted bench for five along
  the side wall under the board, five small workers in yellow hard hats on it (the Builder's colours, 0.6 size), who
  shift, look about, check their phones. **Only the ones who go out are real**: each subagent the Builder starts (from
  the hooks, `AgentSession.helpers`) is one worker getting up, taking a box of parts and walking out of the room down the
  office to the place its job is about — the words of the job pick the room (server, meeting, ops, break, reception,
  the CEO's, the team's; anything else a free spot on the floor), the same in every window — working there at a small
  trestle with its label, and when the subagent is done packing up, walking back and sitting down again. The workers
  idle on the bench are the room's look, not subagents. Test: `office-3d/test/crew.test.ts` (where a job goes, through
  the door; the phases of a round).
- **A workshop** (`BuildersSite.tsx`, where each thing stands in `builders-site.ts`; all of it solid, a worker and the
  Builder walk round it): a workbench of electronics (circuit boards with chips, a soldering station, an oscilloscope
  with a trace, a meter, a screen of code, a lamp) under a pegboard of tools (hammer, wrenches, screwdrivers, pliers,
  saw, tape, cable); two steel racks full of cartons, parts bins, boxes of computer parts, drives and cable; wooden
  crates stencilled PARTS and FRAGILE; stacked cartons with tape, labels and this-way-up arrows; a pallet just
  delivered; a cart of computers with an open laptop; PC towers with their lights; a cable reel; a red toolbox; a
  ladder; a crate of hard hats by the door; cones. The floor stays concrete with the hazard band.
- **The work board** above the bench (`BuildersBoardView`, `views.ts` `buildersBoardView`): in an owner's window,
  *Now building* — the Builder's name, whether their session runs, what they are doing and its detail in their words,
  the task in hand with its progress, and *Crew out · n* with what each worker was sent to do (or *Crew on the bench*).
  Everyone else (colleague, visitor) sees the plan of the office on it — what a Builder does is the owners' alone.
- Checked in the dev office (2026-12-17), owner: the room at the end of the hall, the Builder alone at the desk, five on
  the bench; with three helpers injected into the window three workers got up, walked out to the server room, the
  meeting room and reception, worked there, and when the helpers were cleared walked back and sat down; the board
  showed *Coding*, the detail and the three jobs. Colleague and visitor: the room from outside, the door shut, the board
  shows only the plan. Not yet seen with a real subagent of the Builder on the server.
- **Third pass (2026-12-17, the owner: "the 3D models in the Builders' room are awful, and make your little ones do
  something when you give them work")**. Seen first on the Windows test computer (the server has no GPU): the props
  were there but the room read as bare white walls and empty concrete with stray lines sprayed on it, and a worker
  sent off stood at a tiny trestle with its hands in a box — and, walking at 1.25 m/s, turned back half way whenever
  its subagent was quicker than the walk (most are). Now:
  - **The crew at work** (`crew.ts`, `BuilderCrew.tsx`, `character/motion.ts` `craftArms`): every worker wears a
    hi-vis vest with reflective bands (`Character` prop `vest`, cut from the trunk's own shape); sent off, it jogs
    (2.1 m/s) to its place and always works there at least `MIN_WORK_S` (6 s) — a quick subagent no longer turns its
    worker round on the way. What it does follows the job's words (`craftOf`): looking into something (explore, find,
    check, review…) — a clipboard held up, reading it, pointing at the work; putting something up (build, add, write,
    set up…) — a hammer, a blow every 0.8 s with a puff of dust and sparks, boards and nails on the trestle; fixing
    (fix, repair, deploy, change…) — a drill pushed in and held while it bites, sparks, a panel with its holes.
    Anything else is chosen by the job's id, the same in every window. Packing up and back as before.
    `window.__orchScene.crew` says where each worker out is and what it is doing (checks and captures). Tests:
    `office-3d/test/crew.test.ts` (a quick job still worked; the craft from the words).
  - **The room**: the three walls lined with strand-board sheets to 2.44 m, a steel skirting and a steel angle on top
    (`BuildersLining`, drawn with the walls so it is cut down with them for the view from above); no marks sprayed over
    the floor (the hazard band stays); green enamel workshop lamps hanging over the Builder's desk, the workbench and the
    bench (not drawn when the walls are cut away: no ceiling then); the shelves' bins small stacking bins in two rows,
    an orange extension cord coiled where a black ring was; a red rolling tool chest with drawers (a drill and a tape
    on top) for the small toolbox; a step ladder standing open for the one leaning on the wall (it stood over the cut
    walls); the pegboard not drawn when the walls are cut away (it hung in the air over them); the computer cart's push handle on uprights from its corner posts (it hung in the air beside the cart — seen by the owner).
  - Checked: on the Windows computer against a development office on the server (`dev-office.ts --builder`), the room
    from five sides, three helpers injected — each jogged out, one with a clipboard in the server room, one drilling in
    the meeting room, one hammering in the CEO's office, and all came back and sat down when they were cleared. Not yet
    seen with a real subagent in the live office (the server did record one of the Builder's real subagents starting
    and stopping, 2026-12-17).
- **Never on a break**: seen live right after: the Builder had a question waiting and, like everyone after 45 s of
  waiting, had gone to the break room. A Builder now never goes there — waiting, idle or of its own choosing — and stays
  at its desk drawing (`break-room.ts` `takesABreak`; test `office-3d/test/builder-no-break.test.ts`). A visit Alive v2
  carries it through (to talk to someone) still happens: that is work.
- **Hand-over** (the owner: "update everything and let's go and work there"): the Builder's three commits from the
  server (UI suite under Xvfb, the terminal's dispose, the plan — with Phase 5 ticked again, it had run) taken into main;
  its clone put on main; its memory told what was done here after the carry-over. From here on the office is developed
  in the Builder on the server.

## Questions for the owner (answered 2026-12-17: autonomy **Unrestricted**, deploy key **made**, Xvfb **installed**; Put live by the Builder itself: at first **no**; since 2026-12-17 **yes**, the owner's word — the Builder's `put_live` tool)
1. The Builder's autonomy level — default **Standard**; Unrestricted if you say so.
2. May the Builder put a version live by itself — default **no** (you press Put live).
3. A deploy key for GitHub — needed for pushing from the server; you make it (the office cannot).
4. Who may enter the Builders room — default **owners only**.

## Status
- [x] Phase 1 — small Builders (subagents as people) — 2026-12-16: `AgentSession.helpers` from the hooks (`orchestration/src/helpers.ts`), `PersonView.helpers`, drawn beside and behind the chair at 0.6 size with what each was sent to do (`office-3d/src/helpers.ts`). Tests: `orchestration/test/helpers.test.ts` (4, one through the real hook receiver), `office-3d/test/helpers.test.ts` (2); seen in the dev office with three helpers injected into a window (not yet with a real subagent).
- [x] Phase 2 — role and room — 2026-12-16: role `builder` (contracts `roles.ts`); hiring one, making someone one, and reaching one are owners' only (`access.ts` `builderTouched`; a Builder's things count as the owners' alone, `OWNERS_ONLY`, so feeds, messages and the terminal stay with the owners). The room: `BUILDERS_ROOM` in `apps/desktop/src/lib/views.ts`, placed by the member-room machinery once there is a Builder, shut to everyone but owners. A Builder's desk is a workstation with three screens (the third lists its helpers). Its helpers walk from its chair to the free desks of the room and sit there working; one that is done waves and walks off; the Builder waves a helper off and gives a thumbs up when one is done (the owner: "the Builder must have good animations too"). Tests: `apps/server/test/access.test.ts`, `office-3d/test/helpers.test.ts`; seen in the dev office (owner's and colleague's window; helpers injected into a window). The wall screen with the build moves to phase 5.
- [x] Phase 3 — the Builder window — 2026-12-16: an employee window's **Conversation** tab (a Builder's window opens on it): the Claude Code transcript read on the machine a piece at a time (`transcript.read` → `readChat`, `packages/execution/src/transcript.ts`; `GET /sessions/:id/chat`, for whoever may work with the employee — a Builder's for owners only), shown as in Claude Code: the person's lines, the agent's words, thinking folded, each tool call one line opening to its input and result, the todo list, helpers' parts marked; secrets redacted; a box to write in (Enter sends), Esc or *Interrupt* stops the turn (`POST /employees/:id/interrupt`, not held). Tests: `execution/test/transcript.test.ts`, `apps/desktop/test/conversation.test.ts`; seen in the dev office with the scripted worker (a message sent from the box and answered; a colleague refused, 403).
- [x] Phase 4 — adopt a conversation, carry it to the server — 2026-12-16: a Conversation tab of someone not running lists the Claude Code conversations of their folder, newest first, with how each began (`claude.conversations` → `apps/host-agent/src/conversations.ts`; `GET /employees/:id/conversations`); *Go on with this* makes one theirs (`POST /employees/:id/conversations/:cid/adopt`: a session record with that conversation id, so the next start is `claude --resume <id>`) and starts them. A Builder's move takes the repository as a git bundle, not the folder, and commits nothing for them (`move.ts` plan). Tests: `host-agent/test/conversations.test.ts`, `orchestration/test/adopt-conversation.test.ts`, and end to end `tests/e2e/65-move-employee.test.ts` (a Builder takes up a folder's conversation, moves with the repository — not the builds, not the half edit — and the conversation and its memory, and resumes it there). Seen in the dev office: the list, *Go on with this*, resumed (`resumed=true`, that id). The carrying of this very conversation is done last, when every phase is.
- [x] Phase 5 — Put live — 2026-12-16 (run for real 2026-12-17, see *Carried over* above: 2026.1217.816 in 54 s; the way back not needed live): `scripts/self-update.sh` (in every package; run from the running program's copy): `release <repo>` installs and builds the package from a Builder's clone (node 22 from nvm, pnpm through corepack), `swap` unpacks it beside the running one, swaps, restarts the office and waits until it answers — or puts the version before back and restarts again; it writes `release.json`/`release.log` in the office's data folder. The office starts it as a transient service (`systemd-run --user`, `apps/server/src/release.ts`) so its own restart does not stop it: `POST /builders/release` (owners only, audited, an event), `GET /builders/release` (the live version from the package's VERSION/BUILD, the last release, why it cannot be done here). The Builder's Conversation tab has a *Put live* strip for owners: live version, how the last release went, what it did, and the button (with a yes/no). Refused unless the Builder is on the office's own machine (Linux with systemd) with a clone. Tests: `apps/server/test/self-update.test.ts` (live; does not answer → the old version back; a package with no office → nothing swapped), `release.test.ts`, `access.test.ts`.
- [x] Phase 6 — Git and checks on the server — 2026-12-16/17: Put live typechecks before it builds, and never waits on corepack's download question; the Builder's role says how its clone on the server is set up. On the server (with the owner's yes of 2026-12-17): Xvfb installed (`apt`), a deploy key of the Builder's own with write access to the repository (`~/.ssh/office_builder_deploy`, used through the ssh alias `github-office-builder`; on GitHub as "office builder (server)"), pnpm 9.15.9 through `corepack enable` in `~/.local/bin`. Checked: `self-update.sh` runs in the server's `sh` (a test swap in a temporary folder went live), `systemd-run`, node 22, Electron's libraries; the key authenticates and reads the repository. Run on the server by the Builder itself, 2026-12-17: typecheck and the Builders unit tests pass (36, 0 failed); the UI suite under Xvfb, with software WebGL added to the driver, 147/180 — the windows pass, the 3D steps time out at ~1 fps (`docs/DEVELOPMENT.md`).
