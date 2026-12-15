# The workspace redesign

_Started 2026-12-16 from the owner's specification ("Orchestrator · Redesign of the workspace", kept outside the repository), with: "don't stop until everything in the UI Redesign Plan is done". Its aim: give work, see who waits for you and check a result from the office without looking for commands; keep the 3D world's character; controls quiet like a good macOS app. When nothing waits, the office looks like a place where people work; when something does, who and why is seen at once._

This page is the rule the office's chrome follows now and the record of the plan's phases. `docs/UI.md` stays the rule for what is *inside* a window (the kit); this page is about what is around the windows, and how windows open.

## What is where now

| Before | Now | Where the old way went |
| --- | --- | --- |
| A "Menu" tile button at the top left (company name), a camera button beside it | **One bar, 48 px**, across the top: the office's name with a small chevron opens **the menu** | The camera: the menu's box ("camera", "first person", "office from above"), and **C** as before |
| A row of pills at the top right: "N here", "x/y working", Inbox, Command | **Office · Tasks · Team** in the middle; **Inbox** (a number only when something waits for a decision) and one blue button, **New task** — **Hire employee** while the office has nobody | "x/y working": Team. Command (G): the menu's box ("tell the office"), and G as before. "N here" stays at the left of the bar while someone else is in (it is sharing with others) |
| Hi-fi and TV in their own bar | Quiet marks at the left of the bar while they play — they play for everyone | Click: the Hi-fi / the TV; stop and mute stay on the mark |
| The menu: tiles of every window in seven rows, a line about the pointed one | **Six groups** — Projects, Company, Access, Office, Settings, Help — as plain rows; a box that finds **windows, commands, people, projects and tasks** this person may open | Every old name and its other words still find the window (`ALSO` in `lib/menu.ts`: "quest board", "command center", "kanban", "secrets"…). Tasks and Team: the bar (and the menu on a narrow window) |
| Windows as modals over a dimmed office, one at a time | **One side panel** at the right (400 px; 360–520 by dragging its left edge; 360 under 1280 px; the whole width under 768): the office stays in view and usable. A wide window (the board, Team, a person's whole record, Settings) is **a view of its own**, the whole width under the bar | — |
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

## Keys and Escape

Unchanged: walking, Space, F, R, V, B, C, G, Enter, `?`, and the window keys (T, N, M, P, Tab). A window key opens its window afresh (`root`); pressed again it closes it. **Escape**: the menu first (focus back to the office's name), then a select or picture lying over a window (`data-esc-first`), then Back in the side panel, then the panel; a terminal keeps its own Escape. When the panel closes, the keyboard goes back to what opened it.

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
| 2 | New task, Message, attachments, List and Board, Verification | Next |
| 3 | Empty office, Hire, Team, Overview, labels in 3D, terminal | — |
| 4 | Menu (done early, with the bar), search, settings by scope, collaboration, the game, old paths | — |
| 5 | Both themes everywhere, every window, keyboard, Electron, performance | — |

### Phase 1, checked

- **Office → Inbox → Permission → Back** in Chrome on the development office: the Inbox opens at the side, the camera does not move; the request shows machine, folder and the whole command; Escape goes back to the queue, Escape again closes it and the keyboard is on the Inbox button again.
- **S04** (two clients, one request): the request open in the browser, decided from another client — the open one turns to "Allowed · just now · Confirmed" without its buttons, the bar's number drops; a second decision is refused by the server ("this request is no longer open", 409).
- **S05**: a question answered with an option goes back to the queue (3 left, the bar says 3); "Your answers" shows it **Confirmed**.
- **S10** (visitor): no Inbox, no New task, "Visitor · 1 here"; the menu's box finds only the windows a visitor may open, people and the shared tasks — no projects, Vault, Machines, nor New task or Hire.
- **S14** (a member's machine dropped, `kill -USR1` on the development office): its employees turn **unknown**, not working, and stay unknown after it is back until the next real signal. Not yet right: one asleep before stays "sleeping" — phase 3 (Team's words).
- Light theme looked at on the bar, Inbox, request, menu and the board.
- Electron (`tests/ui`, the steps touched): every window opens, renders and closes; every camera from the menu; the Command center's rows; the Inbox from N; answering with an option; the new menu step; Company's number equals the Inbox's.

## Where the evidence is

`artifacts/ui-review/<commit>/<scenario>/<width>x<height>-<theme>/<stage>.png` with a `review.md` — local only (`.gitignore`): screenshots of a development office, never of the live one. Taken with a hidden Electron window of exactly that size (Chrome on the owner's Mac cannot be set to 1440 × 900).
