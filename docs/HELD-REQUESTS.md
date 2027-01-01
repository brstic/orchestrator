# A request that waits: hooks, holds, and what survives a restart

How a permission request, a question Claude Code asks, or a high-risk command gets from an employee's session to the owner and back; who is holding what while the owner thinks; and what happens to it when the office, the machine's agent, or the session itself is restarted. Read this before touching `hookCommand` in `packages/execution/src/claude.ts`, `onHook` in `apps/host-agent/src/agent.ts`, or the hook part of `packages/orchestration/src/comms.ts`.

_Most of it was built or rebuilt on 2026-11-11, after a day of deploys showed what each restart dropped. Why: `DECISIONS.md` — "A held request outlives a restart of the office", "The hook outlives the agent…", "Every start of a session has a name…", "Asking the same question again…". What it protects: `SECURITY.md`, "Agent permissions" and "A permission prompt in the terminal"._

## The chain

```
Claude Code ──runs──▶ hook command (sh + curl, in the session's settings.json)
                         │  POST over a unix socket, the event as JSON; waits for the answer
                         ▼
                   host agent (one per machine)  ── applies the high-risk list; answers at once, or holds
                         │  hook.request {requestId, event} over its link to the office
                         ▼
                   office: HookReceiver.onHookRequest → a Question (Inbox) → the owner answers
                         │  hook.response {requestId, output}
                         ▼
                   agent answers the HTTP request → the hook command prints it → Claude Code acts on it
```

Three things are held this way (`HookPending.kind` in `comms.ts`):

| What | Hook | If nobody answers in time |
| --- | --- | --- |
| A permission request | `PermissionRequest` | Claude Code shows its own prompt in the terminal; the office reads it from the screen and asks again (`permissionPrompt`, `promptOnScreen`) |
| A question Claude Code asks (`AskUserQuestion`) | `PreToolUse` | Claude Code asks in the terminal; the office **tells the owner** who waits there and what was asked — it does not press keys at that dialog |
| A high-risk command of an Unrestricted employee (while the owner wants to be asked: *Settings → Employees*), or one that names the office's own files | `PreToolUse`, held by the agent (`orchHold`; `orch_held_for` says which of the two) | **refused** — in bypass mode there is no prompt to fall back to |

"In time" is the agent's `approvalWaitSeconds` (30 minutes by default). The hook command's own limit is that plus 30 seconds, and Claude Code's limit for the hook 5 more.

Where the owner switched the hold off for Unrestricted while a session was already running, its machine still holds a high-risk command — and the office answers it *allow* at once, without a question (`HookReceiver.onHookRequest`, the `high_risk_held` case; recorded as `highrisk.not_held`). Only for the list (`orch_held_for: 'pattern'`), never for the office's own files.

**A reach into the task files' folder is not a request at all** (2026-12-07). When what the machine held as "the office's own files" is a command that goes where task files are kept — the office's data folder `files/`, or a machine agent's copy of them — nobody is asked: the office **refuses** it at once and gives the employee what it was after, the files of the tasks the command names (a task's id or the start of one, or a key such as `T-786`, also in the command's description), copied to its machine with their paths in the refusal; naming none, it is told to use `get_task_files` (`taskFilesInstead` in `hook-receiver.ts`; audited as `task_files.given_instead`). The same for an employee below Unrestricted (its `PermissionRequest` for such a command is answered *deny* with the same words). Why: a project manager on Unrestricted tried `ls`, `find` and `cp` there one after another for another's screenshots, and each went to the owner's phone. Nothing of that folder is let through; every other command that names the office's own files is still the owner's to decide.

Besides these, an employee asks the boss through the office's own tool (`ask_boss`, channel `mcp_tool`). That is a tool call that waits, not a hook; see "The same question twice" below.

## What each restart does

| What goes away | What happens to a request that is waiting | Code |
| --- | --- | --- |
| **The office** (a deploy, a crash), the agent stays | The agent keeps holding the hook for `linkGraceSeconds` (90) and sends the request again when the office is back. The office recognises it by the event's id (`Question.hookEventId`) and takes the **same question** up again; an answer given while the machine was away is delivered then. A request made during those seconds waits too. | agent: `dropLink`, `releaseHeld`, the `welcome` case; office: `restore`, `rejoinHook`, `hostGone`, `heldBack`, `giveUpHeld` |
| **The agent** (on the office's server it is restarted together with the office) | The hook command itself tries again once a second for `HOOK_RETRY_SECONDS` (45), sending the same name (`x-orch-hook`), from which the new agent derives the same event id. The new agent holds it; the office keeps the same question. | `hookCommand`; agent: `onHook` (the event id, `x-orch-left`), `start` (the start-up grace), `stop` (held hooks are not answered) |
| **The agent, for longer than the hook tries** | The hook leaves a mark (`agent.sock.away`) so later hooks do not wait again, and gives up. In a session in **bypass mode a `Bash` command is refused** by the hook itself; everything else goes on by Claude Code's own rules (a prompt in the terminal on the other levels). The office gives the question up once the machine has reported in without it. | `hookCommand` (`failClosed`, `agentAwayMark`), `giveUpHeld`, `fellToTerminal` |
| **The session's process** (stopped and started, moved to another account, restarted for a change) | The old process may still report its end after the new one was started. Every start has a name (`hookLaunch`, sent as `x-orch-launch`); the agent drops hooks of another start, so they are not taken for the new process being alive or between turns. | agent: `onHook`, `Tracked.hookLaunch` |

Bounded on every side: the agent lets go after its grace, the hook after its retries and in any case within its own time limit, and the office gives a question up `hookRejoinGraceMs` (10 s) after its machine has reported in without it, or `hookRejoinMs` (2 min) with no machine at all.

## The hook command

For most events it is one `curl`. For `PreToolUse`, `PermissionRequest` and `Stop` it is a loop in plain `sh` around the same `curl` (see the comment at `hookCommand`): read the event once; try; on curl's 7, 52 or 56 (nobody listens, or the connection ended without an answer) try again; anything else, or out of time, stop. Headers: `x-orch-session`, `x-orch-token`, `x-tmux-pane`, `x-orch-launch` (which start of the session), `x-orch-hook` (this hook's own name, the same at every try), `x-orch-left` (seconds the hook has left, so the agent answers before it runs out).

A running session keeps the commands it was started with. The agent reports which version a session has (`hooksVersion`; `HOOKS_VERSION` in `packages/contracts/src/protocol.ts`), and the office starts a **bypass** session with older ones again, once, between turns (`restartDue` in `registry.ts`). Raise `HOOKS_VERSION` only when an older command is unsafe for bypass sessions — it restarts them all.

Tried by hand under `dash` with curl 7.81 (the server) and macOS's `sh`; every e2e session runs it, because the scripted worker runs the commands from its settings as Claude Code does.

## An answer given while the link is closing

When the employee's machine closes the link, the office hears it only a moment later (the close handshake; much later on a busy machine). An answer given in that moment cannot be sent: the socket no longer takes a message. It is not marked *failed*: it is kept as for any lost link (`CommunicationHub.keepForRejoin`), and delivered when the machine, back, sends the request it kept holding. If nothing comes within `hookRejoinMs`, it is given up as any held request is ("Claude Code was no longer waiting when its machine came back; answer the prompt in the terminal instead"). Before 2026-12-18 such an answer was lost and the request fell to the terminal (`packages/orchestration/test/answer-while-link-closes.test.ts`).

## The same question twice

`ask_boss` waits inside a tool call. A restart of the office cuts that call off and the employee asks again, in the same words. `CommunicationHub.sameQuestion`: the same employee, the same text (spaces aside), still open or answered-and-not-handed-over, is the same question — the call waits on it, or returns its answer. At start the office folds identical open questions of one employee into the later one.

## Always allow

On a command the high-risk gate holds (an employee on Unrestricted; `orch_held_for: 'pattern'`), an owner may answer **Always allow** instead of *Allow this once* — in the Inbox, or with the ♾ button on Telegram (`docs/TELEGRAM.md`). The office works out why the command is high-risk — every pattern of the list it matches (the office's list and the project's own), in words: "sudo", "git push", … (`packages/orchestration/src/always-allow.ts`, kept on the request as `Question.risks`) — and keeps those reasons on the employee (`Employee.alwaysAllowed`, with who and when). From then on a held command of that employee whose every reason is always allowed is answered *allow* by the office at once (audited `highrisk.always_allowed`, with the command; an `agent.permission_decided` event). A command with another reason as well is asked about, with all its reasons shown.

- Only a person who is an owner, only with *allow*, only on a held high-risk request: not a colleague, not a Project Manager acting as the boss, not by editing the employee (403/400; `employees.update` does not take the field).
- Never for the office's own files (the fence) or the release gate, which are held under their own name, and not for requests at the levels below Unrestricted: there the machine sends a fenced command and a high-risk one the same way, so the office cannot tell them apart.
- Taken back in the employee's window (*Permissions → Always allowed, although high-risk → Ask me again*; `DELETE /api/employees/:id/always-allowed[?pattern=…]`, owners only, audited `highrisk.always_forgotten`).
- What is matched is the command's text, as the gate itself matches it: "always allow sudo" lets through any command whose only high-risk part is `sudo`, whatever else it does that is not on the list.

## Testing it

| Test | What it covers |
| --- | --- |
| `packages/orchestration/test/answer-while-link-closes.test.ts` | an answer given while the link is closing is kept and delivered when the machine is back, or given up if it never is |
| `tests/e2e/37-held-through-restart.test.ts` | the office restarted once and twice under a permission request and a question; a denial; a lost link with an answer given meanwhile; a request made while the office is away; the agent away while a question waits; the office away longer than the agent's grace |
| `tests/e2e/38-hook-outlives-agent.test.ts` | the agent restarted under a held high-risk command (the test that showed the command running before the fix), allowed and denied afterwards; the agent away for good: a command refused in bypass mode, other tools and other levels not; the one-time restart of a bypass session with older hooks |
| `tests/e2e/39-stale-hooks.test.ts` | the old process's `SessionEnd` and `Stop` replayed into a restarted session that stands at the trust prompt; a hook that names no start |
| `tests/e2e/40-same-question.test.ts` | asked again while open, asked again after the answer, identical open questions folded at start |
| `tests/e2e/29-terminal-prompt.test.ts`, `04-recovery.test.ts`, `35-unrestricted.test.ts` | the fallbacks: a prompt in the terminal found on the screen, a question announced, a held command refused when nobody answers |

In tests the times are short: `approvalWaitSeconds`, `agentCfg.linkGraceSeconds`, `agentCfg.hookRetrySeconds`, and the office's `hookRejoinMs` / `hookRejoinGraceMs` (the harness's `timings`).

## Limits, plainly

- **A member's computer gets all of this with a desktop app built after 2026-11-11** (the agent is part of the app), and its sessions with their next start.
- **The refusal in bypass mode covers `Bash` only**, and it is a shell command in the session's own settings file: it guards against the office's own restarts, not against whoever owns the machine.
- **A question in the terminal cannot be answered from the office.** Only a permission prompt can.
- **With the agent switched off, an Unrestricted employee cannot run commands** until it is back.
- A request answered in the office while its machine was away is delivered when the machine sends the request again; if the machine no longer holds it (the hook gave up meanwhile), the answer approves nothing: the request is closed as failed and the prompt in the terminal is asked about anew.
- A hook that is retried against an agent that never went away (the connection alone broke) loses its question: the first attempt is reported as abandoned before the second arrives. Not seen; the socket is local.
- When a machine's last tmux session ends, nothing here depends on pane numbers any more (they start again from `%0`); the start's name does that work.

## Seen with real Claude Code

- 2026-11-11, on the office's server: a high-risk command of an Unrestricted employee, held since 17:24, was still held — the same request, open in the office — after the deploy of 17:32 had restarted the office and the agent together. So the hook command's loop runs under Claude Code, finds the agent that comes back, and the office takes the request up again.

- The same request, half an hour after it was asked and with no answer from the owner: refused by the agent through the hook ("no decision in time; the command was refused"), and the session went on.

- 2026-11-11, 20:25:58 UTC, a minute after the owner's switch for Unrestricted was set to off: a command of an Unrestricted employee whose session had been started with the high-risk list was held by the server's agent, answered *allow* by the office at once (`highrisk.not_held` in the audit log, no question), **and ran** — tool started, tool finished five seconds later, the session went on in bypass mode. So an `allow` printed by the hook is what lets a held command run there.

## Not verified with real Claude Code

- That a `deny` printed by the hook in bypass mode is treated as a refusal (the agent has answered in that shape since the level exists — also only run with the scripted worker).
- That Claude Code runs hook commands with a shell in which the loop is valid, and honours the configured time limit while it runs.
- That its `SessionEnd` hook is what arrived late in the live incident of 15:24 UTC (the log shows the typing and the exit).
- What its question dialog looks like in a terminal.

## Money and contacting people: always the owner's (2026-12-17)
The owner's word: *"never let them do, without me, things that spend real money or credits, or send someone emails, i.e. contact anyone — all that with my permission first."* A second list, `OWNER_ONLY_PATTERNS` (`packages/orchestration/src/prompts.ts`), stands in front of **every** employee whatever its level and whatever the high-risk switches say — everyone but the office's own Builder on the office's machine (`unheldBuilder`). It catches commands that **send email** (sendmail, mail -s, swaks, smtp://, smtplib, nodemailer, the mail services' APIs, Amazon SES), **message or post to people** (Telegram bots, Twilio, Slack, Discord webhooks, Facebook/Instagram Graph, X, LinkedIn, WhatsApp, TikTok), **spend AI credits** (OpenAI, Anthropic, Gemini, Replicate, fal, ElevenLabs, Runway, Stability…, and `claude -p`) and **spend money** (Stripe, PayPal, Google Ads, domain registrars, creating a paid server on Hetzner/AWS/GCP/DigitalOcean).

Such a command is held and put to the owner as a request marked **Money or contact** (`Question.ownerOnly`). Unlike the high-risk list:
- it is not let through on Unrestricted or Auto with the high-risk switch off;
- a Project Manager does not decide it (one exception an owner makes: [One script passed on](#one-script-passed-on-2026-12-28-passed-scriptsts)) — not in the boss's place, not handed over, not its own (`answerAsManager`, `handOverToManagers`, `createQuestion`);
- a renting client does not decide it, and a rented employee who "never waits for the office" is held by it all the same (`LaunchSpec.ownerOnlyPatterns`, matched by the machine);
- an owner's *Always allow* does not cover it and is not offered on it (Inbox, Telegram); the whip does not approve it;
- only an owner answers it (`comms.answer` refuses anybody else, a member included).

**A connector's tools too** (2026-12-23). With *Settings → Employees → Employees also get your MCP servers and connectors* on, an employee also has, for example, the owner's own mail. Until then only commands were looked at, so a mail sent through such a tool was held by nobody. `reachesOut` (`packages/contracts/src/reaching-out.ts`) goes by the tool's name: one that sends, replies, forwards, posts, comments, shares, responds, invites or pays is held exactly like such a command, with the same one yes. The request says what the tool was given (whom a mail goes to, its subject and text). One that looks, or writes a draft, is not, and the office's own tools, MEN and the browser are not. A tool whose name does not say what it does is not seen; the standing rule in every employee's instructions covers that. Not held, for example: a calendar event made or changed (its guests may be told), an issue opened, a page published.

- *What the call does not say.* A draft sent by its id can be written anew after the question, and a reply may name only the letter it answers. The request then says so ("It sends a draft: …", "It does not say whom it goes to"), and such a call gets no yes that holds for later: it waits for the owner as long as the hook can wait (`notAllSaid`).
- *Exactly that call.* For a command the description and the timeout do not count. For another tool everything counts: a description may be the text people receive.
- *The machine's agent away.* A session in bypass mode refuses commands then, and since this version every tool of another server too (by the start of its name, the shell has no list), except the office's own, MEN and the browser. This part is in the hook a session is started with: **a session that already runs has it only after its next start.** The rest holds for running sessions too, as soon as the machine's agent is new; on a member's computer that comes with the next app.

**The manager knows what waits** (2026-12-22, `CommunicationHub.managerWaits`). Until then the colleague's manager was not even told, and planned as if the work went on. Now, when a request is put to the owner as *Money or contact*, the manager who would decide it otherwise (`TaskManager.managerForQuestion`: who put the ticket on the board, else the project's own manager) gets one message: whose it is, on which ticket, since when, why it is held, how it begins (300 characters, credentials masked), and that it cannot answer it. The same command asked again within an hour is not told again. If that message cannot be sent, the request is asked and held all the same. Every text a manager is given of a request or a question goes through `hideSecrets` before it is cut (`vault-detect.ts`): what the vault recognises, and beyond it what a command gives as an option (`--client-secret …`, `-u name:password`), webhook secrets and keys in JSON inside quotes. Not recognised: a password with nothing around it that says so (`mysql -pabc`, a bare word). Once the request is decided (2027-01-01, `managerWaitsNoMore`), a notice the manager has not read yet is taken back, and a manager who read it is told who allowed or refused it and when, in their next turn. Before, the notice could reach them after the decision and nothing followed it, so an approved command looked like one that ran in spite of the hold. Nothing about who decides changed: the request carries no `managerId`, stays in the owners' Inbox, and `answerAsManager` refuses it.

**Let approve in the boss's place, a manager is given what already waits** (`waitingFor`): with the answer to `approve_for_boss`, or in a message when an owner switches it on or picks the choice that does. Requests and questions it may decide come each whole, with its `question_id`; past 40,000 characters in all the rest are counted and come with the next call. Apart, in a line or two and with no id, what is an owner's alone: *Money or contact*, and what a manager passed to the boss. An employee that is not a Project Manager decides no requests and is given no list.

What a manager is shown of a request is masked with the vault's own detection as well (`hideSecrets`): the short list used before let a payment key in a command through. Tests: `packages/orchestration/test/owner-waits.test.ts`.

### In a script (2026-12-23)
Until then only the command's own text counted: the same words in a file it starts were seen by nobody. Now the machine's agent reads the scripts a command starts (`apps/host-agent/src/started-scripts.ts`) and applies the same list to them. A match is held like the command itself, on every level, and only an owner decides. For somebody who may release, too: a command that releases and also sends or pays, in its own text or in a script, waits for the owner.

- **What counts as started**: a script given to an interpreter (`bash x.sh`, `python3 x.py`, `node x.mjs`, `php`, `ruby`, `perl`, `npx tsx`…), `source`, a file run by its path, behind `sudo`, `timeout`, `find -exec`, `xargs`, `if`, `for`, `uv run`, `systemd-run`, `tmux new-session` and the like, inside `bash -c '…'` and `$(…)`, after `cd`, through a variable the same command sets, coming in by `<` or `cat x | bash`, into `ssh there 'bash -s'` from a file here, and a file the same command writes first. A file that is only shown, searched, copied, compared, committed or checked (`bash -n`, `node --check`, `php -l`) is not started.
- **Which lines count**: comment lines do not. In a shell script a line made only of `grep`, `rg`, `echo` or `printf` does not either. Scripts that a shell script starts are read as well, three deep and twenty at most.
- **What the owner sees**: *In a script it starts:* with the file, the line number and the line, credentials masked; up to three places.
- **A yes is for the script as it was shown.** Every script that was read is marked with its sha256 (`orch_files`), also the one inside another. Changed while the owner looks: the agent compares again before it lets the call through, does not run it, and the employee is told to run it again so that it is asked about anew. Changed before a late yes is used: as for any named file, below.
- **Each interpreter's own options** (`OPTIONS` in `started-scripts.ts`): which are given a value, which load a file that runs too (`node --import ./x.mjs`, `-r`), which carry the program text itself, which only check. The same letter means different things (`-r` loads first in node and is code in php; `-n` checks in a shell and leaves out `php.ini` in php). After an option of node, tsx, ts-node, deno, bun or PowerShell that is not in the list, the file that follows and the script are both read. (`ts-node -p` is "print"; the project is `-P`. A script named after it is read all the same.)
- **Measured** on four days of real commands (27,337, of which 6,760 start a script that is still there): 11 more would have been held, none of which sent or paid anything as far as the records show: a guard with its mail switched off (3), a payment script against a local stand-in (2), scripts that fill a test office with a line such as "Send …" (6). No command that only read, searched or edited such a file was among them. Reading takes 0.3 ms on average, 24 ms at most in those four days.

**Not seen**, so the rule in every employee's instructions still stands:
- what a script imports or loads (a Python module, a `require`), and what a script that is not a shell script starts;
- `python -m …`, `npm run …`, `make`, and other runners that take their commands from a file of their own;
- a tool or address the script puts together or reads from elsewhere (a setting, a database, a download), and a compiled program;
- a script on another machine or in a container, one that a timer starts, one copied or downloaded by the same command that starts it;
- a program named only by a variable that this command does not set (`$PY x.py`), and a starter that is not in the list (`BEFORE` in `started-scripts.ts`);
- a variable's text beyond 4 KB;
- text after the first megabyte of a script, commands over 64 KB, scripts deeper than three or beyond the twentieth;
- test files (`*.test.*`, `*.spec.*`) given to `node --test`, and `pytest`: they name such tools to test against a stand-in, so a test that really sent something would not be held;
- a member's computer until its app is the version that carries this agent. (Codex's `run_command` goes through the same gate and is covered.)

A false alarm is possible: a script that names such an address and does not use it in this run (a dry run, a local stand-in) is held, because the machine cannot tell. Tests: `apps/host-agent/test/started-scripts.test.ts`, `packages/orchestration/test/owner-only.test.ts`, `tests/e2e/91-owner-later.test.ts`.

### One script passed on (2026-12-28, `passed-scripts.ts`)
A release script that writes the site's mail setting into a file is held as *Money or contact* at every release, although nothing is sent. An owner may let Project Managers decide **that one script of that one employee**. It is the only exception to "always the owner's", and only an owner makes it, on a request they are looking at:

- **In the Inbox**: *Let a Project Manager decide this script from now on* → *Allow, and let them decide it*, with a field for options that may follow the script as well (`--rollback`). **On Telegram**: *Allow; from now on a manager decides* (no field: the script as it was started). Both allow the held call too. `POST /api/questions/:id/answer` with `{decision: 'allow', passOn: {also?}}`; anybody but an owner is refused.
- **Offered only where the script is the whole reason** (`Question.passable`): the command's own text is not on the list, and at most two places in scripts were found (the machine lists three at most, so with three there may be more it does not say). Never for a Project Manager's own request or a rented employee.
- **Kept on the employee** (`Employee.passedScripts`): the script's name, the sha256 of every copy the machine read, how it was started (settings before it, the program, its name, the words after it; `timeout 580` does not count), and the entries of the list that were found in it. `employees.update` does not take it.

**A later request goes to a Project Manager only when all of that is the same** (`passedBy`), and **beside the script the command only looks** (`passableCall`): `cd`, `echo`, `test`, `tail`, `grep`, `git status|log|diff|show|rev-parse` and the like, joined by `;`, `&&`, `||`, `|`; the script's own output kept in a `.txt`, `.log` or `.out` file. The command is read strictly, and what is not understood is an owner's: another program, `ssh`, `curl`, a second script, a loop, `( )`, backticks, `*`, a here-document, a setting such as `PATH` or `NODE_OPTIONS`, another option, an unknown print. So these go to an owner as before: a script changed by a letter, one with a mail or a payment added, another script, another employee, a mail or a payment in the same line. For a changed script the owner may press the same button again; the new version takes the place of the old one.

- The request keeps `ownerOnly` and gets `passed` (who passed it on, and when); `CommunicationHub.ownersAlone(q)` is the one question everything asks. The manager is told why it is held and who lets them decide, and allows or denies it (`answer_team_question`) or hands it to the owners (`escalate_question`). An owner may still answer it. *Always allow*, colleagues, clients and the whip stay out.
- The machine compares the script again before it lets the call through, and a manager's late yes holds as an owner's does: that exact call, once, for an hour. If it came to nothing, the manager is told.
- **Written down** in the audit log: `owner_only.passed_on` (who, which script and prints), `owner_only.manager_decided` for every decision (which manager, whose request, the script, its print, the ticket, who had passed it on), `owner_only.pass_taken_back`. The request itself shows who decided.
- **Taken back** in the employee's window: *Settings → Decided by a Project Manager, although money or contact → Ask an owner again* (`DELETE /api/employees/:id/passed-scripts?script=…`, owners only). At once: what waits for a manager goes to the owners' Inbox, and a manager's yes that was not used yet ends.

**Not covered**: what the script loads from other files, and what it starts that is not a shell script, is not read or compared (as for every script, below "Not seen"); the card and the manager's message say so. The print says that the script is the same, not that the site it releases is: whether a release is approved is the manager's to check.

Tests: `packages/orchestration/test/passed-script.test.ts`, `tests/e2e/99-passed-script.test.ts`.

### Not decided in 15 minutes: the session goes on, the request stays (2026-12-22, `OwnerLater`)
Until then a session stood still at such a call until an owner answered, or for the machine's 30 minutes. Now (`packages/orchestration/src/owner-later.ts`, looked at every 30 s, `Timings.ownerWaitMs`):
- **The held call is refused with "not decided yet"**: it was not run, the request stays open, do only work that does not need the step and does not come after it, or end the turn and wait; do not look for another way. The question keeps its status `open` and gets `goneOn`. It stays in the owners' Inbox and on Telegram.
- **The employee is shown as they are** (working, free), with the small mark *asked an owner* beside the word and on the name tag; not "needs approval". Everything that asks "does this session stand still?" uses `standsStill(q)` (contracts); what lists open requests still lists it.
- **The owner sees** *Asked 2h ago, still waiting*, and beside the ticket whether it was handed in or released since.
- **A yes** (`answer`, the same checks as ever: an owner only) holds for **exactly that call, once, for an hour from the click** (`allowedUntil`). The employee is told, woken if asleep, and asked to check that the step is still right. The next identical call is let through by the office and marked used (`usedAt`); an unused yes closes itself after the hour.
- **A yes that came to nothing is said to both sides** (2026-12-23, T-2238, `OwnerLater.notRun`). Until then the request was only closed under "Allowed", in small words, and an owner took the step for done; when the hour went by the employee heard nothing at all. Now, for a changed file and for the hour gone by:
  - *The owner who allowed it* (`decidedFrom`) is told once, where they did: on Telegram in the employee's bot when they pressed *Allow* there; otherwise in their Inbox under *Waiting for you to act* (*NOT run: what Una was allowed*), until they put it away (the ticket being finished does not clear it), and on their phone when notifications are on, without the command. If Telegram does not take it, it goes to the Inbox. It says why, and whether it is asked about again: by itself in a new request, or only if the employee tries again. The request itself reads *NOT run*.
  - *The employee* is told that the step is not done, and what to do: wait for the new request, or run the same call again if it is still needed and say on the ticket if it is not. After the hour they are woken for it.
  - The same when the machine finds a changed file at the last moment, after the yes: such a late yes was shown as "ran, once" before. Here the refusal itself tells the employee. (Which request the machine is still looking at is kept in memory only: an office restarted in those moments goes on showing "ran, once".)
  - One request is told once (`notRun` is on the question, so a restart does not repeat it). A new request about the changed file is a request of its own. A yes that ends because its ticket was closed is only closed, as before.
- **A no** is told to the employee.
- **"Exactly that call"** is `callMark`: the tool and everything given to it, the folder and the machine, for that employee. Only `description` and `timeout` are left out: they change nothing about what runs.
- **The files the call names have to be what they were** (`apps/host-agent/src/named-files.ts`). The machine's agent, not the employee, marks every file named in the command when it is held (`orch_files`: path and sha256; a file over 16 MB by size and time; a name with no file behind it as "not there") and again when the call is made later. One changed, gone, new or added: the yes is closed, the call is not run, and an owner is asked anew with the reason. The same goes for an identical call that would have joined a waiting request.
- **A log of the system is not compared** (`isSystemLog`, 2026-12-23). `/var/log/mail.log` is written to all the time, so a yes given after the first 15 minutes could never hold for a command that names it, even when it meant the log of another server. Not compared is a file under `/var/log` that is named like a log, is no link and no program, and that the employee's user neither owns nor can write, nor any folder on the way to it. And only where the command does nothing but show it (`withoutPlainReads`, `apps/host-agent/src/plain-reads.ts`): named to a known reader (`grep`, `tail`, `head`, `cat`, `wc`…), at most through more of those, onto the screen, on a line that stands for itself, also in a script the command writes out and starts with `bash`. Everything else is compared, because what the log says may then be run or decide who gets something: `$(…)`, a pipe to anything else, a file it is written to, `&&` after it, `if`, `set -e`, a loop or function around it, a line that is not understood. A command that needs more than a look at such a log has to be decided within the first 15 minutes. The card and the employee are told: "what mail.log says (a log the system writes to all the time)". A request asked before this version is corrected at the next look, while it still waits, by the same rule. What remains: an employee whose user may use `sudo` without a password can write there after all, as it can write anything on that machine; and any user can have a line written to the syslog (`logger`), which then stands on the screen of a command the owner allowed; the card's line is there for that. A script of the employee's that starts the written one (`bash go.sh a.sh`) could take up what it shows: that script is compared itself, and the card says that what it runs is not seen.
- **The owner sees a change before deciding**: every 30 s the office asks the machine for the files of a waiting request (`files.now`), and the card says *Changed since it was asked: pay.sh*. The agent answers only for files it reported itself or that lie in its allowed folders.
- **Where the marks do not reach**, the card and the employee are told so in words (`unsure`), and the employee writes the sha256 of those files on the ticket itself: names the command puts together (`$…`, `*`), what an interpreter's script or module loads (`python -m …`, `bash <file>`) and what any program that is not a known tool of the system runs or loads (the list is `KNOWN` in `named-files.ts`; one warning too many is only a line on the card; what `awk` starts with `system(…)` or a pipe and what `trap` runs later is read as a command, and the value of an option of `sudo`, `xargs`, `env`, `timeout` … is not taken for the program), what is in a named folder (one in `/dev/shm` too; the rest of `/dev` is devices; also the folder the command runs in or goes to, when it is named anywhere but right after `cd`, `pushd` or `-C`, as in `tar c .`), files in more than 8 folders the command goes to, what a project's own scripts run (`npm run …`, `uv run …`, `bun run …`, `poetry run …`), files on another machine or in a container, more than 40 files, a command over 64 KB. A file changed in the instant between the machine's look and the command's start is not seen either.
- **The same call asked again** while the request waits joins it (refused with "already waits", no second request). Anything different is held and asked about as before.
- **The ticket closed, cancelled or deleted**: its waiting requests and unused permissions are closed; a call still held is refused.
- **A restart of the office** changes nothing: all of it is on the question. A machine that sends a call again because the answer was lost gets the same answer; a yes that could not be delivered is not spent. A machine that is out of reach is answered when it is back.

Requests a manager may decide are not touched: they wait as before. **Only for employees in the terminal (interactive `claude`), on a machine whose agent marks the files.** An SDK worker, Codex's `run_command` and an older agent send no marks, and their calls wait for the owner as they always did: the rule was not tried with them, so it is off for them. On a member's own computer it starts with the version of the desktop app that carries this agent. Tests: `packages/orchestration/test/owner-later.test.ts`, `apps/host-agent/test/named-files.test.ts`, `tests/e2e/91-owner-later.test.ts`.

**Reading is not reaching out**: the first night two reviews that only grepped code for `api.openai.com` were put to the owner. So a command counts only when one of its parts starts with a program that can send, post or pay (`mayReachOut`: curl, wget, python, node, mail tools, cloud CLIs, `claude`… past `sudo`, `timeout`, `nice`, variable settings); a grep, cat or loop of them is let through — on Auto with the high-risk switch off it goes on without a question. What a script says that the command starts is looked at too ("In a script", above). What neither shows is not caught here, so every employee's instructions carry the rule too (`systemPromptFor`: ask first, say what it costs or whom it reaches; code against a sandbox or test mode is fine). Sessions started before this are started again once, between turns (`restartDue`: `AgentSession.ownerOnlyHeld`) — not on a machine whose agent is too old to say which hooks it has: such an agent puts the instructions on tmux's command line, and when this went live one employee on such a machine could not be started again ("command too long") and stayed stopped until its machine's app is updated. Tests: `packages/orchestration/test/owner-only.test.ts`, and end to end `tests/e2e/35-unrestricted.test.ts` (with the high-risk switch off, a mail command on Unrestricted is held, marked and denied; 10 of 10). Not verified live with a real held command; the SDK-managed worker has not been checked against it.
