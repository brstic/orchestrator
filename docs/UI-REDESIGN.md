# The workspace redesign

_Started 2026-12-16 from the owner's specification ("Orchestrator · Redesign of the workspace", kept outside the repository), with: "don't stop until everything in the UI Redesign Plan is done". Its aim: give work, see who waits for you and check a result from the office without looking for commands; keep the 3D world's character; controls quiet like a good macOS app. When nothing waits, the office looks like a place where people work; when something does, who and why is seen at once._

This page is the rule the office's chrome follows now and the record of the plan's phases. `docs/UI.md` stays the rule for what is *inside* a window (the kit); this page is about what is around the windows, and how windows open.

## What is where now

| Before | Now | Where the old way went |
| --- | --- | --- |
| A "Menu" tile button at the top left (company name), a camera button beside it | **One bar, 48 px**, across the top: the office's name with a small chevron opens **the menu** | The camera: the menu's box ("camera", "first person", "office from above"), and **C** as before |
| A row of pills at the top right: "N here", "x/y working", Inbox, Command | **Office · Tasks · Team** in the middle; **Inbox** (a number only when something waits for a decision) and one blue button, **New task** — **Hire employee** while the office has nobody | "x/y working": Team. Command (G): the menu's box ("tell the office"), and G as before. "N here" stays at the left of the bar while someone else is in (it is sharing with others) |
| Hi-fi and TV in their own bar | Quiet marks at the left of the bar while they play, each saying whose it is: **For everyone · ** the station (the hi-fi plays for the whole office; **Stop for all**), **On this computer · TV** (the TV is this computer's own) | Click: the Hi-fi / the TV; stop and mute stay on the mark |
| The menu: tiles of every window in seven rows, a line about the pointed one | **Four groups in two columns, one under the other** — Projects and You (My room, My character, Settings, Help) on the left, Company (with Access) and Office on the right; on a phone one column (since 2026-12-16: six groups in a grid left Office under a hole beside Projects) — as plain rows; a box that finds **windows, commands, people, projects and tasks** this person may open | Every old name and its other words still find the window (`ALSO` in `lib/menu.ts`: "quest board", "command center", "kanban", "secrets"…). Tasks and Team: the bar (and the menu on a narrow window) |
| Windows as modals over a dimmed office, one at a time | **One small window at the bottom right** (as wide as it asks, 360–480 px; the whole screen under 768), as tall as what it holds but at most three quarters of the screen — a long request scrolls inside it — rounded, 16 px from the edges, the office around it and usable. (On 2026-12-16 the full-height bar at the right became a small window at the bottom right — "the sidebar is awful, bring back the small windows", "bottom right"; a tall permission request still stood the height of the screen — "no right sidebar anywhere, only windows"; moved to the middle it was "it has to be bottom right": so bottom right, never taller than three quarters. The drag to resize went with the edge.) A wide window (the board, Team, a person's whole record, Settings) **floats over the office**: centred under the bar, as wide as it asks (at least 1100 px, at most the screen less 24 px each side), rounded, with the office around it; on a phone it takes the screen under the bar. (Until 2026-12-16 it was the whole width under the bar; the owner: "the whole UI is full screen, I don't like it".) | — |
| No way back: a window opened from another replaced it | **Back**: opening something from inside a panel puts it on top; Back (or Escape) returns to the same list with its filter and scroll (what is under stays mounted, unseen). The bar, the menu and the window keys start over | — |
| Inbox: three tabs (Needs you, News, Answered), 820 px | **Inbox: the queue of decisions only**, oldest first in each group (Permissions, Questions, Waiting for you to act); a click opens the request on top; deciding brings you back to the queue, one fewer | **News** and **Your answers**: links at the Inbox's foot (and in the menu's box) — the same window, Back returns |
| "Approval request" as its own modal; the raw status word in a badge | **The request in the side panel**: who, **Machine**, **Folder** (the task's own copy, else the employee's folder), **Task**, then the whole command, wrapped — never cut. **Allow this once** is the one blue button; Deny is a quiet one; "Look at their terminal first" a link. Decided elsewhere: the buttons go, "Allowed · just now · Confirmed" is said, Back stays | — |
| At the bottom: Chat pill, Feed ticker, a shouting hint ("SPACE RECEPTION — COMPANY OVERVIEW"), the whip in the hint | **One hint** for what is in front of you, 20 px from the bottom, in sentence case: "Ana · F Talk · Space Terminal" | Chat: Enter (as before) or "Office chat" in the menu; what people say still comes and goes at the bottom left. The feed: Inbox → News. The whip: R as before, in Help |
| Answers: "on its way", "arrived" | **Queued · Sent · Confirmed** (and Not delivered, Settled elsewhere, Unknown) — never one for the other; the same words for messages to an employee | — |
| Dark only | **Light and dark**, following the computer until the person chooses (menu: "Appearance: Light / Dark / Match the system"; kept on this computer) | — |

## The visual system

Tokens are in `apps/desktop/src/redesign.css` (loaded after every other stylesheet; only on the office's own page — the root carries `r-ui`, `lib/theme.ts` — so the Rent portal and a website's chat keep their look). The starting values of the specification, both themes:

| Role | Light | Dark |
| --- | --- | --- |
| Background (`--r-bg`) | #F5F5F7 | #151517 |
| Panel, menu, dialog (`--r-surface`) | #FFFFFF | #202023 |
| Text / secondary | #1D1D1F / #57575E | #F5F5F7 / #B9B9C1 |
| Hairline (`--r-line`) / the only edge of a field (`--r-edge`, ≥ 3:1) | #DEDEE3 / #8A8A92 | #39393E / #7A7A83 |
| Primary button | #0064D1 | #0064D1 |
| Link and focus | #005CBE | #72B7FF |
| Selected row | #E6F0FF | #203953 |
| Success / attention / error | #176739 / #885000 / #B42318 | #72D99B / #FFC467 / #FF958D |

The older stylesheets' colours were turned into the same tokens mechanically (`--ink-rgb` for every tint of the text colour, `--accent-rgb`, `--warn-rgb`, `--good-rgb`, `--bad-rgb`, `--deep-rgb`, `--warn-text`, `--bad-text`, `--well`): the dark look stays as it was, the light theme changes them in one place. The system font stack; panel titles 17/22; bar controls 34 px; radius 8 (controls), 12 (menu); motion 100 / 140 / 180 ms, none with reduced motion. Labels over groups are no longer in capitals. Focus: 2 px in the link colour, 2 px off.

What is seen before the workspace is there, while the office starts, is in [START.md](START.md).

## Keys and Escape

Unchanged: walking, Space, F, R, V, B, C, G, Enter, `?`, and the window keys (T, N, M, P, Tab). A window key opens its window afresh (`root`); pressed again it closes it. **Tab** is the overview's key only in the office itself: with a window open, or the focus on a control (the bar, the menu), it moves the focus as everywhere else (`lib/window-keys.ts`, phase 5). **Escape**: the menu first (focus back to the office's name), then a select or picture lying over a window (`data-esc-first`), then Back in the side panel, then the panel; a terminal keeps its own Escape. When the panel closes, the keyboard goes back to what opened it.

## Phase 0 — inventory (2026-12-16)

Every control that was always on screen, by role (O owner, M colleague/member, V visitor), and where it is now:

| Control | Who | Now |
| --- | --- | --- |
| Menu button (company name, "Menu ▾") | all | The office's name in the bar |
| Camera button and its five views | all | Menu box (commands), C; "Command center" is "Office from above" |
| Hi-fi / TV bar | all | Marks at the left of the bar while playing |
| Update ready pill (desktop app) | all | Same, left of the bar |
| "N here" (Visitor · N here) | all | Same, left of the bar, while anybody else is in |
| "x/y working" | all | Team (the bar's view) |
| Inbox with a count | O, M | Same, right of the bar; the count is the Inbox's own list in the Inbox's own scope — the Command center and Company → Now now count in the same scope too |
| Command | O, M | Menu box, G |
| Chat pill (Enter) | all | Enter; menu "Office chat" |
| Feed ticker and the live feed | O, M | Inbox → News; Company → History |
| Walk-up hint with Whip | all | One hint without the whip; R works as before |
| Employee card (bottom right) | all | Unchanged in phase 1 (phase 3 moves it into the person's side panel) |
| Command center list | all | Unchanged in phase 1 (phase 3: Team → Overview) |
| Welcome card (empty office) | O, M | Unchanged in phase 1 (phase 3: the first-run state); the bar's main button is already Hire employee |
| Connection lost banner, door bell, replies, mic pill, toasts | all | Unchanged |

Measured on the starting commit (19e8453, the development office `scripts/dev-office.ts`, Chrome), counting a click or a key as one action: open the task form **3** (menu → Tasks → New task) → now **1** (New task); read a request **2**, and the request opened as a separate modal that closed the Inbox, with no way back → now **2** (Inbox → the request) with Back; talk to someone from Team **3** (menu → Team → Talk) → now **2** (Team → Talk).

## Phases

| Phase | What | State |
| --- | --- | --- |
| 0 | Inventory, starting screenshots, measured flows | Done (above; screenshots in `artifacts/ui-review/`, kept out of git) |
| 1 | Tokens, the bar, the Inbox, a request's detail and Back | Done — see below |
| 2 | New task, Message, attachments, List and Board, Verification | Done — see below |
| 3 | Empty office, Hire, Team, Overview, labels in 3D, terminal | Done — see below |
| 4 | Menu (done early, with the bar), search, settings by scope, collaboration, the game, old paths | Done — see below |
| 5 | Both themes everywhere, every window, keyboard, Electron, performance | Done — see below; the redesign is finished |

### Phase 1, checked

- **Office → Inbox → Permission → Back** in Chrome on the development office: the Inbox opens at the side, the camera does not move; the request shows machine, folder and the whole command; Escape goes back to the queue, Escape again closes it and the keyboard is on the Inbox button again.
- **S04** (two clients, one request): the request open in the browser, decided from another client — the open one turns to "Allowed · just now · Confirmed" without its buttons, the bar's number drops; a second decision is refused by the server ("this request is no longer open", 409).
- **S05**: a question answered with an option goes back to the queue (3 left, the bar says 3); "Your answers" shows it **Confirmed**.
- **S10** (visitor): no Inbox, no New task, "Visitor · 1 here"; the menu's box finds only the windows a visitor may open, people and the shared tasks — no projects, Vault, Machines, nor New task or Hire.
- **S14** (a member's machine dropped, `kill -USR1` on the development office): its employees turn **unknown**, not working, and stay unknown after it is back until the next real signal. Not yet right then: one asleep before stayed "sleeping" — fixed in phase 3 ("machine offline").
- Light theme looked at on the bar, Inbox, request, menu and the board.
- Electron (`tests/ui`, the steps touched): every window opens, renders and closes; every camera from the menu; the Command center's rows; the Inbox from N; answering with an option; the new menu step; Company's number equals the Inbox's.

## Phase 2 — giving work and checking it (2026-12-16)

| Before | Now |
| --- | --- |
| New task: a 760 px modal, a title, a description, two fields side by side, who reviews it in plain view | **A side panel**: "What should be done?" (focused), Description, **Project**, **Assign to**, **Attach**; everything else under **More options** (who reviews it, who helps, acceptance criteria, kind, priority, role hint, depends on, start at once) — the fold names what was changed in it. Above **Create task** one line says where it goes: "In Billing · for Ana · checked, then reviewed by you". The project is the one asked for (a person's own, the board's filter), the only one, or the last one a task was made in on this computer (`lib/task-form.ts`) |
| A double click could send twice (the button was disabled only after the first answer) | A guard set before the first `await`: one press, one task (checked in Chrome: three clicks, one `POST /tasks`) |
| No answer (connection dropped) said only an error | "The connection dropped before the office answered. Looking whether it was created…" → the office's own record decides: "It was created: T-11 · Open" or "It was not created · Try again" (form kept) |
| Files of a new task: uploaded one after another, a failed one only in a toast, the task released anyway | Each file's progress; **Upload failed · Retry** for one; the task is held until every file is there, then released |
| After Create task, the form stayed under the task (Back would open the filled form) | The task **replaces** the form (`navigate(…, 'replace')`): Back goes to what was open before it |
| Tasks: the board only, a long subtitle, its own New task | **Board** first — the columns by stage, each its colour, as before (since 2026-12-16; the owner: "it was better before, the columns and colours") — and **List** beside it (a choice of List is kept on this computer, `orch.tasksView`; `lib/tasks-view.ts`). Filters **Project**, **Person**, **Status** (plus the search, Needs me, Review tasks), **Clear filters** while any is on; "No matching tasks" with Clear filters. Rows grouped by stage — Review, Blocked, In progress, Ready, Backlog, Done (30, then "Show all") —; a row: key and title, who, the project when several are shown, what it waits for, its checks, and its state only when it says more than the group ("Asks you", "Proposed"). New task is the bar's |
| A task's checks: a line in the verdict while in review, and the whole record under the Work tab | **Verification** at the side of every task, folded, open by itself when a check failed: where each result comes from ("The office ran the project's check" with the command, "Reviewed by Ana", "Merged into main"), the result (Passed / Failed · exit 1 · 2 s · 3 min ago), **the reason** — the lines of the output that say what failed (`lib/verification.ts`) —, and **Show log** for the whole output. On a row the same word: Checking (the office's `task.verifying` is newer than its last result), Checks passed, Tests failed, Only parsed, Reported by Ana, Not checked — never Done for something that is not |
| Talk: "Task · verified when done" | "Tracked as a task in Customer Platform · Emma does it · done only once it is checked" — the destination before it is sent |
| A draft in Talk lived as long as the window | Kept per office, writer and recipient for the tab's life (`lib/draft.ts`): switching to somebody else starts from their own draft, never from this one |
| A file in Talk that did not upload: "not sent" | **Upload failed · Retry** for that file alone |

Found on the way and fixed: picking somebody in the assignee field inside a form's label opened the list again over what was under it (the click was also the label's). The suite's "A task has a conversation" step failed on it once More options sat under the field.

### Phase 2, checked

- **S03** (Chrome): three clicks on Create task → one `POST /tasks`, the task opened. A lost answer (the request reached the office, the page was told the connection failed) → "Looking whether it was created…" → "It was created: T-11".
- **S06** (Chrome): Tasks → Status: In progress (6 rows, Clear filters shown) → Board (one column) → List → a row → its detail → Escape: the list again, the filter still In progress, the same 6 rows.
- **S07** (Chrome and Electron): a project's check set to fail, a scripted employee reports the work done → the row says **Tests failed** while the task stays In progress; its Verification is open with "✖ invoice-retry.test.ts › retries once" and the assertion line; Show log holds the rest.
- **S02, S15** (Chrome): a draft for Emma, then Sarah's talk: empty; back to Emma: the draft is there. Track as a task names the project, the person and the check.
- Attachments (Chrome): a file whose upload failed says Upload failed; Retry sent it (ready).
- Electron (`tests/ui`): every window opens, renders and closes; the task form's task is delivered and DONE; dragging on the Board; "A task has a conversation" end to end.
- Unit tests: `task-form`, `verification`, `draft`, `panel-nav` (replace).
- Not done: S03 with a really cut network (the lost answer was simulated in the page); attachments in Talk with a real large file.

## Phase 3 — people and the place (2026-12-16)

| Before | Now |
| --- | --- |
| An empty office: a card with a long text, the same for everyone | **Hire your first employee** — one sentence ("An employee is a real Claude Code session. It works in a folder you choose, on one of your machines."), which machines are connected, **Hire employee**, and **Connect a machine** only while none is. A visitor reads "Nobody works here yet." and nothing to press. Nothing is said before the office has answered with its state |
| Hire: account, model and effort beside the name; the desk tables in the way; the autonomy level as three radio cards | Name and role, then the folder (an existing project there under it), then **one line in plain view**: "Unrestricted — Claude Code checks nothing. Still on: high-risk commands wait for your answer, the project's deny rules, and the fence around the office's own files." (`lib/autonomy.ts`, from the office's real switches), **Change** opens the three. Account, model, effort and the desk under **More options** (open by itself when hired for a clicked desk). One press, one employee; when the office has them, **their conversation opens** (`replace`: Back is what was open before); a refused folder keeps everything typed |
| Team: a grid of cards, each a small dashboard | **A list**: face, name (and whose, on a member's machine), the task or the title, **one state word**, and **Message**. A row opens **the person** at the side |
| A click on someone in 3D: a floating card at the bottom right (`EmployeeCard`) | The **same person panel** as from Team (`hud/panels/person.tsx`): state and what they do, **Message · Terminal · Locate**, what waits for you from them (a click opens the request), what they work on, Project · Machine · Folder, then Full profile, Documents, Start session. A visitor: no Message, no folder |
| "sleeping" / "unknown" for people on a machine that is not connected | **machine offline** — in Team, the person panel, My work, Projects, Talk, and over their head in 3D |
| The Command center only from the camera list | **Team → Overview**: the office from above with Needs you, People and Machines; **‹ Team** (or Escape) puts the camera back as it was and Team again |
| Name tags over each other far away, the near ones and the far ones mixed | **Which tag is shown** (`packages/office-3d/src/labels.ts`), four times a second: the person in focus, then whoever waits for a decision — **never hidden** —, then the nearest. A tag more than 30 % covered by one that matters more fades out (140 ms; none with reduced motion), and comes back only under 8 %; a tag that is shown keeps its place unless the other is a clear metre nearer. A hidden tag is only a tag: the Inbox has every request |
| The terminal's bar: the folder | **The machine** first ("dev-mac", " · Machine offline"), then the folder and branch, who has the keyboard. **The keyboard is let go the moment the connection is**: the page stops taking keys at once (`lib/control.ts`) and keys typed meanwhile were never queued |
| Several people's account, model, effort set together: one toast, three failures at most | **Each row says what Apply did**: "Ana: changed" or "Ana: not changed — why"; what was refused stays as a draft to look at, what was done is cleared |

### Phase 3, checked

- **S01** (Chrome, development office): Hire → a folder outside the machine's roots → the machine's refusal in a toast, **every field kept**, nobody hired; the right folder → **one** employee for two clicks, on Unrestricted, and their Talk opened. The empty office drawn (employees emptied in the page only): owner's text and Hire employee → the hire form; a visitor's sentence.
- **S08** (Chrome): Team → Overview → a request row → its detail → Escape → the Overview → a person row (Locate) → Escape twice → Team, the camera as it was (Management). Tags sampled 30 times over 9 s with the camera still: the only changes followed people walking; the three with a request were never hidden.
- **S09**: the terminal's bar names the machine; losing the connection empties the keyboard state (unit test `control`); visitor: Terminal only watches (Take the keyboard not offered).
- **S14** (Chrome, `kill -USR1`): Mila's three say **machine offline** in Team and over their heads.
- **S16** (Chrome): two people set together, one refused (the answer forged in the page) → "Alex: changed", "Ava: not changed — that model is not offered on this machine", the toast "1 of 2 changed; 1 not — each is said on their row", the draft left only for Ava.
- Light theme: the Team list, the person panel, the hire form — the error toast was dark on dark, the chosen segment and the "online" badge pale: all three now on the theme's colours.
- Electron (`tests/ui`): office loads, every window, the hire form (account/model/effort under More options, the level line, Talk after hiring), hiring for several folders, an employee's settings, a session stopped and started, an empty desk hired for and sat at, who is on what (with "changed" on the row), waiting for a colleague, a background command. Screenshots: `artifacts/ui-review/8689378/S01-S08-S09-S16/after/{1440x900,1024x768}-{dark,light}/`.
- Unit tests: `labels` (office-3d), `control`, `autonomy`, `my-work` (machine offline).
- Not done here: a member's own computer (the person panel and Team as a member were seen only through the visitor and owner); a real network cut for the terminal (the state change is unit-tested, the page's reaction was not watched live).

## Phase 4 — settings, sharing, the game, old paths (2026-12-16)

| Before | Now |
| --- | --- |
| Settings in two groups, "This computer" and "The office" | **This computer** (Appearance, Graphics, Controls, Sound, Sign-in) and **Everyone in this office** (Company, Surroundings, Growth, Employees, Audit log). Above every section of the second group, for whoever may change it: "**Everyone in this office** — what you change here changes for everyone in it, at once." A colleague still reads "These settings belong to the office…" and the controls are off |
| The theme only in the menu's box | **Appearance** in Settings too: Match the system, Light, Dark (no toast: the change is seen) |
| The side panel's width dragged was saved and never read back | It was used again when the page opened (`useSideWidth`, 360–520) — gone with the right edge on 2026-12-16: a window is as wide as it asks |
| An owner changing a member's role closed their window as if they were thrown out (4003): the page showed the owner-token door until a reload with the link | The window is closed with **"come back" (4009)** and comes straight back in **as the new role**; what the new role may not open closes (the front window, what is under it coming forward: `panelsFor`) and the state is the one sent to that role |
| The hi-fi mark: the station and a square | "**For everyone** · the station · Mute · **Stop for all**"; the TV's: "**On this computer** · TV · …" (the TV was never shared — the old tooltip said "for everyone") |
| The city and the gestures only reached by walking or a held key | **Go out to the city** and **Gestures** in the menu's box (with "parachute", "wave", "dance"…) |

Old paths: every name a window had keeps finding it in the menu's box (`ALSO` in `lib/menu.ts`, unchanged since phase 1: "quest board", "command center", "kanban", "secrets"…), and the window keys work as before. The microphone's state was already said in words while it is on, with the key that switches it off.

### Phase 4, checked

- **S10** (Chrome, development office): a member with Projects and the Vault open is made a visitor by an owner → the page is back within seconds as a visitor, both windows closed, no Inbox, no New task; opening the Vault from the store is refused. The e2e test `12-members` checks the close code (4009) and that coming back is the new role (20 of 20 pass).
- **S13** (Chrome): the hi-fi mark reads "For everyone · MansionNET Radio · Mute · Stop for all" (the stream itself was not played on the shared Mac — its state was set in the page; the UI suite plays a local test station end to end).
- Settings in Chrome: both groups, the shared line, Appearance switching to Light at once; the chosen card was dark on light — fixed (`--r-selected`).
- Electron (`tests/ui`): the menu, Settings (owner name, a key binding, graphics quality kept on this computer), Team, right-click menu, the TV and its bar mark, the hi-fi in 3D and from the bar (play, mute, stop for all), My character.
- Unit tests: `side-width`, `visitor-panels` (`panelsFor`).

## Phase 5 — the final pass (2026-12-16)

| Before | Now |
| --- | --- |
| Tab inside a side panel opened the Overview: the keyboard could not get past the first control of a request | Tab moves through the window (S11: ✕ → Details → note → Allow this once → Deny → Look at their terminal, each with the 2 px ring); in the office itself it still opens the Overview |
| Dark: the faint text (times, counts, hints) at 3.1–3.4 : 1 — the dark tokens never defined `--faint`, the scene's #66728a was used | `--faint` #9a9aa2 in dark, #646469 in light: every window ≥ 4.5 : 1 |
| Light: the floor plan's links at 2.0 : 1, "in progress" violet at 2.3 : 1, state badges at 4.3–4.5 : 1 on a grey panel | Links in the link colour, violet #6b3fb8, a badge's tint 10 % instead of 18 % in light (4.9–5.0 : 1) |
| A side panel's content (Overview, Projects, Vault…) a band at the top of the panel at 200 % zoom | It fills the panel's height (`.side … > :is(.pc-tabbody, …, .k-body, form)`) |
| News in the side panel: each piece four lines high (its kind and time beside a wrapped title) | One line each, cut with "…", all of it in the tooltip and a click away |
| A phone (390 px): the bar's name, Inbox and New task over each other; a task 1226 px wide (scrolled sideways, its side cut); a window's tabs past the edge | The bar in two columns; a task stacked — the conversation, then its side — at the panel's width; tabs go to a second line |
| New task pressed again (bar, menu) while the form was open showed the old form — still saying "It was created: T-12" after a lost answer | A new, empty form every time it is opened (`entryKey`, `formSeq`); Back still returns to a form as it was |
| The Overview's people table on a phone or at 200 %: six columns, scrolled sideways inside its frame | Who, the state word whole, the task; what they are doing, the machine and how long are in the person panel a tap away |
| A terminal whose connection dropped said "someone else is typing" — about the keyboard this window had held a second before — and offered Take the keyboard | "No connection — nothing you type is sent", and the keyboard is not offered until the office hears the page again (`controlWords`) |

### Phase 5, checked — the scenarios

Every scenario of the specification, where its evidence is, and what was not done. "Chrome" is the development office in a Chrome tab, "Electron" the UI suite (`tests/ui`, a hidden Electron window of the app's own page).

| | Scenario | Result | Evidence |
| --- | --- | --- | --- |
| S01 | Hire → a refused folder → corrected | PASS | Phase 3: fields kept, one employee for two clicks; Electron "hiring an employee into a folder" passes again in phase 5 |
| S02 | Message → attach → another person → back | PASS | Phase 2: the draft is the writer's and recipient's; no draft crosses over |
| S03 | New task → double click → connection lost | PASS | Through a proxy that really cuts the network (`S03-cut-network`): a double click sends **one** POST; the office makes the task and its answer never comes back → "Looking whether it was created…" → back online → "It was created: T-11", one task. Cut before sending: no POST reaches the office → "It was not created. Nothing was lost from the form · Try again". Found and fixed on the way: New task opened again kept the old form |
| S04 | Two clients, one request, one decides | PASS | Phase 1: the other turns to Confirmed without buttons; a late decision is refused (409) |
| S05 | Question → answer → reconnect | PASS | Phase 1: the Inbox's number follows open requests; Sent and Confirmed apart |
| S06 | Tasks → filter → Board → detail → Back | PASS | Phase 2: the filter, the rows and the place kept; Electron "typing in the search box narrows the list" (15 rows → 1) |
| S07 | Reported done → tests fail → review | PASS | Phase 2: "Tests failed", Verification open with the failing line, Show log |
| S08 | Overview → Locate → camera out → back | PASS | Phase 3: tags steady, waiting people never hidden, Escape order back to Team with the camera as it was |
| S09 | Terminal → Take control → connection lost | PASS | Through the cutting proxy (`S09-cut-network`): with the keyboard taken, the network is cut and the marker, W A S D, Space and F are typed — none reaches any tmux pane, the player and the camera do not move; back online, the same typing reaches the session (positive control). Found and fixed: the bar said "someone else is typing" while offline |
| S10 | Search, a detail opened directly, a role change | PASS | Phases 1 and 4: a visitor's search finds nothing protected; a role change comes back as the new role (4009, e2e `12-members` 20/20) and closes what the new role may not open |
| S11 | Long name → 200 % zoom → Tab to the last button | PASS | At 58d7200 (`S11-windows`, `S11-zoom200`, `S11-phone`): 12 windows at 1440 × 900, 1024 × 768, 1280 × 720, 1920 × 1080, 1440 × 900 at 200 % and 390 × 844, each in both themes — **no sideways scroll of the page and nothing past the right edge**, the last control of each window on screen (144 of 144). Tab with real keys through a request's six controls, the 2 px ring on each, in Chrome and in Electron (`keyboard/`) |
| S12 | Open and close a panel 20 times, change the theme | PASS | Electron, both themes (`S12-panel-cycles`): 20 × bar button and Escape, 40 real T presses (Tasks opened 20 times) — no panel left, nothing under it, the focus back on the button 20/20, the camera's position the same to three decimals (`__orchScene.camera`), no message to the office but presence; five theme changes with Tasks open: the panel stays, the camera does not move |
| S13 | The shared radio, the microphone | PASS | A local test station really streamed to two windows (`S13-real-stream`, two stream requests): both play, both read "For everyone · … · Mute · Stop for all"; Stop for all in one stops both. The TV says "On this computer" (phase 4). **The microphone** with Chromium's test device (`S13-microphone`): holding V — "Talking — people near you hear it. Release V to stop" and sound is sent; let go — it stops and the mark goes. Always on — "… V switches it off"; V — "Microphone off. V switches it on" and nothing more is sent |
| S14 | A host drops during work → back | PASS | Phases 1 and 3: unknown, then "machine offline", until a new real signal; requests not lost |
| S15 | Direct message, then Track as a task | PASS | Phase 2: the destination said before sending |
| S16 | Team, a group change partly refused | PASS | Phase 3: each row says changed / not changed and why |

### Phase 5, checked — the rest

- **Every runtime** (`58d7200/runtimes`, both themes; the development office with `--sdk` and `--codex` and their test fixtures): a Codex-managed and an SDK-managed employee hired beside the interactive ones. Team rows and the person panel are the same as for an interactive one (Message · Terminal · Locate, Start session while asleep); Talk sends and their answer comes back "from their session"; the terminal shows "Codex worker · scoped workspace tools" as a **read-only transcript** with no Take the keyboard (Codex has nothing to type into), and "SDK-managed Claude worker" with Take the keyboard; Leave returns to the office.
- **A real internet station** (`58d7200/S13-internet-station`): one of the built-in stations played from its own address in a window muted at the Electron level, so the shared Mac stayed silent — the bar "For everyone · <the title it was playing> · Mute · Stop for all", still playing five seconds later; Stop for all — the bar goes, the hi-fi idle.

- **A member on their own computer** (`member-own-computer`, both themes; a development office with a member's room and three employees on the member's machine): the bar "Colleague · 1 here", Inbox, New task; Team on Mine shows her three, each "yours"; her own employee's panel has Message · Terminal · Locate, her project and *her* computer; a shared employee shows what waits — a colleague may decide it (`access.ts`, the office is one place); Tasks on Mine her two; New task offers her project and the shared one; Settings: This computer hers, Everyone in this office read-only with the sentence saying so; the menu has My room.
- **The packaged app** (`package/`): `package.mjs --out release-next` and `smoke-package.mjs --out release-next` — 17 of 17, the app starts its own office and shows the new bar and "Hire your first employee". The owner's own app (`release/`) was closed by them and left closed, as they asked.

- **The whole UI suite**: **180 of 180** at 16f55a9 and again at 58d7200. Its first whole run (4aaa5c3) had 175 of 180: all five were the suite's own expectations left over from phase 1 — prompts written in capitals ("SOFA — SIT DOWN", "VAULT — …", "EMPTY DESK", "STAND UP", "SEAT AVA HERE"), now in sentence case on screen, and the task search looking for list rows while an earlier step had chosen the Board. None was a fault of the office, and none predates the redesign (the start commit had none of these screens).

- **Contrast**, both themes (Chrome while fixing, then Electron at 16f55a9, `contrast/run.log`: 25 windows × 2 themes, 50 of 50 pass): dark all ≥ 4.5 : 1 after `--faint`; light all ≥ 4.5 : 1 after the link, violet and badge fixes. Left out on purpose: disabled controls, the terminal, and the hi-fi's disc (a picture, `aria-hidden`).
- **Performance** (Chrome, development office, 14 people, `__orchPerf` over 7 s each): no window 72 fps, worst frame 15.2 ms; a side panel open 72 fps, 15.4 ms — the side panel costs nothing. A wide window covering the office (Tasks): 36 fps, 28.7 ms — on purpose: a covered office is drawn at the resting pace (`drawCap`, `covered`), it is the dim edge around the window.
- **Electron** (`tests/ui`, the steps of what changed): office loads; every window opens, renders and closes (17); the Command center; the Inbox by its key; the menu (20 windows in 6 groups); Mark all read (one line per piece of news, same size on every tab); Tasks search; the Board drag; key binding captured and reset; a task's conversation end to end; Overview search; meetings and the whiteboard; hiring; Team (profile, session stopped and started, interrupt, looks, schedule, archive). Three steps were updated to the new layout: the task search uses the list's rows, "Your answers" is a link at the queue's foot, and windows are opened as the bar opens them (`root`). A partial run's own end-of-run checks ("the clicked answer reached…") fail by design — they need the whole suite.
- **Production build**: `pnpm build:ui` passes; the app is packaged and shipped by `pnpm deploy:server`.
- Unit tests: `window-keys` (failed first: Tab in a window opened the Overview); `pnpm check:changed` 176 of 176.

### The final report

**Modules changed over the five phases**: `apps/desktop/src/App.tsx` (bar, keys, panel host), `redesign.css` (tokens, both themes, phone), `lib/store.ts` (panel stack, Overview from Team), `lib/menu.ts`, `lib/theme.ts`, `lib/visitor-panels.ts`, `lib/task-form.ts`, `lib/verification.ts`, `lib/draft.ts`, `lib/control.ts`, `lib/autonomy.ts`, `lib/window-keys.ts`, `lib/api.ts` (4009); `hud/core.tsx` (bar, menu, workstation bar), `hud/panels/{notifications, question, task, tasks, team, person, settings, claude-use, hire, talk}.tsx`; `packages/office-3d/src/{labels.ts, People.tsx}`; `apps/server/src/{hubs.ts, server.ts}` (rejoin on a role change).

**Removed or moved controls**: the floating employee card → the person panel; New task in Tasks → the bar; the 760 px New task modal → the side panel; account, model, effort and desk on Hire → More options; the three autonomy cards → one line and Change; Team's cards → a list; Settings' two groups → "This computer" / "Everyone in this office"; News and Your answers → links at the Inbox's foot; the Command center → also Team → Overview; the city and gestures → also in the menu's box. Every old name still finds its window in the menu's box.

**Measured before → after** (phase 0's measures are in its section above): contrast of faint text in dark 3.1–3.4 → ≥ 4.5; floor-plan links in light 2.0 → ≥ 4.5; badges in light 4.3 → 4.9; a news row 97 px → one line (≤ 52 px, checked by the suite); a task on a phone 1226 px → 369 px (the panel's width); horizontal page scroll at 390 px and 200 %: none (48 shots); 20 + 20 panel cycles: 0 panels left, 0 camera movement.

**Commands run**: `pnpm build:ui`; `node tests/ui/run.mjs` (the whole suite, twice: 175/180, then 180/180); `UI_ONLY=… node tests/ui/run.mjs --out …`; `pnpm check:changed`; `cd apps/desktop && npx tsc -p tsconfig.json --noEmit`; `node --test apps/desktop/test/{window-keys,panel-nav,control}.test.ts` (each failed first); `node --test tests/e2e/12-members.test.ts`; Electron shots (a hidden window of each size, zoom 1 and 2); a TCP proxy that cuts every connection or lets a request through and drops its answer (S03, S09); a local test radio station (S13).

**Not checked here, and why** (each needs a person or a machine this work does not have):
- *A person's voice into the microphone* — BLOCKED: no one to speak; Chromium's test device went through the same path (permission, capture, sending, the mark). Consequence: how loud or clear a voice comes through is unmeasured. Next: an owner holds V near a colleague once.
- *A member's own computer as a second Mac* — BLOCKED: one Mac; the member's machine was a second host agent with its own name and employees, enrolled like any other. Consequence: a slow or distant link is not covered (S03/S09 cut the network instead). Next: a colleague opens the office from their own Mac.
- *The owner's installed app by hand* — BLOCKED by the owner's own rule: an app they closed stays closed. The same build packaged into `release-next` passed its 17 checks and showed the new bar; the installed app updates itself to 2026.1216.226 when they open it. Next: the owner opens it. **Evidence**: `artifacts/ui-review/58d7200/` (S11, runtimes, a real internet station), `16f55a9/` (S03, S09, S12, S13, contrast, keyboard, member, package), `4aaa5c3/` (the first phase 5 shots), `8689378/`, `661d38a/`, `c07302c/`, `19e8453/` (the start).

## Where the evidence is

`artifacts/ui-review/<commit>/<scenario>/<width>x<height>-<theme>/<stage>.png` with a `review.md` — local only (`.gitignore`): screenshots of a development office, never of the live one. Taken with a hidden Electron window of exactly that size (Chrome on the owner's Mac cannot be set to 1440 × 900).
