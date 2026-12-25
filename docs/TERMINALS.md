# A colleague's terminal, seen and fixed by the Builder

Since 2026-12-24, asked for by an owner: when an employee gets stuck, an owner tells the Builder, and the Builder looks at that employee's terminal and gets it going again — on the office's machine or on any other connected one. An owner only has to say it: "Lee is stuck, fix it".

Two tools, listed only for the office's own Builder (role `builder`, on the office's own machine, not rented out). Code: `packages/orchestration/src/terminals.ts`; tests: `packages/orchestration/test/terminals.test.ts`.

## `see_terminal`
- **Without a name:** everybody who has a session running, those who look stuck first: a question of Claude Code's own on the screen, a permission asked for, words in the input box that were never sent, a turn nothing was heard of for 20 minutes, a machine that is not connected. A long command is quiet too: "nothing heard" is a reason to look, not proof.
- **With a name:** the end of that terminal, 60 lines unless asked for more (400 at most). Credentials the office recognises are hidden (`hideSecrets`); one it does not recognise is shown as it stands on the screen.
- **An employee on a member's own computer:** the list says that they stand at a question, not what it says (but for the one below). Their screen is shown only on an owner's word.

## The one question put off without asking
Since 2026-12-25 (an owner: "fix it, and don't ask me such things"): Claude Code offers in the middle of a session *Teach auto mode about your environment?*. Nothing can be given to an employee who stands at it; two stood there for most of a day.

- When something has waited behind it for a minute, the office tells its Builder, once (`Terminals.standing`, from the delivery queue).
- The Builder answers "Not now" with `fix_terminal`, without `owner_said`, also on a member's own computer. "Yes", "Don't show again", any other key, a restart and every other question still need an owner's word. The office checks the question on the screen just before it presses.
- `see_terminal` without a name says of this one question which it is, also for a member's computer: the words are Claude Code's, not the member's.

## `fix_terminal`
On an owner's word, but for the question above: `owner_said` has to stand in what an owner wrote to this Builder in the last two hours, or in their answer to a question of the Builder's. The office checks that the words were said, by whom and when. It does not check that they mean this employee or this action; that is the Builder's to read rightly, and the words are kept beside what was done.

| Action | What it does |
| --- | --- |
| `choose` | Picks an answer of a menu on the screen by how it begins ("Not now") |
| `keys` | Enter, Escape, arrows, Tab, Space, digits; 12 at most. No words: those are said with `send_message` |
| `interrupt` | Stops the turn (Escape, or through Codex) |
| `restart` | Stops the session and starts it again in the same conversation; one that is not running is started. With a task in hand they are told to go on |

`choose` and `keys` need `on_screen`: a few words that stand on the screen now. The terminal is read again just before, and nothing is pressed when they are not there.

## What it never does
- Answer what waits for a person: a permission on the screen, a held request, anything only an owner decides. A restart ends the turn that asked; it does not say yes.
- Accept, on a member's own computer, Claude Code's warning about running without permission checks.
- Touch a terminal a person is typing in, a rented employee, an employee in a closed room, or its own.

Everything done is in the audit log (`terminal.looked_at`, `terminal.fixed`, with the owner's words) and what was done stands in the feed.

## Limits
- A ChatGPT (Codex) or SDK session takes no keys: `interrupt` and `restart` only.
- A machine that is not connected cannot be reached.
- A session attached from outside is not restarted.
