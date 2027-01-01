# Back to work after a restart or a lost connection

_Built on 2026-12-28 on an owner's request: "when the machine goes down, the agents should continue automatically"._

A computer is restarted, its app is closed, the internet goes away, the office itself is updated: whoever was in the middle of a task goes on by themselves when it is over. Nobody has to press *Start* or write "continue".

## On Windows: "Start with Windows"

**My room → Start with Windows** (the desktop app on Windows; off until you turn it on). After a restart, Orchffice opens the office you were in as soon as you **sign in to Windows**, starts WSL, brings this computer in, and your employees go on.

- **Before somebody signs in to Windows nothing starts**: not the app, not WSL, not the employees. A computer that restarts at night (an update, a power cut) waits at the sign-in screen. Letting Windows sign in by itself is a setting of Windows; the office neither changes nor needs it.
- Turning it on also makes this office the one that opens by itself. Turning it off takes Orchffice out of Windows' list and leaves that choice as it is.
- If it is switched off in **Windows Settings → Apps → Startup**, My room says so: only Windows can switch it back on there.
- **The network or the office is not there yet**: the app tries for a minute on its starting picture, then on the start screen, every 5 and then every 30 seconds, until it gets in or you click or type there.
- **WSL is slow or failed**: starting it may take two minutes. After a failure the room tries again after 10 s, 30 s, 1, 2 and 5 minutes, then every 5 minutes, and My room says when. A computer without WSL that was never in an office is not tried again: there *Install WSL* is the way.
- Opened a second time, the app that is already there comes to the front. (Two would fight over the room.)

With the app only closed, not restarted, the room can stay online: on Windows, a Mac and Linux ([MY-ROOM-BACKGROUND.md](MY-ROOM-BACKGROUND.md)). On a Mac and Linux there is no *Start with Windows*.

## Who goes on, and who is left alone

| When the machine is back | What happens |
| --- | --- |
| In the middle of a task, the session is gone | The same conversation is started again and told to go on with that task |
| In the middle of a task, the session is still there but stands still | Told to go on, 20 seconds after the connection is back |
| The turn ended while nothing listened (the app was closed) | The office looks at the screen; twice the same with an empty input box means it is over, and they are told to go on |
| Idle, with no task in progress | Left asleep |
| Waits for an answer to a question they asked the boss, or the task is blocked | Left alone; the answer wakes them |
| An approval, a question of Claude Code's own or a prompt in the terminal was open | It ended with the session: the same conversation is started again and told to go on, and asks again if it still needs it |
| Signed out of Claude or ChatGPT | Not started; the project manager is told that a person has to sign in there |

**Not all at once.** For 20 minutes after a machine connects, at most **two** sessions on it are starting at a time; the next one starts when one of them shows a sign of life, or after 25 seconds. People in the middle of a task come before everybody else.

**A turn that ended with an error** of the connection or the service: told to go on after 1, 5 and 15 minutes. If all three end the same way, the project manager is told.

**Said once.** A connection that comes and goes does not bring the same words again within half an hour; whoever still stands still then is told when that is over.

## Who could not be brought back

The project manager is told who and why, in one message for all of them on that machine: signed out, no Claude Code there, a session that keeps ending, a start that fails for three minutes, or a session that has not come up after twenty. With no project manager, the owners and the member whose computer it is get a notice, one for each computer. The office goes on trying, except where the session keeps ending.

A computer that stays away for 15 minutes with somebody on it in the middle of a task is reported once for that absence, as news that wakes nobody.

## How it works

- `packages/orchestration/src/bring-back.ts` (`BringBack`): whom the office waits for is kept in its store (`bring-back`), so a restart of the office does not forget them. It looks every 20 seconds. `registry.ts` (`sessionDied`, `goneWhileAway`) says whose session ended; `comms.ts` (`wakeFor`) and the scheduler in `tasks.ts` ask it whether one more may start.
- `apps/desktop/electron/start-with-windows.cjs`: the entry Windows keeps for the signed-in user (`HKCU\…\Run`, the app with `--at-login`), and trying the room again. `wsl-host.cjs` waits for WSL without holding the window up. `main.cjs`: trying the office again, one app at a time.
- `comms.ts` (`holdCall`): a tool call that waits for an answer is cut off when its session ends. A computer that lost its power closes no connection, so the answer would go to a call nobody listens to any more.

## Tried, and not

- Unit tests: `packages/orchestration/test/bring-back.test.ts`, `apps/desktop/test/start-with-windows.test.ts`.
- **On a Windows 10 computer** (2026-12-28, `tests/windows/back-to-work.mjs`, all 18 checks passed): four employees, two in the middle of a task, one idle, one waiting for an answer.
  - Only the app restarted: the sessions stay; whose turn had ended meanwhile was told to go on 20 s after the computer was back.
  - The computer down (app, room, tmux and every session ended): both went on with their task in the same conversations, without a click, 29 s after the "sign-in", with the network 20 s late. The idle one was not woken; the one who waited came back with the answer.
  - Opened a second time: the first came to the front. Switched off: gone from Windows' list.
  - Real there: the app, the switch, Windows' start list, the office with its door, the room's host, its agent and tmux. **Stand-ins**: WSL (each command goes to a Linux shell elsewhere), Claude Code (a scripted worker), and the sign-in (the command from Windows' list was started from the signed-in desktop).
- **Not tried**: a real restart of the computer with a real sign-in, a real WSL, a real Claude Code, and the packaged app (the program was run from the repository).
