# Files on tasks, eyes and a browser for employees

How a picture or a document gets from a person to the employee who does the task, how an employee leaves a screenshot of the result as evidence, and how employees get a browser of their own. Read this before touching `packages/orchestration/src/attachments.ts`, the `files.*` messages of the host agent, or `findBrowserMcp`.

_Built on 2026-11-11 on the owner's request: "an option on the task board to attach pictures and files; agents should be able to leave a screenshot of what they did with their evidence; give them vision so they understand better; they should have a browser from the server, or whatever they need to work efficiently". Why it is built this way: `DECISIONS.md`, "Files on tasks; a browser for employees". What protects what: `SECURITY.md`, "Files on tasks" and "A browser for employees"._

## Reading a file in the window
A file that is text is not downloaded to be looked at: a click opens it over the conversation or the ticket
(`hud/panels/file-view.tsx`, `TextViewer`). Which files, and the colour of a file's chip: `lib/readable.ts` — by the
extension first (what arrives is often typed `application/octet-stream`), then by a `text/…` type; never documents
(PDF, Office), archives, or anything over 2 MB; pictures keep their own viewer. Markdown is drawn as Markdown, the
rest as plain text; of a very long file the first 300 000 characters. It is fetched through the same route as a
download, so nobody reads here what they could not download.

## Watching a video in the window
A video an employee leaves — in the conversation (`attach_file` without a task) or on a ticket — is played, not
downloaded (the owner, 2026-11-14: "I need to be able to watch the mp4s the agents send me; now I only see them as a
download"). Its chip is pink and says **▶ Play**; in a task's *Files* the card shows ▶. A click opens a player over
the window (`file-view.tsx`, `VideoViewer`): the video as wide as 1100 px, the player's own controls (pause, seek,
sound, full screen), and under it its name, caption and size, *Download* and *Close* (Escape, or a click beside it).
Which files: `playableVideo` in `lib/readable.ts` — `.mp4`, `.m4v`, `.mov`, `.webm`, `.ogv`, or a `video/…` type. The
whole file is fetched when it is opened (through the same route as a download; at most 100 MB, the limit of any file
given through the office), never before. A format the player does not know (a `.mov` in HEVC on a machine without
it, for instance) says so and leaves *Download*. Checked by the UI suite's step "an employee gives me a video…" with a
real one-second H.264 file (`tests/fixtures/tiny.mp4`).

## Listening to a sound in the window
The same for a sound (the owner, 2026-11-14: "let me play an mp3 file too"): `.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`,
`.aac`, `.opus`, or an `audio/…` type (`playableAudio` in `lib/readable.ts`), in the conversation or on a ticket. Its
chip is violet and says **▶ Play**; a click opens the same viewer (`VideoViewer` with `audio`) with the player's own
controls under the file's name, *Download* and *Close*. Fetched when opened, at most 100 MB. Checked by the UI suite's
step "an employee gives me a sound (an mp3)…" with a real 0.6-second tone (`tests/fixtures/tiny.mp3`).

## The three parts in one paragraph each

**Files for the employee.** In the task window (and in *New task*) a person attaches files — a button, a drop, or a pasted screenshot. The office keeps the bytes. When the task is handed over, each file is copied to the machine the employee's session runs on, into a folder of the host agent *outside every repository*, and the hand-over lists the paths. The employee opens them with Claude Code's own **Read** tool.

**Files for whoever else needs them.** The one who reviews the work gets its files with the review: what people attached and the evidence its author left, copied to the reviewer's machine the same way and listed in the review's hand-over ("Files on T-12, copied to this machine — … page.png (image) — evidence from Alex: the footer now"). Anyone else who may see a task — a project manager checking it, a team lead, someone asked about it — calls **`get_task_files { task }`** and gets the same, with the path of each file on their machine. Not for Codex workers (they cannot open a file outside their workspace) nor for a rented employee without office work. Added 2026-12-07: a project manager who wanted to look at another's screenshots went into the office's own data folder with `ls`/`find`/`cp`, and each command waited for the owner on Telegram — the high-risk gate holds anything that reaches into the office's own files, at every autonomy level, and stays so. Their instructions now say that `get_task_files` is the way, never that folder. And a session that still goes there (one started before the tool existed, or that forgot) is not put to the owner any more: the office refuses the command at once and copies the files of the tasks it names to the employee, listing them in the refusal (`HELD-REQUESTS.md`).

**Eyes.** Nothing had to be added for an employee to see: Claude Code's Read tool shows an image file to the model, which looks at it (a PNG, JPEG, GIF or WebP; a PDF is read as a document). What was missing was a way for the image to *reach* the session, and for the employee to be told to look — that is the paragraph above and one paragraph of their instructions.

**Evidence to look at.** An employee calls `attach_file { path, caption }` and the office takes that file from their machine and puts it on the task as *evidence*. The task window shows evidence pictures at the top of the *Evidence* tab and under *Files*. Their instructions say: when the work has something to look at — a page, a screen, a chart — take a picture of the result and leave it before `complete_task`.

**A browser.** Where Playwright's MCP server is installed on a machine, every session started there gets a second set of tools, `browser_*`: open a page, read it, click, type, take a screenshot. Headless, on the machine's own Chrome, with a profile that lives only as long as the session. That is how an employee on the server looks at what it built, and how it makes the screenshot it leaves as evidence.

## A file's way, end to end

```
person ──(pieces of ≤ 384 KB)──▶ office: <data folder>/files/<task id>/<attachment id>      Task.attachments[] (the list)
                                    │  at hand-over, or at once if the task is in progress
                                    ▼  files.put (pieces of 1 MB over the agent's link)
              machine of the employee: <agent home>/files/<task key>/<name>                 mode 600, outside any repository
                                    │  the path stands in the task's hand-over
                                    ▼
                         Claude Code: Read <path>   → an image is seen, a document is read
                                    the reviewer at the review, or anyone who may see the task with get_task_files:
                                    the same copy (input and evidence) to their own machine

employee: attach_file { path } ──▶ office asks the machine: files.get (pieces) ──▶ <data folder>/files/…   kind: evidence
person in the office: GET /api/tasks/:id/attachments/:aid  → the picture, or a download
```

- **Limits:** 100 MB a file, 200 files a task (30 until 2026-11-12: a long task with a picture per step was full, and its employee went back to naming paths on its machine). Larger things belong on the machine, named in the task.
- **Names** are made safe (`safeName`: no path, no control characters, not hidden) and unique within a task (`spec.pdf`, `spec-2.pdf`).
- **A file added while the employee is already on the task** is sent at once and they get a message with its path.
- **A task that is deleted** takes its files along (the office's copies; a copy on an employee's machine stays there).
- **Shown or downloaded:** PNG, JPEG, GIF and WebP are sent to the window as pictures. Everything else — PDF, HTML, SVG, anything — is sent as a download with `nosniff`, never as a page.

## Files in a conversation

Asked for by a co-owner (2026-11-12): "when I talk to an employee I want to paste a picture — I grab a screenshot and say 'look at this'. They are temporary, we need not remember them long. And a way to give them files. But most of all: Ctrl+V."

In the conversation window (Talk): **Ctrl+V** with a picture on the clipboard, a file **dropped** on the box, or the **paperclip** at the box's left. What was added waits at the top of the box as a small picture or a name, with a × to take it out; it is sent to the office at once, so *Send* does not wait for it. A picture can be the whole message (the office writes "Look at this." for the words).

```
window ──(pieces of ≤ 384 KB)──▶ office: <data folder>/files-said/<employee id>/<file id>      held for whoever sent it
          Send, with the ids        │  files.put, before the words go
                                    ▼
              machine of the employee: <agent home>/files/said/<8 of the id>-<name>             mode 600, outside any repository
                                    │  the paths stand under the message: "Files that go with this — open each with the Read tool…"
                                    ▼
                         Claude Code: Read <path>   → an image is seen, a document is read
```

- **Not a task's files.** Nothing is tracked and nothing is evidence. With *Track as a task* on (the clipboard icon), the same files are attached to the new task instead (the part above), and are kept with it.
- **The message keeps two texts**: `said` — what the person wrote, which the conversation shows with the pictures over it — and `body`, the same with the paths added for the employee. `Message.files` lists what went along.
- **Nothing is sent without its file.** A file that has not arrived whole, or a machine that is not in the office, refuses the message: "look at this" does not arrive alone.
- **How long.** The office keeps its copy **seven days** (`SAID_KEEP_MS`) so the conversation can show the picture, then drops it and the conversation says "no longer kept here". A file that was uploaded and never said is given up after an hour, or at a restart. **The copy on the employee's machine is not removed by anything**: there is no call for it yet, and a member's own computer runs the agent of their desktop app.
- **Limits:** 100 MB a file, 10 files a message. Names are made safe as for a task's files.
- **Who:** whoever may talk to that employee (level *work*, and their member's alone on a member's computer). A file is its sender's until it is said: nobody else adds to it or sends it. A visitor neither sends nor sees them.
- **Sent, and seen to be sent.** A paste that names files is taken in by Claude Code over a moment; the agent presses Enter once it sees the paste in the input box and again while it is still standing there (`DECISIONS.md`, "After Enter, the input box is looked at").
- **Not for** a repeated instruction (a routine is words), nor for what a team lead tells someone.

### The other way: a file from the employee

`attach_file { path, caption? }` is how an employee gives a person a file. **On a task** it is that task's evidence (above). **With no task in progress** it goes into their conversation with the boss: the office takes it from their machine (`Attachments.pull` → `files.get`, the same limits on what may be read), keeps it beside the files that were said to them (`SaidFiles.give`; listed in the office's key-value store under `saidFiles.given`, seven days), and records `agent.file_given` — which is what the conversation window draws: a picture is shown (a click looks closer), and every file has **Download**. The boss is told in the Inbox ("… gave you a file"). A file left on a task is recorded with the same event (with `taskId`), so the conversation shows it too, from the task's own copy. An employee may give sixty files an hour this way. Their instructions say: when the boss asks to see something, give it with `attach_file`; a path in a reply shows nobody anything.

A **ChatGPT (Codex) employee** has no `attach_file` of its own: the pictures it makes are given by its runner the same
way, from the session's `images` folder (`CODEX.md`, "Pictures"). One an owner gave a terminal (`codexShell`) also gives,
itself, files from the folder it works in — `attach_file` and `files` on a comment — never a credential file or the
office's own (`CODEX.md`, "Files it made, on a ticket"; 2026-12-21).

### Files with a comment on a task

A person's comment (`POST /api/tasks/:id/comments { body, attachmentIds }`) may name files of that task: the window uploads them as the task's files first (**Attach…**, a pasted screenshot, a drop in the task's box), and they are then tied to the comment (`TaskComment.attachmentIds`) — delivered to the employee as any file of the task is, and shown under the comment: pictures as pictures, everything else as a name that downloads. An employee's comment carries files the same way (`comment_on_task … files`, `TASKS.md`).
- Code: `packages/orchestration/src/said-files.ts` (`SaidFiles`), the routes `POST /api/employees/:id/files`, `…/files/:fid/data`, `GET …/files/:fid` and `fileIds` on `POST …/message` in `apps/server/src/server.ts`; the window `apps/desktop/src/hud/panels/said-files.tsx` (`usePendingFiles`, `PendingStrip`, `SaidFilesOf`) used by `talk.tsx`. Test: `tests/e2e/47-said-files.test.ts`.

## Where things are

| | |
| --- | --- |
| The store, delivery, evidence | `packages/orchestration/src/attachments.ts` — `Attachments` (`begin`, `append`, `open`, `remove`, `deliver`, `attachFrom`, `dropTask`), `safeName`, `mimeOf`, `isImage` |
| The list on a task | `Task.attachments: TaskAttachment[]` in `packages/contracts/src/entities.ts` (`kind: 'input' \| 'evidence'`, `paths`: where a copy stands on each machine) |
| For people | `POST /api/tasks/:id/attachments` (say what it is), `POST …/attachments/:aid/data` (a piece), `GET …/attachments/:aid`, `DELETE …/attachments/:aid` in `apps/server/src/server.ts`; rules in `access.ts` |
| On the machine | `files.put` / `files.get` in `packages/contracts/src/protocol.ts`; `putFile`, `getFile`, `filesRoot` in `apps/host-agent/src/agent.ts`. Every session is started with `--add-dir <agent home>/files` so it may read there |
| The hand-over | `TaskManager.startTask` in `tasks.ts` ("Attached files — open each with the Read tool…") |
| The employee's tool | `attach_file` in `FILE_TOOLS` (`packages/integrations/src/mcp.ts`), handler in `mcp-tools.ts`; `get_task` lists a task's files |
| What employees are told | `systemPromptFor(…, files, browser)` in `prompts.ts` |
| The window | `apps/desktop/src/hud/panels/task-files.tsx` (`TaskFiles`, `PendingFiles`, `uploadFile`), used by `tasks.tsx` |
| The browser | `findBrowserMcp` in `packages/execution/src/claude.ts`; `HostInfo.browser`; `LaunchSpec.browser`; the `browser` entry of a session's `mcp.json` and `mcp__browser` in its allow list (`planClaudeLaunch`); the switch `OwnerSettings.employeesBrowser` (Settings → Employees) |

## A browser: installing it on a machine

The office never downloads a browser or the tool by itself. Somebody installs the tool once per machine; the agent finds it at start and reports it (`HostInfo.browser`), and from then on sessions started there have it.

On the office's server (done on 2026-11-11; Chrome was already there):

```sh
# as the user the office runs as
mkdir -p ~/orchestrator-office/browser && cd ~/orchestrator-office/browser
echo '{"name":"office-browser","private":true}' > package.json
npm i @playwright/mcp@0.0.83 --ignore-scripts        # pinned; 19 MB; beside `app`, so a deploy does not touch it
systemctl --user restart orchestrator-office          # the agent looks for it when it starts
```

- **Where it is looked for** (`findBrowserMcp`): `ORCH_BROWSER_MCP` (the path of its `cli.js`), then `browser/node_modules/@playwright/mcp/cli.js` beside the office program, in the agent's home, and in `~/.orchestrator/` (a member's own computer: install it there the same way).
- **Which browser:** the machine's Google Chrome when it has one (`--browser chrome`); otherwise the Chromium that `npx playwright install chromium` puts in place (that one *is* a download of about 150 MB, and on Linux may need system libraries — `npx playwright install-deps` needs root).
- **How a session runs it:** `node cli.js --headless --isolated --file-paths absolute [--browser chrome] --output-dir <session folder>/browser`. `--isolated`: nothing is kept between sessions — no cookies, no logins. Screenshots land in the session's own folder, from where `attach_file` can take them.
- **What the browsers may take** (`browserShare`, `BROWSER_IDLE_MS` in `packages/execution/src/claude.ts`): with `--idle-timeout 600000` a browser closes after 10 minutes without a call, and the next call opens a new one at `about:blank`; passed only when the installed tool's README lists the option, since an older tool would refuse to start with it. On a machine with 8 processors or more all browsers share the last quarter of them (`taskset`; on 48 that is 36–47); everywhere they come last for the processor (`nice -n 19`) and, where there is `ionice`, for the disk. How much `ionice` does depends on the disk's scheduler. It bounds what they use together, not how many there are, and not their memory. Tried with a real Chrome on 2026-12-22: 10 processes gone after the idle time; a page that draws without rest took about 9 processors, all inside the share.
- **Updating it:** change the version in the `npm i` line (take one that is a few weeks old), restart. **Removing it:** delete the `browser` folder, restart.
- **Switching it off for everyone:** Settings → Employees → *Employees have a browser*.

Tried by hand on the server after installing: the tool started as a session starts it, opened `https://example.com` in Chrome 156 and saved a screenshot (25 tools offered).

## Testing it

- `tests/e2e/28-attachments.test.ts` — real server, agent and sessions with the scripted worker: attaching in pieces, names, the copy on the machine (place, bytes, mode, not in git), the hand-over naming the files, a file added mid-task, evidence from the worker and opening it in the office, everything that is refused, who may, a restart, deleting a task; and a stand-in browser tool that the session's `mcp.json` must carry — and must not when the office says no.
- `packages/orchestration/test/attachments.test.ts` — names, types, finding the browser.
- In tests the browser tool is a stand-in file named by `ORCH_BROWSER_MCP`; no browser is started. `ORCH_BROWSER_CHROME=none` makes the machine look as if it had no Chrome.

## Limits, plainly

- **A copy on an employee's machine stays there** after the file is removed from the task or the task is deleted. On a member's own computer that is the member's disk.
- **Files are not looked into.** The vault does not find a password inside a picture or a PDF, and the long memory does not file what a document says. An employee is told never to attach a file that holds a credential; nothing prevents it.
- **Where evidence may come from** (the machine's agent, `getFile`): the employee's working folder (and its repository), the folder its browser saves to, the files the office put on the machine for it, and temporary folders — never "anywhere the machine lets the office work", which is usually the whole home folder. Nothing hidden (a file or folder whose name starts with a dot) and nothing that is a key or a credential by its name (`id_ed25519`, `*.pem`, `*.key`, `owner-token`, a session's own `mcp.json` or `settings.json`, …). This is a fence around a tool, not around the employee: its shell can still read what its user can read, under Claude Code's own rules.
- **Evidence is whatever the employee attaches.** A screenshot is not checked against the work. It is something to look at, not a verification — the verification command is still what decides.
- **Messages cannot carry files** — only tasks. To show an employee a picture, put it on a task (or on their machine).
- **SDK-managed workers** get the files and `attach_file`; the browser entry is written for interactive sessions only.
- **The browser can reach whatever the machine can reach**, including addresses inside its network, and what a page says can steer a model (see `SECURITY.md`). It runs as the same user as the session; it has no access the session's shell did not already have.

## Not verified with real Claude Code

- That a session reads a file under `--add-dir <agent home>/files` without a permission prompt in every permission mode.
- That an employee, told to, really opens an attached picture before starting, and really leaves a screenshot when the work is visual.
- The browser tools inside a real session (they were tried by hand over the same protocol, not through Claude Code), and how much of a session's context a page snapshot takes.

Files given in the conversation (not on a task) put **one line in the Inbox** per run of files: the next file before
the boss read it adds to that line ("gave you 3 files", the names under it) instead of a new one (`Comms.noteGivenFile`).

## Pages

The owner, 2026-11-24: "the accountant sent me HTML; we need a way to see the HTML pages and the like that agents
make." A file named `.html`, `.htm` or `.svg` — given in the conversation (`attach_file` with no task) or left on a task —
opens **as the page it is**: *Open* (in the conversation, on the ticket's file list, and on its tile under "Left by the
employee to look at") shows it over the window on white, with *Source* (its HTML, in the text reader), *Open in browser*
and *Download* (`PageViewer` in `apps/desktop/src/hud/panels/file-view.tsx`; `isPageFile` in `lib/readable.ts`). In the
conversation the page is also **shown right where it was given**: a small live view of it (`PagePreview`, half size), a
click on which opens it — the owner, the same day: "I don't see it in Talk" (it was only a name to click).

How it is kept apart from the office (`apps/server/src/page-view.ts`): a person who may open the file asks for it
(`POST /api/employees/:id/files/:fid/page` — owners, like the file itself; `POST /api/tasks/:id/attachments/:aid/page` —
whoever may see the task's details) and gets a **ticket** for that one file, good for ten minutes; the page is loaded
from `/view/<ticket>/<name>` — no sign-in, the ticket is the key — in a frame. Its response carries its own policy: a
**sandbox** without `allow-same-origin` (an origin of its own: no token, no storage, nothing of the window around it, and
the office's API answers it as a stranger), scripts, styles, pictures, fonts and requests inline or over https (agents'
pages use CDNs), popups out to the browser, no forms posted, framed only by the office's own window
(`frame-ancestors 'self'`), `no-referrer`, `no-store`. The frame has the same `sandbox` attribute. *Open in browser* opens
the same ticket in the computer's browser. Through the TLS door (members' apps, the domain) `/view/<ticket>/<name>` is let
through like the other pages (`doorAllows` in `apps/server/src/door.ts`) — the first build forgot it, and the owner's app
showed the door's JSON refusal as a white page. The office's own downloads of these files stay `application/octet-stream`
under `sandbox` as before. Employees are told (`attach_file`) that a page is shown as a page. Tests:
`tests/e2e/73-page-view.test.ts`; seen in a development office (a page with a heading, an amount and squares drawn in
SVG, opened from the ticket's tile).

## Watching a video (`watch_video`, 2026-12-17)
A ticket stood blocked because its employee could not watch the MP4 on it ("this session can only list attachments; no video or audio playback"). An employee cannot play a video; the office's own machine can take it apart. **`watch_video`** (`task`, `file`; default the newest video on the task) runs `apps/server/src/video-look.ts` on the office's machine: **nine frames** spread over the video in **one picture** (3 × 3 in time order; tall cells for a tall video such as a reel), its length and size, whether it has **sound** and how loud (ffmpeg `volumedetect`), and **what is said**, written down by Whisper when voice is set up (`speech.ts`, as for Telegram voice messages). The picture is put on the employee's machine with the task's other files (`Attachments.watch`, `files.put`); the answer gives its path (open it with Read), the time of each frame, the loudness and the words. Kept next to the video (`<files>/<task>/<id>.look/`). Offered only where the office's machine has ffmpeg and ffprobe (`hasFfmpeg`) and keeps files; not to Codex workers (they cannot open a picture); for a rented employee under the *Files* switch. Measured on the server: a 15 s reel in about 16–23 s, most of it Whisper. **A moment looked at closely**: `from` and `to` (seconds) spread the nine frames over that part only — 6.0 to 6.8 s gives a frame every 0.1 s (asked for on the ticket that started it: a spark at 6.2–6.5 s). What it cannot show: motion between the frames, timing, transitions — the answer says so. Tests: `apps/server/test/video-look.test.ts` (a real ffmpeg-made clip), `packages/orchestration/test/office-help.test.ts` ("watch_video…").
