#!/bin/sh
# Update the office on the server:  pnpm deploy:server
#
# Builds the portable package here, copies it to the server, swaps it in next to the running one
# and restarts the service. Employees' tmux sessions on the server keep running; members'
# invitations stay valid; open desktop apps reconnect by themselves (reload them to get a new UI).
# The previous version stays in ~/orchestrator-office/app.old (see --rollback).
#
#   ORCH_DEPLOY_HOST   ssh destination, user@host   (required)
#   ORCH_DEPLOY_PORT   ssh port                     (default: 22)
#
# They may be kept in scripts/deploy.local.env (not in git — the repository is public), which is read first.
#   ORCH_DEPLOY_DIR    install folder there     (default: orchestrator-office, under the home folder)
#   ORCH_DEPLOY_UNIT   systemd user unit        (default: orchestrator-office)
#
# The public demo office (orchestrator-demo, docs/DEMO.md) runs from the same folder: where it is installed, it is
# restarted too — fresh, as every start of it is.
#
#   scripts/deploy-server.sh --rollback    put app.old back and restart
#   scripts/deploy-server.sh --status      what is running there
set -eu
cd "$(dirname "$0")/.."
# The server's address is nobody else's business: it is kept out of the repository, in a file of your own.
[ -f scripts/deploy.local.env ] && . scripts/deploy.local.env
HOST="${ORCH_DEPLOY_HOST:?set ORCH_DEPLOY_HOST=user@host (or put it in scripts/deploy.local.env)}"
PORT="${ORCH_DEPLOY_PORT:-22}"
DIR="${ORCH_DEPLOY_DIR:-orchestrator-office}"
UNIT="${ORCH_DEPLOY_UNIT:-orchestrator-office}"
# (`systemctl --user` needs the user's runtime folder; a non-interactive ssh session is sometimes started without it —
# 2026-11-27 a deploy swapped the files and then could not restart the office.)
remote() { ssh -o BatchMode=yes -p "$PORT" "$HOST" 'export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"; '"$*"; }
# What the service reports, and the office's own view of itself (run on the server, with its own token).
# After a restart: wait until the office answers (it takes a few seconds, more when the machine is busy), three minutes at most.
UP='n=0; until curl -s -o /dev/null -m 2 http://127.0.0.1:4600/; do n=$((n+1)); [ $n -ge 90 ] && break; sleep 2; done'
STATUS='systemctl --user is-active '"$UNIT"'; cat ~/'"$DIR"'/app/VERSION ~/'"$DIR"'/app/BUILD 2>/dev/null | tr "\n" " "; echo; N=$(ls -d ~/.nvm/versions/node/v22*/bin/node 2>/dev/null | tail -1); ORCH_SERVER_HOME=~/.orchestrator-office/server ${N:-node} ~/'"$DIR"'/app/scripts/office-admin.mjs status'

case "${1:-}" in
  --status)
    remote "$STATUS"
    exit 0
    ;;
  --rollback)
    remote "set -e; cd ~/$DIR; [ -d app.old ] || { echo 'no previous version to go back to'; exit 1; }; mv app app.bad && mv app.old app && rm -rf app.bad && systemctl --user restart $UNIT && { $UP; }; $STATUS"
    exit 0
    ;;
esac

# Every deploy is a version of its own (the owner, 2026-12-13: "every time we release changes, we make new versions"):
# year.monthday.hourminute (UTC) — 2026.1213.1042 — numbers Windows takes as they are, rising with every release.
VERSION="$(date -u +%Y).$(( 10#$(date -u +%m) * 100 + 10#$(date -u +%d) )).$(( 10#$(date -u +%H) * 100 + 10#$(date -u +%M) ))"
export ORCH_VERSION="$VERSION"
# On a Mac the desktop app is built too, into a folder of its own (release-download/ — the app running from release/
# is not touched), and its disk image goes to the office's downloads: what /download offers is always what was just
# deployed (docs/DOWNLOADS.md). Elsewhere, or with ORCH_DEPLOY_NO_APP=1, the tarball only, as before.
OUT=release
DMG=""
WINZIPS=""
if [ "$(uname)" = Darwin ] && [ "${ORCH_DEPLOY_NO_APP:-}" != 1 ]; then
  OUT=release-download
  node scripts/package.mjs --out "$OUT" --windows >/dev/null
  DMG="$(ls "$OUT"/Orchestrator-"$VERSION"-*.dmg 2>/dev/null | head -1)"
  WINZIPS="$(ls "$OUT"/orchestrator-desktop-"$VERSION"-windows-*.zip 2>/dev/null)"
else
  node scripts/package.mjs --no-app >/dev/null
fi
TARBALL="$OUT/orchestrator-$VERSION.tar.gz"
BUILD="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)$(git diff --quiet 2>/dev/null || echo '+uncommitted') $(date -u +%Y-%m-%dT%H:%MZ)"
echo "Deploying $TARBALL ($BUILD) to $HOST:~/$DIR"
scp -q -o BatchMode=yes -P "$PORT" "$TARBALL" "$HOST:/tmp/orchestrator-office.tar.gz"
if [ -n "$DMG" ]; then
  NAME="$(basename "$DMG")"
  SUM="$(shasum -a 256 "$DMG" | cut -d' ' -f1)"
  ARCH="$(echo "$NAME" | sed -E 's/.*-([a-z0-9]+)\.dmg$/\1/')"
  echo "Putting $NAME up for download"
  D='~/.orchestrator-office/server/downloads'
  remote "mkdir -p $D && chmod 700 $D"
  scp -q -o BatchMode=yes -P "$PORT" "$DMG" "$HOST:.orchestrator-office/server/downloads/.incoming.dmg"
  # The Windows zips beside it (docs/DOWNLOADS.md): x64 first.
  WINJSON=""
  WINNAMES=""
  for Z in $(echo "$WINZIPS" | sort -r); do
    ZN="$(basename "$Z")"
    ZS="$(shasum -a 256 "$Z" | cut -d' ' -f1)"
    ZA="$(echo "$ZN" | sed -E 's/.*-windows-([a-z0-9]+)\.zip$/\1/')"
    echo "Putting $ZN up for download"
    scp -q -o BatchMode=yes -P "$PORT" "$Z" "$HOST:.orchestrator-office/server/downloads/.incoming-$ZA.zip"
    remote "cd $D && mv .incoming-$ZA.zip '$ZN'"
    WINJSON="$WINJSON${WINJSON:+,}{\"file\":\"$ZN\",\"version\":\"$VERSION\",\"build\":\"$BUILD\",\"arch\":\"$ZA\",\"sha256\":\"$ZS\"}"
    WINNAMES="$WINNAMES $ZN"
  done
  # The images first, then the note that names them; then older ones go.
  remote "set -e; cd $D; mv .incoming.dmg '$NAME'; printf '%s' '{\"mac\":{\"file\":\"$NAME\",\"version\":\"$VERSION\",\"build\":\"$BUILD\",\"arch\":\"$ARCH\",\"sha256\":\"$SUM\"},\"windows\":[$WINJSON]}' > latest.json.new; mv latest.json.new latest.json; for f in Orchestrator-*.dmg; do [ \"\$f\" = '$NAME' ] || rm -f \"\$f\"; done; for f in orchestrator-desktop-*-windows-*.zip; do [ -e \"\$f\" ] || continue; case ' $WINNAMES ' in *\" \$f \"*) ;; *) rm -f \"\$f\";; esac; done"
fi
remote "set -e; cd ~/$DIR; rm -rf app.new; mkdir app.new; tar xzf /tmp/orchestrator-office.tar.gz -C app.new --strip-components=1; echo '$BUILD' > app.new/BUILD; rm -rf app.old; mv app app.old; mv app.new app; rm -f /tmp/orchestrator-office.tar.gz; systemctl --user restart $UNIT; if systemctl --user is-enabled orchestrator-demo >/dev/null 2>&1; then systemctl --user restart orchestrator-demo; echo 'demo office restarted'; fi; $UP; $STATUS"
# What earlier deploys built here goes once this one is on the server: each left ~1.2 GB (a disk image, two Windows
# zips, the folders they were made from) and nothing removed them — on 2026-12-16 they had filled the Mac's disk (15 GB).
if [ "$OUT" = release-download ]; then
  for f in "$OUT"/*; do
    case "$(basename "$f")" in *"$VERSION"*|Orchestrator.app) ;; *orchestrator*|*Orchestrator-*) rm -rf -- "$f" ;; esac
  done
fi
