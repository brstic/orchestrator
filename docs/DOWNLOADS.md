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

## What is in the image

The same app as the owner's: the desktop client, and the server and agent for running an office of one's own. **Not `docs/private/`** — an office's own notes, git-ignored — which `scripts/package.mjs` leaves out of every package since 2026-12-11 (until then it copied the whole `docs` folder, so the server's tarball and the owner's own app carried them; neither was offered to anybody).

## Not done / not verified

- **Apple silicon only.** `package.mjs` builds for the Mac it runs on; an Intel image would need an x64 Electron and a build of its own.
- **Not notarized** (ad-hoc signed): macOS asks the first time; the page says how to open it.
- No resumable downloads (no `Range`), no checksum shown on the page (it is in `GET /download`).
