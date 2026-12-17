# Employees in the office chat

_Built on 2026-12-13 on the owner's request: "when agents are away from their desks, resting, and I am near one and ask it something, let it answer and talk with me" — and, a moment later, "among themselves too, the same way, in the chat"._

The office chat (bottom left, **Enter**) was for people only. Now employees are in it too:

- **A person speaks near an employee who is away from their desk** — on a break in the break room, or standing in the lobby because they have no desk — within about 4 m. The employee hears it and answers out loud: the answer is a line of the chat under its name, and a bubble over its head.
- **Two employees on a break together** stand to talk at the break room's two talking places (as before). Now that talk is real: the office asks the first to say something to the other, the other answers, and so on — **six lines at most**, then the break is over.

Every line an employee says is **a turn of its own Claude** (or Codex): it uses that employee's usage. Hence the limits below and the switch.

## How it works

Read this before touching `packages/orchestration/src/office-chat.ts`, the `say` and `breakChat` messages in `apps/server/src/hubs.ts`, `employeesAwayNear` and the break plan in `packages/office-3d/src/People.tsx` / `break-room.ts`, or `chatOf` in `apps/desktop/src/lib/office-chat.ts`.

1. **Who is near is the picture's.** The server does not know where anybody's character stands. The window of the person who speaks names the employees it draws near them and away from their desks (`employeesAwayNear(x, z)`, places `break` and `lobby`, nearest first, at most three), and the one of them the person is looking at: `{ t: 'say', text, near, facing }` — the office tells only the one(s) spoken to ("Whom you speak to" below). The window that draws two employees at the break room's talking places asks the office to let them talk: `{ t: 'breakChat', a, b }` (once per pair per five minutes from one window; the office decides).
2. **The office checks the rest** (`hubs.ts`): a visitor makes nobody talk; a person may make an employee talk only if they may write to it (`mayCall … POST /employees/:id/message` — a member's own employee: that member, and owners unless the room is closed). Then `OfficeChat.heard` / `OfficeChat.breakChat`.
3. **The employee is told as a message of its own kind**: `Message.channel = 'office'`, `chat` = the conversation. The prompt (`prompts.ts`, `OFFICE_REPLY`) says who said what out loud, and that the words the turn ends with are said out loud: one to three short sentences, no formatting; `NO_REPLY` for nothing. A person's message is answered in their language, as in Talk. A break chat begins with a message from the office ("You are on a break … standing next to Bo. Say something to them out loud"); each line after that is handed to the other as "On your break, Ava says to you out loud: …"; the one before the last says the break is nearly over.
4. **Its turn is that conversation's** (`Comms.partyOfMessage` → `office:<conversation>`, as for Telegram and the Rent portal): only that turn's last words go to the chat. `OfficeChat` listens for `agent.turn_finished` with that party, makes one plain line of it (`chatLineOf`: formatting out, at most 300 characters), and gives it to the server (`onSaid`), which keeps it in the chat's last hour and sends it as `said` with `from.employeeId`.
5. **Who hears an employee's line**: whoever may read a message to that employee (`hearsEmployee` → `mayReadMessage`): everybody for the office's own employees; for a member's own, that member and the owners. Lines from people are heard by everybody, as before; a line that an employee heard carries `heard: [ids]`.
6. **In the picture** (`chatOf`): an employee's line goes over its head **a few words at a time, as subtitles** (`bubble.ts`: by sentence, a long sentence by words, at most 64 characters a bubble, each shown long enough to read; the bubble is at most 220 px wide) — never a paragraph across the screen; the whole line is in the chat (`says`). An employee the person at this window spoke to lately (`facesYou`) turns to face them while standing (within 8 m) and looks at them, and turns back when the talk is over; an employee that said or heard something in the last 90 seconds is `chatting` — it stays on its break while it thinks of its answer (it would otherwise walk back to its desk as soon as it is busy), the two of a break chat take the talking places (`breakPlan(…, talking)`), and the made-up words the break room shows otherwise are not shown in between real ones.

## Channels

The owner, 2026-12-17: "dial down the agents talking in the chat — let them talk, but in a channel of their own (as in WoW), so it does not mix with our conversations, the owners'". The chat has two tabs over it, as an MMO's chat does:

- **Office** (the default): what people say, and what an employee says **with a person** — answering one who spoke to it, walking up to one, coming over to one (`call-on.ts`).
- **Employees**: what employees say **among themselves** — a break chat, a visit to a colleague's desk (Alive v2), their own free time said where only colleagues hear it.

The office marks each line (`SaidLine.among`, `said.among`): among, unless a person is a party to that conversation (`Conversation.person`: a person spoke, or walked up — `Mind.approach`), the employee went up to a person (`doing.kind === 'person'`) or came over to one (`callingOn`). Only the channel in view wakes the chat (a line in the other marks its tab with a dot); the tab chosen is kept in this browser (`orch.chatChannel`). Each channel keeps its own last 50 lines in a window (`keepChat`, `lib/chat-channels.ts`) and 40 for someone who walks in (`Hubs.remember`), so chatter does not push the people's conversation out. The bubbles over their heads in the 3D are as before. Tests: `office-chat.test.ts` ("…a channel of its own…"), `apps/desktop/test/chat-channels.test.ts`; the tabs were checked in a browser on a dev office (the lines sorted into the two tabs, the dot, switching) — the 3D page's screenshots time out there, so no picture.

## Whom you speak to

The owner, 2026-12-17: "fix it so the agents don't all speak in one voice; make a system that recognises whom I address, whom I look at — don't have them all answer me at once". Before, everyone near (up to three) was told every line and all answered. Now only the one(s) spoken to are told (`addressees` in `office-chat.ts`), in this order:

1. **Named** — a whole name, or a word of it that no other employee near shares, as a word of what was said; a Serbian vocative counts ("Bone", "Ivane", "Avo", "Marku"). Two named: both. Said to everyone ("svima", "ekipa", "everyone", "all of you", "guys"…): all of them.
2. **Looked at** — the window sends, with `near`, `facing`: of those near, the one most straight ahead of the person's body within 40° either side (`lookedAt` in `packages/office-3d/src/addressee.ts`, `employeeLookedAt` in `People.tsx`). The server keeps it only if it is one of `near`.
3. **Talked with** — the one(s) this person spoke to last, for two minutes (`TALKING_WITH_MS`), if still near: a conversation goes on with the same colleague.
4. **The nearest.**

The others near hear nothing and spend nothing. `said.heard` lists only those told. Tests: `packages/orchestration/test/office-chat.test.ts` ("three stand near…"), `packages/office-3d/test/addressee.test.ts`. **Not seen in a window**: the turn of the body deciding who answers was checked by the unit tests only, not walked in the 3D.

## Living people

The owner, the same day: "work on the movement, on how they interact with each other and with us, so they look more like real living beings". The rules are in `packages/office-3d/src/alive.ts` (tested in `test/alive.test.ts`), played in `People.tsx`:
- **Their own pace**: each walks up to a tenth quicker or slower than the usual, always the same for them.
- **Noticing the boss**: standing away from their desk, they look at the boss within 3.2 m; at their desk, they glance up as the boss passes within 1.8 m.
- **A greeting**: coming within 2.6 m of someone away from their desk, they wave — once, and not again for three minutes.
- **Each other**: on a break they look at whoever is next to them (the one they talk with, the one at the machine beside them).
- **Gestures with words**: something said out loud may come with a gesture that goes with it — a wave for a greeting, a thumbs up or a cheer for glad news, a shrug for "I don't know" and sometimes for a question, a point for "this/there"; mostly none. Standing only.

These are the window's own: nothing is sent, nothing is spent.

- **On a break, a word at a colleague's desk**: now and then (one 45-second turn in four) an employee on a break goes over to a colleague who is working at their desk instead of the break room, stands beside their chair and "talks" (the break room's made-up words); the one at the desk looks up at them (`visitWhom`).
- **Giving way**: two walking towards each other each step aside while passing — up to 45 cm, drawn only, the route is the same (`sidestep`).

- **Waiting, they walk about**: an employee waiting for a person (a question, a permission) for 45–75 s gets up and goes on a break — the break room, a colleague's desk — rather than sit with a raised hand; the mark over its head goes with it, and the boss in the office is also come to (below).
- **Waving as they get there**: coming up to a colleague's desk, to the one to talk with on a break, or to the boss.
- **Answering your gestures**: a gesture from the wheel (yours or another person's) within 4.5 m of employees standing about is answered in kind a moment later — a wave with a wave, a dance with a dance, a cheer with a clap — now and then not at all (`answerTo`).
- **Listening**: the one next to someone who has just spoken takes it in — a clap or a thumbs up for glad news, a shrug now and then, mostly nothing (`listenerTakes`).
- **Music**: while the office's hi-fi plays, those standing about on a break dance a little now and then (one 40-second turn in three, each their own).

## What a break chat is for

The owner, the same day: "the point of their chat among themselves is that they learn new things through it, exchange experience, and generally talk". The first one is told who the other is and what the other has lately been working on, and asked to share something real from its own recent work (a trick that worked, a mistake to avoid, how something really works), to ask what the other learned, or just to chat. Both are told (`BREAK_LEARN`): something the colleague said that will help their own work is kept with `record_lesson` (the rule, when it applies, that it came from that colleague) before they answer — it goes into their playbook and comes back on later tasks. A talk is up to 8 lines (was 6).

## Coming to you

The owner, the same day: "they should have new tools… send messages straight to owners, to the Inbox, or come over to them and say it in the chat… if the owner does not answer, they whip him… a tool to check which owners are in the office right now". `packages/orchestration/src/call-on.ts`:
- **`who_is_here`** (every employee, a lead too; not while rented): who of the people (owners, colleagues) is in the office now — a window open, in front and used lately (`Hubs.isHere`, the same as keeps Telegram quiet) — and who is not. On a member's own computer: that member only.
- **`message_person { …, how: "in_person" }`**: instead of the Inbox, the employee goes over to the person (for "boss": the root owner if here, else an owner who is) — `Employee.callingOn` is set, so every window draws it hurrying over, stopping a step short and facing them; the person's own window turns it to face them. Five seconds later it says it in the office chat ("Root, the build is green"). Not here, switched off, or already on its way to somebody: the Inbox as before, and the tool says why.
- **On its own**: a question, decision or permission request of an employee that has waited 90 s (`QUESTION_COME_AFTER_MS`) for an owner who is in the office — not one a project manager answers first — sends the employee over to say so ("I need your OK to go on — it is in your Inbox"). Once a question.
- **Answered** when the person speaks near it (the chat's `near`), writes to it (Talk, Telegram), or answers the question.
- **Not answered**: every 2 minutes it cracks the whip at them — the same gag as people's whip, from the employee's character, the person flinches (`whipped` with `from.employeeId`) — at most 3 times; then it gives up, what it came to say is left in their Inbox ("Ava came by to tell you: …"), and it goes back. The person leaving the office ends it the same way at once.
- **Settings → Employees → "Employees come to you"** (`OwnerSettings.comeToYou`, absent = on): off, everything goes to the Inbox.

Tests: `packages/orchestration/test/call-on.test.ts` (who_is_here, in person and answered, three cracks then the Inbox, nobody here / switched off / the person left, a question that waits), `tests/e2e/78-office-chat.test.ts` (through the server: a window in the office, the tool, the line in the chat, the whip at that window, answered near it), `packages/office-3d/test/alive.test.ts` (visits, giving way). **Not seen** in a window: the walk over to a person, the whip swung by an employee, the desk visits and giving way — the development office had no break at the time.

## Limits

| | |
| --- | --- |
| A break chat | at most 6 lines, both together (`BREAK_LINES`) |
| The same two | not again within 20 minutes (`PAIR_REST_MS`) |
| The office | at most 6 break chats an hour (`BREAK_CHATS_PER_HOUR`) |
| One employee, told by people | at most 12 lines in 10 minutes (`HEARD_PER_TEN_MINUTES`); of at most 3 near, only those spoken to are told (above) |
| A break chat | only between two employees with a session who are both idle, and both the office's own or both one member's own |

**Settings → Employees → "Employees talk on their breaks"** (`OwnerSettings.breakChat`; absent = on): off, two on a break only seem to talk, as before. What a person says near an employee is answered either way.

## Tests

- `packages/orchestration/test/office-chat.test.ts` — a person's line reaches the employee as a message of the office chat, its prompt, its answer said under its name, a turn that is not the chat's says nothing; `NO_REPLY`, no session, twelve in ten minutes; a break chat by turns to six lines and the pair's rest; refused when switched off, busy, mixed with a member's own, or over the hour's limit; `chatLineOf`.
- `packages/office-3d/test/break-room.test.ts` — two who really talk stand at the talking places.
- `apps/desktop/test/office-chat.test.ts` — `chatOf`: what was said lately, in a conversation or not.
- `tests/e2e/78-office-chat.test.ts` — through the server with the scripted stand-in for Claude Code: said near Ava, Ava's answer in the chat and in the history of somebody who walks in later; a break chat of six lines between two, not again at once.

**Not checked:** the bubble and the break room in a window with real employees (in the development office only one employee is ever on a break, so a pair never forms there); with the real `claude` (not run without being asked).
