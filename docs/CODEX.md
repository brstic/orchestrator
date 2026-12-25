# Codex workers

Codex is a runtime for individual employees and team leads. Codex and Claude employees on the same team use the same conversations, task board, and review workflow.

## TL;DR

**From the office (since 2026-12-16):** Company → **AI Providers** → tab **ChatGPT** → **Connect ChatGPT…** on the machine (it has no Codex: **Install Codex**) or **Add an account…** (another ChatGPT account on it) → open the page, enter the code shown → **Hire a ChatGPT employee**. Nothing to do on the machine, no restart. Several ChatGPT accounts per machine, each employee on one — see [Several ChatGPT accounts](#several-chatgpt-accounts-on-a-machine). See [Connecting ChatGPT from the office](#connecting-chatgpt-from-the-office).

By hand, as before:

1. On the machine that will run the employee, install the Codex CLI and sign in as the host agent’s OS user. For a file-backed login, run `codex -c 'cli_auth_credentials_store="file"' login`.
2. Restart the Orchestrator host agent. In **Machines**, confirm the selected host shows **Codex-managed workers**. If the agent can’t find Codex, set `codexBin` to its absolute path in the host agent’s `config.json` and restart again.
3. Open **Team → Hire**, choose the machine and working folder, then select **More options → Runtime → Codex-managed**.
4. Message the employee from the office. It can list, read, and edit text files in the selected workspace, subject to deny rules, and commit the files it wrote (its `commit` tool). Shell and other Git commands are unavailable — unless an owner gave it **a terminal** (see [A terminal](#a-terminal)).

**If the first turn fails with `model_not_found`**, check [CLI and model compatibility](#cli-and-model-compatibility).

## Connecting ChatGPT from the office

The owner's word (2026-12-16): adding their ChatGPT was "almost impossible" — install a CLI on the machine, sign in there in a terminal with a file-backed store, restart the agent. Now it is one window.

**Where:** Company → **AI Providers** (the tab that was called *Claude*; the menu finds it as "AI Providers", also by "chatgpt"). Its first part, **ChatGPT**, has a line per machine one may set up — for an owner every machine: the office's, their own computer and members' computers (the owner's word of 2026-12-16: "let me install Codex on the other machines too"); for a member their own computer — saying what is there: *Signed in as … · Plus*, *Codex is installed; nobody is signed in*, *Codex is not installed — the office can install it*, or that the machine's app is too old to say. **Connect ChatGPT…** (or *Sign in again…*) opens the sheet; **Hire** on a connected line opens the hire form on that machine with ChatGPT chosen. The second part, **Claude**, is the Claude accounts as before.

**The sheet:**
1. **Install Codex** — only when the machine has none. The agent runs `npm install --prefix <agent home>/codex @openai/codex@latest` in a terminal of its own (no `-g`, nothing system-wide, nothing in the global PATH); the sheet shows its output. A machine without npm says so and names the command to run there. From then on the agent uses that Codex (`resolveCodexBin`: a `codexBin` configured as a path wins while it exists; else the office's own install; else `codex` from the PATH). Closing the sheet does not stop an install (half an install would leave a broken Codex); it ends by itself.
2. **Sign in** — starts by itself once Codex is there and nobody is signed in. It is Codex's own **device-code sign-in** (`codex login --device-auth -c cli_auth_credentials_store="file"`): Codex prints a page (`https://auth.openai.com/codex/device`) and a one-time code; the sheet shows them as **Open the sign-in page** and the code in large type with **Copy**. The person signs in on the page on any computer; Codex finishes by itself — nothing is pasted back, and no local port has to be reachable from the browser (why a device code and not Codex's usual browser sign-in, which waits on `localhost:1455` of the machine).
3. **Signed in**: the sheet says who (*… is signed in (Plus)*) and offers **Hire a ChatGPT employee** and **Sign in with another account**.

The machine can take ChatGPT employees **at once**: the agent's answer carries its runtimes and its `codex` state (`HostInfo.codex`: installed, version, signed in, how, email, plan), and the office writes them on the machine's record — no restart, no reconnection.

**What passes through the office:** the terminal's text (the page and the one-time code, good only for whoever signs in with it, for 15 minutes) on its way to the window. The login is Codex's, in its `auth.json` on the machine; the agent reads from it only the email and the plan out of the ID token's claims (`codexAuth`) — no token is read out, stored or sent. The audit log says that an install or a sign-in was started, by whom, on which machine.

**How it is built:** RPC `codex.login` (`install` / `start` / `screen` / `input` / `stop`) in `apps/host-agent/src/agent.ts` (`codexLogin`, helpers in `codex-account.ts`), on the agent's login tmux server (the one Claude sign-ins use, never taken for an employee's session), one job at a time, put away after thirty minutes nobody finished; `SessionRegistry.codexLogin`; `POST|GET|DELETE /api/hosts/:id/codex/login` — owners on any machine, a member on their own computer (`onOwn` rules in `access.ts`), not a colleague on the office's machines, not a visitor. The window: `apps/desktop/src/hud/panels/chatgpt.tsx`; reading the page and the code: `lib/chatgpt.ts`.

**Checked:** `tests/e2e/79-connect-chatgpt.test.ts` (a fake Codex: without it no ChatGPT employees; with it the sign-in shows the page and the code, ends by itself, the machine takes ChatGPT employees at once, no token in any answer or in the office's state, the audit, a colleague and a visitor refused); `apps/host-agent/test/codex-account.test.ts`; `apps/desktop/test/chatgpt.test.ts`. In Electron on the development office: a machine without Codex → **Install Codex** installed the **real** Codex 0.178.0 from npm into the agent's folder (a throwaway home) → the sign-in started by itself and the sheet showed the real page and a real code; with a login in place the line says *connected*, and **Hire a ChatGPT employee** opened the hire form on that machine with *ChatGPT (OpenAI Codex)* chosen; a member sees only their own computer, a visitor no ChatGPT part. **Not done:** signing in on the page with a real ChatGPT account through this sheet (that is the owner's account), and Codex on a Windows machine.

## Claude or ChatGPT, in the employee's profile

The owner (2026-12-16): "in an agent's profile, set whether they use Claude or ChatGPT". An employee's **Settings** tab
starts its thinking part with **Thinks with: Claude | ChatGPT**; under it, the Claude part (account, model, effort,
level) or the ChatGPT part (account). ChatGPT is not offered — with the reason and **Open AI Providers** — when the
machine has no ChatGPT connected, or for a self-driven employee (a ChatGPT employee works only on what it is given);
the office refuses both on saving too, and a rented employee. Saving a switch starts the session again with the other
one, in a new conversation — at once between turns, else when the turn ends (`restartForChange`, "your runtime was
changed"); tasks and the office's history stay. *More settings* keeps only **How Claude runs** (terminal or Agent SDK).

**Checked:** `tests/e2e/79-connect-chatgpt.test.ts` switches a running Claude employee to ChatGPT (a new
`codex_managed` session) and back (`interactive_cli`), and refuses a self-driven one; `apps/desktop/test/chatgpt.test.ts`
the reasons; in Electron on the development office the choice, the hint, the account field and the save line (the
session there was mid-turn, so its restart was not watched in the window).

## A ChatGPT employee's model and effort

The owner (2026-12-16): "for ChatGPT, make it easy to change models, effort and so on". The ChatGPT part of an
employee's **Settings** (and of **Hire** when ChatGPT is chosen) has **Model** and **Effort** beside the account. The
lists are Codex's own: each machine's agent asks its Codex (`codex app-server`, `model/list`, in a folder of its own
that shares the machine's login — `listCodexModels` in `apps/host-agent/src/codex-account.ts`) and reports the models
with the efforts each takes and Codex's line about each (`HostInfo.codex.models`, `CodexModel`); it asks again when
Codex or who is signed in changes, or after six hours. So only what that machine and plan can run is offered, and the
efforts are Codex's words (low … max, ultra, persistent…), not Claude's five. *Default* is Codex's own choice (named).
A model that no longer takes the chosen effort sends it back to the model's default. A machine with an older app lists
nothing: a model's name can be typed.

The choice wins over the machine's `codexModel` / `codexEffort` in the agent's config, which are now only the default
for employees with none. Switching between Claude and ChatGPT drops the other's model and effort (Opus means nothing
to Codex), unless the same change chooses some. A change restarts a running session ("your model or effort was
changed"). A project manager can change them with `set_model` too, within what that machine's Codex offers.

**Checked:** e2e 79 (the machine's list from a fake Codex's `model/list`; Claude's Opus dropped on the switch; a Codex
effort `ultra` accepted, a malformed one refused; Codex started with `fake-mini` / `ultra`; `set_model` refuses a model
or effort not offered and sets an offered one); the real Codex 0.178 listed through `listCodexModels`; in Electron the
Settings tab with the list. Not checked: a real ChatGPT turn on a chosen model (it spends the owner's plan).

## Pictures

The owner (2026-12-16): "let me make pictures through ChatGPT". A ChatGPT employee has Codex's own image generation
(`features.image_generation=true`; everything else stays off): ask them for a picture ("make a picture of …") in Talk,
on Telegram or on a task. While it is made the live card says **Makes a picture**; when it is done the picture is
**given to you at once** — on their task as evidence, otherwise in their conversation with you (shown as a picture,
with Download), or to the Rent client they are answering — with Codex's own description of it as the caption.

How: Codex saves each picture in the worker's home (`generated_images/<thread>/<id>.png`) and says so in its
`imageGeneration` item. The runner takes it from there only (`imageOf`), copies it to the session's own `images`
folder and calls the office's `attach_file` with that path (`giveImage`). Codex cannot attach files itself; the
server lets a ChatGPT session's `attach_file` through only for a picture there, and the machine's agent gives a ChatGPT
session nothing else (`SECURITY.md`, "Codex workers"). A picture uses the ChatGPT plan's image allowance; when that
is used up Codex says so (`usageLimitExceeded`) and nothing is given.

**Checked:** unit tests (`imageOf`: only its own folder, only a picture, only a finished one); e2e 64 (a fake Codex
makes a picture → `agent.file_given` with an `image/png` and the caption; a picture elsewhere on the machine refused);
a real picture made by the real Codex 0.178 on the owner's ChatGPT, read by `imageOf` (654 KB PNG). Not checked: the
whole way with the real Codex inside the office (it is the same item, read the same way).

## A terminal

An owner's request (2026-12-20): two ChatGPT employees "should be able to use the Codex terminal" — one needed a colleague to run its install scripts, test suite, browser check and git for it, the other a colleague to cut video with ffmpeg.

**Where:** the employee's **Settings** → ChatGPT → **A terminal** (an owner's switch; a colleague sees only whether they have one, and the office refuses `codexShell` from anybody but an owner — `access.ts`). Per employee (`Employee.codexShell`), off by default. Switching it starts their session again ("you were given a terminal").

**What they get:** one more workspace tool, `run_command { command, timeout_seconds? }` — bash, in the folder they work in (their task's worktree when they have one), below the office in priority (`nice -n 10`, as a Claude session), stopped after ten minutes unless they ask for more (at most an hour), the last 48 KB of output and the exit code back. Their other workspace tools stay as they were (`write_file` for what they will `commit`; their own `git` commands work too now).

**Codex's own shell stays off** (`features.shell_tool=false`, approvals `never`, the native sandbox in its scratch folder) and **the runner's stop stays**: a Codex that starts a native command is stopped there (`forbidden`). The terminal is not Codex's shell but the office's tool, so every command passes the office's rules before it runs — the same steps a Claude employee's Bash meets:

1. **The project's and the employee's deny rules** for Bash (`Bash`, `Bash(git push:*)`, `Bash(rm -rf *)`), on every part of a compound command (`bashDenied` in `codex-files.ts`). A rule against all of Bash takes the tool away.
2. **The office's own files** on the machine (the agent's home — every session's folder, its own included — and the office's data where it runs there) and **credential files** (`.env`, keys, `.ssh`, `auth.json`, a Claude or Codex home, names with *secret/token/password/credential*) named in the command: refused at once, nothing asked. As for a Claude employee this reads the paths a command names; a path the command builds itself is not seen — a fence at the obvious way in, not a wall.
3. **The machine's gate**, asked through its agent exactly as a Claude session's hook asks (`hostGate` → `/hook`, a PreToolUse for `Bash`; `HostAgent.localPolicy`): the high-risk list and the owner-only list (money, contacting people), the release gate. A Codex session has no prompt of its own, so what the gate would put to a person is **held on the machine** until an owner (or whoever may decide for that employee — `HELD-REQUESTS.md`) answers **Allow/Deny** in the office, as for an Unrestricted Claude employee (`holdsHere`); an Unrestricted employee the owner does not want held is not held. No answer, or no office: refused.

**The vault:** by name only, as for a Claude session — `$("$ORCH_VAULT" get NAME)` in a command; the session's `vault` helper and its `mcp.json` are written into the session's own folder, and the office answers that helper's `vault_read` for a Codex session only when the employee has a terminal. The model itself still has no `vault_read` (disabled in its configuration).

**The shared machine:** the tool's description and the employee's instructions say it — never search the whole disk, `nice -n 19` for heavy jobs; a refused command is not tried another way.

**Files it made, on a ticket** (2026-12-21, T-1788): with a terminal it makes screenshots and reports, so it gives them itself — `attach_file`, and `files` on `comment_on_task` — **only from the folder it works in** (the session's folder, that folder's repository) and the pictures it makes; not a temporary folder, not the folder a browser saves to, nothing hidden, no credential file (by any part of its name, as `run_command` refuses them: `CREDENTIAL_SEGMENT`), nothing of the office's own (the agent's home, the servers'; the session's own folder included). Codex's own configuration offers it `attach_file` only then (`disabled_tools` in `codexConfig`), and its instructions say to save a file inside the folder first. The server lets those two tools through for an employee with `codexShell` (`fileByCommand` in `mcp-tools.ts`); the machine's agent decides what it reads (`getFile`), whatever the server asks. A file made elsewhere is copied into the folder first.

**Not changed:** web search, Codex's browser and computer use, permission elevation (all off); `get_task_files` (it puts files outside its folder, where it cannot open them); without a terminal, `attach_file` from a path (still only the pictures Codex makes).

**Checked:** `apps/host-agent/test/codex-files.test.ts` (no terminal without the switch; a harmless command in the folder; the office's own files, `.env`, a key, `~/.ssh` refused before anything runs; deny rules and the gate's refusal; a command that runs too long stopped); `tests/e2e/64-codex-runtime.test.ts` through the real agent and office with a fake Codex: `pwd && node --version` runs in the folder; `cat <the agent's config.json>` refused; `git push` held for the owner twice — denied (nothing of it ran) and allowed (it ran); `$ORCH_VAULT` set; without the switch no `run_command`; a screenshot made by a command given from the folder (`agent.file_given`, `image/png`), the agent's `config.json` and a temporary folder refused. `apps/host-agent/test/get-file.test.ts`: from the folder yes; without a terminal no; a temporary folder, another folder, `.env`, a `secrets/` folder, a `…-token.txt`, a folder inside the agent's home refused. **Not checked here:** a real Codex calling it (it spends the owner's ChatGPT plan; tried once on the live office after release — see STATUS).

## Several ChatGPT accounts on a machine

The owner's word (2026-12-16): "the same system as Claude, so it can have multiple accounts" — and AI Providers has two tabs, **ChatGPT** and **Claude** (the choice is remembered on that computer).

- **An account is a Codex home.** The machine's own Codex login (`$CODEX_HOME` or `~/.codex`) is always there; the office adds others as `~/.codex-2`, `~/.codex-3`, … (made with mode 700), on the machine's list `Host.codexAccounts`. Only folders named `~/.codex-<name>` are accepted.
- **The ChatGPT tab** shows each machine (the office's, one's own computer, and for an owner members' computers) with its Codex version and a table of its accounts: who is signed in (the email), the plan, who works on it. **Add an account…** makes the next folder and starts its sign-in; opening a row gives **Sign in…/Sign in again…**, **Move … to <another account>** (everybody on it; their sessions start again there) and **Remove from the list** (nobody may be on it; nothing on the machine is deleted). A machine without Codex has **Connect ChatGPT…** (install, then the machine's own account).
- **An employee works on one account**: `Employee.codexHome` (null: the machine's own), chosen under More options when hiring (**ChatGPT account**, by email) and in their Settings tab (**ChatGPT**). A change starts their session again, as a change of Claude account does. A ChatGPT account belongs to its machine: an employee moved to a machine without that folder is on that machine's own login. **Hire** from a just-signed-in account opens the form with that account chosen (`hire-chatgpt:<machine>:<folder>`).
- **At launch** the office passes the folder (`ORCH_CODEX_HOME`); the agent checks it is an account folder of this user with a login in it (else the start fails with "nobody is signed in to the ChatGPT account … sign in from Company → AI Providers"), and the runner links that account's `auth.json` into the worker's private Codex home — re-pointed when the worker starts again on another account.
- **Not like Claude:** Codex reports no allowance to the office, so there are no meters and **no failover by itself** — when an account runs out, **Move** its people. (Codex's App Server does emit rate-limit updates; reading them into meters and failover is a next step, not built.)
- RPC `codex.accounts` (who is signed in to each folder) and `codex.login` with `dir`; `GET /api/hosts/:id/codex/accounts`, `DELETE /api/hosts/:id/codex/accounts?dir=`, `POST /api/hosts/:id/codex/accounts/move`, `POST /api/hosts/:id/codex/login { op: 'start', fresh | dir }` — owners on any machine, a member on their own computer.

- **Lent from another machine** (T-1730): an owner may have the login of a ChatGPT account copied to another machine, into a folder of its own, kept in step with the original (**Lend to…**, **Return**) — see `ACCOUNTS.md`, "Lending an account to another machine".

**Checked:** `tests/e2e/79-connect-chatgpt.test.ts` adds a second account from the office (`~/.codex-2`, 700, on the list), signs in to it, lists both by email, hires a ChatGPT employee on it, starts them and finds their worker's login linked to `~/.codex-2/auth.json`; the account is not taken off the list while somebody is on it, Move puts them on the machine's own, then it can be; folders that are not account folders are refused; a colleague and a visitor are refused every route. In Electron on the development office (a fake Codex): the ChatGPT tab, **Add an account…** → the code → *codex-2@… is signed in* and the table shows both at once, **Hire a ChatGPT employee** with that account chosen, the account in the employee's Settings, the row's **Move … to …**. Not done with a real second ChatGPT account.

## Set up a host

1. Install Codex on the machine running the Orchestrator host agent. Check that `codex --version` and `codex app-server --help` work as the account that runs the agent. If Codex lives outside that account's PATH, set `codexBin` to its absolute path in the host agent's configuration.
2. Sign in to Codex on that machine. The managed runtime can reuse a file-backed Codex login from the host account's `CODEX_HOME/auth.json` or `~/.codex/auth.json`. For a keyring-only login, sign in using a file-backed store with `codex -c 'cli_auth_credentials_store="file"' login`.
3. Restart the host agent and look for **Codex-managed workers** under **Machines**. In **Team → Hire**, choose that machine and select **Codex-managed** under **More options**. A joined colleague can do this for their own enrolled computer. Their employee uses the login on the machine selected for the hire. Any use of a shared machine uses that machine's login.
4. Talk to the employee in the office. Its workstation shows a transcript. Pause interrupts the active turn. Stop and Start resume the existing Codex thread when its history is available.

Team leads can request `executionMode: "codex_managed"` in `team_hire` on their eligible machines. An unavailable Codex runtime produces a start error. Installations with existing Claude employees keep their Claude runtime selections.

## CLI and model compatibility

The host agent uses the executable configured as `codexBin`, or resolves `codex` from its own PATH. A machine can have several Codex installations. Run `--version` and `app-server --help` against the exact executable the host agent uses. The host capability shown in **Machines** confirms detection. To confirm model compatibility, send a short message through the office and check that the worker replies.

If a signed-in worker gets `model_not_found` or “model is not supported when using Codex with a ChatGPT account,” update the CLI on the worker host or set `codexBin` to a newer installed executable. On macOS, the CLI bundled with the ChatGPT app can be used by pointing `codexBin` at the executable inside the app bundle. If you override the model, set `codexModel` to a model supported by that host’s account and optionally set `codexEffort`.

**Codex 0.178 and later split a `-c` key at every dot, inside quotes too** ("unknown configuration field … for -c/--config", exit 1 before anything starts). A worker's scratch folder is always under a dotted folder (`~/.orchestrator…`), so until 2026-12-16 the runner's `projects."<scratch>".trust_level` stopped every Codex worker on a machine with that Codex — which is what the office installs (`@openai/codex@latest`). No folder is part of a key any more: the scratch folder's trust is a value, `projects={ "<scratch>" = { trust_level = "untrusted" } }` (`codexConfig` in `codex-runner.ts`; checked against the real 0.178 and 0.155 with `config/read`). A machine's agent must be updated for this; an older one keeps failing so. When the app-server stops, its own `Error: …` line (with anything that looks like a key taken out) is now added to the session's end — "Codex app-server exited (1): …" — it was silent before.

After changing the host agent’s `config.json`, restart the host agent, then stop and start the employee so its next turn uses the new executable and settings.

## First release scope

Codex can list, read and write text files in the selected folder or assigned task worktree through its workspace tools, and **commit** them: `commit` (message, paths) makes a local commit of files it wrote itself through `write_file` — never the owner's or a colleague's — with git's hooks and file-system monitor off; nothing is pushed. That is how it finishes a task from the board: the office takes only committed work (`complete_task`). Without it a Codex worker did the work and could only ask the boss to commit (found in the first real run, 2026-12-14). Files are limited to 256 KiB and their parent directories must already exist. The tools reject paths outside the folder, hidden paths, likely credential names, linked paths and the office's own files on the machine. A project or employee deny rule for reading or editing disables the whole corresponding Codex tool, also where the rule names only some paths. A lead’s edit restrictions apply.

The native Codex sandbox can write only to private scratch space. Shell, web search, browser and permission elevation are disabled (a terminal an owner gives is the office's own `run_command`, not Codex's shell — [A terminal](#a-terminal)). The office's own tools are set to approve (`mcp_servers.orchestrator.default_tools_approval_mode="approve"`): with approvals off Codex otherwise reviews each call by itself, and its review turned them away ("Automatic approval review rejected get_team…") — found in the first real run. If Codex starts a command, a web search, an image from the disk or a file change outside its scratch space anyway (a Codex version that ignored one of these switches), the runner stops the worker at once and the office shows why ("session ended (it tried to run a command…)"). Git commits and commands need a separate workflow. The office’s existing task verification rules still apply. Set `codexModel` and optionally `codexEffort` in the host agent’s `config.json` to choose a model and effort available to that host’s account.

## Tried for real (2026-12-14)

On the owner's Mac, with its ChatGPT login, `tests/real/codex.ts` (an office of its own, nothing of the live one) passes 9 of 9 with both Codex CLIs there: Homebrew's 0.155.1 and the one inside the ChatGPT app (0.174.0-alpha). It checks that a worker:

- starts a thread and answers;
- reads and writes files in its folder;
- reaches the office's tools;
- has no shell (it says so);
- resumes the same thread after a stop and remembers;
- finishes a task from the board: done in the folder, committed with its `commit` tool, verified by the office, DONE.

Through the UI, in `scripts/dev-office.ts --codex <bin>`, Team → Hire → More options → Runtime → Codex-managed hired one. A message in the talk window was answered. Its session view showed the transcript (model, tool calls). A task given with Assign task ended DONE, with the commit under Changes.

The packaged agent's workspace tools (`dist/orchestrator-agent.mjs codex-files`) were run under the app's Electron as Node too. Each run spends a few turns of the account's ChatGPT usage.

```
CODEX_BIN=/opt/homebrew/bin/codex node tests/real/codex.ts
node scripts/dev-office.ts --codex /opt/homebrew/bin/codex   # the UI with a real Codex employee
```

Not tried for real:

- a Codex worker on a member's own computer, or on the server (Linux);
- a Codex team lead (`team_hire`);
- the runner's stop at a command — a real Codex never tried one; it said it had no shell.

Automated checks use a fake App Server (`tests/fixtures/fake-codex.mjs`) and validate turn acceptance, thread resumption, host isolation, office tool authentication, the workspace tools end to end, and the stop at a command (`tests/e2e/64-codex-runtime.test.ts`); the file tools and the stop have unit tests (`apps/host-agent/test/codex-files.test.ts`, `codex-runner.test.ts`). See the [implementation plan](plans/CODEX-runtime.md).

## The end of a turn that got lost (2026-12-25)

An idle Codex worker reports nothing by itself (Claude Code does, a minute after it goes idle). So when the end of its turn was lost, the office took it for working and wrote nothing to it: seen once for three and a half hours, with two colleagues waiting. What was found: the connection had dropped a second after the prompt. An end of turn sent into a connection that is dead, before the machine knows it, got no answer in its five seconds and was thrown away. That this is what happened to that worker fits the times; it was not recorded.

- The machine's agent keeps an unanswered `Stop` in its outbox and sends it again; the office ignores an event it already has. For every kind of employee. A computer needs the new agent for it.
- The office writes to a Codex worker that has been out of sight in a turn for five minutes (`CODEX_SILENT_MS`, `comms.ts`): its runner keeps a prompt that comes in the middle of a turn for the next one. Counted from when it was last heard, so a connection that drops again and again does not start the wait anew. Works with an old agent too: seen live on 2026-12-25, when that same worker got the ten messages waiting for it and went on within a minute.
- Tests: `apps/host-agent/test/turn-end-lost.test.ts`, `packages/orchestration/test/codex-silent.test.ts`.
