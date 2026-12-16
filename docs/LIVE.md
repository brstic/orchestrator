# A turn as it goes

_Built on 2026-12-07 on the owner's request: "as soon as we send a prompt they go into thinking, and sometimes that
lasts very long and none of us knows what is happening — on Rent, on Telegram, and in general. Fix it so we see what
happens with the agents while they work, instead of an endless thinking spinner."_

A turn can think for minutes without running a tool, and then nothing reaches the office: no hook fires. Before this,
whoever waited saw "thinking…" (the office), three dots (the Rent portal) or "typing…" (Telegram), and nothing else —
not whether it was still alive, not what it was at, not that the API was failing and Claude Code was retrying.

Now every running session carries a **pulse** while it is in a turn (`AgentSession.pulse`, `SessionPulse` in
`packages/contracts/src/entities.ts`), and each place that waits on a turn shows it.

## What a pulse holds, and where each part comes from

| Part | Source | Runtimes |
| --- | --- | --- |
| `since`: when the turn began | the `UserPromptSubmit` hook (a turn already under way when the office came up: its first step) | all |
| `steps`, `recent` (the last 6): each tool begun, in words — a command by the words Claude Code gave it ("Run the tests"), else `describeTool` ("Edit src/a.ts", "$ ls") | `PreToolUse` hooks (`stepOf` in `packages/integrations/src/hooks.ts`); the office's own tools are not steps | all |
| `thought`: the last paragraph of the newest thinking of the turn, on one line, at most 400 characters, secrets hidden | the machine's agent reads the end of the transcript with each `PreToolUse` (the same small read as `saying`) and sends it as `orch_thought` (`lastWordsIn` in `packages/execution/src/host.ts`); Codex: the newest reasoning summary (`codex-runner.ts`) | interactive CLI, SDK (its hooks carry the transcript path), Codex when it gives a summary |
| `line`: Claude Code's working line — its word ("Cogitating", or the step of its plan in hand), the time, the tokens (`↓ 3.4k tokens`), the phase ("still thinking", "deep in thought", "thought for 6s", "running tool for 41s") | the session's screen, which the office already has (`term.screen`); `workingLine` in `packages/orchestration/src/pulse.ts` | interactive CLI only (the others draw no such line) |
| `movedAt`: when the token count last changed | the same | interactive CLI |
| `trouble`: the API is failing and Claude Code waits to try again — its own words ("Overloaded · retrying in 12s · attempt 3/10", "No response from the API after 2m …", "Waiting for API response · will retry in 30s") | the screen (`troubleLine`) | interactive CLI |

The thought is only there once a thinking block is finished: Claude Code writes it to the transcript whole, and it is
read with the step after it. A single think of ten minutes shows no thought until it ends — but its working line shows
the time, the tokens and the phase all along, which is what says it is alive.

**How the line is read.** At the bottom of the screen (the last 14 lines with anything on them): a spinner mark, a few
words ending in "…", and in brackets parts split by " · " of which at least one is a duration (`45s`, `2m 05s`,
`1h 2m 3s`), a token count, or "esc to interrupt". A line without such brackets is not taken (a conversation can hold
"…" and brackets). Formats were taken from the installed Claude Code (2.1.337) and older ones seen in terminals; a
screen without the line keeps the last one read (a redraw, a dialog over it).

**What goes out, and how often.** Hooks change the pulse with the session's own update. The screen changes it every
second; what changes in words (the line came, its word or phase changed, the API began or stopped failing) is sent at
once, the time and tokens alone at most every 5 s (`pulseOnScreen` in `registry.ts`), as a broadcast — not stored.
(A session written for another reason carries its pulse with it; the next prompt replaces it.) It ends when the turn has
really ended (`afterTurn`: a Stop the office answers with more work goes on), at an idle prompt, an interrupt by the
owner, or the end of the session.

## Where it is shown

- **Talk** (F, `talk.tsx`): over the live line, the newest thought (italic, a sparkle) — or, when the API is failing,
  that, in amber; on the line itself the turn's clock (since its prompt, no longer since the last step), its steps, the
  tokens and Claude Code's phase when it is not plain "thinking".
- **Telegram** (`telegram-progress.ts`, `progressHtml`; sent by `progress` in `telegram.ts`): a turn that answers
  somebody in a **private chat** and is not done within 3 s gets **one quiet message** (no sound on the phone) that says
  how it goes, drawn with Telegram's HTML. It is looked at every second and edited when something changed (at most every
  2.5 s); the hourglass turns (⏳/⌛) with each edit:
  ```
  ⏳ Kira radi · 1 min 23 s                   ← bold
  ▸ Pokreće npm test                          ← what they do this moment (a file, a command, waiting for Mila…)

  💬 Found it, fixing the validator.           ← what they wrote between steps, as they wrote it
  ┃ 💭 So the second trim drops the domain.     ← their newest thought, a quote in italics, as they wrote it

  ✓ Čita src/login.ts                          ← files and commands as code
  ✓ Menja src/validate.ts
  4 koraka · 8,2k tokena · duboko zamišljen     ← small italics
  ```
  **In the language the person writes in** (`chatLanguage`): each message a person sends in a private chat sets the
  chat's language — Serbian in Latin or Cyrillic letters (by its letters and its small words; Russian is told apart),
  else English; a message that says neither ("ok", a picture) keeps the last. The office's words follow it, and so do
  the steps of the tools it knows: a step carries its tool and target (`PulseStep.tool`, `target`, from `stepTargetOf`
  in `hooks.ts`) and is said anew ("Čita `src/login.ts`", "Pokreće `npm test`"). What comes from the employee — their
  thought, what they wrote, the words Claude Code gave a command (kept in English) — stays as written: the office does
  not translate. The language lives in memory (a restart starts at English until they write again).
  It is **deleted when the answer comes**, so the chat keeps only the answer. A message that has not reached the session
  yet says "Kira prvo završava nešto drugo — tvoja poruka je sledeća." Not in groups: there the employee may answer
  nothing at all. `/status` adds the same block, plain. Should Telegram refuse the HTML, it goes as plain text.
  (First built to come after 20 s and change once a minute, in English; the owner tried it the same day on turns of
  23 s and saw nothing until the answer — hence 3 s and what they do this moment — then asked for a nicer look in the
  language they write in.)
- **Rent portal** (`RentPortal.tsx`, `LiveCard`): while the turn in hand is **the client's own**, the dots under their
  message become a card, **in the language the client writes in** — the same rule and words as Telegram
  (`packages/contracts/src/live-words.ts`), set per conversation by the client's newest message (`langOf` in `rent.ts`):
  ```
  ● ● ●  Razmišlja                         1 min 23 s     ← what they do (or "Radi na tome" while a tool runs)
  ▸ Pokreće npm test                                      ← the step in hand, the command as code
  Found it, fixing it.                                    ← what they wrote meanwhile (`saying`), as written
  ✓ Čita src/login.ts
  ✓ Menja src/validate.ts
  4 koraka · 8,2k napisanih tokena · i dalje razmišlja
  AI servis trenutno sporo odgovara — Kira pokušava ponovo. Ne moraš ništa da radiš.   ← only when it fails
  ```
  The server sends `agent.live` (`rentLive` in `rent.ts`, in `GET /rent/api/me` and `/rent/api/chats/:id`): the clock,
  the counts, `trail` (the last four steps with their tool and target), `lang`, `activity`, `saying`, the phase of a
  long think and `trouble: true`. **Not the employee's thoughts** — they reason over the office's instructions too — and
  not the API's own words (they can name the office's account and its limits); no colleague's name either (what they
  wait for is said as "Čeka", not for whom). The office's own turns show only that the employee works, as before. A
  website's visitors see their own card (below). (`recent`, the steps as words, stays for a portal page opened before.)
- **Website chat** (`EMBED.md`; `ChatView.tsx`, `LiveBubble`; since 2026-12-16, the owner: "on Rent and on Rent for websites,
  like Telegram — I see at once what happens"): while the turn in hand is **that visitor's**, the dots become a card in
  the visitor's language (from their newest messages, as on the portal):
  ```
  ● ● ●  Razmišlja                12 s
  ▸ Pokreće komandu                         ← the kind of step in hand
  ✓ Čita fajl
  2 koraka
  ```
  The server sends `live` with `GET /embed/v1/:key/chat` (`visitLiveOf` → `VisitLive` in `rent.ts`): the clock, the
  count, `lang`, `activity`, the last four steps **by their tool alone** (`trail: [{ tool }]`, said with
  `LIVE_WORDS[lang].plain` — "Reads a file", "Runs a command", "Searches the web"; a step of another tool is only
  counted) and `trouble: true`. **Less than a client gets**, because visitors are anybody on the web: no file, command,
  page or pattern, no tokens or phase, nothing written meanwhile, never a thought. Another visitor gets `live: null`.
  The chat asks every 1.5 s while it is open.
- **The owner's window** (Access → Rent: a client's **Conversation**, and **Who came** on a website; `turn-live.tsx`,
  `TurnLive`; since 2026-12-16): under the conversation whose turn is in hand, the Telegram block in full, in English —
  the employee and what they do, the clock, the step in hand with its file or command, what they wrote meanwhile, **their
  newest thought** (the owner may read it; the client and the visitor never get it), the steps done, the counts, the API
  failing. The conversation is asked every 2 s whether the turn is its own (`answering` in
  `GET /api/rent/clients/:id/chats/:eid` and `GET /api/rent/sites/:id/visitors/:vid`, `RentEngine.answering`); the rest
  is the session's pulse this window already has, so it moves as Talk does.

## Who sees it

Like `saying`: an owner, and whoever may read that employee. For a session on a **member's own computer**, another
colleague — and an owner kept out of a closed room — gets the pulse without its steps and thought (that it works, for how
long, the tokens), and no `saying` either (`sessionFor` in `apps/server/src/access.ts`; before 2026-12-07 a colleague
was sent another member's employee's `saying` as it was). A visitor gets neither.

## Code and tests

- `packages/orchestration/src/pulse.ts` — reading the line and the trouble, building the pulse; `test/pulse.test.ts`.
- `packages/execution/src/host.ts` — `lastWordsIn`, `readLastWords`; `test/last-said.test.ts`.
- `packages/integrations/src/hooks.ts` — `stepOf`, `step` and `thought` of a `PreToolUse`; `test/integrations.test.ts`.
- `hook-receiver.ts` (the pulse through a turn), `registry.ts` (`pulseOnScreen`), `rent.ts` (`rentLive`),
  `apps/server/src/telegram.ts` (`progress`, `endProgress`), `telegram-progress.ts` (`progressHtml`; `test/telegram-progress.test.ts`), `packages/contracts/src/live-words.ts` (`chatLanguage`, `LIVE_WORDS`, `stepWords`, `stepsNow` — shared by Telegram and the Rent portal), `access.ts` (`sessionFor`).
- `tests/e2e/76-embed.test.ts` — a visitor's card, in their language, with no file, command, thought or tokens, none
  for another visitor, `answering` for the owner; `tests/e2e/60-rent.test.ts` — `answering` on a client's conversation.
- `apps/server/test/access.test.ts` — who is sent what; `tests/e2e/59-telegram.test.ts` — the message on Telegram,
  edited and taken away, none for a quick answer; `tests/e2e/60-rent.test.ts` — the client's own turn, in her language, never a thought,
  nothing of the office's turns; UI steps *a long turn in Talk…* and *Rent: …* (`rent-portal-live.png`).
- The scripted worker (`tests/fixtures/fake-claude.mjs`) has `think <text>` (a thinking block in its transcript) and
  `spin <seconds> <tokens> [phase]` (a working line drawn as Claude Code draws it) for these tests.

## Not verified

- The look on a real phone (the HTML was checked against Telegram's documented tags, not seen in the app).

- On a real Claude Code session: the working line and the retry lines were read from the installed CLI's source and from
  terminals seen before, and tested against the scripted worker's copy of them — not yet watched on a real long turn.
  A Claude Code that draws the line differently shows no line (steps, thoughts and the clock still come).
- Whether the token count rises during a long think in every Claude Code version (in some it counts only what is
  written after thinking); the phase ("still thinking", "deep in thought") is drawn either way.
- SDK and Codex workers with a real model (thoughts come only if their hooks carry them).
