# Alive v2 — visits the office carries through

The owner's plan *"Alive Engine v2 — an office that remembers what it started"* (2026-12-16) asks for employees who
do not only move nicely but **follow something through**: one goes over to a colleague with news, is interrupted on the
way when the colleague gets urgent work, turns back, and comes again later — the news said once, only when there, the
same in every window, without asking a model for every step. This page is what of that plan is built, how it works,
and what is not built yet. `ALIVE.md` is v1 (free time, the body); v1 runs unchanged next to this.

**State: in use, behind a switch that is off until an owner turns it on.** Settings → Employees → *Alive v2 (in development)*
(`OwnerSettings.aliveV2`, absent = off). Off, v2 only watches: it works out what it would do and keeps a log without
any text (`GET /api/alive`), and changes nothing in the office.

## What it does (on)

1. **A reason, from what really happened.** An employee's task was finished (DONE) or handed to review in the last 30
   minutes, in a project a colleague has also worked on this week: that is news for the colleague
   (`AliveDirector.candidates`) — not a finished review (its verdict reaches the author through the office), and not
   "ready for review" to the colleague who reviews it (asked already); seen live 2026-12-19, such news was skipped three
   times to every once it was taken. The office has its own sentence for it — *"Bo, "Checkout" is done."*; whether the
   employee goes, and in what words, is its own model's choice on *Natural* and *Social* ("Who decides" below).
2. **Who is free** is one check for everything (`alive/policy.ts`, `unavailable` / `visitRefused`): free time on,
   talking on breaks on, not let go, not rented, session up, not in a meeting, not working, no task going, not waiting
   on somebody, not on its way to a person, not already in a conversation, somebody in the office who would see it, and
   both in the same room (the office's own, or one member's own computer). News and small talk also wait while either
   holds a long conversation that is no longer cached (`Mind.tooDear`, `EFFICIENCY.md`; not on *Calm*). It answers with the reason why not.
3. **What matters** (`alive/attention.ts`): each reason has points (a kept promise 80, news 60, a direct question 60, a topic 40, a pause
   15), staying quiet is worth 20 and always possible, the same pair lately −35, up to +12 for having waited long. Each
   employee weighs its best three free reasons; one meeting per pair, nobody in two; the office's list order never
   decides (ties: who waited longest, then ids). At most **one new visit in 15 s** in the whole office.
4. **A visit is a little state machine** (`alive/intent.ts`): proposed → reserved → walking → arrived → speaking →
   done, or deferred / cancelled. Every change is a new `revision`.
   - **walking**: one window — given a *lease* — says when the walker is there (`alive.arrived {intentId, revision,
     leaseId}`); the window is one that is in use (`here`) and sees that room, the same one every time (lowest id).
     Visitors' windows are never given it. No window: it does not set off.
   - **arrived** counts only from the window holding the lease, for this revision, within 30 s; the window reports when
     the walker has stood within 0.45 m of the place for 250 ms (`People.tsx`).
   - **speaking**: the office checks once more that both are still free, then says the line in the office chat
     (`officeChat.say`) and remembers it was said (cause + colleague: said once). The speaker stays while the line is
     read (`speakHold`, 4–9 s), then goes on its way. Interrupted now, it is over — never said a second time.
   - **heard** (2027-01-01): the colleague gets what was said at their desk (`officeChat.visited`). A question (a line
     with a question mark) is answered out loud in one turn of theirs, taken from the same hourly budget; the visitor
     stays up to 30 s for it and is told the answer in its next turn. News, and a question past the budget, on *Calm*, or
     to somebody whose long conversation is no longer cached, is read in a turn they have anyway (`fyi`). A coffee is
     answered with a nod. Before, only the people watching saw the line: an offered hand was never answered.
   - **deferred**: either got work (or anything in point 2) on the way. The visit is kept (45 min at most, 4 tries at
     most) and taken up again no sooner than a minute later, when both are free — the same visit, the same sentence, a
     new revision and a new lease. A right that is gone (let go, switched off, different rooms) cancels it.
5. **Across a restart** the visits under way and what was said to whom (6 hours) are kept in the store's key-value
   part (`alive.v2`, never sent to windows). At the first look after a restart a visit that was on its way is put off
   (its window and lease are gone) and taken up again like any other; one that was being said is over; the news
   already said is not brought again.
6. **Every window draws the same**: `Employee.alive` is an `AliveCue {id, revision, action: walk|speak|return,
   targetId, holder, leaseId}`. `walk`/`speak`: the walker's place is beside the colleague's chair, facing them (one key
   for walking and speaking, so no second walk). `return`: for 4 s after a deferral — the walker slows to a stop, turns
   on the spot (0.7 s) and walks back to what the picture shows. Before setting off it turns toward where it goes
   (0.4 s). While a visit is under way v1 does not ask that employee about its free time, and it is not sent on a break.

## Other reasons (2026-12-16)

Besides news and promises the office finds, from real state (`AliveDirector.socialReasons`):

- **A hand offered** (`question`, 60): a teammate's task went BLOCKED in the last two hours — a free colleague on the
  same project goes over: *"Bo, I saw "Checkout" is stuck — want a hand?"* The stuck one usually waits on an answer;
  that does not count against being visited for this (it does for anything else).
- **Small talk** (`topic`, 40): somebody who has had nothing social for 20 minutes, to a teammate about the task they
  work on: *"Bo, how is "Checkout" going?"* — once a day per task.
- **A coffee** (`pause`, 15 — so only a sociable one who has waited, or two who know each other, gets past silence):
  two teammates both with nothing social for 20 minutes: *"Bo, coffee?"* — the colleague nods, and once it has been
  said both go to the break room for coffee (`doing: break, coffee`). Once every three hours per pair at most.

On Natural and Social the employee is asked about these as about news (the question says what the reason is).

## Promises

An employee can promise a colleague to tell them something in person when it holds — the plan's *"I'll let you know
when the test passes"*: the MCP tool **`promise_to_tell {colleague, task, when: done | check_passes}`**
(`alive/commitments.ts`, `AliveDirector.promise`). It is offered only while v2 is on.

- The office keeps it (open, two days at most; five open per employee) and looks at the task on every tick: *done* holds
  when the task is DONE; *check_passes* when its own check passed (`evidence.verification.passed`) or it is DONE.
- When it holds it is **ready**, and the strongest reason there is (80 points, before news); the employee walks over
  as in any visit and says *"Bo, as promised: "Checkout" passed its check."* Plain news about the same task to the same
  colleague is left to the promise, so it is never said twice in two ways.
- Interrupted, the promise goes back to ready and the visit is kept; said, it is **delivered**. Ready but never said
  in six hours, it runs out; a task that is gone cancels it. Promises are kept across a restart like the visits.
- Refused, with the reason, when: v2 is off, the colleague is not known or works in another room, the task is not known,
  the condition holds already (then: tell them now), or the employee has five open.

## Glances

Whatever the switch, people at their desks now look up as people do (`packages/office-3d/src/attention.ts`,
`nextGlance`; the plan's head-and-body focus): at somebody really saying something within 3.6 m (held while they talk),
at a colleague walking past within 3.2 m for 0.9–2.2 s — deep in work only about one passer-by in three — and then back
to their work for 2.5–7 s before the next look. Never over the shoulder (beyond ±100°). Deterministic: the same moment
gives the same glance in every window. Somebody come over to them at the desk is turned to as far as the head goes
(±1.15 rad, up to 150° round), and the visitor of a v2 visit now stands level with the chair rather than behind it.

## Who decides, and how much (Settings → Employees, with v2 on)

*How much they do on their own* (`OwnerSettings.aliveIntensity`, `ALIVE_PACE` in `contracts/src/alive.ts`):

| | A new visit in the office at most every | Turns of the employees' own model an hour (the office's shared budget) |
| --- | --- | --- |
| **Calm** | 60 s | 0 — the office's own sentence, at once |
| **Natural** (default) | 15 s | 24 |
| **Social** | 10 s | 48 |

Within the budget the office **asks the employee** — one short turn, a message in the office channel whose
conversation is `alive:<visit>`: the reason, that the colleague is free now, the office's sentence as an example, a word
on its style — and it answers with the one tool **`choose_alive_action {action: go | later | skip, line}`** (offered
only while v2 is on): *go* — it walks over once its turn has ended and says **its own words** there (quotes taken off,
at most 240 characters; else the office's sentence); *later* — put off like an interruption; *skip* — let go for good
(not proposed again; a promise let go is cancelled). The question says that **people here usually go** and to say something real (what it means for them, a question, what comes next); *skip* is for what would be wrong or pointless to say (they know already, it is not theirs), *later* for being in the middle of something — until 2026-12-17 it offered *skip* as "not worth it", and on the server office nearly every answer was SKIP. No answer in two minutes: put off, and when taken up again it goes
with the office's sentence without asking again. What that turn ends with is **never said out loud**
(`office-chat.ts` leaves `alive:` turns alone), and the office's own question is not counted as somebody the employee
waits on. Past the budget, a visit goes in the office's words without asking.

## Personality

Every employee has a style — the plan's four values, `personalityOf(id, role)` in `contracts/src/alive.ts`, the same in
the office and in every window: **sociability** (−3…+3 points on its reasons to go over), **expressiveness** (how
often the small unthinking movements come: ×0.6…×1.4), **focus** (deep in work, how many passers-by get a glance:
×0.5…×1.5 of a third), **conciseness** (on Natural and Social the question says "a person of few words" or "you may say
a little more"). A role leans a little (a PM sociable, a reviewer terse and focused). No value is a feeling and nobody
is told they are angry, sad or tired. **How well two know each other** counts their visits, each halving every 14 days
(`familiarity`), up to +2 points: colleagues who talk come over to each other a little more readily.

**An owner can set it** (2026-12-18): the profile's Settings has a row — *Sociable*, *Expressive*, *Deep in work*,
*Few words* — each "their own" (what comes of who they are) or low / middle / high (0.2 / 0.5 / 0.85). What is set is
kept on the employee (`Employee.personality`, only those four numbers, held to 0…1 — `cleanPersonality`; `null`
clears it) and wins over its own value everywhere the style is used: the director's reasons and words, and the body in
every window (`personalityOf(id, role, set)`) — and, the same day, the free-time question and the one when a person walks up (`ALIVE.md`): "Your manner in the office: sociable · a person of few words. Be that way…" (`Mind.manner`; nothing said when it is even-keeled). The Overview's *Style* line says the result. Saved like any other
setting of the profile (whoever may change the employee may change this). Checked: unit tests (contracts, registry),
and the form in a browser against a dev office (set, shown, saved, read back); the 3D side not looked at (no GPU here).

## Reactions

Whatever the switch, the body answers what comes of the work (`packages/office-3d/src/character/reactions.ts`; the
window learns it from `PersonView.work`, the employee's most recently changed task in the last two minutes —
`apps/desktop/src/lib/work-outcome.ts`): a check that passed — a thumbs up (or a nod); done — arms up when standing, a
clap or a nod; a check that failed — a hand to the face (or a shake of the head); stuck — a hand to the chin. A colleague
within 4 m of somebody whose work came good claps or gives a thumbs up now and then (more if expressive); near a failure
nobody makes a show of it. Seated, only what can be done from a chair. Deterministic, the same in every window; played
once per outcome, only while it is fresh (20 s).

## What is not built yet

- (Nothing of the plan's list: a personality an owner can set was the last, built 2026-12-18 — "Personality" above.)

Where this differs from the plan's files: the cue type is in `contracts/src/entities.ts`; style and pace in
`contracts/src/alive.ts`; there is no `events.ts` — the director reads tasks directly; `director.ts` also holds the
projection to `Employee.alive`.

## For developers

- Files: `packages/orchestration/src/alive/{intent,policy,attention,commitments,director}.ts`; `Engine.alive`; the window side in
  `packages/office-3d/src/People.tsx` (look for `alive`), the message in `apps/server/src/hubs.ts` (`alive.arrived`),
  and the lease picker (`engine.alive.pickWindow`) beside it.
- `GET /api/alive` (an owner): on or watching, the visits under way, every possible visit with its points and why it is
  not free now, and the last 60 lines of the log (what was decided and why — never what anyone said). `answers`: per employee and kind of
  reason (news, topic, pause, question, promise), how often it said go, later or skip when asked, or did not decide in
  time (`none`) — the last seven days, kept through a restart (2026-12-18: about a hundred asks a day, a third of them
  ending in a visit; this shows who keeps saying no, and to what).
  An employee that said no to one kind of reason the last two times or more is not asked about that kind for a while:
  30 minutes after two, doubling with each more, up to a day, until it goes again (`AliveDirector.saysNo`; promises
  are always kept). An ask whose time ran out before it even reached the employee (still waiting to be delivered) is
  not counted as a no.
- `node scripts/dev-office.ts --alive-v2` turns it on in the dev office and gives Ava a short task in Noor's project:
  once both are done, one walks over to the other. A window counts as somebody in the office only when focused and
  used (`here.ts`), which a hidden capture window is not — the captures below faked `document.hasFocus`.

## What was checked (2026-12-16)

| Check | Result |
| --- | --- |
| `alive-intent.test.ts` — the state machine (a whole visit, arrival only for this revision / lease / in time, interrupted → kept → taken up again, kept only so long, said once), who is free, the ranking (A↔B and C→B give one meeting, order never decides) | 6 pass |
| `alive-director.test.ts` — off only watches (no text in the log); one visit, one interruption: walk, turn back, taken up again a minute later, said once on arrival, stays while read; no window → does not set off; nobody in → nothing; switched off → ends; a busy colleague does not hide a free one (failed first: the busiest-sorted colleague was chosen and refused) | 4 pass |
| Dev office with `--alive-v2`, Electron captures: Noor walks to Ava's chair, stops beside it facing her, says it, stays, goes on | seen |
| The same with an urgent task given to Ava while Noor walks: Noor stops, turns back, sits at her own desk; the log says `deferred … has a task going` | seen |
| `alive-director.test.ts` — a restart while walking: the visit is kept, put off, taken up again with a new window and said; the news said before the restart is not said again (failed first: a new office started a second visit) | 1 pass (5 in the file) |
| `alive-intent.test.ts` — promises: open → ready only when the condition holds, *done* waits for DONE, run out, cancelled with the task, queued / back to ready / delivered once | 1 pass (7 in the file) |
| `alive-director.test.ts` — a promise through the tool: not offered while off, refused for unknown colleague / a task done already, the same promise twice is one; holds when the check passes in review; walks over, interrupted (the promise waits), taken up again, said *as promised* once, no plain news about it after | 1 pass (6 in the file) |
| `office-3d/test/attention.test.ts` — glances: not behind them, a short look at a passer-by then a rest, someone talking holds the eyes, about a third of passers-by while working, the same in every order | 3 pass |
| Dev office: colleagues at their desks while Noor walks past; the visitor level with the chair | seen (Electron captures) |
| `alive-director.test.ts` — Natural: asked once (an `alive:` conversation), nothing to decide before, its own decision's turn does not cancel it, its own words said on arrival without the quotes, the turn's end never said out loud; Calm: straight off without asking. *later*, *skip* (never asked again), no answer in two minutes (put off) | 2 pass (8 in the file) |
| `contracts/test/alive.test.ts` — personality the same for the same employee, in range, people differ, a role leans; familiarity halves in 14 days; the budget per intensity | 2 pass |
| `alive-director.test.ts` — a hand offered to a stuck teammate who waits on the boss; small talk and a coffee as reasons; the coffee said, the colleague nods, both go to the break room for coffee | 1 pass (9 in the file) |
| `apps/desktop/test/team.test.ts` — style in words, no feeling words; the profile's *Style* row seen in the dev office | 1 pass, seen |
| `office-3d/test/reactions.test.ts`, `apps/desktop/test/work-outcome.test.ts` — own reactions per outcome, seated ones only from a chair, expressive more; a colleague near: good news now and then, no show at a failure, not from far; which outcome is fresh | 3 pass |
| The server office, v2 switched on (Natural), 2026-12-16: two employees asked (news, coffee); both searched for `choose_alive_action` and ended with NO_REPLY — their sessions began while v2 was off and the tool was listed only while on. Now listed always (refused while off); the test says so first. After the deploy the same two still did not have it (a running session keeps its list): the decision may now also be the turn's last line — `GO: words`, `LATER`, `SKIP` (`decisionIn`) | found, fixed; the line form tested (10 in the file) |
| The server office after the deploy, 21:12: real employees answered in the turn's last line — `SKIP` — and the office let it go ("chose not to"). But it then asked again every 16 s, one finished task after another. Fixed: after "later" or "skip" an employee is not asked for 15 minutes, and after "skip" the same two are not brought together for two hours (a promise is kept whatever); kept across a restart | seen live; fixed, test first (11 in the file) |
| The server office, 2026-12-18: the same two were offered a coffee together four times in a day — each "skip" rested the pair only two hours. Now each "skip" of the same two since they last really met doubles that rest, up to a day (`PAIR_SKIP_MAX_MS`, `skipped`/`met`); a visit that is made resets it; the count is kept across a restart (`skips` in `alive.v2`) | seen live; fixed, test first (12 in the file) |
| A real employee's model answering `choose_alive_action` | **not run** — it would spend an owner's usage; the tool path is tested through the MCP handler |
| A visit resumed and finished in a real window after the minute | not seen in a window (in the director test only) |
| Two windows at once, member rooms, a browser tab, the server office | not checked by hand; the cue is plain state every window gets, the lease picker excludes visitors |
