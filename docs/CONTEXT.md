# The central context — what every employee always knows

_Built on 2026-11-17 from `plans/PLAN-central-context.md` (all its phases, the providers the same day), on the owner's request: "a kind of central context so that more or less all agents have certain same information… that every agent always keeps the same context, no matter whom it talks to, whether it is rented or not, on another Claude account… that they always know everything they need to know." The owner's answers to the plan's questions: owners **and colleagues** write it; employees' proposals go **straight in for some** layers; **rented employees get it too**; only Claude Code for now (other providers later); the size was left to us._

Short facts in layers, kept by the office and put in front of every employee **whatever conversation they are in**: when their session starts, again **after every compaction** (the moment a session loses what it was told), and as **the change** at their next prompt when a fact changes. Read this before touching `packages/orchestration/src/context.ts`, `packages/contracts/src/context.ts`, the context part of the host agent's `onHook`, or `apps/desktop/src/hud/panels/context.tsx`.

## The layers

| Layer | Who holds it | Examples |
| --- | --- | --- |
| **Office** | every employee — rented ones too, but for facts marked *Keep from rented employees* | how we deploy, conventions, who is who, priorities |
| **Project** | everyone on the project, or building on it (`alsoProjectIds`) | stack, where it runs, its state, its rules |
| **Role** | everyone with the role | how a reviewer or a PM works here |
| **Client** | the employees that client rents — **with each of that client's messages** (`rent.ts`), not in the pack, since one employee may answer several clients | what was agreed, what they want |
| **Person** | every employee one of the office's people talks to — **with each thing that person says** (`Message.personId`: the office's window, Telegram, out loud in the office), not in the pack | how they work, what they want, how they like answers |
| **Self** | one employee | what they are in the middle of — their own notes |

Besides what is typed, the office writes two items itself into every pack: **the team you can reach** (the people this employee may work with — the Rent wall respected) and **the projects**.

Each fact: a title, the text (Markdown, short), **Always** (in the pack) or **On demand** (found with `get_context`), *Keep from rented employees* (office facts), *Look again by* (a date; past it the window says *look again*), who wrote and changed it. Credentials never stay: the vault's capture runs on every fact, as on a message.

## What employees learn about people (2026-12-18)

The owner's word: *"keep making the agents like real people"*. A person who works with a colleague does not explain themselves again to the next one. **Person** facts are that: an employee who learns something lasting about how somebody works — a preference, a correction, how they like answers ("ten short options to choose from, not one at a time") — keeps it with `propose_context { layer: "person", person?: name }` (without a name: the person who last talked to it, `CommunicationHub.lastPersonOf`). It goes in at once (`CONTEXT_STRAIGHT_IN`), and from then on whatever that person says to **any** employee comes with "What the office knows about <name>" and the facts (`CommunicationHub.aboutWriter`, the last 12 *always* facts), and with one line inviting the employee to keep what it learns — and, when doing what was asked takes more than a few minutes or it is busy with something else, to tell that person first in one line (`message_person`) that it saw it, what it will do and about when (2026-12-18: an owner complained an employee did not listen — their "give me the login" was answered, rightly, half an hour later, when a long turn ended). Not for a client of the Rent portal (their own layer) and not for the office's own messages. Who sees and edits them in the Context window (*A person*): the owners, and that person their own. Tests: `packages/orchestration/test/person-context.test.ts`.

## Size

**About 4,000 tokens** (`CONTEXT_BUDGET_CHARS`, 16,000 characters) is what the window treats as the pack's healthy size: the office layer is warned about past half of it, a project's, role's or employee's past 30%. The pack is cut at a hard cap of 24,000 characters (`CONTEXT_HARD_CAP_CHARS`): what does not fit is counted *on demand* and found with `get_context`. Why 4k: it is given again at every start and every compaction, and a model reads every word of it — much more is paid for over and over; much less would not hold an office, a project and a role.

**One text holds less than the pack may.** Claude Code shows a model at most 10,000 characters of one text from a hook; a longer one goes into a file, and the model sees its first 2,000 characters and the path. So a pack goes in **parts** of at most 9,500 characters (`CONTEXT_PART_CHARS`, `nextContextPart` in `packages/contracts/src/context.ts`), cut between facts:

- **First part, at the start:** the employee's own facts, then their role's, their project's, the office's; what the office works out itself (the team, the projects) comes last. The same order decides what the hard cap leaves out.
- **The rest** follows by itself, a part at a time, with the next prompt or tool result, so also after a compaction in the middle of a turn. A helper's (subagent's) tool result never carries it. Each part says how many facts are still to come.
- **A fact that changes meanwhile** is told as a change; nothing is told twice.
- **The office counts a version as held** only when the last part has been given.
- **One fact longer than a part** is cut, and says that `get_context` has the whole of it. A fact that only does not fit beside the task in hand is not cut: it waits for the next part.
- **The task in hand** (after a summary) goes into the first part, at most 8,200 characters of it (`IN_HAND_MAX_CHARS`). A longer ticket is cut and says that `get_current_task` has the whole of it; the goal after it is kept.

## How it reaches the model

```
 the office (context.ts)                       the machine's agent                    Claude Code
 ┌──────────────────────────────┐  session.     ┌─────────────────────────────┐ hook  ┌──────────────────────────┐
 │ a fact changes / who works   │  context      │ holds the pack per session  │ out-  │ SessionStart (startup,   │
 │ where changes → packFor(e)   ├──────────────▶│ (and the one last given)    ├──────▶│  resume, compact): whole │
 │ (rev = hash of its items)    │  (live)       │ answers locally, no waiting │ put   │ UserPromptSubmit: the    │
 │ at a start: LaunchSpec.context│              │ reports the rev it gave     │       │  change, if any          │
 └──────────────────────────────┘               └─────────────────────────────┘       └──────────────────────────┘
          ▲  session.contextRev  ◀── the hook's event carries `orch_context` (the version given)
```

- **Which facts fit** (`chosen`, since 2027-01-01): at most 24,000 characters. Room is given in this order: one's own notes (8,000 at most), the role's, the office's, one's own project's, the other projects' one builds on; the newest first in each. A note an employee wrote that names only finished tickets waits on demand three days after it was last written. Everything left out is found with `get_context` (without a topic: all that is not in front of them), and a fact that only moved there is not announced as no longer holding (`ContextPack.aside`; an agent older than that still says so, once).
  Before, the oldest notes went first and had no limit: on the live office 16 employees were not given all of the office's rules, 11 of them none, and who had 104 notes got old ones instead of a project's facts.
- **Own notes are written over**: `propose_context` with layer `self` and the same title, or `replaces: "<title>"`, changes the employee's old note. Until then a note could only be added. A note written by a person is never written over this way.
- **The pack** (`packFor`): told in this order: one's own notes, the role's, the project's, the office's (with the two derived items); a version `rev` (a hash of the items). Sent to the machine when it differs from what was sent (`pushAll`, a quarter of a second after anything changes: a fact, an employee, a project, a rental; and again to a machine that connects).
- **The machine's agent** keeps it per session (`Tracked.context`) and answers the two hooks itself, as it answers the fence: on `SessionStart` the whole pack (`renderContext`), on `UserPromptSubmit` only the change since what this session was last given (`renderContextChange`: new, changed, no longer holds) — nothing when nothing changed. The hook's event carries the version (`orch_context`); the office records it on the session (`contextRev`), so it knows who holds what.
- **What they did in another conversation** (2026-12-23; `MEMORY.md`, "Two conversations, one employee") stands first in the pack of a conversation resumed after the employee worked in another folder's. Not a fact: it does not change `rev`, is never announced as a change, and stays the same while that session runs.
- **After a summary** (`SessionStart` with `compact` or `clear`) the task in hand and the goal come with it (`ContextPack.inHand`, 2026-12-21; `EFFICIENCY.md`). They are not facts: they do not change `rev`; the pack is sent again when they change.
- **On demand**: `get_context { topic }` (MCP) — the employee's facts whose words match, the best match first; with no topic, what is not in front of them, the newest first (20 in full, then titles).
- **The launch's system prompt** tells every employee that the context exists, that it is the newest word, and to keep their own notes in it.

## Where facts come from

1. **People**: the **Context** window (menu → Work → *Context*). Owners and colleagues write the office's, a role's, a project's (if they may work on it) and an employee's (if they may work with them); a client's are an owner's.
2. **Employees**: `propose_context { layer, title, text }`. **Straight in** for their own notes (`self`) and their project (`project`) — `CONTEXT_STRAIGHT_IN`; the office's, a role's and a client's (a client's only while answering that client) wait in **Proposals** (and a line in the Inbox): *Take in*, *Edit* then take in, *Drop*. Thirty proposals an hour per employee at most.
3. **The office notices** — each offered once as a proposal, never put in by itself, and never what is on a member's own computer:
   - a meeting that reached a decision → its project (or the office);
   - **the boss's answer that sounds standing** — "always", "never", "from now on", "every time", "by default", or in Serbian "uvek", "nikad", "od sada", "ubuduće", "svaki put", "standardno" (`STANDING`) → the asker's project (or the office); an answer for this once is not offered, nor one the foreman gave in an office from before 2026-11-27;
   - **a lesson for the office or a project**, once it is active (`noticeLesson`) — but a lesson kept from the boss's
     answer only when the answer is standing, by the same words as above (`oneOff`). On 2026-11-27, 63 of the 70 facts
     that came from lessons on the live office were one-off answers ("Deploy T-187 to production now?" — "yes") given
     to every employee of the project as rules, a yes to a release among them — read as a standing permission to
     publish while the release gate held the same thing. Once, when the office starts, such facts are put away (archived;
     unaccepted proposals dropped) and a lesson kept from a yes to a release is retired (`healOneOffs`); a yes to a
     release (a `deployment` question) is no longer kept as a lesson at all (`captureOwnerAnswer`).
4. **The import**: *Import what the office knows* (under *Everyone*) offers, once, what already exists — each employee's standing instructions as their own notes, each project's description, goals and notes, the active lessons of the office and the projects. One line in the Inbox for all of them; *Take in all* in Proposals, after looking through them. A dropped proposal is not offered again (the history remembers where it came from).

## The window

A list at the side, in two groups (since 2026-12-06; before, seven tabs in a row). *Who knows it*: **Everyone** (the office layer), **A project** (choose one), **A role**, **A client** (owners only), **One employee** (one's own notes); *Looking it over*: **Proposals** (with a count), **Who holds it** (every running session, the version it holds and whether it gets the change at its next prompt; **What they know** shows the pack exactly as it is given). Each layer: what it is for, **Add a fact**, the facts as one line each (title, two lines of text, *on demand* / *not for clients* / *look again*), a click to edit or archive; how many characters the layer holds always, warned past its share. *Recent changes* folded at the bottom. In an employee's profile → Session: *Central context* and the version that session holds.

## Who may do what

| | read | write |
| --- | --- | --- |
| Office, role facts | owners, colleagues | owners, colleagues |
| A project's | whoever may read / work on the project (a member's own project: that member and owners) | the same |
| An employee's own notes | whoever may read / work with that employee | the same, and the employee itself |
| A client's | owners | owners |
| Visitors | nothing | nothing |

Routes (`access.ts`, the finer check in the route): `GET /api/context` (**detail**), `GET /api/context/pack/:employee` (**detail** on the employee), `POST /api/context/facts`, `PATCH`/`DELETE /api/context/facts/:id`, `POST …/:id/accept`, `POST …/:id/drop` (**work**, then by layer as above).

## Where the code is

| | |
| --- | --- |
| Types and rendering | `packages/contracts/src/context.ts` — `ContextFact`, `ContextPack`, `renderContext`, `renderContextChange`, the budget |
| The office | `packages/orchestration/src/context.ts` — `CentralContext` (facts in kv `context.facts`, history in `context.history`, `packFor`, `pushAll`, `propose`, `find`, `noticeMeeting`); `registry.ts` (`LaunchSpec.context` at a start); `hook-receiver.ts` (`contextRev`); `mcp-tools.ts` + `integrations/src/mcp.ts` (`get_context`, `propose_context`); `rent.ts` (a client's facts with their messages; the two tools allowed to rented employees); `prompts.ts` (the line in the system prompt) |
| The machine | `apps/host-agent/src/agent.ts` — `session.context`, and the two hooks in `onHook`. A machine whose agent is older answers "unsupported rpc method": `pushAll` then leaves that session alone while it runs (said once in the log) instead of trying at every change. A machine that does not answer (a member's computer asleep, a link that drops) is left alone for a minute (`contextRetryMs`), then tried once more by itself with the newest pack — before, every change to anyone tried it again, each try waiting 8 s (2026-12-18: 170 warnings in a day for one computer) |
| Server | `apps/server/src/server.ts` (the routes and `contextMay`), `access.ts` |
| Window | `apps/desktop/src/hud/panels/context.tsx`; the line in `team.tsx` (Session) |
| Tests | `tests/e2e/09-sdk-runtime.test.ts` (the SDK worker: first prompt, change, compaction); `tests/e2e/51-account-sign-in.test.ts` (DeepSeek and OpenAI accounts); `tests/real/context.ts` (real Claude Code — spends usage, run only when asked: start, change, a real `/compact`, the version); `packages/orchestration/test/context.test.ts` (what a pack holds and in what order, the change, the cap, proposals and the vault, a meeting noticed, one push per change); `tests/e2e/61-context.test.ts` (real sessions: given at the start, the change at the next prompt and nothing when nothing changed, whole again after a compaction, `get_context`, proposals straight in and through a person, a rented employee and a client's facts, who may write what through the door, a pack longer than one text in parts for the terminal and the SDK worker); the UI suite's Context step; the scripted stand-in reads `additionalContext` (`ctx`, `compact` steps) |

## Limits, plainly

- **A large pack takes several steps to arrive** (2026-12-23): until the first tool results or prompts have come, the model has only the first part. An employee who answers at once without a tool call has not seen the office's last facts yet.
- **Sessions already running when the parts go live** keep what they were given: a start that Claude Code cut counts as given in full, so the missing facts come at their next start or compaction.
- **The parts were checked with the scripted stand-ins**, which cut a long text as Claude Code was measured to; not with a real session yet.
- **A member's computer** gets the parts only with an app that carries this machine agent; an older one still gives the pack as one text, now with the employee's own facts first.
- **Codex** has no such limit in the office's own runner, which puts the whole pack into the first prompt.
- **Every model behind Claude Code.** The pack travels through Claude Code's own hooks, so it is the same on a Claude account, Z.AI, **DeepSeek** (Anthropic-compatible endpoint) and **OpenAI** (through a proxy on the machine) — accounts of those kinds are added in *Add an account* (`docs/ACCOUNTS.md`). Checked with the scripted stand-in on a folder set up as a DeepSeek account; no session on DeepSeek's or OpenAI's real models has run (no key was used).
- **The SDK-managed worker** gets it too (since 2026-11-17): its runner reports the start itself and puts what the machine answered in with the **first prompt** (the SDK has no conversation before it); the change at a prompt and the whole pack after a compaction come through the SDK's own hooks, answered by the same machine agent. Before, the runner threw that answer away and the machine counted the pack as given — an SDK worker never had it. `tests/e2e/09-sdk-runtime.test.ts` (the fake SDK); not tried with the real SDK.
- **No other runtime** (Codex CLI, Aider) is run by the office, so the plan's file mirror for them (`.orchestrator/CONTEXT.md`) is not built: there is nothing that would read it. It is the way, should one come.
- **A session given the context by an older machine agent** (a member's computer whose app is from before) gets nothing from the hooks: update the app there.
- **"The newest word" is an instruction.** The model is told the context replaces what it was told before; it is not forced to follow it.
- **Which answers are "standing"** is decided by words, not understood: a rule said without one of them is not offered (add it by hand), and an answer with one of them that holds only once is offered (drop it).
- **The import does not read repositories' README files**: a project's description, goals and notes in the office are what it offers.
- **Seen with real Claude Code**, twice (2026-11-17). On the live office: a running employee's next prompt was answered by its machine with the pack — the version recorded equals the current one, and the text stands in its Claude Code transcript. And with `tests/real/context.ts` (run on the owner's word, model haiku, about half a minute): a fact in the context before the start is known without reading anything; a changed fact is known at the next prompt; after a real `/compact` the context stands again in Claude Code's own transcript after the compaction, and the fact is still known; the office records the current version — 5 of 5.
