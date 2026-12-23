# What keeps the window smooth

How a window of the office stays quick with sixty employees and thousands of tasks, what was measured, and the rules for code that draws. Read it before writing `useOffice()` or a pass over all the tasks.

## What was wrong (2026-12-23)

An owner: the office stutters, *Approve and finish* only stands there, Tasks is slow. The server was fine (an answer in 2.5 ms, half of them); the window was busy 90% of the time with nobody touching it. The live office says 8–10 things a second, and at each of them the window:

- went through **every task there ever was, three times for each employee**, to know who is on what (half of all the work);
- **drew everything again** that called `useOffice()` with no selector, about fifty parts, the whole app among them;
- gave the 3D room a new object for every person, so all of them were gone through again.

And Tasks drew a card for every finished task, about a thousand.

## How it works now

| What | Where |
| --- | --- |
| Who has which tasks, sessions and questions is **looked up**: one pass over a map, kept as long as that map is the store's | `apps/desktop/src/lib/lookup.ts` |
| What the office says within 100 ms is **one change** of the window's state. The whole state and who holds a terminal are never overtaken | `lib/changes.ts`, `handle` in `lib/store.ts` |
| `useOffice()` with no selector follows **only what the component reads** of the state | `lib/tracked.ts` |
| What the room is shown and comes out the same is **the same object**, person by person | `useSteady` in `packages/office-3d/src/steady.ts`, `App.tsx`, `People.tsx` |
| Tasks draws the newest 30 finished tasks and 100 more at each press; a card is drawn again when its own task changes; the list follows the search box when the window has a moment | `hud/panels/tasks.tsx` |

## Rules

- No `Object.values(s.tasks)` for one person, project or parent: `tasksOf`, `tasksIn`, `partsOf`. Never sort or change the list they give; copy it.
- Never change a map of the store in place: the lookups are kept by the map itself.
- A row or a card in a long list takes a selector for what it needs, not the whole map.
- A list that only grows has a limit and a button for more.
- A button that waits for the office says so at once.

## Measured

One recording of a busy live office (80 s) played to the build before and after, in Chromium on a server without a graphics card; the drawing itself was left out. Moments when the window did not answer (over 50 ms), added up over 12 s:

| | Before | After |
| --- | --- | --- |
| The office open, nobody touching it | 11.5 s | 4.2 s |
| Tasks opens | 1.5 s | 0.5–0.8 s |
| Five letters in the search | 2.2 s | 0.7–0.9 s |
| The board opens | not within 60 s | 0.5 s |

What is left is the 3D room itself, which such a server draws on its processor. **Not measured on a computer with a graphics card**, nor in the desktop app.
