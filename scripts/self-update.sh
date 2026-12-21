#!/bin/sh
# Put a new version of the office live, from the server itself (docs/plans/BUILDERS.md, phase 5 — "Put live").
#
#   self-update.sh release <repo>        build the package from a clone of the repository, then swap it in
#   self-update.sh swap <tarball> <build> swap a built package in
#
# Run by the office as a transient service of its own (`systemd-run --user`), so that restarting the office does not
# stop it halfway. It unpacks the package beside the running one, swaps, restarts the office, and waits until the
# office answers with the new version; if it does not within three minutes, it puts the old version back and restarts
# again. What it is doing is written to a status file the office reads (the Put live button, the Builders' screen).
#
# Since 2026-12-21 it also builds the Windows app of the version and, once that version is live, offers it to every
# Windows app to update itself (scripts/offer-windows.mjs; a Mac's app still comes only from a Mac).
#
# The same steps as `deploy-server.sh` does from a Mac; this runs from the copy of this script in the running
# program's folder, so a version being built cannot change how it is swapped in.
#
#   ORCH_SELF_DIR      install folder                (default: ~/orchestrator-office)
#   ORCH_SELF_UNIT     systemd user unit             (default: orchestrator-office)
#   ORCH_SELF_STATUS   status file                   (default: ~/.orchestrator-office/server/release.json)
#   ORCH_SELF_URL      what must answer after a swap (default: http://127.0.0.1:4600/)
#   ORCH_SELF_WAIT     seconds to wait for it        (default: 180)
#   ORCH_SELF_RESTART  command that restarts it      (default: systemctl --user restart $ORCH_SELF_UNIT)
#   ORCH_SELF_WINDOWS  0: do not build and offer the Windows app (default 1)
set -eu
DIR="${ORCH_SELF_DIR:-$HOME/orchestrator-office}"
UNIT="${ORCH_SELF_UNIT:-orchestrator-office}"
STATUS="${ORCH_SELF_STATUS:-$HOME/.orchestrator-office/server/release.json}"
URL="${ORCH_SELF_URL:-http://127.0.0.1:4600/}"
WAIT="${ORCH_SELF_WAIT:-180}"
RESTART="${ORCH_SELF_RESTART:-systemctl --user restart $UNIT}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
VERSION=""
BUILD=""
LOG="$(dirname "$STATUS")/release.log"
mkdir -p "$(dirname "$STATUS")"

json() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' '; }
# phase: building | swapping | checking | live | rolled-back | failed
say() {
  P="$1"
  M="$2"
  E="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  case "$P" in building | swapping | checking) DONE=null ;; *) DONE="\"$E\"" ;; esac
  printf '{"phase":"%s","step":"%s","version":"%s","build":"%s","startedAt":"%s","endedAt":%s}\n' "$P" "$(json "$M")" "$(json "$VERSION")" "$(json "$BUILD")" "$STARTED" "$DONE" > "$STATUS.new"
  mv "$STATUS.new" "$STATUS"
  echo "[$E] $P: $M" >> "$LOG"
}
fail() {
  say failed "$1"
  exit 1
}

# The office answers, and it is the version just put in.
answers() {
  n=0
  until curl -s -o /dev/null -m 2 "$URL"; do
    n=$((n + 2))
    [ "$n" -ge "$WAIT" ] && return 1
    sleep 2
  done
  return 0
}

swap() {
  TARBALL="$1"
  BUILD="$2"
  [ -f "$TARBALL" ] || fail "no package at $TARBALL"
  say swapping "Unpacking $VERSION beside the running office"
  cd "$DIR"
  rm -rf app.new
  mkdir app.new
  tar xzf "$TARBALL" -C app.new --strip-components=1 || fail "the package could not be unpacked"
  [ -f app.new/apps/server/dist/orchestrator-server.mjs ] || { rm -rf app.new; fail "the package has no office in it"; }
  echo "$BUILD" > app.new/BUILD
  [ -n "$VERSION" ] || VERSION="$(cat app.new/VERSION 2>/dev/null || echo '')"
  rm -rf app.old
  [ -d app ] && mv app app.old
  mv app.new app
  say checking "Restarting the office with $VERSION and waiting until it answers"
  sh -c "$RESTART" || true
  if answers; then
    say live "$VERSION is live"
    return 0
  fi
  # It does not answer: the old version back.
  if [ -d app.old ]; then
    mv app app.bad
    mv app.old app
    rm -rf app.bad
    sh -c "$RESTART" || true
    answers || true
    say rolled-back "$VERSION did not answer within $WAIT s: the version before it is back"
  else
    say failed "$VERSION did not answer within $WAIT s, and there was no version before it to put back"
  fi
  exit 1
}

case "${1:-}" in
  swap)
    VERSION="${ORCH_VERSION:-}"
    swap "${2:?the package}" "${3:-unknown}"
    ;;
  release)
    REPO="${2:?the repository}"
    [ -d "$REPO/.git" ] || fail "$REPO is no git repository"
    # Node 22 from nvm, when the machine's own is older (the office needs 22.18+); pnpm through corepack.
    N="$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | tail -1 || true)"
    [ -n "$N" ] && PATH="$N:$PATH" && export PATH
    VERSION="$(date -u +%Y).$(( $(date -u +%m | sed 's/^0//') * 100 + $(date -u +%d | sed 's/^0//') )).$(( $(date -u +%H | sed 's/^0//;s/^$/0/') * 100 + $(date -u +%M | sed 's/^0//;s/^$/0/') ))"
    export ORCH_VERSION="$VERSION"
    cd "$REPO"
    BUILD="$(git rev-parse --short HEAD)$(git diff --quiet || echo '+uncommitted') $(date -u +%Y-%m-%dT%H:%MZ)"
    PNPM="pnpm"
    command -v pnpm >/dev/null 2>&1 || PNPM="corepack pnpm"
    # (Nobody is there to answer corepack's "download pnpm?" — it would wait for ever.)
    export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
    say building "Installing what it needs"
    $PNPM install --frozen-lockfile >> "$LOG" 2>&1 || fail "pnpm install failed (see release.log)"
    # A version that does not typecheck is not built, let alone put live.
    say building "Checking the types"
    $PNPM -s typecheck >> "$LOG" 2>&1 || fail "the typecheck failed (see release.log): nothing was changed"
    say building "Building $VERSION"
    OUT="$(mktemp -d)"
    # The Windows app of the same version beside it (the owner, 2026-12-21: "all automatic"); a processor that cannot be
    # built here is written down and the rest go on (--keep-going). The office's own package is what must succeed.
    # ORCH_SELF_WINDOWS=0 leaves it out.
    if [ "${ORCH_SELF_WINDOWS:-1}" = 1 ]; then
      node scripts/package.mjs --no-app --windows --keep-going --out "$OUT" >> "$LOG" 2>&1 || [ -f "$OUT/orchestrator-$VERSION.tar.gz" ] || fail "the build failed (see release.log)"
    else
      node scripts/package.mjs --no-app --out "$OUT" >> "$LOG" 2>&1 || fail "the build failed (see release.log)"
    fi
    swap "$OUT/orchestrator-$VERSION.tar.gz" "$BUILD"
    # Live: only now is its Windows app offered — checked, then tried on the Windows test computer (what was offered
    # before kept to put back). Its zips are kept beside the downloads (not served), so that the check, the trial and
    # the offer can be repeated later for this version: node scripts/offer-windows.mjs --again --downloads <downloads>.
    # Whatever happens here, the version stays live; the line says what was offered.
    if [ "${ORCH_SELF_WINDOWS:-1}" = 1 ]; then
      cd "$REPO" # (swap works in the install folder; the offer's scripts are in the repository, not the program)
      KEPT="$(dirname "$STATUS")/windows-built"
      rm -rf "$KEPT" && mkdir -p "$KEPT" && cp "$OUT"/orchestrator-desktop-*-windows-*.zip "$OUT"/windows-*.failed "$KEPT"/ 2>/dev/null || true
      WIN="$(node scripts/offer-windows.mjs --from "$KEPT" --version "$VERSION" --build "$BUILD" --downloads "$(dirname "$STATUS")/downloads" 2>> "$LOG" || echo 'Windows app not offered (see release.log)')"
      say live "$VERSION is live · $WIN"
    fi
    rm -rf "$OUT"
    ;;
  *)
    echo "usage: self-update.sh release <repo> | swap <tarball> <build>" >&2
    exit 2
    ;;
esac
