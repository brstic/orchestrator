# Alive v2 — visits the office carries through

The owner's plan *"Alive Engine v2 — an office that remembers what it started"* (2026-12-16) asks for employees who
do not only move nicely but **follow something through**: one goes over to a colleague with news, is interrupted on the
way when the colleague gets urgent work, turns back, and comes again later — the news said once, only when there, the
same in every window, without asking a model for every step. This page is what of that plan is built, how it works,
and what is not built yet. `ALIVE.md` is v1 (free time, the body); v1 runs unchanged next to this.

**State: in development, behind a switch that is off.** Settings → Employees → *Alive v2 (in development)*
(`OwnerSettings.aliveV2`, absent = off). Off, v2 only watches: it works out what it would do and keeps a log without
any text (`GET /api/alive`), and changes nothing in the office.

## What it does (on)

1. **A reason, from what really happened.** An employee's task was finished (DONE) or handed to review in the last 30
   minutes, in a project a colleague has also worked on this week: that is news for the colleague
   (`AliveDirector.candidates`). The sentence is the office's own — *"Bo, "Checkout" is done."* — so a visit costs no
   turn of anyone's Claude. The model chooses nothing in this version.
2. **Who is free** is one check for everything (`alive/policy.ts`, `unavailable` / `visitRefused`): free time on,
   talking on breaks on, not let go, not rented, session up, not in a meeting, not working, no task going, not waiting
   on somebody, not on its way to a person, not already in a conversation, somebody in the office who would see it, and
   both in the same room (the office's own, or one member's own computer). It answers with the reason why not.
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

## What is not built yet (the plan's PR 5 and later)

- **The model choosing** (`choose_alive_action`, a bounded tool), so the shared budget (24 autonomous turns an hour)
  and the intensity setting (Calm / Natural / Social) are not needed yet: v2 makes no model turns at all.
- **Personality** (sociability, expressiveness, focus, conciseness) and the pair history that fades in 14 days;
  reasons other than news (questions, topics, pauses have points but no source yet).
- **Head and body focus as its own layer** (the plan's `office-3d/attention.ts` and `character/reactions.ts`, PR 2):
  v1's body already turns to whoever talks to it and reacts to words; v2 adds only the hold before setting off and the
  turn back.

Where this differs from the plan's files: the cue type is in `contracts/src/entities.ts` (no `contracts/src/alive.ts`
yet); there is no `events.ts` — the director reads tasks directly; `director.ts` also holds the projection to
`Employee.alive`.

## For developers

- Files: `packages/orchestration/src/alive/{intent,policy,attention,commitments,director}.ts`; `Engine.alive`; the window side in
  `packages/office-3d/src/People.tsx` (look for `alive`), the message in `apps/server/src/hubs.ts` (`alive.arrived`),
  and the lease picker (`engine.alive.pickWindow`) beside it.
- `GET /api/alive` (an owner): on or watching, the visits under way, every possible visit with its points and why it is
  not free now, and the last 60 lines of the log (what was decided and why — never what anyone said).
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
| A visit resumed and finished in a real window after the minute | not seen in a window (in the director test only) |
| Two windows at once, member rooms, a browser tab, the server office | not checked by hand; the cue is plain state every window gets, the lease picker excludes visitors |
