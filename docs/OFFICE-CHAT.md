# Employees in the office chat

_Built on 2026-12-13 on the owner's request: "when agents are away from their desks, resting, and I am near one and ask it something, let it answer and talk with me" — and, a moment later, "among themselves too, the same way, in the chat"._

The office chat (bottom left, **Enter**) was for people only. Now employees are in it too:

- **A person speaks near an employee who is away from their desk** — on a break in the break room, or standing in the lobby because they have no desk — within about 4 m. The employee hears it and answers out loud: the answer is a line of the chat under its name, and a bubble over its head.
- **Two employees on a break together** stand to talk at the break room's two talking places (as before). Now that talk is real: the office asks the first to say something to the other, the other answers, and so on — **six lines at most**, then the break is over.

Every line an employee says is **a turn of its own Claude** (or Codex): it uses that employee's usage. Hence the limits below and the switch.

## How it works

Read this before touching `packages/orchestration/src/office-chat.ts`, the `say` and `breakChat` messages in `apps/server/src/hubs.ts`, `employeesAwayNear` and the break plan in `packages/office-3d/src/People.tsx` / `break-room.ts`, or `chatOf` in `apps/desktop/src/lib/office-chat.ts`.

1. **Who is near is the picture's.** The server does not know where anybody's character stands. The window of the person who speaks names the employees it draws near them and away from their desks (`employeesAwayNear(x, z)`, places `break` and `lobby`, nearest first, at most three): `{ t: 'say', text, near }`. The window that draws two employees at the break room's talking places asks the office to let them talk: `{ t: 'breakChat', a, b }` (once per pair per five minutes from one window; the office decides).
2. **The office checks the rest** (`hubs.ts`): a visitor makes nobody talk; a person may make an employee talk only if they may write to it (`mayCall … POST /employees/:id/message` — a member's own employee: that member, and owners unless the room is closed). Then `OfficeChat.heard` / `OfficeChat.breakChat`.
3. **The employee is told as a message of its own kind**: `Message.channel = 'office'`, `chat` = the conversation. The prompt (`prompts.ts`, `OFFICE_REPLY`) says who said what out loud, and that the words the turn ends with are said out loud: one to three short sentences, no formatting; `NO_REPLY` for nothing. A person's message is answered in their language, as in Talk. A break chat begins with a message from the office ("You are on a break … standing next to Bo. Say something to them out loud"); each line after that is handed to the other as "On your break, Ava says to you out loud: …"; the one before the last says the break is nearly over.
4. **Its turn is that conversation's** (`Comms.partyOfMessage` → `office:<conversation>`, as for Telegram and the Rent portal): only that turn's last words go to the chat. `OfficeChat` listens for `agent.turn_finished` with that party, makes one plain line of it (`chatLineOf`: formatting out, at most 300 characters), and gives it to the server (`onSaid`), which keeps it in the chat's last hour and sends it as `said` with `from.employeeId`.
5. **Who hears an employee's line**: whoever may read a message to that employee (`hearsEmployee` → `mayReadMessage`): everybody for the office's own employees; for a member's own, that member and the owners. Lines from people are heard by everybody, as before; a line that an employee heard carries `heard: [ids]`.
6. **In the picture** (`chatOf`): an employee's line goes over its head **a few words at a time, as subtitles** (`bubble.ts`: by sentence, a long sentence by words, at most 64 characters a bubble, each shown long enough to read; the bubble is at most 220 px wide) — never a paragraph across the screen; the whole line is in the chat (`says`). An employee the person at this window spoke to lately (`facesYou`) turns to face them while standing (within 8 m) and looks at them, and turns back when the talk is over; an employee that said or heard something in the last 90 seconds is `chatting` — it stays on its break while it thinks of its answer (it would otherwise walk back to its desk as soon as it is busy), the two of a break chat take the talking places (`breakPlan(…, talking)`), and the made-up words the break room shows otherwise are not shown in between real ones.

## Living people

The owner, the same day: "work on the movement, on how they interact with each other and with us, so they look more like real living beings". The rules are in `packages/office-3d/src/alive.ts` (tested in `test/alive.test.ts`), played in `People.tsx`:
- **Their own pace**: each walks up to a tenth quicker or slower than the usual, always the same for them.
- **Noticing the boss**: standing away from their desk, they look at the boss within 3.2 m; at their desk, they glance up as the boss passes within 1.8 m.
- **A greeting**: coming within 2.6 m of someone away from their desk, they wave — once, and not again for three minutes.
- **Each other**: on a break they look at whoever is next to them (the one they talk with, the one at the machine beside them).
- **Gestures with words**: something said out loud may come with a gesture that goes with it — a wave for a greeting, a thumbs up or a cheer for glad news, a shrug for "I don't know" and sometimes for a question, a point for "this/there"; mostly none. Standing only.

These are the window's own: nothing is sent, nothing is spent.

## Limits

| | |
| --- | --- |
| A break chat | at most 6 lines, both together (`BREAK_LINES`) |
| The same two | not again within 20 minutes (`PAIR_REST_MS`) |
| The office | at most 6 break chats an hour (`BREAK_CHATS_PER_HOUR`) |
| One employee, told by people | at most 12 lines in 10 minutes (`HEARD_PER_TEN_MINUTES`); at most 3 employees hear one line |
| A break chat | only between two employees with a session who are both idle, and both the office's own or both one member's own |

**Settings → Employees → "Employees talk on their breaks"** (`OwnerSettings.breakChat`; absent = on): off, two on a break only seem to talk, as before. What a person says near an employee is answered either way.

## Tests

- `packages/orchestration/test/office-chat.test.ts` — a person's line reaches the employee as a message of the office chat, its prompt, its answer said under its name, a turn that is not the chat's says nothing; `NO_REPLY`, no session, twelve in ten minutes; a break chat by turns to six lines and the pair's rest; refused when switched off, busy, mixed with a member's own, or over the hour's limit; `chatLineOf`.
- `packages/office-3d/test/break-room.test.ts` — two who really talk stand at the talking places.
- `apps/desktop/test/office-chat.test.ts` — `chatOf`: what was said lately, in a conversation or not.
- `tests/e2e/78-office-chat.test.ts` — through the server with the scripted stand-in for Claude Code: said near Ava, Ava's answer in the chat and in the history of somebody who walks in later; a break chat of six lines between two, not again at once.

**Not checked:** the bubble and the break room in a window with real employees (in the development office only one employee is ever on a break, so a pair never forms there); with the real `claude` (not run without being asked).
