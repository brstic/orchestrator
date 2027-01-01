# Keeping your room online with the app closed

_Built on 2026-12-13 on the owner's request: "one should not have to be in the office through Orchffice for the room's service to keep running in the background — when leaving Orchffice, ask: do you want to keep your room online, or something like that."_

A member's **room** is their own computer in an office someone else runs: the desktop app brings it in (`personal-host.cjs`: a relay to the office's door and the host agent that runs the member's own employees in tmux). Until now it lived and died with the app: close Orchffice and the office could no longer reach those employees.

Now, leaving the office (closing the window, Cmd+Q) while the room is online asks:

> **Leave this office — and your room?** — *Keep my room online* · *Take my room offline* · *Cancel*

- **Keep my room online** (a Mac, Linux): the app hands the room to a process of its own (`node personal-host-cli.cjs --background <file>`), started detached, so it outlives the app. Employees on this computer go on working; the office reaches them, hands them tasks, starts and stops them, as while the app was open.
- **Opening the office again** takes the room back: the app stops that process first (`stopBackground`), then brings this computer in as always — never two at once.
- **My room → "When you close Orchffice, your room"**: *Ask me* (the default), *Stays online*, *Goes offline*. Chosen there, nothing is asked on leaving; the usual "Leave this office?" says which it will be.
- Closed to be replaced by a newer build on a Mac (`scripts/update-mac-app.mjs`, SIGUSR2): nobody is there to ask, so the room stays online only for someone who chose *Stays online*.

## On Windows

_Since 2027-01-01, asked for by an owner: "when I close Orchffice, can the office go on working for me as on the Mac."_ The same question and the same choice in My room. What differs is where the room is meanwhile:

- **Orchffice stays as an icon by the clock**, without a window. Windows may keep it behind the small arrow there; drag it out to see it all the time. Right after closing, a note beside the clock says so.
- **Point at the icon**: it says whether your room is online, and in which office. **Click it**, or start Orchffice as always: the office opens, and the room is taken back as it is. Nothing is stopped or started; your employees do not notice.
- **Right-click → Take my room offline**: the room leaves the office and Orchffice closes. Your employees' sessions stay in WSL until WSL itself shuts down, which it does a little after nothing uses it any more; they go on in the same conversation when the room is back.
- **An update** goes in while the window is closed: at once if one was waiting when you closed it, else after ten minutes without anybody at the computer. The icon goes away for about a minute and comes back, still without a window; WSL is held awake meanwhile, so the sessions go on. In that minute the office does not reach the room.
- **Sleep**: the computer stands still, and the room with it. The office shows it as offline; after waking it connects again and your employees go on. To have them work all night, the computer must not go to sleep.
- **Signing out of Windows, restarting, shutting down**: everything stops, Orchffice and WSL too. The room is back after the next sign-in only with **Start with Windows** on ([BACK-TO-WORK.md](BACK-TO-WORK.md)); then with the office's window open. Locking the screen or switching it off stops nothing.
- Ending *Orchestrator.exe* in Task Manager takes the room offline too.

## How it works

`apps/desktop/electron/room-background.cjs`, used by `main.cjs` (`leaveWithThisComputer`, `bringThisComputer`, the window's close question):
- **What it is started with** is what the app's own room was started with (`myHostSpec`): the Node.js the app found, the agent, the folders it may use (on a Mac, the home and the person's own disks), the PATH with tmux and claude.
- **The office's address and the member's token** go in a file of this user's only (mode 600) in the app's own folder, which the process reads and **deletes at once** — never on a command line, where other users of the computer could read it (tested).
- **`room-background.json`** in the app's folder says which process it is and for which office; a process counts as our room only when its command line is `personal-host-cli.cjs --background` (a pid reused after a restart is not taken for it, and not stopped).
- **Its log** (what personal-host reports, with the time) is `room-background.log` in the app's folder (`~/Library/Application Support/Orchestrator` on a Mac).
- The choice is `room-choice.json` there.

**On Windows** nothing is handed over (`room-in-tray.cjs`, and `behind`, `closeButStay`, `openFromTray`, `startBehind` in `main.cjs`). The room runs in WSL at the other end of the app's own pipes, and WSL stays awake only while a Windows program uses it, so the app itself stays, without a window (why: [DECISIONS.md](DECISIONS.md)).
- Opening the same office again keeps the running host and its agent; another office stops it first, as always. One app at a time (`requestSingleInstanceLock`), so never two agents.
- A room that drops out while the window is closed is tried again as it is with the window open; the icon says so.
- An update restarts the app with `--room-only=<saved office>`: the icon and the room, no window. Put in while the office was open, it is `--office=<saved office>`: that office's window. `apply-update.ps1` starts `wsl.exe -e sleep 600` before the app is gone, so WSL does not shut down in between.

## Not done / not seen

- **On Windows**: tried on 2027-01-01 with the packaged app on a Windows 10 computer (`tests/windows/room-stays.mjs`): two employees mid-task, closed with each answer and with *Stays online*, a new task while closed, opened again by starting the app and from the icon, an update while closed, *Take my room offline* in both places. WSL and Claude Code were stand-ins. The note beside the clock right after closing was not caught in a picture. On the same day on a member's computer with a real WSL and real Claude Code: the app updated itself (the room was away about 13 s, every session went on), was closed with *Keep my room online*, and all eight running sessions stayed connected (reported from that computer); in the ten minutes after, three more employees started there and the office saw no gap. **Not tried**: hours without the app (so not that WSL stays awake that long), sleep, signing out, the ten idle minutes before an update, and Windows 11 knowingly (which Windows that computer has was not noted).
- The first update *to* the version with this still goes by the old version's script: the app closes and opens once as before, and WSL is not held awake meanwhile.
- **After a restart of a Mac or a Linux computer** the background room is not started again by itself (no login item / LaunchAgent): it runs until the computer restarts or the app takes it back.
- **Not tried against a real office**: tested with a stand-in for the host (`apps/desktop/test/room-background.test.ts`: started apart, the token only in a file that is gone, not on the command line, found again, stopped; a reused pid; the choice) and the real `personal-host-cli.cjs` reading and deleting its file. The handover in a real member's app — the app's agent stopping, the background one joining through the relay — has not been watched yet.
