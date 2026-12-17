# Chat view: the office without the 3D room

_Built on 2026-12-17 on the owner's request: "on the office's address let me sign in to a chat version of this office — a
sidebar on the left, looking like Rent, but with every setting of the office as here, absolutely all of it, and it
should be like Rent, a chat interface."_

`https://<the office's address>/chat` opens the same office as `/`, signed in the same way, with the same API, the same
live connection and **the same windows** — only the 3D room is left out. Code: `apps/desktop/src/chat/` (`ChatOffice.tsx`,
`chat.css`, `chat-team.ts`); the server serves the office's page at `/chat` (`server.ts`, beside the Rent and embed
doors), and the door lets `/chat` through (`door.ts`, `ALLOWED`).

## What is on the page

- **The side bar (left, like the Rent portal's)**: the office's name and *Chat view*, a **3D** button back to the office;
  **New task** and **Inbox** (with the number of what waits for a decision, the same count as the office's bar);
  a box that finds people by name, title or project and windows by name (every word, any order, accents ignored —
  "ceda" finds Čeda); **Team** — everyone not archived, each with their face, a dot (green at work or free, gold waiting
  for someone, red blocked, grey away/offline), what they are doing and their title, or their **new answer** with a blue
  mark (the same "answered you" the office keeps, cleared when the conversation is read); the people who want
  somebody first. Under the team, **every window of the office's menu**, in the menu's own groups (Work: Tasks, Team,
  Inbox; Projects; Company; Office; You — Settings among them), filtered for the role exactly as the menu is
  (`mayOpenPanel`; *My work* and *My room* only for a member, *Arcade* only once it stands). At the bottom: who is
  signed in and a menu — Settings, the office in 3D, and Sign out (for a member; the office's own computer has no
  session to end).
- **Beside it**: the conversation with whoever was chosen — the office's own Talk window (Markdown, files, the live
  line, "as a task", "repeat", the goal, the terminal button) — or whichever window was opened, filling the room right
  of the side bar instead of floating over the 3D. A window opened from inside one (a profile, a task) stacks with
  **Back** as in the office. **Take the keyboard / Open terminal** opens the desk's terminal (the office's
  `Workstation`) in the same place; Escape leaves it.
- **Signed out**, `/chat` shows the office's own door (members sign in with name and password; *I have an owner
  token*); after signing in the page stays at `/chat`. Where there is no door (the office's own computer) the owner
  token is asked for, as at `/`.
- From the office: the menu finds **Chat view** (type "chat view", "sidebar", "2d").

## What it is not

- **Not a second set of rules.** Every request is the office's own (`/api`, `/ws/client`) with this person's own
  credential; roles, the high-risk gate, what a member sees of the others — all as in the office. Nothing was added on
  the server but the page's address.
- **Not for a phone**, like the office itself: the server answers a phone at `/chat` with the "opens on a computer"
  page, and the office's API and live connection stay closed to a phone (`server.ts`, the phone hook). The Rent portal
  stays the only part of the office made for a phone. Open question for the owner: a phone version would need the
  office's API opened to phones.
- **Not the room**: no walking, office chat out loud, whip, radio from where one stands, city — those are of the 3D
  room. The Hi-fi and TV windows are there; the office's sound plays only in the 3D office.

## Tests

- `apps/desktop/test/chat-team.test.ts` — who is listed, and finding by words without accents.
- `tests/e2e/80-chat-page.test.ts` — `/chat` (and `/chat/`) is the office's page with `<base href="/">`, at the office's
  own address and through the door; a phone is turned away.
- Looked at in a browser on a development office (2026-12-17): the owner's side bar, Talk with an employee (a message
  sent and the answer shown), Settings, the Tasks board, an employee's terminal; a colleague's side bar (the windows a
  colleague may open); signing in at `/chat` with a member's name and password, staying at `/chat`.
