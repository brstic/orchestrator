# The start

What a person sees from opening the office (the page or the desktop app) until the 3D room is on the screen. Read this before touching `apps/desktop/src/start/`, `apps/desktop/start-page.ts` or `apps/desktop/electron/starting.*`.

## The idea

**You fly into the office.** A floor of light runs under you, walls of terminals rise on both sides and type, and the mark comes together in front: the gold baton, the prompt, the name. When the office is there, a small screen appears at the end of the flight. It is the real office, already running, and it comes up until it is the whole window. Dark in both themes: the light office opens out of the dark.

The first version (2026-12-26, one evening) was the office's floor plan drawn quietly. The owner who had asked for "a fierce and beautiful animation" sent it back: too calm, and on a fast computer it was gone before it was seen. This one was made with three others (a baton that cuts the picture in two, a swarm of lights, a tunnel of prompts).

## What is shown when

| What is happening | Words | The picture |
| --- | --- | --- |
| The desktop app opens the office it starts with (`starting.html`, its own window) | Connecting to *the office's name*, and *Choose another office* | the flight |
| `index.html` is there, the app's code is not | Loading the app | the flight |
| The app runs, no answer from the office yet | Connecting to the office | the flight |
| Connected, the 3D room is being built | Setting up the rooms | the flight |
| No connection | Cannot reach the Orchestrator server. Retrying… | dimmed |
| A file of the app did not arrive | The office could not be loaded. *Try again* (loads the page again) | dimmed |

The words are the only progress there is: no percentage, because nobody knows one.

## How it ends

- **At the 3D room's first drawn frame** (`onFirstFrame` of `OfficeScene`, `startOver`): 0.9 s in which the office comes up (`START_OUT_MS`). `#root` itself is scaled by CSS, so the browser moves it even while the page is busy; clicks and keys reach the office from the beginning. At the end a `resize` is sent, so that whatever measured itself while the page was small measures again.
- **An office that is there sooner waits until the mark has come together**, 2 s from the first paint (`START_SHOW_MS`); a click or a key ends the waiting.
- `/chat` and the office on a phone without the 3D room: the same, when the office's state has arrived.
- Signed out, a page that failed to draw (`PageFailed`), or an office that is never drawn (no WebGL: after 4 s in which the page was free, `START_GIVE_UP_MS`): it fades at once (`startGone`, 0.3 s), and what those pages say is in front.

## Where it is not

The Rent portal, a website's chat, a vault link, and anywhere nobody is signed in: `boot.js` takes it off the page before the first paint. The desktop app's connect form, and *open on this computer*, are as they were.

## One piece from window to window

The desktop app shows `starting.html` before it knows whether the office answers. The office's window opens hidden in the same place and is shown behind it when it has something to show; then the first window goes. The moment the first one began is handed over (`startedAt`), and the flight in the second goes on from there instead of beginning again. An office that does not open leads to the connect form with the reason, as before.

## How it is built

- `src/start/show.js` draws it on a 2D canvas **in a worker** (`OffscreenCanvas`), so it goes on while the page is busy with the app's code; a browser that cannot does it on the page. `orchDraw` is handed to the worker as its own text: it may use nothing from outside itself (a test runs it alone).
- `src/start/boot.js` decides whether it is shown, `src/start/start.ts` is the app's side: the stages, the way out. They speak to the canvas with the event `orch:start`.
- `start-page.ts` (a Vite plugin) puts words, style and script into `index.html` in place of `<!--start-->`, adds the hash of that one script to the page's policy (no `unsafe-inline`), and moves the app's stylesheet behind it so that it does not hold back the first paint.
- **After a change to anything in `src/start/` or to `start-page.ts`: `node scripts/starting-page.ts`** writes `electron/starting.html`; a test fails while it is old.

## The rules it keeps

- No library, no request, no WebGL. `index.html` is about 12 KB with it.
- No sharper than 1.5 points to a pixel and 2.6 million points. A computer that does not keep up gets a smaller picture, and one that still does not, a still one.
- The beginning is not skipped: while a graphics card wakes up, the clock of the flight waits.
- **Where the 3D is drawn by the processor** (no graphics card: `drawnInSoftware`) it stands still from the moment the room is being built: moving, it takes the processor from the room.
- `prefers-reduced-motion`: one still picture, and a plain change to the office at the end.
- One `role="status"` with the words; the canvas is hidden from screen readers.

## Seen, and not tried

Seen on Windows 10 with a graphics card (GTX 1070, Electron 33), filmed from the window: about 60 pictures a second, also while the page itself stood for 6 s setting up the 3D for the first time; the longest gap 0.3 s. In Chromium on Linux also at 390 px wide, in the light theme and without a graphics card. Not tried: macOS, the packaged app, Safari and Firefox, and the change from the desktop app's first window to the second.

Known: in one of eleven starts recorded on 28 December on a busy server without a graphics card, the canvas never appeared: only its dark ground and the line of text, and the office opened as always. The cause is not confirmed; it fits a browser that cannot put the worker's first picture on the page while the page itself stands still. Not seen on a computer with a graphics card.
