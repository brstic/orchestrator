# The desktop app for download

_Built on 2026-12-11 on the owner's word: "make download links for the macOS app on the office's address" — and "let the newest version always be there"._

## What a person sees

The office's own address (its entrance page, `ENTRANCE-PAGE.md`) shows **Download for macOS** twice: under the first paragraph at the top, and at the end beside "Work here every day?", with how to open an app that is not notarized. Under the button: which Macs (Apple silicon), the size, the version and the day it was built. Nothing is shown when the office has no app to offer — and never in the public demo office.

## Where the file comes from

`pnpm deploy:server`, run on a Mac, builds the desktop app as well as the server's package — into `release-download/`, a folder of its own, so the app running from `release/` is never touched — and puts its disk image on the server:

- `~/.orchestrator-office/server/downloads/Orchestrator-<version>-<arch>.dmg`
- `~/.orchestrator-office/server/downloads/latest.json` — `{ "mac": { file, version, build, arch, sha256 } }`, written after the image is in place
- older images in that folder are deleted

So the download is always what was deployed last. `ORCH_DEPLOY_NO_APP=1 pnpm deploy:server` deploys the server only (and leaves the download as it was); a deploy from Linux does the same.

## How it is served

`apps/server/src/downloads.ts`, routes in `server.ts`:

- `GET /download` → `{ mac: { file, version, build, arch, bytes, sha256, url } | null }`
- `GET /download/<file>` → the image, as an attachment — **only** the file `latest.json` names, and only a name of the shape `Orchestrator-<version>-(arm64|x64).dmg` in that folder. Nothing else in the data folder can be reached this way.

Both are open to anybody who reaches the address, through the door too (`door.ts`, `ALLOWED`): the app is the same program as the public repository. A phone is turned away from them, as from everything but the Rent portal (the app is for a Mac).

## Windows

Since 2026-12-11 the page offers the Windows app too (the owner: "put a download link for Windows as well"): **Download for Windows** beside the macOS button (first for a visitor whose browser says Windows), the 64-bit zip, with the ARM one as a small link. It is what `package.mjs --windows` makes — Electron's official Windows build, its checksum checked, with `Orchestrator.exe` branded — and the deploy puts both zips beside the disk image and names them in `latest.json` (`"windows": [ … ]`, x64 first); `GET /download` lists them, `GET /download/<zip>` serves only those names (`application/zip`).

**Said on the page, because it is so:** the packaged Windows app **has not been run on a Windows PC** (the same program from the repository was, on Windows 11, up to a computer online in a test office — `INSTALL.md`); it is not signed (SmartScreen: *More info → Run anyway*); and a room of one's own on Windows runs inside WSL2 (below).

## Windows: offered by every Put live (2026-12-21) — switched off until reviewed

**Not on yet:** the code is in, but `self-update.sh` runs it only with `ORCH_SELF_WINDOWS=1`, which nothing sets: the project manager's condition is a trial run on the Windows test computer before an offer, and a review (T-1766). Until then a Windows offer is made by hand, as on 2026-12-21.


Until 2026-12-21 a Windows zip came only from a deploy on a Mac, so a Put live on the server changed the office but not the app on a member's Windows computer — nor its agent, which the app carries and starts in WSL: a change in the agent (a ChatGPT employee's terminal, T-1717) never reached that computer. An owner decided (2026-12-21, "all automatic"): every Put live builds the Windows app of the same version and, **once that version is live**, offers it.

- **Built** beside the office's package (`package.mjs --no-app --windows --keep-going`, `scripts/self-update.sh`). A processor that cannot be built on the server is written down (`<out>/windows-<arch>.failed`) and the rest go on: **Windows ARM is not built on the server** (its Linux tools for WSL are made in an ARM container, and the server has no ARM emulation), so ARM keeps what was offered before.
- **Checked, then offered** (`scripts/offer-windows.mjs`): a zip is offered only when it is whole (`unzip -t`), is this version (its `package.json`), has `Orchestrator.exe` and the agent, holds no `docs/private`, and — beside the app's own code (`resources/app`, except its `vendor/linux`) — has the same files of the same size as the zip offered before it: Electron and its files, the Linux node and tmux for WSL (`Orchestrator.exe`, whose details carry the version, and `vendor/linux/VERSIONS` may change size). When Electron itself changed (its `version` file), that comparison is skipped. Checked on the real zips: 2026.1220.2014 against 2026.1217.1117 rebuilt — the same. Then it is put in `downloads/` and named in `latest.json` with its SHA-256; the Mac entry is not touched.
- **Said:** the release's status line ends with what happened, e.g. `2026.1221.900 is live · Windows x64 2026.1221.900 offered; Windows arm64 not built (no ARM emulation on this server), stays at 2026.1217.1117`. A processor left behind is always named.
- **Put back, one command:** the offer before is kept (`latest.json.prev` and its zips): `node scripts/offer-windows.mjs --put-back --downloads ~/.orchestrator-office/server/downloads` (in the running program's folder) puts it back at once. Older zips are removed.
- **What a member does:** nothing — the app asks every half hour, downloads the new zip and puts it in when it is closed or idle for ten minutes (above, "Updating by itself"). To have it at once: Quit from the icon by the clock, open it again, wait for the download, Quit and open once more.
- **Checked:** `apps/server/test/offer-windows.test.ts` 4/4 (offered with the right SHA, ARM not built keeps the old one and is named, the note before kept, a wrong version / no agent / `docs/private` / a broken zip / a file beside the code missing against the zip before not offered and nothing changed, put back in one command). The first time on the server: 2026-12-21, by hand (2026.1220.2014 x64, the same steps), after which the app on a member's Windows computer updated itself and its ChatGPT employees got their terminal. **Not run on Windows** by the tests; the Windows app's own update path is checked in CI (`windows-update.yml`).

## Windows: what the app sets up

Since 2026-12-11 (the owner: "can you make all of that install by itself on Windows") a member installs nothing inside WSL by hand. Each Windows zip carries `resources/app/vendor/linux/` — **Node.js** (nodejs.org's Linux build, checksum checked) and **tmux 3.5a** built from source as one static file (musl, libevent, ncurses, in an `alpine:3.20` container; `scripts/linux-tools.mjs`, needs Docker on the Mac that packages — `colima start`). When the app brings the computer into an office, the script it sends into WSL (`electron/wsl-host.cjs`, `bootstrap`):

1. copies `node` and `tmux` into `~/.orchestrator/tools/` the first time and again only when their version changes — only if they are for the distribution's processor; no password, nothing system-wide; a Node.js 22.18+ or a tmux the person already has comes first;
2. installs **Claude Code** with its official installer (`curl -fsSL https://claude.ai/install.sh | bash`, into `~/.local/bin`) if there is none; what it printed stays in `~/.orchestrator/desktop-host/claude-install.log`. Signing in to Claude stays the person's own step, as everywhere;
3. says what it is doing ("Setting up Node.js and tmux in WSL…", "Installing Claude Code in WSL…"), shown in **My room**, and in words what failed (no curl, no network, a full disk).

**WSL2 itself** needs Windows' permission, so it is the one step left to the person: when `wsl.exe` does not start, My room shows **Set up WSL**, which opens `wsl --install` in a console window of its own that stays open afterwards (`cmd /k`; the first version, through `start` with a quoted title, failed on a real PC with "Windows cannot find 'up'") (UAC, then a Linux name and password, then a restart); **Try again** brings the computer in once it is there, and the app does it by itself when opened after the restart.

**Checked:** `apps/desktop/test/wsl-host.test.ts` (a distribution with nothing in it gets all three; nothing is copied or installed on the next start; tools for another processor are not copied; a failed install is said in words); and by hand, the real tools and the real installer in a bare `ubuntu:24.04` container (x64, as a non-root user): Node 22.23.5, tmux 3.5a from `~/.orchestrator/tools`, Claude Code installed into `~/.local/bin`, a tmux session started. **Not checked:** any of it on a real Windows PC — `wsl --install` from the button, the copy from `/mnt/c/…`, the restart.

## What the app brings along

A member's room exists only while their own computer is in the office, and that needs **Node.js 22.18+ and tmux** on it. The app used to require them and, where they were missing, gave up quietly — the reason stood only in the member's own *My room* (2026-12-11: a member had joined, and had no room). The owner: "all of it must install by itself".

So the Mac app carries both, in `Contents/Resources/app/vendor/bin/`:

- **node** — nodejs.org's own build of Node.js 22 (signed by the Node.js Foundation), its checksum checked against nodejs.org's `SHASUMS256.txt` when it is fetched.
- **tmux** — built from tmux's and libevent's release sources (their SHA-256 pinned in `scripts/mac-tools.mjs`), libevent linked in, ncurses from macOS itself: it links to nothing that is not on every Mac (checked when it is built).

`scripts/mac-tools.mjs` makes them once into `.orchestrator-dev/mac-tools/<arch>/` and again only when a version in it changes; `scripts/package.mjs` copies them into every Mac app. At run time (`apps/desktop/electron/main.cjs`, `toolPath`, `findNode`) **what the Mac already has comes first**, the app's own tools only where it has none — a member's own tmux server is never talked to by another tmux version. The app's tools carry the downloaded image's quarantine mark; the person opened the app, so the app takes that mark off its own `vendor/bin` (and nothing else) before it uses them.

Checked by `scripts/smoke-package.mjs`: the app is started with `PATH=/usr/bin:/bin:/usr/sbin:/sbin` and `ORCH_BARE_MAC=1` (no Homebrew folders, no Node.js, no tmux — and a tmux socket folder of its own) and must start its office with its machine online on the app's tmux 3.5a; with the tools taken out of the app both checks fail. **Not checked on a real Mac that never had either**, nor as a member joining an office on a server (the same two functions give that path its tools). The image grew from 122 to 156 MB.

**Still needed on the member's Mac:** Claude Code itself (installed and signed in) for employees to work there, and Git (macOS offers to install it the first time it is used). The room appears without them.

## What is in the image

The same app as the owner's: the desktop client, and the server and agent for running an office of one's own. **Not `docs/private/`** — an office's own notes, git-ignored — which `scripts/package.mjs` leaves out of every package since 2026-12-11 (until then it copied the whole `docs` folder, so the server's tarball and the owner's own app carried them; neither was offered to anybody).

## Updating by itself

_The owner, 2026-12-13: "make an update system, so that when we make these changes, all the other apps installed at other people's update automatically — Windows or Mac alike."_

`apps/desktop/electron/updater.cjs`, started by `main.cjs` whenever the app opens an office (`keepUpdated`):
- **Which build it is**: `package.mjs` writes the commit (`git rev-parse --short HEAD`, `+uncommitted` when the tree was dirty) into the packaged app's `package.json` as `build` — the same word `deploy-server.sh` puts first in `latest.json`'s `build`. An app run from the repository has none and never updates.
- **Every release is a version**: `deploy-server.sh` numbers each one by its time, `year.monthday.hourminute` UTC (`2026.1213.1042`), and `package.mjs` builds with it (`ORCH_VERSION`) — the image's and the zip's names, the app's version, Windows' file details. (Before 2026-12-13 every release was `0.1.0`.)
- **Asking**: each time the window is connected to its office (`ready` — after a deploy the office restarts and every app comes back to it at once, so they all ask within seconds), and every 30 minutes, `GET <office>/download` over a checked connection (the certificate the invitation names, or one the system trusts for that name; plain http only to this computer). It takes the entry for this system and processor (the macOS image for arm64; the Windows zip for x64 or arm64), and only when its build is another one and it carries a sha256.
- **Downloading**: in the background, into `<app data>/updates/` (`~/Library/Application Support/Orchestrator/updates` on a Mac), checked against the sha256 the office gave; a file that is not what was said is deleted. Older downloads there go.
- **Putting it in place** — not optional: when the app closes; or, when nobody has touched the computer for ten minutes (`powerMonitor.getSystemIdleTime`), by a restart that comes straight back to the office (and takes the room back); or at once with **Update ready · Restart** in the top bar. A script of its own (`apply-update.sh` / `apply-update.ps1` beside the download) waits for the app to be gone, then:
  - **macOS**: mounts the image, copies the new `Orchestrator.app` beside the old one, swaps them, removes the old one and the image (tested for real with `hdiutil`, `apps/desktop/test/updater.test.ts`); opens it again for *Restart* and the idle restart — also when the swap failed (a disk image that cannot be used leaves the old app, and that one is opened: tested for real). Until 2026-12-16 a failure stopped the script before the reopen and the app stayed closed.
  - **Windows**: waits for the app, then up to 30 s for its own helpers still running from its folder (its office, its agent — they can hold files), and stops what is left of them; unpacks the zip with .NET (`ZipFile.ExtractToDirectory` — `Expand-Archive` took minutes over the 170 MB zip on Windows PowerShell 5, and the app looked dead meanwhile); copies it over the app's folder (`robocopy /E /R:30 /W:2`: nothing else in the folder is deleted); starts `Orchestrator.exe` again for *Restart* and the idle restart **in `finally`** — a failure leaves the old app, running. The owner, 2026-12-16: on Windows the app updated itself and stayed closed. The log stays beside the download (`update.log`; no longer removed by the next check). The script's own text is ASCII and it is written with a UTF-8 byte-order mark (Windows PowerShell 5 reads a script without one as ANSI: a dash in it, or a user's folder like `C:\Users\Đorđe`, broke the whole script). **Run for real on Windows** in CI (`.github/workflows/windows-update.yml`, windows-latest, on every change to the updater): a helper of the app holding its files → the update goes in place and the app starts again; a zip that is not an app → the old app stays and starts again. The same tests against the script before 2026-12-16 failed at its first step — `Expand-Archive : Cannot find an overload for "ExtractToDirectory" and the argument count: "3"` — so it never put an update in place and never started the app again: the owner's "it updates and stays closed". **And on a real Windows 10 laptop** (PowerShell 5.1, 2026-12-16, build 2026.1216.815): the real app running on the desktop, the real 170 MB zip, the app closed by its process → the script unzipped it in 4.5 s, put it in place, removed the zip and started the app again, visible on the desktop — 9 s in all. **Started the right way** (`startWinScript`): through `cmd /c start`, not as a detached child of the app. On the laptop, with the app connected to the office and left alone, it downloaded the next version, closed for it, wrote the script — and nothing ran, twice: Windows PowerShell started as a detached child (no console) never runs its script, whether its parent stays or not (tried five ways; only `start` ran it). That was true of the old script as well, so **no Windows app had ever put an update in place by itself**. A real Windows test in CI starts the script as the app does, from a process gone 50 ms later: the old way fails it, `start` passes. **The whole round, by itself, on the laptop** (2026-12-16, 2026.1216.841 → .843): the app connected to the server office as a visitor and started from Explorer as a person would; the next version deployed; within a minute and a half it had downloaded it, closed when idle, the script put it in place and started it again — `update: in place`, `update: starting the app`, the new build running and the office on the screen. Not watched: the *Restart* button and the update on closing (the same script, started the same way). **A Windows app from before this fix updates with its own old script**, so it cannot get here by itself: download the zip once from the office's front page and unpack it over the app's folder.
  - What it did is in `updates/update.log`.
- **Where it cannot write** its own place (an app in a folder this user may not change): it does not download, and the top bar says *Newer app out* (with where to get it).
- `ORCH_NO_UPDATES=1` switches it off.

## Not done / not verified

- **Updating by itself**: the whole round was watched on the owner's Mac on 2026-12-13 — the installed app (61f7118) opened, found 64a4605 on its office, downloaded it (sha256 as the office gave it), and at a restart came back as 64a4605 (`update.log`: "in place"). **The Windows script has never run**, and the restart after ten idle minutes has not been watched.

- **Apple silicon only.** `package.mjs` builds for the Mac it runs on; an Intel image would need an x64 Electron and a build of its own.
- **Not notarized** (ad-hoc signed): macOS asks the first time; the page says how to open it.
- No resumable downloads (no `Range`), no checksum shown on the page (it is in `GET /download`).
