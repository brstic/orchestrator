# The start

What a person sees from opening the office (the page or the desktop app) until the 3D room is on the screen. Read this before touching `apps/desktop/src/start/`, `apps/desktop/start-page.ts`, `apps/desktop/electron/starting.*`, or the camera the room opens with (`packages/office-3d/src/opening.ts`).

## The idea

**The drawing becomes the office.** The picture is the office's own floor plan, seen by exactly the camera the 3D room opens with. The floor comes up, the walls rise, the desks are set down. The office is dark until the app's code has arrived; then the lights go on from the door outward and the terminals begin to glow. The gold ring of *you* stands where you will stand; on its beat gold strokes go out to the desks and the screens answer. People come in from the street and walk to work. When the room draws its first frame, the drawing dissolves and the real floor, walls and desks are in the same places. Dark theme: an office at night. Light theme: a paper model by day.

## What is shown when

| What is happening | Words | The office |
| --- | --- | --- |
| The desktop app opens the office it starts with (`starting.html`, its own window) | Connecting to *the office's name*, and *Choose another office* | lights on |
| `index.html` is there, the app's code is not | Loading the app | dark, being set up |
| The app runs, no answer from the office yet | Connecting to the office | lights go on |
| Connected, the 3D room is being built | Setting up the rooms | lights on |
| No connection | Cannot reach the Orchestrator server. Retrying… | lights out |
| A file of the app did not arrive | The office could not be loaded. *Try again* (loads the page again) | lights out |

The words are the only progress there is: no percentage, because nobody knows one.

## How it ends

- **At the 3D room's first drawn frame** (`onFirstFrame` of `OfficeScene`), at once: 0.4 s of fading (`START_OUT_MS`) that lets every click through, then it is taken off the page. There is no shortest time.
- `/chat` and the office on a phone have no 3D room: it ends when the office's state has arrived.
- Signed out, or a page that failed to draw (`PageFailed`): it ends, and what those pages say is in front.
- An office that is never drawn (no WebGL): after 4 s in which the page was free (`START_GIVE_UP_MS`).

## Where it is not

The Rent portal, a website's chat, a vault link, and anywhere nobody is signed in: `boot.js` takes it off the page before the first paint. The desktop app's connect form, and *open on this computer*, are as they were.

## One piece from window to window

The desktop app shows `starting.html` before it knows whether the office answers. The office's window opens hidden in the same place and is shown behind it when it has something to show; then the first window goes. The moment the first one began is handed over (`startedAt`), and the picture in the second goes on from there instead of beginning again (`--t`, a negative delay on every animation). An office that does not open leads to the connect form with the reason, as before.

## How it is built

- `src/start/draw.ts` draws the floor plan of `defaultLayout()` through `openingCamera`. **After a change to the default floor plan, the opening camera or anything in `src/start/`: `node scripts/start-drawing.ts`** writes `src/start/drawing.svg` and `electron/starting.html`; a test fails while they are old.
- `start-page.ts` (a Vite plugin) puts picture, style and `boot.js` into `index.html` in place of `<!--start-->`, adds the hash of that one script to the page's policy (no `unsafe-inline`), and moves the app's stylesheet behind the picture so that it does not hold back the first paint.
- `src/start/start.ts` is the app's side: the stages, the way out.

## The rules it keeps

- It moves only `transform` and `opacity`, so the browser goes on playing it while the app's code keeps the page busy. A test reads the keyframes for anything else.
- No library, no request, no WebGL. `index.html` is about 54 KB with it (14 KB compressed).
- **Where the 3D is drawn by the processor** (no graphics card: `drawnInSoftware`) the picture stands still from the moment the room is being built, and the room draws nothing else before its first frame. Moving, it took the processor from the room and the office came much later.
- `prefers-reduced-motion`: the finished picture, still, and no fading at the end.
- One `role="status"` with the words; the drawing is hidden from screen readers.

## Not tried

A computer with a graphics card, the packaged app on macOS and Windows, Safari and Firefox. Where one window takes over from the other, a display without a window manager (the test machine's) shows the bare background of the theme for about a tenth of a second; the first window is kept in front to prevent that, which needs a window manager and was not seen working.
