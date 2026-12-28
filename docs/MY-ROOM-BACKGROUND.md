# Keeping your room online with the app closed

_Built on 2026-12-13 on the owner's request: "one should not have to be in the office through Orchestrator for the room's service to keep running in the background — when leaving Orchestrator, ask: do you want to keep your room online, or something like that."_

A member's **room** is their own computer in an office someone else runs: the desktop app brings it in (`personal-host.cjs`: a relay to the office's door and the host agent that runs the member's own employees in tmux). Until now it lived and died with the app: close Orchestrator and the office could no longer reach those employees.

Now, leaving the office (closing the window, Cmd+Q) while the room is online asks:

> **Leave this office — and your room?** — *Keep my room online* · *Take my room offline* · *Cancel*

- **Keep my room online**: the app hands the room to a process of its own (`node personal-host-cli.cjs --background <file>`), started detached, so it outlives the app. Employees on this computer go on working; the office reaches them, hands them tasks, starts and stops them, as while the app was open.
- **Opening the office again** takes the room back: the app stops that process first (`stopBackground`), then brings this computer in as always — never two at once.
- **My room → "When you close Orchestrator, your room"**: *Ask me* (the default), *Stays online*, *Goes offline*. Chosen there, nothing is asked on leaving; the usual "Leave this office?" says which it will be.
- Closed to be replaced by a newer build (`scripts/update-mac-app.mjs`, SIGUSR2): nobody is there to ask, so the room stays online only for someone who chose *Stays online*.

## How it works

`apps/desktop/electron/room-background.cjs`, used by `main.cjs` (`leaveWithThisComputer`, `bringThisComputer`, the window's close question):
- **What it is started with** is what the app's own room was started with (`myHostSpec`): the Node.js the app found, the agent, the folders it may use (on a Mac, the home and the person's own disks), the PATH with tmux and claude.
- **The office's address and the member's token** go in a file of this user's only (mode 600) in the app's own folder, which the process reads and **deletes at once** — never on a command line, where other users of the computer could read it (tested).
- **`room-background.json`** in the app's folder says which process it is and for which office; a process counts as our room only when its command line is `personal-host-cli.cjs --background` (a pid reused after a restart is not taken for it, and not stopped).
- **Its log** (what personal-host reports, with the time) is `room-background.log` in the app's folder (`~/Library/Application Support/Orchestrator` on a Mac).
- The choice is `room-choice.json` there.

## Not done / not seen

- **Windows**: not yet — there the room runs inside WSL through the app's own pipes (`wsl-host.cjs`), which end with the app. The question is not asked there and My room shows no choice. The other half is there since 2026-12-28: *Start with Windows* brings the app and the room back after a restart ([BACK-TO-WORK.md](BACK-TO-WORK.md)).
- **After a restart of a Mac or a Linux computer** the background room is not started again by itself (no login item / LaunchAgent): it runs until the computer restarts or the app takes it back.
- **Not tried against a real office**: tested with a stand-in for the host (`apps/desktop/test/room-background.test.ts`: started apart, the token only in a file that is gone, not on the command line, found again, stopped; a reused pid; the choice) and the real `personal-host-cli.cjs` reading and deleting its file. The handover in a real member's app — the app's agent stopping, the background one joining through the relay — has not been watched yet.
