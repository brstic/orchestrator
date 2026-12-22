# Several Claude accounts on one machine

How a machine of the office gets more than one Claude account, how employees are spread over them, and how the office moves an employee off an account that has run out. Read this before touching the accounts code in `packages/orchestration/src/registry.ts` (`addAccount`, `failover`, `onLimitHit`) or `describeAccount` in `apps/host-agent/src/agent.ts`.

_Built on 2026-11-11 on the owner's request: every employee on the server ran on one Claude account, and when it reached its limit the whole office waited for the reset. Why it is built this way: `DECISIONS.md`, "Several Claude accounts". **Run with the scripted worker only — see "Not verified" at the end before relying on it.**_

## The idea in one paragraph

To Claude Code an account is a **config folder**: `~/.claude` by default, any other folder when `CLAUDE_CONFIG_DIR` points at it. Each folder has a login of its own and an allowance of its own. The office keeps, per machine, a list of such folders (`Host.claudeAccounts`); every employee runs on one of them (`Employee.claudeConfigDir`, empty = the machine's default login). When the account an employee runs on is used up and another account **on the same machine** has room and somebody logged in, the office puts the employee on that one and starts their session again there — continuing the same conversation — and tells them to go on with the task they had.

## Adding an account (an owner) — all of it from the office

**Company → AI Providers → Add an account…** on the machine's line (the office's own machines that are online; a member's computer is theirs to arrange). Two kinds:

### A Claude account — signed in to from the window

1. **A Claude account**. The office chooses the folder (`~/.claude-2`, `-3`, …), has the machine make it (mode 700, with `projects` linked to the default account's so that conversations are shared — see "Continuing the conversation") and puts it on the machine's list.
2. The machine starts **Claude Code's own sign-in** for that folder (`claude auth login`, with `CLAUDE_CONFIG_DIR` at the folder) in a terminal of its own. The window shows what that terminal shows and turns the address it prints into a button: **Open the sign-in page** — it opens in *your* browser, on the computer you sit at.
3. Sign in there with the account you want, and **paste the code** the page gives into the window → *Send*.
4. The window says who is signed in. Done: the account takes employees from now on.

Nothing is done on the machine by hand: no folder to make, no `ssh`, no command. An account that is on the list and not signed in (or is to be signed in to as somebody else) has **Sign in…** / **Sign in again…** in its row — the same sheet; so has the machine's default login.

How it is built, and what passes through the office:
- On the machine: RPC `claude.login` (`start` / `screen` / `input` / `stop`) in `apps/host-agent/src/agent.ts` (`accountLogin`). The sign-in runs in a tmux session on **a tmux server of its own** (socket `<the agent's>-login`), so it is never listed, discovered or taken for an employee's session; it is 420 columns wide so that the long address is printed in one piece; it is killed when the sheet closes, when the agent stops, and after thirty minutes if nobody finished it.
- A Claude Code that has no `auth login` (the agent asks its `auth --help` once) is started as it is instead: in a folder nobody is signed in to it begins with its sign-in by itself. The window shows whatever the terminal shows either way, with ↑ ↓ Enter Esc for a choice it may ask for — it does not depend on the exact words.
- In the office: `SessionRegistry.accountLogin`; `POST|GET|DELETE /api/hosts/:id/accounts/login`, `POST …/login/input` — **owners only** (no rule in `access.ts`). The window asks for the screen every second and a half while the sheet is open.
- **What the office handles:** the text of that terminal (the address of the sign-in page, which is not a secret by itself) and the code you paste, on their way between your window and that machine. Neither is stored, logged, audited or sent to anybody else; the audit log says only that a sign-in was started, by whom, for which folder. The login itself — the token Claude Code gets for the code — is written by Claude Code into its own folder on the machine and never leaves it. (Until 2026-11-13 the rule was "the office never sees anything of a login"; the owner asked to do it from the office, and a code typed into a remote terminal passes through whatever shows that terminal.)

### Z.AI — GLM Coding Plan (Claude Code on another service's models)

**Z.AI — GLM Coding Plan**, then the **API key** from z.ai (and, folded away, which of Z.AI's models stand for *opus*, *sonnet* and *haiku*; empty = Z.AI chooses). The office chooses the folder (`~/.claude-zai`), and the machine writes into that folder's own `settings.json`, readable by its user only (mode 600):

```json
{ "env": { "ANTHROPIC_BASE_URL": "https://api.z.ai/api/anthropic", "ANTHROPIC_AUTH_TOKEN": "<the key>", "API_TIMEOUT_MS": "3000000" } }
```

(what Z.AI's own instructions for Claude Code say — <https://docs.z.ai/devpack/tool/claude>; their helper tool `@z_ai/coding-helper` writes the same into `~/.claude`) and marks the folder as set up (`hasCompletedOnboarding` in its `.claude.json`) so that the first session does not stop at Claude Code's first-run screens. A session started with `CLAUDE_CONFIG_DIR` at that folder talks to Z.AI; nobody signs in.

- An employee is put on it **by a person**: their Settings → *Claude account* → **Z.AI**. **The office never moves anybody onto it or off it by itself**: when an account runs out, its people go to another account *of the same service* on that machine (`failover` compares `AccountUsage.provider`). Taking somebody from Claude's models to another service's — or back — is a decision, not housekeeping.
- **The key** goes from your window to the server to that machine, and is written there. It is not kept by the office, not in the audit log (which says that an account was added, of which kind, in which folder), not in any event, and no answer contains it; the list knows the account as "Z.AI · with an API key" and whether a key is set. Changing the key is adding the account again with the same folder.
- No allowance is shown for it: Claude Code reports the 5-hour and weekly figures for a Claude subscription only.
- RPC `claude.provider` (`setAccountProvider`); `SessionRegistry.addProviderAccount`; `POST /api/hosts/:id/accounts/provider` (owners only). The same call with `provider: "custom"` and a `baseUrl` makes an account of any other service that speaks Claude Code's protocol.

### DeepSeek, and OpenAI through a proxy (2026-11-17)

The same kind of account, for the owner's "on another Claude account, on OpenAI, DeepSeek, Z.AI — that they always know everything they need to know" (`docs/CONTEXT.md`): the employee is still **Claude Code**, so the office's hooks, tools, fence and central context are the same whatever model answers.

- **DeepSeek** (*Add an account → DeepSeek*): their API key. DeepSeek answers Anthropic's API itself (their instructions for Claude Code): `ANTHROPIC_BASE_URL` `https://api.deepseek.com/anthropic`, the key as `ANTHROPIC_AUTH_TOKEN`, and — unless the owner names others — `deepseek-chat` for all three of Claude Code's names. Folder `~/.claude-deepseek`; known as "DeepSeek" by its address.
- **OpenAI** (*Add an account → OpenAI — through a proxy*): OpenAI does not speak Anthropic's API, so a proxy on that machine translates — **LiteLLM** or **claude-code-router**, installed and given the OpenAI key there by whoever runs the machine (the office does not install it). The window asks for the proxy's address (`http://127.0.0.1:4000` by default) and the key the proxy expects, and which model names stand for opus, sonnet and haiku (`gpt-…`, as the proxy knows them). **Plain http is allowed only to this machine itself** (localhost, 127.x, [::1]) — nothing leaves the machine unencrypted on the way to the proxy; any other address must be https. Folder `~/.claude-openai`; the folder is marked `ORCH_PROVIDER=openai` in its settings, since a proxy's address says nothing about whose models are behind it.
- As with Z.AI: put there by a person, never moved there or off by the office; failover stays within one service; the key only in that folder (mode 600), nowhere in the office.

### By hand, as before

An account can still be made on the machine (`CLAUDE_CONFIG_DIR=~/.claude-second claude`, `/login`) and an employee put on it in their Settings (*Claude account → Another folder…*). The office moves people *to* an account only when it is on the machine's list, so add it there too: `POST /api/hosts/:id/accounts { "dir": "~/.claude-second" }` puts an existing folder on the list (and changes nothing in it except the `projects` link when it has none).

**Remove from the list** (open the account's row) takes an account nobody is on off the list. Nothing on the machine is deleted.

## Lending an account to another machine (T-1730)

The owner's word (2026-12-20): "redirect Claude and ChatGPT accounts from the server to the other computers and back" — seven employees on a member's computer were at 93 % of its account while an account on the server had most of its week left, and failover moves people only between the accounts of one machine. And, after a first version that had the other machine sign in (2026-12-21): "it has to be copied, and usable at once without any user interaction".

**What an owner does:** Company → AI Providers → open the account's row → **Lend to…** → the machine. Its login is **copied** there into a folder of its own (`~/.claude-N`, or `~/.codex-N` for ChatGPT), ready at once: nobody signs in. From then on it is one more account of that machine: Settings, **Move … to…**, and failover (same service only: Claude ↔ Claude, ChatGPT ↔ ChatGPT) use it like any other. Its row says **Lent from <machine> (<email>)**. **Return** puts its people back on that machine's own login (their sessions start again there), takes it off the list and deletes the folder there. If that copy refreshed last, its login is first copied back to the lender — otherwise the lender would be left with a refresh token that no longer works; until that copy is done (the lender away, or the copy failed) the folder stays (`Host.forget`, `Host.returning`), tried again every minute and when either machine connects. If the copy back keeps failing for a day (a copy that cannot be read or dated, or the lender away all that time — that counts toward the day without an audit line each minute), the owners are told once — "The login copy on <machine> was not removed", with the machine, the folder and the reason, never the login — and the audit stops repeating `account.sync_failed` for it; the folder still stays, and a later success still deletes it (the first failure's time is kept with the return, so a restart does not reset the day). One deletion run per machine at a time, and a run removes from the list only the folders it handled, so a Return made meanwhile is not lost (the reviewer found it; e2e 85 returns two at once). Both directions work: the server lends to a member's computer, a member's computer to the server.

**Kept in step.** Claude Code and Codex refresh their tokens themselves, and a refresh replaces the refresh token: the copy that was not refreshed would be signed out at its own next refresh. So the office keeps the two copies in step (`SessionRegistry.syncLent`, every minute with failover, and when either machine connects): it asks each side how new its login is and a fingerprint (Claude: the access token's `expiresAt`; Codex: `last_refresh`), and when they differ, the newer is copied over the older. A side whose login is gone gets the other's. When a file holds neither (which is newer cannot be told), nothing is copied — `account.sync_failed` "cannot compare, skipped" in the audit — rather than risk writing an older login over a valid one (the project manager's condition, 2026-12-21). Likewise when either side cannot be asked (a timeout, a machine gone between two calls, a file that cannot be read): "no login" counts only when the agent says so (`{ missing: true }`); any error copies nothing (the reviewer's condition). Right before writing, the office checks the loan is still there. Why not "only the lending side refreshes" (the ticket's first idea): Claude Code and Codex refresh by themselves and cannot be told not to; a copy without its refresh token would stop working within hours whenever the lending side does not happen to refresh — not "usable at once and without anybody". So both sides may refresh, and the office carries the result across. A refresh is rare (Claude's access token lasts hours), so the window in which both sides could refresh before the office copies — one minute — is small; if it happens, one side is signed out until the next round copies the winner back to it.

**Where the login goes:** from the agent that has it, through the office's connection to the agent that gets it, in memory: never in the office's database, events, audit or log. The audit says who lent what to which machine, and that a copy was refreshed — never the login.

**Not on a Mac (Claude):** Claude Code on macOS keeps its login in the Keychain, not in a file, so a Claude account cannot be lent from or to a Mac (refused, saying so). ChatGPT (Codex's `auth.json`) can.

**Know before lending** (the owner was told when deciding, 2026-12-20):
- **The allowance is shared.** Both machines draw on the same 5-hour and weekly limits; the figures shown are that account's, reported by whichever side ran last.
- **A login on somebody else's computer** can be read there by anything that runs as that computer's user — and here it is the account's own login, the same as on the lending machine. Lend to a member's computer only what you are content for them to hold; Return deletes it, but a copy made meanwhile is not.
- **The subscription's terms.** Claude's and ChatGPT's consumer plans are for the account holder's own use; using one on several machines of your own is a different matter from someone else's computer. Read the current terms yourself before lending outside the office's own machines.
- **Return deletes this machine's copy, nothing at Anthropic or OpenAI.** If a copy may have been taken, sign the account out everywhere in its settings on claude.ai / chatgpt.com and sign in again on the lending machine.

**How it is built:** `SessionRegistry.lendAccount` / `syncLent` / `returnAccount` / `forgetReturned` (`registry.ts`), `Host.lent` (`LentAccount`: service, from which machine and folder, email, who, when) and `Host.forget`; the agent's RPCs `account.export` (`full: false` — how new and a fingerprint; `full: true` — the file, and for Claude who it is from `.claude.json`) and `account.import` (written whole and renamed, mode 600; a Claude folder is also marked set up, `hasCompletedOnboarding`, with `oauthAccount`, so the first session neither asks to sign in nor shows first-run screens), only into an account folder (`~/.claude…`, `~/.codex…`); `account.forget` deletes only a folder named `~/.claude-…` or `~/.codex-…` (never the defaults), takes a link away without following it, and does not follow `projects`. `POST /api/hosts/:id/accounts/lend { service, fromHostId, fromDir }` → `{ dir, email }` and `POST /api/hosts/:id/accounts/return { dir }` — owners only (no rule in `access.ts`). An ordinary **Remove from the list** refuses a lent account ("Return it instead"). Both machines' agents must be of this version (an older one is told to update its app).

**Checked:** `tests/e2e/85-lend-account.test.ts` 8/8 (with the reviewer's cases: an unreadable side copies nothing; Return after the borrower refreshed gives the lender the newer login first; Return while the lender is away keeps the folder until the lender has it) — a Claude account of one machine lent to another: the same login in the new folder, mode 600, the folder set up with who it is, known as signed in with nobody signing in, the audit and the Inbox line; a refresh on the lender reaches the borrower, one on the borrower reaches the lender, a side whose login is gone gets it back, a login whose age cannot be told is not copied either way, and the login is never in the office's state, events or audit; Return moves the employee back and deletes the borrower's folder, the lender's untouched; refused for a colleague, to the same machine, for an account not on the lender, and for a Mac; a borrower away while the lender refreshes: the lender keeps its login, nothing is copied while it is away, and it gets the new login as soon as it is back (on connect); returned while offline: queued for deletion; a ChatGPT account lent, kept in step and returned the same way. **Not checked:** with real logins (it would copy the owner's), and whether a real Claude Code takes a copied login without asking anything (the files it reads are the ones written; first-run is marked done).

## An account is called by who is signed in to it

Everywhere an account is named — the Claude part of the AI Providers tab, an employee's Settings, the clocks on the wall — it is the **e-mail address** signed in to it (or "Z.AI"), and the folder is the quiet line under the name. The folder alone showed whenever the office did not know who was signed in, which was often: it learned it only from a running session's report, or when somebody pressed Check, and forgot it at a restart. Now the machine is asked (`claude.accounts`: its default login, the accounts on its list and every folder an employee there is on) **when it comes into the office**, when an employee is put on a folder, and after every sign-in; what it says — who, which organisation, which service — is kept with the account's record (`SessionRegistry.noteAccount`, in the store), so it is known after a restart too. An account nobody is signed in to is "Not signed in yet". In an employee's Settings the account is **chosen by that name** from the accounts of their machine (`lib/accounts.ts`: `accountName`, `accountChoices`).

## When an account counts as used up

Two signals, either is enough:

| Signal | Where it comes from | Code |
| --- | --- | --- |
| A window of the status line is at **99 % or more** and its reset time has not passed (5 hours or the week) | Claude Code gives every session's status line the account's `rate_limits`; the host agent passes them on | `SessionRegistry.onLimits` → `exhausted()` |
| **Claude refused a turn** for the limit | The `StopFailure` hook with an error that says rate limit, usage limit or billing | `hook-receiver.ts` → `SessionRegistry.onLimitHit` |

The second exists because the status line does not show every limit (a model's own weekly limit, for one). An account that refused a turn counts as used up until its nearest known reset of a window that is at 90 % or more, or **for an hour** when none is known (`AccountUsage.spentUntil`).

## The move (`SessionRegistry.failover`)

Runs when a report says an account is used up, when a turn is refused, and once a minute (`timings.accountFailoverMs`) — the last because an employee in the middle of a long turn reports nothing.

For every used-up account that has employees on it:
1. The other accounts of **the same machine and the same service** that are not used up **and have room** — below 80 % of their 5 hours and 90 % of their week (**Settings → Employees → "Move them only to an account below"**, `OwnerSettings.accountFailoverRoom`; T-1572) — are asked, right then, whether somebody is logged in (`claude.accounts` RPC). None → everybody stays and waits, as before.
2. Each employee goes to the account with the most room: the higher of its two percentages, **plus ten points for everybody already on it or put there this round**, so that they are spread rather than all put on one. An account no session has reported figures of yet — **or not for two hours** (six until the PM asked for two, 2026-12-19) — counts as 70 % (or its last week, if higher), so one known to have room is chosen first: an account nobody is on reports nothing, and its last figures can be days old (seen live, 2026-12-19: an account shown at 56 % of its week was at 98 % the moment somebody ran on it). The cards of *Move to…* and the lists of *Who is on what* say "as of 2 d ago — may be out of date" for such figures.
3. `employee.claudeConfigDir` changes, and where they came from is kept (`employee.accountHome`). A running session is started again there (`restartForChange`): **at once if they are between turns, otherwise when the turn ends — never in the middle of a tool call** (until T-1572 it was stopped at once); the same tmux session name, the same folder, `--resume` of the same conversation, now with `CLAUDE_CONFIG_DIR` of the new account. If they had a task in hand they get a message: *"Your session was started again because you were put on another Claude account (the one you were on ran out). Go on with T-12 … from where you were."* An employee with no session only changes account; nothing is started for them.
4. An `account.switched` event is written (it shows in the feed: who, from and to which account, until when the old one is out) and an audit entry; and **the owners get one line in the Inbox for the account** — "first@… ran out: 3 employees moved — Alex → second@…, …".

Rules that keep it calm:
- **Nobody is moved twice within ten minutes** (the figures of the new account need a session to report them).
- **Pinned employees are never moved** by the office (`employee.accountPinned`: **Pin** on their line in *Who is on what*); they wait for the reset. An owner's own move still takes them.
- **Back when the first account has room again** (below the same figures, ten minutes after the move at the earliest; `SessionRegistry.moveBack`, each minute): **Settings → Employees → "When their first account has room again"** — *Tell me* (default: one Inbox line per account, once, "first@… has room again — Alex, Noor were moved off it…"), *Move them back by itself* (between turns, `account.switched` with `why: back`), or *Leave them where they are* (as before T-1572). Somebody put on an account by hand meanwhile is not offered back.
- Only accounts on the machine's list or already in use on it are candidates, and only with somebody logged in.
- **Settings → Employees → "Move employees to another Claude account when theirs runs out"** switches it off (`OwnerSettings.accountFailover`, on by default). Off: they wait for the reset.

## Moving people by hand: choosing the account (T-1572)

The owner, 2026-12-19: "right now I can only move them at random; I need to choose which account I move them to". Open an account's row in **Company → AI Providers** → **Move … to…**: who of its people (all ticked at first), and the machine's other accounts as cards — who is signed in, the folder, **the 5 hours and the week, each with when it resets**, and who is on it already; used-up ones last, marked. A click on a card moves the ticked people there (`POST /api/hosts/:id/accounts/move { to, employeeIds }`, owners only → `SessionRegistry.moveTo`): `account.switched` in the feed ("Alex was put on another Claude account (first@… → third@…) by the boss"), and their sessions start again there between turns with the same conversation. Pinned or not, whatever the figures. It does not start the ten minutes of the office's own moves, and clears `accountHome`.

**Let the office choose** (beside it) is the old button: each of them to the account with the most room, as when one runs out, whatever the ten minutes and the setting (`POST …/accounts/move { from }`).

In **Who is on what** the account of a line, or of several ticked, is chosen in a list whose every account says how much of it is used and how many are on it ("third@… — 5 h 20% · week 40% · 2 on it"), and **Pin** on a line pins that employee to their account.

## Continuing the conversation

Claude Code keeps conversations in `<config folder>/projects/<folder name>/<session id>.jsonl`. An account folder made by the office has `projects` linked to the default account's, so `claude --resume <id>` finds the conversation whichever account it runs on. If it does not (a folder made by hand, with a `projects` of its own), the resumed start ends at once; the office already handles that case — "the earlier conversation could not be continued", and the next start is a new conversation in which the task is handed over again.

## Where things are

| | |
| --- | --- |
| The pool, the signals, the move | `packages/orchestration/src/registry.ts` — `addAccount`, `removeAccount`, `checkAccounts`, `onLimits`, `onLimitHit`, `failover`, `accountUsage`, `exhausted` |
| The refused turn | `packages/orchestration/src/hook-receiver.ts` (the `StopFailure` line near the end of `handle`) |
| The minute's look | `Engine.start` in `packages/orchestration/src/engine.ts` (`accountsTimer`) |
| On the machine | `apps/host-agent/src/agent.ts` — RPC `claude.accounts`, `describeAccount` (folder, link, who is logged in — two fields of `.claude.json` — and which service its `settings.json` names); `claude.login` (`accountLogin`), `claude.provider` (`setAccountProvider`) |
| Types | `Host.claudeAccounts`, `AccountUsage.{loggedIn, exhausted, spentUntil}`, `OwnerSettings.accountFailover` in `packages/contracts/src/entities.ts`; the RPC in `protocol.ts` |
| For people | `POST /api/hosts/:id/accounts` (add), `POST …/accounts/check`, `POST …/accounts/move`, `DELETE …/accounts?dir=` — **owners only** (no rule in `access.ts`); `GET /api/usage` as before |
| The window | `ClaudeAccounts`, `AddAccount`, `SignIn` and `ZaiAccount` in `apps/desktop/src/hud/panels/ceo.tsx`; the names in `apps/desktop/src/lib/accounts.ts`; `AccountField` in `team.tsx`; the toggle in `settings.tsx`; the folder field in `team.tsx` suggests the machine's accounts |

## Testing it

- `tests/e2e/25-account-failover.test.ts` — real sessions with the scripted worker in a home folder of its own: adding (folder, mode, link, refusals, owners only); nobody moved while no other account has a login; the move with a running session (same conversation, new `CLAUDE_CONFIG_DIR`, told to go on) and without one; a refused turn with figures that say 5 %; the switch off and on; the ten minutes; the owner's move; removing; a restart.
- `tests/e2e/83-account-choose.test.ts` (T-1572) — an owner moves a chosen employee onto a chosen account and it runs there (and back to the default login; an unknown account 404; owners only); a used-up account's people spread over the two accounts with room, not onto the one at 85 % of its 5 hours, a pinned one stays, one Inbox line; once the first account has room again, the offer, then *by itself* moves them back. Its turn-boundary twin is in `25-account-failover` (Alex, in a long turn, is moved when it ends, not cut off).
- `tests/e2e/13-claude-accounts.test.ts` — the reporting underneath. (2026-12-19: its cases 3 and 4 — the second account's figures — time out on the server, also without T-1572's change; not looked into yet.)
- `tests/e2e/51-account-sign-in.test.ts` — the name known as soon as the machine is in the office; a new account signed in to from the office (the folder, the whole address in one line, a refused code, the right one, nothing left running, nothing typed or shown on the record); the default login signed in to again; owners only; a Z.AI account (the file, its mode, the key nowhere in the office, models added later with the rest of the settings kept, refusals); nobody moved to Z.AI by the office, and an employee put there by hand started with that folder. The scripted worker has `auth --help` and `auth login` (the "code" is the name the account gets).
- The scripted worker (`tests/fixtures/fake-claude.mjs`): an account's figures are `fake-limits.json` in its config folder; the step `limit` ends a turn the way a refused turn ends (`StopFailure`, error `rate_limit`, no `Stop`).

## Which model: a name or an exact version

Wherever a Claude model is chosen — **Hire** (*More options* → Model), an employee's **Settings → Model**, and **Company → AI Providers → Who is on what** (one line, or many in the bar above) — the list has:

- **Default** — whatever the employee's Claude account uses.
- **By name** — Fable, Opus, Sonnet, Haiku: the version that machine's Claude Code picks for the name *now*. It changes by itself when a newer one comes out.
- **Exact version** — Opus 5.6, Opus 5.5, Sonnet 5.6, Haiku 5.5, Fable 5.2 and others: stays on that version until somebody changes it.
- **Another model…** — any full model ID, typed (a model newer than the office's list, say).

An account of another service (Z.AI, DeepSeek…) is offered the names and the typed one only. An employee does the same with `set_model` (`claude-opus-5-6` or "Opus 5.6"; an ID not on the list is refused with the list); `get_team` and the employee's card show what was chosen.

**When it cannot run.** Some versions need a recent Claude Code (Opus 5.6 and Sonnet 5.6: 2.1.354). The list says so beside the version, and choosing it — or moving somebody who has it to such a machine in Settings — is refused: "Opus 5.6 needs Claude Code 2.1.354 or newer, and … has 2.1.353: run "claude update" there, or choose another model". The machine is asked again at that moment (`claude.version`), because Claude Code updates itself. **After `claude update` on a computer with an older app** (its agent cannot be asked again) the old version stands, and so does the refusal, until the agent starts again: quit Orchestrator on that computer and open it (on the office's server this is not needed). Whether an *account* may use a model only Claude knows: when it refuses a turn for the model, the employee's people get "Alex cannot work with …" in the Inbox with Claude's own words, once, and nobody is moved to another model.

`MODEL_VERSIONS`, `modelNeeds` (`packages/contracts/src/util.ts` — a new model is a line there), `assertModelRuns`, `onModelRefused` (`registry.ts`), `hud/model-select.tsx`. Tests: `packages/contracts/test/models.test.ts`, `tests/e2e/19-model-effort.test.ts`, `55-set-model.test.ts`. The words of a refusal come from Claude Code's errors page; not seen live.

## The limit of one model (Fable's)

A subscription limits its strongest model apart from the limit for all models. An account can have room and still refuse every turn of an employee who thinks with Fable. What Claude Code shows then (seen on the owner's server, 2026-11-13):

```
  ⎿  You've hit your Fable limit · resets Nov 19, 1pm (UTC)
❯ /rate-limit-options
  What do you want to do?
  ❯ 1. Stop and wait for limit to reset
    2. Wait here, then continue automatically at Nov 19, 1pm
    3. Switch to usage credits
```

— and the session waits at that menu for ever. (Before this was handled, the office also read that refusal as the **whole account** being used up for an hour and moved people off it.)

**What the office does — the owner's order, 2026-11-13: another model first, another organisation only when no model can.**

1. **Reads the refusal.** From the hook (`StopFailure`: `error` "rate_limit", the shown words in `last_assistant_message`) and, as well, from the screen when the menu stands there (`limitMenuOnScreen`). `limitIn` reads whose limit — one model's ("hit your Fable limit") or the account's ("hit your limit") — and `resetNamedIn` when it lifts ("Nov 19, 1pm (UTC)", "5:30pm (Europe/Belgrade)", an ISO time, epoch seconds). The turn is over: `StopFailure` comes *instead of* `Stop` (the hooks reference says so), and the office now ends the turn on it (it used to wait for a `Stop` that never came, so a restart due for that session — after a change of model, say — waited for ever).
2. **One model's limit:** that model counts as used up **on that account** until then (`AccountUsage.modelWeeks[family]`, `from: "refused"`), not the account. Everybody on that account whose session runs that model is started again — at once when between turns, else at the end of the turn — **on the next model that has room there** (`modelFor`, `MODEL_FALLBACK`: Fable → Opus → Sonnet → Haiku), with the same conversation, and told to go on with what they were doing. Their own setting is not changed: when the limit lifts, their next start is on their own model. The feed says "Alex goes on with Opus: Fable's limit is reached on their Claude account until …"; the profile shows "now on opus (a limit of fable)"; *Company → AI Providers* shows "Fable limit — used up · resets in 6 d" under the account.
3. **No model has room on that account** (or the refusal is for the account itself): they are moved to another account of the same machine and service (`failover`, as before) — where their own model has room, or another one does.
4. **Nothing at all has room:** the menu is answered **"Stop and wait for limit to reset"** — Claude Code goes back to its prompt; audit `limit_menu.answered`. **Never "Switch to usage credits"** (that spends money; the owner's to decide) and never "Wait here" (a turn held for days). A session started again leaves the menu behind with its process.

A window Claude Code reports for one model (`seven_day_<model>` in the status line) counts the same way (`from: "reported"`), and when it is full those on that model go on with the next one. On the owner's server Claude Code reports no such window ("Claude Code reports these limit windows: seven_day" / "five_hour, seven_day" in the service log, each set said once), so there the office learns of Fable's limit from the refusal.

`SessionRegistry.onLimitHit`, `modelFor`, `switchModels`, `limitMenuOnScreen`, `failover`; `limitIn`, `resetNamedIn`, `weekFull`, `MODEL_FALLBACK`; `menuKeys` in `comms.ts`. Tests: `packages/orchestration/test/model-week.test.ts` (the words, the times, the menu's keys), `tests/e2e/53-model-week.test.ts` (reported limit → next model on the same account; the real words and the menu → next model, told to go on, never usage credits; the account's limit → another organisation, where Fable has room again; nothing left → "Stop and wait").

## A project manager moves someone (`set_account`, T-1729)

An owner (2026-12-20, "let the builder make the tool you need"): a Project Manager moves people **before** an account runs out — e.g. two reviewers from an account at 93 % of its week to one at 6 % — instead of waiting for failover at 100 %. The tool `set_account(employee, account, reason)` (`SessionRegistry.managerMove`):

- **Who:** offered to, and allowed for, a Project Manager only (`roleKey` `pm`, not rented out); any other employee is refused ("Only a Project Manager moves people between Claude accounts"). Owners move people in **Company → AI Providers** (above). Not someone on a member's own computer unless the manager is on that member's side, nor in a closed room.
- **Where:** an account of the employee's **own machine** — its folder as `get_usage` names it (`account ~/.claude-2`, or `default` for the machine's own login) — of the **same service** (never Claude ↔ Z.AI, DeepSeek or another; failover's rule), and somebody **logged in to it**, asked on that machine at the moment (`checkAccounts`). The machine must be in the office.
- **Never:** a **pinned** employee ("pinned to their Claude account by an owner (Settings → Claude account): only an owner moves them"), a session a person runs themselves, a Codex employee, a move without a `reason` (eight characters at least). Twenty moves an hour per manager at most.
- **How:** failover's own move (`switchAccount`): `claudeConfigDir` set, `accountHome` cleared (nobody moves them back by themselves), and the session started again on the new account with the same conversation — at once between turns, **at the end of the turn** if not (`restartForChange`), never mid tool call. They are told at the restart, with the reason ("Pia put you on another Claude account (second@…): …").
- **On the record:** `account.switched` in the feed ("Dev was put on another Claude account (first@… → second@…) by Pia: the default login is at 93% of its week") with `reason` and `by` in its data, and an audit entry by the manager with `from`, `to` and `reason`.
- **Choosing well:** `get_usage` shows when each account's figures were reported; an account nobody runs on reports nothing, and its last figures can be days old (seen on 2026-12-19: 56 % shown, 98 % true). Move one person first and read the new figures before moving more.

**Checked:** `tests/e2e/87-set-account.test.ts` 3/3 — offered to a PM only and refused for anyone else; refused for another service (a Z.AI account), an account nobody is logged in to, one the machine does not have, a pinned employee, no reason, the account they are on; a move made mid-turn waits for the turn's end, then the session runs on the new account, with the event, the audit entry and the reason. **Not run** with a real Claude account.

## Employees read it too (`get_usage`)
Every employee has a read-only tool, `get_usage` (2026-12-19, the owner — Project Managers balance models with `set_model`): for every account it gives the machine, the config folder, who is logged in, the 5-hour and 7-day percentages with when they reset, a model's own week where known, whether it is used up (and until when), and which employees run on it. It is the same table an owner gets from `GET /api/usage`; no token, key or session is in it. Who is logged in on a member's own computer is left out for an employee who is not on that member's side, and a closed room's accounts are left out (`AccessRequests.usage`).

## Who is on what (one table, and many at once)

**Company → AI Providers → Who is on what** (owners): every employee on a machine is a line — **Account** (by name), **Model**, **Effort**. Change one line, or tick several (the box in a machine's heading ticks everybody on it) and choose in the bar above to set the same for all of them; an account can be set for many only when they are on one machine. The table edits a draft: **Apply to N** sends it (`PATCH /employees/:id` for each one that differs), and the bar says first how many people and what. A change of account, model or effort starts a running session again with the same conversation — at once if they are between turns, otherwise when their turn ends. `apps/desktop/src/hud/panels/claude-use.tsx`, `lib/who-uses.ts`.

**Hiring** asks for the account too, beside the model and the effort (`POST /employees { claudeConfigDir }`); not named, it is the machine's default login.

## Limits, plainly

- **The same machine only.** An employee is not moved to another machine; accounts of two machines are two pools.
- A member's own computer: the member's accounts are theirs. Owners can add accounts to any machine through the API, but the window offers the office's own machines only; a member has no window for it.
- An API-key account reports no percentages; only a refused turn tells.
- If every account of a machine is used up, everybody waits, as before.
- Each account is somebody's Claude subscription: who may use which account for what is between the owner and Anthropic's terms; the office only starts sessions in the folders it is given.
- SDK-managed workers get `CLAUDE_CONFIG_DIR` like the others; the move was run with interactive sessions only.

## Not verified with real Claude Code

- That `--resume` of a conversation begun on one account continues on another through the linked `projects` folder (if it does not, the fallback above applies: a new conversation, the task handed over again). **Seen on the server, 2026-12-09:** Claude Code asks first — "This session belongs to another account" — and the office answers "Copy to … and continue" (`CLAUDE-CODE-INTEGRATION.md`, start-up questions). Claude Code then confirms ("Copy this session to …?"), answered "Continue"; after that the project manager went on with the same conversation and finished its turn — watched on the server, 2026-12-09.
- The exact text of the `StopFailure` error when a subscription's limit is reached (the office looks for "rate limit", "usage limit" or "billing" in `error` / `error_details`), and whether the status line's percentage reaches 99 before turns are refused.
- That a turn cut off mid-way and resumed goes on sensibly after "go on with T-…".
- **Signing in from the office has never met the real sign-in.** It was built against Claude Code 2.1.323's `claude auth login --help` (which exists, takes `--claudeai`, `--console`, `--email`, `--sso`) and tried with the scripted worker, whose sign-in prints an address and waits for a code. What the real one prints, whether it asks anything before the address (the window has ↑ ↓ Enter Esc for that), whether the code it wants is exactly what the page shows, and whether it exits by itself when done, have not been seen. The first real sign-in is the test; if the window cannot finish it, the old way still works (the command is in the account's record as before).
- **Neither a DeepSeek nor an OpenAI account has run a real session** — no key of either was used. What is written is what their instructions for Claude Code say (DeepSeek's Anthropic endpoint; a LiteLLM / claude-code-router proxy); that the office's hooks give the context on such an account is checked with the scripted stand-in on an account folder set up as DeepSeek's (`tests/e2e/61-context.test.ts`), the folders and refusals in `tests/e2e/51-account-sign-in.test.ts`.
- **A Z.AI account has never run a session.** What is written is what Z.AI's instructions say; that Claude Code started in such a folder goes straight to work — no first-run screen, no question about the key — and that the office's hooks, status line and `--resume` behave there as with a Claude login, has not been seen. Nor has a model name been tried: the three fields are passed on as typed.
- **A real session started again on the next model after a refusal has not been watched** — the words and the menu are the real ones (pasted by the owner from the server), the restart is the scripted worker's. Whether a resumed conversation that was thinking with Fable goes on well on Opus has not been seen. **Seen on the owner's server on 2026-11-13** (Claude Code as installed there): the service log says "Claude Code reports these limit windows: seven_day" — no window for a model's week. So there the office knows of Fable's week only once a turn was refused for it; should a later Claude Code give such a window, the log line changes and the percentage shows by itself.
