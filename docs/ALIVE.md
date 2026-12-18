# Alive — employees who decide for themselves

The owner, 2026-12-13: *"keep working on the Alive system, so that they really are alive and really use their LLM as a brain — owners must really have the impression that the agents are alive, real people."*

There are two halves:

- **The body** — how they move — is drawn in every window (`packages/office-3d/src/People.tsx`, `alive.ts`, `break-room.ts`): each walks at its own pace, turns to face whoever talks to it, waves when it comes up to somebody, answers people's gestures, reacts to what is said next to it, dances when the hi-fi plays, sidesteps others, goes on breaks and to colleagues' desks. `docs/OFFICE-CHAT.md` "Living people".
- **The mind** — what they decide — is the employee's own model (its Claude, or Codex), in its own session, with its own memory and work behind it. This page is about that half: `packages/orchestration/src/mind.ts`.

**Alive v2** — visits the office carries through (decided, walked, interrupted, taken up again, said once), the owner's plan of 2026-12-16 — is on its own page, `ALIVE-V2.md`, behind a switch that is off. v1, on this page, runs unchanged beside it.

## More life in the body (2026-12-16)

The owner, 2026-12-16: *"keep improving the Alive engine … extra animations, extra movements, extra things in the break room … it has to really look ALIVE."* — and, the same day: *"drop the feelings and the energy that drops, they should always work at full."* So there is **no mood and no tiredness**: nobody slows down, slumps or yawns. What was added:

**Gestures beyond the wheel** (`GESTURES` in contracts; `emote` in `character/motion.ts`): `nod`, `headShake`, `laugh` (head back, shoulders shaking, a hand to the belly), `facepalm` (the face into the right hand), `stretch` (arms up, the back arched), `think` (chin in the hand, the other forearm under the elbow), `checkWatch` (the left wrist up, a look at it). The wheel keeps its eight (`EMOTES`); employees have all fifteen — by their own decision (`gesture` tool) and by themselves. The hands are put where they belong by the rig's own two-bone arm (`restArm`, through `reach`): the palm really comes to the chin, the face, the belly. The ones that only move the head and arms (`SEATED_GESTURES`) are made sitting at a desk too.

**The body's own small things** (`fidgetFor` in `alive.ts`): one chance every 20 s, at a moment of each person's own, mostly nothing — someone waiting on a person looks at the watch (more often), someone at work now and then puts a hand to the chin or stretches, someone standing about nods or thinks. The same in every window (the clock and who they are decide it); never while walking, being talked to, or with the hands busy in the break room.

**Reactions to words** (`reactionTo`): a joke near them is laughed at (or nodded to), agreement nodded to, bad news ("failed again", "ne radi") met with a facepalm or a shake of the head, "hmm" with a hand to the chin — the speaker's own words now and then too.

**More to do in the break room** (`break-room.ts`, `world.ts`, `BreakThings.tsx`):

| Place | What they do | What the room does |
| --- | --- | --- |
| Darts, two places at the line (2.37 m from the board on the south wall) | take turns by the clock (`dartsAt`): three darts each — aim by the eye, draw back, snap, follow through; the other one watches with folded arms | each dart appears in the board when it lands (`dartSpot`), pulled out when the turn passes |
| The water cooler (south-west corner) | the cup under the tap, the other hand on it; a drink; holding the cup | bubbles go up the bottle and the tap runs while the cup fills |
| The big plant beside it | water it from a can (tipped, leaning in), then a hand on a leaf, a look over it | a stream from the can into the pot |
| By the north wall | stand about with the phone in both hands, a thumb scrolling, now and then a chuckle | — |

What is in the hand (`HeldThings` in Character.tsx: a dart, a paper cup, a watering can, a phone) hangs from the right hand and is shown only while held. The dartboard and the cooler are always drawn (`BreakFixtures`); their moving parts like the coffee machine's only near the room. (In the overhead cut-away view the walls are low, so the board hangs above the wall like the TV and the reception sign do.)

**They choose it** (`go` in mind.ts): besides "break room", `go` takes what to do there — "darts", "coffee", "tv"/"sofa", "water", "plant", "fridge", "phone", "sink" (and Serbian words: kafa, pikado, voda, biljka…) — and the picture puts them at that place first (`breakPlan`'s `wants`; two who chose darts play each other). Their free-time prompt now says who is in the break room and at what, and what they themselves did with their last free times (up to three, six hours back) — *"people vary what they do"* — and, since 2026-12-18, what they **said** then too, with *"nobody says the same thing to the same person twice: if they have not answered, they have seen it"* (seen live: the same reminder to an owner, in nearly the same words, two hours apart; `Mind.freeTimeOver`).

## Free time

An employee whose session has had nothing to do for **4 minutes** (`FREE_AFTER_MS`; idle — or, as real Claude Code rests, at its prompt with the turn over, no task going and waiting on nobody: `Mind.isFree`), **while somebody is in the office to see it**, is told — as a message of the office chat, from "the office" — that this is its free time:

- the hour;
- who of the people is in;
- its colleagues and what each is doing (free, working on a task, asleep);
- what it worked on last;
- what it can do.

**It leans toward the others** (2026-12-17, the owner: *"agents must be alive, talk to each other, plan, improve, live"*). Told only that nothing was required and to end with NO_REPLY to stay quiet, nearly every employee on the server office answered NO_REPLY every time — nobody spoke. Now the prompt says that people here talk (about the work, what comes next, what could be better, and about nothing much), names **someone to go to** when a colleague is free (`Mind.someoneToGoTo`: in the same room, of the same project first, then whoever has the freshest work; with what they last worked on and where it stands — *"go over and talk: what comes next on it, what could be better, who does what"*), and keeps NO_REPLY for when it truly has nothing to say or do. Going to a free colleague starts the real conversation below.

**Work of its own making** (2026-12-17, the owner: *"agents must be more and more autonomous, work by themselves"*): free, with **nothing open in its project** (no task waiting, ready, under way, in review or stuck), it is asked — once a day at most — to look at the project as its owner would and, if it finds something worth doing (a bug it noticed, a missing test, a rough edge, the next thing it needs), to propose one concrete task with `propose_tasks`; the board takes it as any proposal (the boss releases it, or the project's policy does). Never over open work (`Mind.somethingToPropose`). **Ready work behind a busy colleague** (the same day): ready work in its project, assigned to a colleague busy with something else, that has waited an hour or more — it is told it may take it over (`give_task` with its own name) and tell that colleague; only work of a kind its role takes (never a review — reviews go to whom they were given), the oldest first, once a day per task, and not where the owner keeps the board to themselves (`employeesManageBoard`; `Mind.somethingToTakeOn`). **A colleague's request left unanswered** (the same day; seen live: requests between colleagues stood open for hours, some since November): free, with a request addressed to it open for half an hour or more, it is reminded to answer it with `respond_to_request` — help, make it a task, or decline and say why; the oldest first, once a day per request, none older than a week (`Mind.somethingUnanswered`; it comes before the other two). **Ready work nobody can take** (2026-12-18; seen live: a security task made by the only employee of its project — a reverse engineer — stood ready and nobody's for a day, because the scheduler gives work only to a role that takes its kind): after an hour, whoever put it on the board is told so — who works on the project and what they do — and to give it to a colleague who does that work, anywhere in the office (`give_task`), take it, or tell the boss; once a day per task, for a week (`Mind.nobodyFor`, `canEverTake` — the scheduler's own rule for who may be given it). A colleague who stays busy is not left out: two hours after a request to it it is told between its turns (a message from the office, once a day per request; `Mind.remindBusy`). All "once a day"s are kept in the store (`kv` `mind.daily`), so a new version — which restarts the office — does not ask again. This one goes on **with nobody in the office** too (the rest of free time is not spent on a show nobody sees): a short message with only that, and NO_REPLY if it finds nothing.

Then it decides, as a person would. It can:

- **`go`** somewhere (a new tool): `"break room"`, a colleague's name (to their desk), a person's name (to walk up to them — they must be in), or `"desk"`;
- **`gesture`** (a new tool): wave, dance, clap, thumbsUp, shrug, point, cheer, bow — every window plays it on its character;
- write to someone (`message_person`, `send_message`), keep a lesson (`record_lesson`), look something up, or simply rest.

**What its turn ends with is said out loud where it is then** (the office chat bubble over its head; `NO_REPLY` to stay quiet). The prompt also tells it that a line said at its own desk, with nobody near, reaches nobody: to tell a colleague something it goes to them first or writes to them (2026-12-18: two employees ended free time at their desks with words for a colleague, who never heard them).

**Gone to a free colleague, it is a real conversation.** What it says is handed to the colleague, who answers with its own model, and so on by turns, as on a break: up to 8 lines, the learning prompt (`OFFICE-CHAT.md`, "What a break chat is for"). A busy colleague is not interrupted: the visitor is told to keep it short, and the colleague does not answer.

Where it went lasts **6 minutes** at most (`DOING_MS`, `Employee.doing`). After that the picture places it as before.

"Somebody in the office" means:

- **for an employee on a member's own computer:** that member, with a window open and in use (`Hubs.isHere`);
- **for the office's own employees:** any of the office's people.

Nobody burns usage on a show nobody watches.

## Somebody walks up to it

A person who walks up to an employee standing away from its desk — the break room, a colleague's desk, the lobby — and stops within ~1.9 m: their window tells the office (`approach`), and the employee is told who walked up. It reacts as it likes: a word, a question, a gesture, or nothing. It is also told its manner — its style in words, its own or as an owner set it ("sociable · a person of few words"; the free-time question says it too; `ALIVE-V2.md` "Personality") — and what it did and said lately — in its free time and to people who walked up before (`said to Ana "…"`) — with *"nobody says the same thing to the same person twice"* (2026-12-18; seen live: the same reminder to an owner three times in an afternoon, the third when they walked up; `Mind.saidTo`).

It reacts:

- once per person and employee in 10 minutes (`APPROACH_REST_MS`);
- only when it is idle;
- never for a visitor;
- only for someone who may write to that employee (the same check as the chat).

## The cost, and the switch

Every one of these is a turn of the employee's own Claude: it spends the usage of the account it runs on. The limits:

| What | Limit |
| --- | --- |
| Free time, each employee | at most once in 20 minutes (`FREE_EVERY_MS`); left unspent again and again (it ended with NO_REPLY and did nothing — no `go`, no `gesture`), the gap doubles each time after the first, up to 16× (`QUIET_MAX`, `Mind.freeGap`), and is the usual one again once it does something with its free time or has had work since. The count is kept in the store (`mind.quiet`) so a restart does not reset it (2026-12-18: seen live, three employees asked every hour all day, quiet every time); so is when each last had free time (`mind.free`) — kept only in memory, every restart made all free employees due in the same second (seven at once, seen live 2026-12-18); and free time begins for one employee at a time, at least 90 s apart (`freeSpacingMs`) — those who once had it together stayed in step all evening, three asked in one second |
| Free-time turns, whole office | at most 12 an hour (`FREE_PER_HOUR`) |
| Walk-ups, whole office | at most 24 an hour (together with free time) |
| `go` / `gesture` | 30 / 40 an hour per employee |

It is never done for:

- an employee with a question or approval pending;
- an employee already in a talk;
- an employee coming over to someone (`callingOn`);
- a rented employee.

**Settings → Employees → "Free time: employees decide what to do"** (`OwnerSettings.freeTime`, absent = on) switches the whole mind off. They then move only as the picture places them.

## Seen in the live office

On the day it shipped:

- The break talks were already running with real `claude`. Two employees on a break swapped a speed fix and a server-time tip ("the containers run on UTC") and agreed to warn each other before restarting a shared server.
- The free time itself did not start at first. Real Claude Code rests as `waiting_input`, not `idle`, so nobody counted as free. That was fixed the same day.
- The same fix lets the picture send such employees on breaks too. Before it, an employee resting at its prompt never left its desk.

## What was checked

| Check | Covered | Result |
| --- | --- | --- |
| `packages/office-3d/test/emotes.test.ts` | every one of the fifteen gestures eases in and out, never jumps, keeps the legs to the gait | passes |
| `packages/office-3d/test/alive.test.ts` | `fidgetFor` (how often, the same in every window, none with the hands full, a look at the watch while waiting), `reactionTo` | passes |
| `packages/office-3d/test/break-room.test.ts` | the chosen activity first, two at darts take turns, darts land after they fly, the cooler and the plant | passes |
| Electron captures (character sheet and the break room in the dev office) | every new gesture and activity, and the board, the cooler, the plant in place | looked at; laugh and facepalm, and the darts' aim, corrected after the first look |
| `packages/orchestration/test/mind.test.ts` | who is asked and when; `go` to each place and its refusals; a visit to a free colleague turning into a talk both ways; gestures; walk-ups and their limits; the switch | 6 tests pass |
| desktop typecheck | — | passes |
| real `claude` | whether it uses the tools well, and how it reads in a window | **not run** |
