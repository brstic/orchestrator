/**
 * This computer's place in an office, on Windows.
 *
 * Claude Code workers run in tmux, which Windows does not have — WSL2 does. So the desktop app, which runs on
 * Windows (and draws the office with the real graphics card), starts the personal host inside the person's WSL
 * distribution: the relay, the enrolment and the host agent all run there, exactly as on Linux
 * (personal-host.cjs through personal-host-cli.cjs). Their sessions, folders and Claude account are the WSL ones.
 *
 * Nothing has to be installed in WSL by hand. The app carries Node.js and tmux built for Linux (scripts/linux-tools.mjs,
 * in `vendor/linux`) and copies them into `~/.orchestrator/tools/` the first time — no password, nothing system-wide;
 * the person's own Node.js and tmux, where they have them, still come first. Claude Code, if it is not there, is put
 * in with its official installer (claude.ai/install.sh, into `~/.local/bin`). Only WSL2 itself needs Windows'
 * permission: the person is offered that step (`installWsl`). The three files the host consists of are written into the distribution on every start
 * (`~/.orchestrator/desktop-host/`), so they always match the app that started them — also when the app is
 * packaged and its files are not reachable from WSL.
 *
 * One `wsl.exe` process is started, with a script on its standard input and no command line to quote: the script
 * writes the files, finds a Node.js that is new enough and replaces itself with the host, which reads what is left
 * of the same input (the office to join, with the member's token) and reports its state on standard output.
 */
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** `wsl.exe` for the default distribution, or the one named in ORCH_WSL_DISTRO. */
const wslArgs = () => (process.env.ORCH_WSL_DISTRO ? ['-d', process.env.ORCH_WSL_DISTRO] : []);

/** wsl.exe's own messages come in UTF-16; what a Linux program prints comes as it is. Make either readable. */
const plain = (buf) => String(buf || '').replace(/\0/g, '').trim();

/**
 * A Windows path as WSL sees it (`D:\Work` → `/mnt/d/Work`). A folder of the distribution itself, reached from Windows
 * (`\\wsl.localhost\Ubuntu\home\mila`, `\\wsl$\…`), is that folder; a path that is already a Linux one is kept;
 * anything else — another computer's share — is dropped.
 */
function toWslPath(p) {
  const s = String(p || '').trim();
  if (s.startsWith('/')) return s;
  const own = /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/][^\\/]+(.*)$/i.exec(s);
  if (own) return own[1].replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  const m = /^([A-Za-z]):[\\/]*(.*)$/.exec(s);
  if (!m) return null;
  const rest = m[2].replace(/\\/g, '/').replace(/\/+$/, '');
  return `/mnt/${m[1].toLowerCase()}${rest ? `/${rest}` : ''}`;
}

/**
 * Where sessions on this computer may work, besides the WSL home (which the host adds itself): the person's Windows
 * profile folder — what a home folder is on macOS and Linux — and whatever ORCH_PERSONAL_ROOTS names (`;`-separated,
 * Windows or WSL paths), for code that lives on another drive.
 */
function windowsRoots() {
  const extra = String(process.env.ORCH_PERSONAL_ROOTS || '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([os.homedir(), ...extra].map(toWslPath).filter(Boolean))];
}

/** A file of the app as a here-document: `cat > "$dir/<name>" <<'<mark>'`. The mark is random, so no line of the file can end it early. */
function hereDoc(name, text, mark) {
  return `cat > "$dir/${name}" <<'${mark}'\n${text.replace(/\r\n/g, '\n').replace(/\n?$/, '\n')}${mark}\n`;
}

/** A single-quoted shell word. */
const sq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

/**
 * What `bash -s` runs inside WSL before it becomes the host. Plain bash; no arguments, nothing from outside but $HOME.
 * `tools` is the app's own Linux tools folder as WSL sees it (`/mnt/c/…/vendor/linux`), or null.
 *
 * Whatever the script runs besides the host reads from /dev/null: its standard input is the rest of the script and the
 * line for the host, and nothing else may take from it.
 */
function bootstrap(files, { tools = null } = {}) {
  const mark = `ORCH_EOF_${crypto.randomBytes(12).toString('hex')}`;
  const say = (state, reason) => `printf '%s\\n' ${sq(JSON.stringify({ state, reason, hostId: null }))}`;
  const unavailable = (reason) => `${say('unavailable', reason)}; exit 0`;
  return [
    'set -e',
    'dir="$HOME/.orchestrator/desktop-host"',
    'mkdir -p "$dir"',
    'chmod 700 "$dir"',
    ...Object.entries(files).map(([name, text]) => hereDoc(name, text, mark)),
    // The app's Node.js and tmux for Linux, copied in once per version (and only if they are for this distribution's processor).
    'tools="$HOME/.orchestrator/tools"',
    `src=${sq(tools ?? '')}`,
    'arch="$(uname -m </dev/null 2>/dev/null || true)"; case "$arch" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; esac',
    'if [ -n "$src" ] && [ -f "$src/VERSIONS" ]; then',
    '  want="$(cat "$src/VERSIONS" </dev/null)"',
    '  case "$want" in *"linux-$arch"*)',
    '    if [ "$(cat "$tools/VERSIONS" 2>/dev/null </dev/null)" != "$want" ]; then',
    `      ${say('starting', 'Setting up Node.js and tmux in WSL…')}`,
    '      if ! { mkdir -p "$tools" && cp "$src/node" "$tools/node.new" && cp "$src/tmux" "$tools/tmux.new" && chmod 755 "$tools/node.new" "$tools/tmux.new" && mv -f "$tools/node.new" "$tools/node" && mv -f "$tools/tmux.new" "$tools/tmux" && printf \'%s\\n\' "$want" > "$tools/VERSIONS"; } </dev/null >/dev/null 2>&1; then',
    `        ${unavailable('Node.js and tmux could not be copied into WSL (into ~/.orchestrator/tools). Is the disk of the WSL distribution full?')}`,
    '      fi',
    '    fi ;;',
    '  esac',
    'fi',
    // A Node.js new enough to run the agent: the one on PATH, the usual places a newer one is installed for one user, the app's own.
    'node=""',
    'for c in "${ORCH_NODE:-}" node "$HOME/.local/node22/bin/node" "$HOME"/.nvm/versions/node/*/bin/node "$HOME/.volta/bin/node" /usr/local/bin/node "$tools/node"; do',
    '  [ -n "$c" ] || continue',
    `  if "$c" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)' >/dev/null 2>&1; then node="$c"; fi`,
    '  [ -z "$node" ] || break',
    'done',
    `if [ -z "$node" ]; then ${unavailable('Sessions on this computer run in WSL, and they need Node.js 22.18 or newer there (none was found, and this copy of the app brings none for this processor: install it in your WSL distribution, or set ORCH_NODE to its path).')}; fi`,
    // The agent starts `claude`, `tmux` and `git` by name: the per-user install folder and this Node.js first, the app's tools last
    // (a tmux the person has is theirs to keep using).
    'case "$node" in */*) PATH="$(dirname "$node"):$PATH" ;; esac',
    'export PATH="$HOME/.local/bin:$PATH:$tools"',
    // The app's tmux is one static file: it finds the terminal descriptions where Debian, Ubuntu and Fedora keep them.
    'export TERMINFO_DIRS="${TERMINFO_DIRS:-/etc/terminfo:/lib/terminfo:/usr/share/terminfo}"',
    `command -v tmux >/dev/null 2>&1 || { ${unavailable('Sessions on this computer run in WSL, and they need tmux there (none was found, and this copy of the app brings none for this processor: install it in your WSL distribution, e.g. "sudo apt install tmux").')}; }`,
    // Claude Code, with its official installer, for this person only (~/.local/bin); their sign-in stays theirs to do.
    'if ! command -v claude >/dev/null 2>&1; then',
    `  ${say('starting', 'Installing Claude Code in WSL… (once; it takes a minute)')}`,
    `  command -v curl >/dev/null 2>&1 || { ${unavailable('Claude Code is not in WSL yet, and it could not be installed without curl: run "sudo apt install curl" in WSL, then try again.')}; }`,
    '  { curl -fsSL https://claude.ai/install.sh | bash; } </dev/null >"$dir/claude-install.log" 2>&1 || true',
    '  hash -r',
    `  command -v claude >/dev/null 2>&1 || { ${unavailable('Claude Code could not be installed in WSL (what happened is in ~/.orchestrator/desktop-host/claude-install.log there). Install it yourself with "curl -fsSL https://claude.ai/install.sh | bash" in WSL, then try again.')}; }`,
    'fi',
    'cd "$HOME"',
    'exec "$node" "$dir/personal-host-cli.cjs"',
    '',
  ].join('\n');
}

/** WSL is there and starts. After Windows itself has just started that takes a while: waited for, with the app going on meanwhile. */
function wslUp(gone) {
  return new Promise((resolve) => {
    let said = '';
    let slow = false;
    const p = spawn('wsl.exe', [...wslArgs(), '-e', 'true'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const end = setTimeout(() => ((slow = true), p.kill()), 120_000);
    const look = setInterval(() => gone() && p.kill(), 500);
    const done = (ok) => {
      clearTimeout(end);
      clearInterval(look);
      resolve({ ok, slow, said: said.split('\n').map((l) => l.trim()).filter(Boolean).join('\n') });
    };
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (said = (said + plain(d) + '\n').slice(-2000)));
    p.on('error', () => done(false));
    p.on('close', (code) => done(code === 0));
  });
}

/**
 * Start this computer's host in an office, inside WSL. Same contract as `startPersonalHost`: `onState` is told
 * { state, reason, hostId }, and the result has `state()` and `stop()`.
 */
function startPersonalHostInWsl({ address, token, fingerprint, agentEntry, onState }) {
  let stopped = false;
  let child = null;
  let state = { state: 'starting', reason: null, hostId: null, fix: null };
  const set = (next) => {
    state = { ...state, fix: null, ...next };
    try {
      onState(state);
    } catch {
      /* the window is gone */
    }
  };
  const unavailable = (reason) => set({ state: 'unavailable', reason });

  // Not in the same tick: the caller keeps the returned object before the first state arrives, as on other platforms.
  setImmediate(async () => {
    if (stopped) return;
    try {
      // The bundled agent is one file with nothing to install beside it; the TypeScript sources are not.
      if (!agentEntry || !/\.mjs$/.test(agentEntry) || !fs.existsSync(agentEntry)) {
        return unavailable('Sessions on this computer need the bundled host agent, which this copy of the app does not have yet (from the repository: pnpm build).');
      }
      const probe = await wslUp(() => stopped);
      if (stopped) return;
      if (probe.slow) return unavailable('WSL2 did not start within two minutes.');
      if (!probe.ok) {
        return set({
          state: 'unavailable',
          fix: 'wsl',
          reason: `Sessions on this computer run in WSL2, which did not start${probe.said ? `: ${(probe.said).split('\n').pop()}` : ''}. Set it up below — Windows asks for your permission, then for a name and password for Linux, and wants a restart; everything else the app puts in by itself. Everything shared in this office works without it.`,
        });
      }
      const files = {
        'personal-host.cjs': fs.readFileSync(path.join(__dirname, 'personal-host.cjs'), 'utf8'),
        'personal-host-cli.cjs': fs.readFileSync(path.join(__dirname, 'personal-host-cli.cjs'), 'utf8'),
        'orchestrator-agent.mjs': fs.readFileSync(agentEntry, 'utf8'),
      };
      // A login shell (-l), so the person's own PATH applies; the script comes on standard input (-s).
      child = spawn('wsl.exe', [...wslArgs(), '-e', 'bash', '-l', '-s'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => {
        out += d;
        let nl;
        while ((nl = out.indexOf('\n')) >= 0) {
          const line = out.slice(0, nl).trim();
          out = out.slice(nl + 1);
          if (!line.startsWith('{')) continue; // whatever a login shell printed
          try {
            const s = JSON.parse(line);
            if (s && typeof s.state === 'string' && !stopped) set({ state: s.state, reason: s.reason ?? null, hostId: s.hostId ?? null });
          } catch {
            /* not ours */
          }
        }
      });
      child.stderr.on('data', (d) => (err = (err + plain(d)).slice(-2000)));
      child.stdin.on('error', () => {
        /* WSL went away while we were writing; the exit below says so */
      });
      child.on('error', (e) => !stopped && unavailable(`WSL could not be started: ${e.message}`));
      child.on('exit', (code) => {
        child = null;
        if (stopped) return;
        // The host says itself why it cannot run; only an exit it did not explain is reported from here.
        if (state.state !== 'unavailable') unavailable(`The host in WSL stopped (${code}). ${err.split('\n').pop() || ''}`.trim());
      });
      // The script first, then the one line the host reads. The pipe stays open: closing it is how the host is told to stop.
      const tools = path.join(__dirname, '..', '..', '..', 'vendor', 'linux');
      child.stdin.write(bootstrap(files, { tools: fs.existsSync(path.join(tools, 'VERSIONS')) ? toWslPath(tools) : null }));
      // For the automated tests only (see personal-host.cjs, applyTestKnobs): these name things inside WSL.
      const env = Object.fromEntries(['ORCH_OFFICES_HOME', 'ORCH_TMUX_SOCKET', 'ORCH_CLAUDE_BIN', 'ORCH_ALLOW_ROOT'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
      child.stdin.write(`${JSON.stringify({ address, token, fingerprint, agentEntry: '.orchestrator/desktop-host/orchestrator-agent.mjs', allowedRoots: ['~', ...windowsRoots()], env })}\n`);
    } catch (e) {
      unavailable(e.message);
    }
  });

  return {
    state: () => state,
    stop: () => {
      if (stopped) return;
      stopped = true;
      const c = child;
      if (c) {
        // Closing its input asks the host to stop the agent and the relay; the tmux sessions stay, as everywhere.
        try {
          c.stdin.end();
        } catch {
          /* already gone */
        }
        setTimeout(() => {
          if (c.exitCode === null) c.kill();
        }, 3000).unref();
      }
      set({ state: 'stopped', reason: null });
    },
  };
}

/**
 * WSL2 itself, when it is not there: `wsl --install` in a window of its own, which asks Windows' permission (UAC),
 * installs Ubuntu, asks the person for a Linux name and password, and says when a restart is needed. Only on the
 * person's press (My room); after the restart the app goes on by itself.
 */
function installWsl() {
  if (process.platform !== 'win32') return false;
  const { file, args } = wslInstallCommand();
  // Detached, a console program gets a console window of its own (no `start`, whose quoted title Node's quoting broke).
  spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return true;
}

/** `cmd /k wsl.exe --install`: the window stays open afterwards, so what Windows said (e.g. "restart") can be read. No word needs quoting. */
function wslInstallCommand() {
  return { file: 'cmd.exe', args: ['/d', '/k', 'wsl.exe', '--install'] };
}

module.exports = { wslArgs, startPersonalHostInWsl, toWslPath, windowsRoots, bootstrap, installWsl, wslInstallCommand };
