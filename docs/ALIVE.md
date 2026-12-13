# Alive — employees who decide for themselves

The owner, 2026-12-13: *"keep working on the Alive system, so that they really are alive and really use their LLM as a brain — owners must really have the impression that the agents are alive, real people."*

There are two halves:

- **The body** — how they move — is drawn in every window (`packages/office-3d/src/People.tsx`, `alive.ts`, `break-room.ts`): each walks at its own pace, turns to face whoever talks to it, waves when it comes up to somebody, answers people's gestures, reacts to what is said next to it, dances when the hi-fi plays, sidesteps others, goes on breaks and to colleagues' desks. `docs/OFFICE-CHAT.md` "Living people".
- **The mind** — what they decide — is the employee's own model (its Claude, or Codex), in its own session, with its own memory and work behind it. This page is about that half: `packages/orchestration/src/mind.ts`.

## Free time

An employee whose session has had nothing to do for **4 minutes** (`FREE_AFTER_MS`; idle — or, as real Claude Code rests, at its prompt with the turn over, no task going and waiting on nobody: `Mind.isFree`), **while somebody is in the office to see it**, is told — as a message of the office chat, from "the office" — that this is its free time:

- the hour;
- who of the people is in;
- its colleagues and what each is doing (free, working on a task, asleep);
- what it worked on last;
- what it can do.

Then it decides, as a person would. It can:

- **`go`** somewhere (a new tool): `"break room"`, a colleague's name (to their desk), a person's name (to walk up to them — they must be in), or `"desk"`;
- **`gesture`** (a new tool): wave, dance, clap, thumbsUp, shrug, point, cheer, bow — every window plays it on its character;
- write to someone (`message_person`, `send_message`), keep a lesson (`record_lesson`), look something up, or simply rest.

**What its turn ends with is said out loud where it is then** (the office chat bubble over its head; `NO_REPLY` to stay quiet).

**Gone to a free colleague, it is a real conversation.** What it says is handed to the colleague, who answers with its own model, and so on by turns, as on a break: up to 8 lines, the learning prompt (`OFFICE-CHAT.md`, "What a break chat is for"). A busy colleague is not interrupted: the visitor is told to keep it short, and the colleague does not answer.

Where it went lasts **6 minutes** at most (`DOING_MS`, `Employee.doing`). After that the picture places it as before.

"Somebody in the office" means:

- **for an employee on a member's own computer:** that member, with a window open and in use (`Hubs.isHere`);
- **for the office's own employees:** any of the office's people.

Nobody burns usage on a show nobody watches.

## Somebody walks up to it

A person who walks up to an employee standing away from its desk — the break room, a colleague's desk, the lobby — and stops within ~1.9 m: their window tells the office (`approach`), and the employee is told who walked up. It reacts as it likes: a word, a question, a gesture, or nothing.

It reacts:

- once per person and employee in 10 minutes (`APPROACH_REST_MS`);
- only when it is idle;
- never for a visitor;
- only for someone who may write to that employee (the same check as the chat).

## The cost, and the switch

Every one of these is a turn of the employee's own Claude: it spends the usage of the account it runs on. The limits:

| What | Limit |
| --- | --- |
| Free time, each employee | at most once in 20 minutes (`FREE_EVERY_MS`) |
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
| `packages/orchestration/test/mind.test.ts` | who is asked and when; `go` to each place and its refusals; a visit to a free colleague turning into a talk both ways; gestures; walk-ups and their limits; the switch | 6 tests pass |
| desktop typecheck | — | passes |
| real `claude` | whether it uses the tools well, and how it reads in a window | **not run** |
