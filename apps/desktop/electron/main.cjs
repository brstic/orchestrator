/**
 * ORCHFFICE desktop shell.
 *
 * Which office it opens, in this order:
 *   1. ORCH_SERVER_URL + ORCH_TOKEN, if set;
 *   2. the office saved from the connect screen (an office running on another machine, or in WSL);
 *   3. a local office: the server and this machine's host agent, started through
 *      scripts/start-local.mjs (not on Windows — workers need tmux);
 *   4. otherwise the connect screen.
 *
 * The server needs Node.js 22.18+ (built-in SQLite, native TypeScript), which
 * is newer than the Node inside Electron, so it runs as a normal `node`
 * process next to the app rather than inside it.
 */
const { app, BrowserWindow, shell, dialog, Menu, Tray, ipcMain, safeStorage, session, powerMonitor, nativeTheme } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const readline = require('node:readline');

const root = path.resolve(__dirname, '..', '..', '..');
// Workers run in tmux, which Windows does not have: there the app only connects to an office elsewhere.
const canStartLocal = process.platform !== 'win32' && !process.env.ORCH_REMOTE_ONLY;
if (process.env.ORCH_USER_DATA) app.setPath('userData', process.env.ORCH_USER_DATA);
let backend = null;
let win = null;
let connectWin = null;
// Shown while the office opened at every start is being reached (`openStarting`), and whether the person closed it.
let startWin = null;
let startClosed = false;
let connectContext = { url: '', reason: '' };

/**
 * Node.js and tmux the app brings along (scripts/mac-tools.mjs, docs/DOWNLOADS.md): what the Mac has is used first,
 * these when it has none — a member who downloads the app installs nothing. Copied from a disk image a browser
 * downloaded, they carry its quarantine mark, under which macOS may refuse to start a tool the app runs; the person
 * opened the app itself, so the mark is taken off the app's own tools (only those), once.
 */
const VENDOR_BIN = path.join(root, 'vendor', 'bin');
let vendorReady = false;
function vendorBin() {
  if (!fs.existsSync(VENDOR_BIN)) return null;
  if (!vendorReady && process.platform === 'darwin') spawnSync('xattr', ['-dr', 'com.apple.quarantine', VENDOR_BIN], { stdio: 'ignore' });
  vendorReady = true;
  return VENDOR_BIN;
}
/** The PATH tools are looked for in: the Mac's own first, then the app's. */
// (ORCH_BARE_MAC: for the package's smoke test only — act as on a Mac with nothing installed but what macOS has.)
const BARE = !!process.env.ORCH_BARE_MAC;
function toolPath() {
  return [process.env.PATH, ...(BARE ? [] : ['/opt/homebrew/bin', '/usr/local/bin', path.join(require('node:os').homedir(), '.local/bin')]), vendorBin()].filter(Boolean).join(path.delimiter);
}

function findNode() {
  const own = vendorBin() && path.join(VENDOR_BIN, 'node');
  const candidates = [...(BARE ? [] : [process.env.ORCH_NODE, 'node', '/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']), own].filter(Boolean);
  for (const bin of candidates) {
    const r = spawnSync(bin, ['-p', 'process.versions.node'], { encoding: 'utf8' });
    if (r.status !== 0) continue;
    const [major, minor] = r.stdout.trim().split('.').map(Number);
    if (major > 22 || (major === 22 && minor >= 18)) return bin;
  }
  return null;
}

let backendInfo = null;

function startBackend() {
  // Already running (the person went to visit another office and came back): the same office, not a second one.
  if (backend && backendInfo) return Promise.resolve(backendInfo);
  return new Promise((resolve, reject) => {
    const node = findNode();
    if (!node) return reject(new Error('Orchffice needs Node.js 22.18 or newer on this machine (set ORCH_NODE to its path if it is not on PATH).'));
    // GUI apps on macOS start with a minimal PATH; make sure tmux, git and claude can be found.
    const PATH = toolPath();
    backend = spawn(node, [path.join(root, 'scripts', 'start-local.mjs'), '--json', '--port', process.env.ORCH_PORT || '4600'], {
      // Not the app's own folder: whatever this starts (the tmux server above all) outlives the app, and an
      // update replaces that folder.
      cwd: require('node:os').homedir(),
      env: { ...process.env, PATH },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let ready = false;
    backend.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
    const rl = readline.createInterface({ input: backend.stdout });
    rl.on('line', (line) => {
      try {
        const info = JSON.parse(line);
        if (info.url && info.token) {
          ready = true;
          backendInfo = info;
          resolve(info);
        }
      } catch {
        /* not the ready line */
      }
    });
    backend.on('exit', (code) => {
      backend = null;
      backendInfo = null;
      reject(new Error(`The Orchffice backend stopped (exit ${code}).\n\n${stderr.trim()}`));
      if (ready && win && !app.isQuitting) dialog.showErrorBox('Orchffice', `The backend stopped unexpectedly.\n\n${stderr.trim().slice(-800)}`);
    });
  });
}

function stopBackend() {
  if (backend) backend.kill('SIGTERM');
  backend = null;
  backendInfo = null;
}

// ───────────── the saved office (connect screen) ─────────────

const connectionFile = () => path.join(app.getPath('userData'), 'connection.json');
// The operating system's keychain protects the saved token. On macOS that creates a keychain item
// ("Orchestrator Safe Storage"), and an unsigned or re-signed build makes macOS ask for the
// keychain password again. ORCH_NO_KEYCHAIN=1 keeps the token in a file only the owner can read instead.
const useKeychain = () => !process.env.ORCH_NO_KEYCHAIN && safeStorage.isEncryptionAvailable();

function loadConnection() {
  try {
    const raw = JSON.parse(fs.readFileSync(connectionFile(), 'utf8'));
    if (raw.encrypted && process.env.ORCH_NO_KEYCHAIN) return null;
    const token = raw.encrypted ? safeStorage.decryptString(Buffer.from(raw.token, 'base64')) : raw.token;
    return raw.url && token ? { url: raw.url, token } : null;
  } catch {
    return null;
  }
}

function saveConnection(target) {
  const encrypted = useKeychain();
  const token = encrypted ? safeStorage.encryptString(target.token).toString('base64') : target.token;
  fs.mkdirSync(path.dirname(connectionFile()), { recursive: true });
  fs.writeFileSync(connectionFile(), JSON.stringify({ url: target.url, token, encrypted }, null, 2), { mode: 0o600 });
}

function forgetConnection() {
  fs.rmSync(connectionFile(), { force: true });
}

// ───────────── offices this person was invited to ─────────────

const joinedFile = () => path.join(app.getPath('userData'), 'joined.json');

function readJoined() {
  try {
    const list = JSON.parse(fs.readFileSync(joinedFile(), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeJoined(list) {
  fs.mkdirSync(path.dirname(joinedFile()), { recursive: true });
  fs.writeFileSync(joinedFile(), JSON.stringify(list, null, 2), { mode: 0o600 });
}

const tokenOfJoined = (j) => (j.encrypted ? (process.env.ORCH_NO_KEYCHAIN ? null : safeStorage.decryptString(Buffer.from(j.token, 'base64'))) : j.token);

/** An invitation string → what it says, or an error a person can act on. */
function parseInvite(code) {
  const text = String(code || '').trim();
  const m = /^orch-invite-v1\.([A-Za-z0-9_-]+)$/.exec(text);
  if (!m) throw new Error('That does not look like an invitation. Paste the whole link you were sent, for example office.example.com/join/ABCD-EFGH-JKLM.');
  let j;
  try {
    j = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('The invitation is damaged (it may have been cut off when it was copied).');
  }
  const addresses = (Array.isArray(j.a) ? j.a : []).map(String).filter((a) => /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(a));
  if (!addresses.length || typeof j.t !== 'string' || !/^orch_guest_/.test(j.t) || !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(String(j.f))) throw new Error('The invitation is incomplete.');
  return { office: String(j.n || 'An office').slice(0, 80), guest: String(j.g || 'Guest').slice(0, 40), role: ['owner', 'colleague'].includes(j.r) ? j.r : 'visitor', token: j.t, addresses, fingerprint: j.f };
}

/**
 * Ask the office at this address who we are — accepting the certificate the invitation names, or
 * one that is publicly trusted for that name, and no other. The token is sent only after the certificate has been checked.
 */
function askAsGuest(address, token, fingerprint) {
  return new Promise((resolve) => {
    const u = new URL(address);
    const req = https.request({ host: u.hostname, port: u.port || 443, path: '/api/me', method: 'GET', rejectUnauthorized: false, timeout: 8000, agent: false });
    let checked = false;
    req.on('socket', (socket) => {
      socket.on('secureConnect', () => {
        // The office is who it says it is when its certificate is the one the invitation names (an office reached by
        // address, with a certificate of its own) or one the system trusts for that name (an office behind a domain).
        const seen = socket.getPeerCertificate().fingerprint256;
        if (seen !== fingerprint && !socket.authorized) return req.destroy(new Error('PIN'));
        checked = true;
        req.setHeader('authorization', `Bearer ${token}`);
        req.end();
      });
    });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        if (!checked) return resolve({ error: 'The certificate was not checked.' });
        if (res.statusCode === 401 || res.statusCode === 403) return resolve({ error: 'This invitation is no longer valid: the owner revoked it or sent you a newer one.', final: true });
        try {
          const me = JSON.parse(body);
          if (res.statusCode === 200 && me && (me.kind === 'guest' || me.kind === 'owner') && me.role) return resolve({ me });
        } catch {
          /* not an office */
        }
        resolve({ error: `Something answered at ${address}, but it is not the office from the invitation.` });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) =>
      resolve({
        error: e.message === 'PIN' ? `The computer at ${address} is not the one this invitation was made for (its certificate is different). Nothing was sent to it.` : `Could not reach ${address}.`,
        final: e.message === 'PIN',
      }),
    );
  });
}

// ───────────── this computer's place in someone else's office ─────────────

const { startPersonalHost, macRoots } = require('./personal-host.cjs');

/**
 * The app's icon — the logo the repository shows (scripts/make-icons.cjs makes these from docs/assets/logo.svg). On
 * Windows and Linux the window carries it (taskbar, title bar, Alt-Tab); on macOS the bundle's icon.icns does
 * (scripts/package.mjs), and while running from the repository the Dock is given it here.
 */
const ICONS = path.join(__dirname, 'icons');
const WINDOW_ICON = process.platform === 'win32' ? path.join(ICONS, 'icon.ico') : process.platform === 'darwin' ? undefined : path.join(ICONS, 'icon.png');
let myHost = null;
let myHostState = { state: 'none', reason: null, hostId: null };
// The room kept online after the app closes (room-background.cjs, docs/MY-ROOM-BACKGROUND.md). On Windows the room runs
// inside WSL, through the app's own pipes (wsl-host.cjs): there the app stays, as an icon by the clock (room-in-tray.cjs).
const room = require('./room-background.cjs');
const ROOM_DIR = () => app.getPath('userData');
const ROOM_BACKGROUND = process.platform !== 'win32';
/** What the room in the background is started with: the same as the app's own (set when this computer comes in). */
let myHostSpec = null;
/** Said "keep my room online" on leaving: the room goes on in a process of its own once the app lets go of it. */
let keepRoomOnLeave = false;
const roomUp = () => !!myHost && (!ROOM_BACKGROUND || !!myHostSpec) && (myHostState.state === 'online' || myHostState.state === 'starting');

/** Windows: the app is closed and its room stays: { id, office, invite } of that office, as saved here. Null while a window is open. */
let behind = null;
/** The window that shows this computer's room. */
let hostWindow = null;
const { roomOnly, openAt, ROOM_ONLY, OPEN_AT, roomInTray } = require('./room-in-tray.cjs');
const roomTray = roomInTray({ Tray, Menu, icon: WINDOW_ICON, open: () => openFromTray(), offline: () => app.quit() });
const sameOffice = (t) => !!t && !!myHostTarget && t.fingerprint === myHostTarget.fingerprint && t.token === myHostTarget.token;
/** The window goes, the room stays (Windows). `told`: say so beside the clock. */
function stayBehind(id, office, invite, told) {
  roomTray.show({ name: office, state: myHostState, told });
  behind = { id, office, invite };
}

function leaveWithThisComputer() {
  behind = null;
  roomTray.hide();
  stopThisComputer();
}

function stopThisComputer() {
  if (retryRoom) retryRoom.stop();
  const handOver = ROOM_BACKGROUND && keepRoomOnLeave && roomUp() ? myHostSpec : null;
  keepRoomOnLeave = false;
  if (myHost) myHost.stop();
  if (handOver) {
    try {
      room.startBackground({ dir: ROOM_DIR(), ...handOver });
    } catch (e) {
      console.error(`[room] could not keep the room online: ${e.message}`);
    }
  }
  myHost = null;
  myHostState = { state: 'none', reason: null, hostId: null };
  // Servers this person brought into that office stay in it; only the means to look after them go with the window.
  myServers = null;
}

// Updating by itself from the office it is in (updater.cjs, docs/DOWNLOADS.md "Updating by itself").
const { startUpdates } = require('./updater.cjs');
let updates = null;
let restartForUpdate = false;
/** What the restarted app is started with, and WSL held awake meanwhile (Windows). */
let restartWith = {};
/** The commit this app was built from (package.mjs writes it); absent when run from the repository: no updates then. */
function ownBuild() {
  try {
    return JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).build || null;
  } catch {
    return null;
  }
}
function keepUpdated(target, forWindow) {
  if (updates) updates.stop();
  const build = ownBuild();
  updates = startUpdates({
    office: { url: target.url, pin: target.pin || null },
    ownBuild: build,
    dir: path.join(app.getPath('userData'), 'updates'),
    packaged: !!build && !process.env.ORCH_NO_UPDATES,
    log: (line) => console.log(`[update] ${line}`),
    onState: (s) => forWindow && !forWindow.isDestroyed() && forWindow.webContents.send('orch:update', s),
  });
}
ipcMain.handle('orch:update', () => (updates ? updates.state : { state: 'none' }));
// The page is (again) connected to its office — after a deploy the office restarts and every app comes back at once:
// ask it now rather than within the half hour.
ipcMain.handle('orch:update-check', () => void (updates && updates.check()));
function restartIntoUpdate() {
  if (!updates || updates.state.state !== 'ready') return false;
  // (An office not saved here could not be found again by the new app: put in when this one closes.)
  if (behind && !behind.id) return false;
  restartForUpdate = true;
  // (Closed with its room online: it comes back the same way, without a window. Open: in the office it was in.)
  const here = process.platform === 'win32' && !behind && myHost ? readJoined().find((j) => sameOffice({ fingerprint: j.fingerprint, token: tokenOfJoined(j) })) : null;
  if (process.platform === 'win32') restartWith = { args: behind ? [`${ROOM_ONLY}${behind.id}`] : here ? [`${OPEN_AT}${here.id}`] : [], holdWsl: myHost ? require('./wsl-host.cjs').wslArgs() : null };
  app.isQuitting = 'confirmed';
  // (Back in a moment: the room is kept online meanwhile only for someone who chose that for every time.)
  keepRoomOnLeave = ROOM_BACKGROUND && room.roomChoice(ROOM_DIR()) === 'keep';
  if (win && !win.isDestroyed()) win.forceClose = true;
  app.quit();
  return true;
}
ipcMain.handle('orch:update-restart', () => restartIntoUpdate());
// Updates are not optional (the owner, 2026-12-13: "the others must update automatically too"): one that is ready goes
// in place when the app closes — or, if the person has not touched this computer for ten minutes, by a restart that
// comes straight back (the office, and the room, are taken up again as they were).
const UPDATE_WHEN_IDLE_S = 600;
setInterval(() => {
  try {
    if (updates && updates.state.state === 'ready' && require('electron').powerMonitor.getSystemIdleTime() >= UPDATE_WHEN_IDLE_S) {
      console.log('[update] nobody at the computer: restarting into the new app');
      restartIntoUpdate();
    }
  } catch {
    /* before the app is ready */
  }
}, 60_000).unref?.();

let myHostTarget = null;
// Windows: opened when the person signs in, and a room that did not come up tried again (docs/BACK-TO-WORK.md).
const { AT_LOGIN, loginItem, roomRetry } = require('./start-with-windows.cjs');
const atLogin = loginItem(app);
const retryRoom = process.platform === 'win32' ? roomRetry({ dir: app.getPath('userData'), again: () => myHostTarget && myHostState.state === 'unavailable' && bringThisComputer(myHostTarget, true) }) : null;
function bringThisComputer(target, again = false) {
  const tellWindow = (state) => hostWindow && !hostWindow.isDestroyed() && hostWindow.webContents.send('orch:my-host-state', state);
  // The office opened again with its room still running: the same room, nothing stopped and nothing started.
  if (!again && behind && sameOffice(target) && roomUp()) {
    // (That window was closed again while it loaded: the room stays behind the icon.)
    if (!win) return;
    behind = null;
    roomTray.hide();
    hostWindow = win;
    if (myServers) myServers.forWindow = win;
    tellWindow(myHostState);
    return;
  }
  // (Tried again by itself while the app is closed: it stays closed.)
  if (again) stopThisComputer();
  else {
    leaveWithThisComputer();
    hostWindow = win;
  }
  myHostTarget = target;
  if (process.env.ORCH_NO_PERSONAL_HOST) return;
  const agentEntry = [path.join(root, 'apps/host-agent/dist/orchestrator-agent.mjs'), path.join(root, 'apps/host-agent/src/cli.ts')].find((p) => fs.existsSync(p));
  const PATH = toolPath();
  // A room of this computer left running in the background when the app last closed: the app takes it back.
  if (ROOM_BACKGROUND) room.stopBackground(ROOM_DIR());
  myServers = { office: new URL(target.address).host, forWindow: hostWindow, servers: memberServers({ office: target, file: path.join(app.getPath('userData'), 'servers.json'), agentBundle: agentEntry && /\.mjs$/.test(agentEntry) ? agentEntry : null }) };
  const node = findNode();
  const allowedRoots = process.platform === 'darwin' && !process.env.ORCH_ALLOW_ROOT ? macRoots() : undefined;
  myHostSpec =
    node && agentEntry
      ? {
          node,
          cli: path.join(__dirname, 'personal-host-cli.cjs'),
          opts: { address: target.address, token: target.token, fingerprint: target.fingerprint, agentEntry, ...(allowedRoots ? { allowedRoots } : {}) },
          env: { ...process.env, PATH, ELECTRON_RUN_AS_NODE: '' },
        }
      : null;
  myHost = startPersonalHost({
    ...target,
    node,
    agentEntry,
    PATH,
    // (On a Mac: the home and the person's own disks — a project on an external disk was refused.)
    ...(allowedRoots ? { allowedRoots } : {}),
    onState: (said) => {
      const state = retryRoom ? retryRoom.seen(said) : said;
      myHostState = state;
      tellWindow(state);
      if (behind) roomTray.say(state);
    },
  });
}
ipcMain.handle('orch:my-host', () => myHostState);
// What is done with the room on leaving (My room): 'ask', 'keep' or 'stop'.
ipcMain.handle('orch:room-choice', () => room.roomChoice(ROOM_DIR()));
ipcMain.handle('orch:room-choice-set', (_e, onLeave) => {
  if (!['ask', 'keep', 'stop'].includes(onLeave)) return false;
  room.setRoomChoice(ROOM_DIR(), onLeave);
  return true;
});
// "Start with Windows" (My room): null where there is no such switch (not Windows). `office`: the one the app opens then.
const withWindows = (s) => s && { ...s, office: (readJoined().find((j) => j.atStart === true) || {}).office || null };
ipcMain.handle('orch:start-with-windows', () => withWindows(atLogin.get()));
ipcMain.handle('orch:start-with-windows-set', (_e, on) => {
  const now = atLogin.set(on === true);
  // It has to know which office to open: this one.
  if (now && on === true && myHostTarget) {
    const list = readJoined();
    const here = list.find((j) => j.fingerprint === myHostTarget.fingerprint && tokenOfJoined(j) === myHostTarget.token);
    if (here) writeJoined(list.map((j) => ({ ...j, atStart: j === here })));
  }
  return withWindows(now);
});
// On Windows: set WSL2 up (only on the person's press, in My room), and try this computer again afterwards.
ipcMain.handle('orch:my-host-install-wsl', () => (myHostState.fix === 'wsl' ? require('./wsl-host.cjs').installWsl() : false));
ipcMain.handle('orch:my-host-retry', () => {
  if (!myHostTarget || myHostState.state === 'online' || myHostState.state === 'starting') return false;
  bringThisComputer(myHostTarget);
  return true;
});

// ───────────── what the office's page is handed when it starts ─────────────
const { staysInOffice, externalUrl, pageMay, tvPartition } = require('./guards.cjs');
/** Per office window: the office's address, the person's credential for it, its TV's storage. */
const boots = new Map();
// Asked by the preload, once, before the page runs. Answered only for the window's own top frame while it shows
// the office itself: a page the window was led to somewhere else gets nothing.
ipcMain.on('orch:boot', (event) => {
  const boot = boots.get(event.sender.id);
  const frame = event.senderFrame;
  const url = frame ? frame.url : '';
  const top = !!frame && frame === event.sender.mainFrame;
  event.returnValue = boot && top && staysInOffice(url, boot.inOffice) ? { serverUrl: boot.serverUrl, token: boot.token, tvPartition: boot.tvPartition, startedAt: boot.startedAt } : {};
});

// ───────────── this person's own servers in someone else's office ─────────────
// The page asks; the app does the reaching, over SSH, as the person. A page is the office's, not the person's, so
// before the app connects anywhere it asks in a dialog of its own — one a page cannot draw or answer.
const { memberServers, parseTarget, cleanRoots } = require('./member-servers.cjs');
let myServers = null;
const serversChanged = () => myServers && myServers.forWindow && !myServers.forWindow.isDestroyed() && myServers.forWindow.webContents.send('orch:servers-changed');
/** Asks the person in a dialog of the app's own. With `checkbox`, also something to tick: `{ ok, trust }` then. */
const confirmServer = async (message, detail, button, checkbox) => {
  // (The automated tests answer for themselves; ORCH_TRUST_NEW_SERVER is their tick.)
  if (process.env.ORCH_NO_SERVER_CONFIRM) return checkbox ? { ok: true, trust: process.env.ORCH_TRUST_NEW_SERVER === '1' } : true;
  const res = await dialog.showMessageBox(myServers.forWindow, { type: 'question', buttons: [button, 'Cancel'], defaultId: 1, cancelId: 1, message, detail, ...(checkbox ? { checkboxLabel: checkbox, checkboxChecked: false } : {}) });
  return checkbox ? { ok: res.response === 0, trust: res.response === 0 && res.checkboxChecked === true } : res.response === 0;
};
ipcMain.handle('orch:servers', () => (myServers ? myServers.servers.list() : null));
ipcMain.handle('orch:servers-add', async (_e, input) => {
  if (!myServers) return { error: 'This computer is not in an office as a member.' };
  const mine = myServers;
  try {
    const { dest, port } = parseTarget(input && input.target);
    // Everything the page passed along is said here, in the app's own words: the page is the office's, and "the
    // folders you named" must be the folders that are really sent. Whether a server this computer has not met
    // before is trusted is asked here too — not taken from the page.
    const roots = cleanRoots(input && input.roots);
    const folders = roots.length ? roots.join('\n  ') : '~/ (the whole home folder)';
    const { ok, trust } = await confirmServer(
      `Bring ${dest}${port ? ` (port ${port})` : ''} into the office at ${mine.office}?`,
      `Orchffice will connect to ${dest}${port ? ` on port ${port}` : ''} over SSH with the keys on this computer, install the office's agent there (in ~/.orchestrator) and start it. The agent then stays connected to ${mine.office} by itself: people you allow can start Claude Code sessions on that server, in these folders:\n\n  ${folders}\n\nOnly do this for an office you trust with that server.`,
      'Connect and bring it in',
      'This computer has not connected to that server before: trust the key it shows',
    );
    if (!ok) return { cancelled: true };
    const server = await mine.servers.add({ target: input.target, name: input.name, roots, trustNewHost: trust }, serversChanged);
    serversChanged();
    return { ok: true, warnings: server.warnings };
  } catch (e) {
    serversChanged();
    return { error: e.message };
  }
});
ipcMain.handle('orch:servers-reconnect', async (_e, id) => {
  if (!myServers) return { error: 'This computer is not in an office as a member.' };
  try {
    serversChanged();
    return await myServers.servers.reconnect(String(id));
  } catch (e) {
    return { error: e.message };
  } finally {
    serversChanged();
  }
});
ipcMain.handle('orch:servers-roots', async (_e, id, roots) => {
  if (!myServers) return { error: 'This computer is not in an office as a member.' };
  const mine = myServers;
  const rec = mine.servers.list().find((r) => r.id === String(id));
  if (!rec) return { error: 'That server is not in this computer\'s list.' };
  try {
    const wanted = (Array.isArray(roots) ? roots : []).map((r) => String(r).trim()).filter(Boolean);
    // More folders is more of the server for the office to work in: asked here, where a page cannot answer.
    const ok = await confirmServer(`Let the office at ${mine.office} work in these folders on ${rec.name}?`, `${wanted.length ? wanted.join('\n') : 'Your home folder on the server'}\n\nOrchestrator will connect to ${rec.target} over SSH and start the office's agent there again with this list. Whoever may work on that server can then start Claude Code sessions in these folders, and nowhere else. Sessions that are running keep running.`, 'Change the folders');
    if (!ok) return { cancelled: true };
    serversChanged();
    return await mine.servers.setRoots(rec.id, wanted);
  } catch (e) {
    return { error: e.message };
  } finally {
    serversChanged();
  }
});
// Looking through a server's folders, to choose from. The names are shown in the office's page, so the person is
// asked first — once for each server, until the app is closed.
const browseAllowed = new Set();
ipcMain.handle('orch:servers-browse', async (_e, id, dir) => {
  if (!myServers) return { error: 'This computer is not in an office as a member.' };
  const mine = myServers;
  const rec = mine.servers.list().find((r) => r.id === String(id));
  if (!rec) return { error: 'That server is not in this computer\'s list.' };
  try {
    const key = `${mine.office}|${rec.id}`;
    if (!browseAllowed.has(key)) {
      const ok = await confirmServer(`Show the folders on ${rec.name} in this window?`, `Orchffice will connect to ${rec.target} over SSH with the keys on this computer and read the names of the folders there, so that you can pick the ones employees may work in. Only names of folders are read; nothing on the server is changed, and nothing more is allowed to the office until you change the folders.\n\nThe window they are shown in is the office's (${mine.office}). Asked once, until the app is closed.`, 'Show the folders');
      if (!ok) return { cancelled: true };
      browseAllowed.add(key);
    }
    return { ok: true, ...(await mine.servers.browse(rec.id, dir == null ? '' : String(dir))) };
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('orch:servers-remove', async (_e, id) => {
  if (!myServers) return { error: 'This computer is not in an office as a member.' };
  const mine = myServers;
  const rec = mine.servers.list().find((r) => r.id === String(id));
  if (!rec) return { ok: true, cleaned: false };
  try {
    const ok = await confirmServer(`Take ${rec.name} out of the office at ${mine.office}?`, `Orchffice will connect to ${rec.target} over SSH, stop the office's agent there and delete what it installed for this office. The office forgets the machine. Claude Code sessions on the server keep running in tmux; nothing else there is touched.`, 'Remove it');
    if (!ok) return { cancelled: true };
    return await mine.servers.remove(rec.id);
  } catch (e) {
    return { error: e.message };
  } finally {
    serversChanged();
  }
});

/** Try the addresses of an invitation in turn and open the first office that answers as itself. */
async function joinOffice(invite, remember, wanted = () => true) {
  const problems = [];
  let final = false;
  for (const address of invite.addresses) {
    const res = await askAsGuest(address, invite.token, invite.fingerprint);
    // (Another office was asked for meanwhile, or the window was closed.)
    if (!wanted()) return { dropped: true };
    if (res.me) {
      if (remember) {
        const encrypted = useKeychain();
        const list = readJoined().filter((j) => !(j.fingerprint === invite.fingerprint && j.guest === invite.guest));
        list.unshift({ id: crypto.randomUUID(), office: res.me.office || invite.office, guest: res.me.name || invite.guest, role: res.me.role, addresses: invite.addresses, fingerprint: invite.fingerprint, token: encrypted ? safeStorage.encryptString(invite.token).toString('base64') : invite.token, encrypted, lastUsedAt: new Date().toISOString() });
        writeJoined(list.slice(0, 20));
      }
      // Your own office keeps running in the background while you visit: its employees stay looked after.
      await openOffice({ url: address, token: invite.token, pin: invite.fingerprint });
      // A colleague or an owner brings their own computer along: its sessions sit in their room while they are here.
      if (res.me.role !== 'visitor') bringThisComputer({ address, token: invite.token, fingerprint: invite.fingerprint });
      else if (behind) leaveWithThisComputer();
      return { ok: true };
    }
    problems.push(res.error);
    if ((final = !!res.final)) break;
  }
  return { final, error: `${problems[problems.length - 1]}${invite.addresses.length > 1 && problems.length > 1 ? ` (tried ${problems.length} addresses)` : ''} Ask whoever invited you whether their office is open to guests and reachable from your network.` };
}

/** A server address the owner token may be sent to: TLS, or this computer itself. */
function normalizeUrl(raw) {
  let text = String(raw || '').trim();
  if (!text) throw new Error('Enter the address of the Orchffice server.');
  if (!/^[a-z]+:\/\//i.test(text)) text = (/^(localhost|127\.|\[::1\])/i.test(text) ? 'http://' : 'https://') + text;
  let u;
  try {
    u = new URL(text);
  } catch {
    throw new Error('That is not a valid address.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('The address must start with https:// (or http:// for this computer).');
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname);
  if (u.protocol === 'http:' && !loopback) throw new Error('For an office on another machine the address must be https:// — the owner token would otherwise travel unencrypted.');
  return u.origin;
}

/** Null when the office answers and accepts the token; otherwise why not. */
async function probe(target) {
  try {
    const res = await fetch(`${target.url}/api/state`, { headers: { authorization: `Bearer ${target.token}` }, signal: AbortSignal.timeout(10000) });
    if (res.status === 401 || res.status === 403) return 'The server answered, but it did not accept this owner token.';
    if (!res.ok) return `The server answered with HTTP ${res.status}; is this an Orchffice server?`;
    const body = await res.json().catch(() => null);
    if (!body || !Array.isArray(body.employees)) return 'Something answered at that address, but it is not an Orchffice server.';
    return null;
  } catch (e) {
    const cause = e && e.cause && e.cause.code ? ` (${e.cause.code})` : '';
    return `Could not reach ${target.url}${cause}. Check the address, that the server is running, and — for https — that its certificate is trusted by this computer.`;
  }
}

function openConnect(reason, url) {
  connectContext = { url: url || connectContext.url || '', reason: reason || '' };
  if (connectWin) {
    connectWin.reload();
    connectWin.focus();
    return connectWin;
  }
  connectWin = new BrowserWindow({
    width: 760,
    height: 780,
    backgroundColor: '#0d1118',
    title: 'ORCHFFICE',
    ...(WINDOW_ICON && fs.existsSync(WINDOW_ICON) ? { icon: WINDOW_ICON } : {}),
    autoHideMenuBar: true,
    // ORCH_HIDDEN: tests drive the windows without putting them on the person's screen.
    show: !process.env.ORCH_SMOKE_SCREENSHOT && !process.env.ORCH_HIDDEN,
    webPreferences: { preload: path.join(__dirname, 'connect-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  connectWin.on('closed', () => (connectWin = null));
  // (After the new window exists, so the app does not quit in between.)
  if (startWin) startWin.destroy();
  connectWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  connectWin.webContents.on('will-navigate', (e) => e.preventDefault());
  void connectWin.loadFile(path.join(__dirname, 'connect.html')).then(() => smokeConnect());
  return connectWin;
}

/** The app's own light or dark (Settings → Appearance), for the windows there are before the office's page is. */
function themeNow() {
  let theme = '';
  try {
    theme = JSON.parse(fs.readFileSync(prefsFile(), 'utf8')).theme;
  } catch {}
  return theme === 'light' || theme === 'dark' ? theme : nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}
const groundNow = () => (themeNow() === 'light' ? '#f5f5f7' : '#151517');

/**
 * While the office this person opens at every start is being reached: the picture index.html shows while it opens
 * (starting.html, made of the same parts by scripts/starting-page.ts), in a window of the office's own size. The
 * office's window takes its place and goes on from the same moment (`startedAt`, docs/START.md).
 */
function openStarting(office) {
  connectContext = { url: '', reason: '', office };
  startWin = new BrowserWindow({
    ...OFFICE_SIZE,
    backgroundColor: '#07080f',
    title: 'ORCHFFICE',
    ...(WINDOW_ICON && fs.existsSync(WINDOW_ICON) ? { icon: WINDOW_ICON } : {}),
    autoHideMenuBar: true,
    show: !process.env.ORCH_HIDDEN,
    webPreferences: { preload: path.join(__dirname, 'connect-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const mine = startWin;
  mine.startedAt = Date.now();
  mine.on('closed', () => startWin === mine && (startWin = null));
  mine.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mine.webContents.on('will-navigate', (e) => e.preventDefault());
  mine.webContents.once('dom-ready', () => (mine.startedAt = Date.now()));
  void mine.loadFile(path.join(__dirname, 'starting.html')).catch(() => undefined);
  return mine;
}
// "Choose another office": the start screen instead, and the one being reached is not opened any more.
ipcMain.handle('orch:start-other', () => void openConnect(''));

/**
 * A folder picked in the system's dialog, as the machine that will work in it names it. On Windows the sessions of
 * this computer run in WSL, which knows `D:\Work` as `/mnt/d/Work`; a folder WSL cannot see is passed on as it is
 * and refused there, in words.
 */
const asHostPath = (p) => (process.platform === 'win32' ? require('./wsl-host.cjs').toWslPath(p) || p : p);

ipcMain.handle('orch:pick-folder', async (event) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(parent, { title: 'Choose the folder this employee works in', buttonLabel: 'Choose folder', properties: ['openDirectory', 'createDirectory'] });
  return res.canceled || !res.filePaths.length ? null : asHostPath(res.filePaths[0]);
});
// Several folders at once: one employee is hired for each.
ipcMain.handle('orch:pick-folders', async (event) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(parent, { title: 'Choose the project folders — one employee is hired for each', buttonLabel: 'Choose folders', properties: ['openDirectory', 'multiSelections'] });
  return res.canceled ? [] : res.filePaths.map(asHostPath);
});
// This computer's preferences (graphics, keys, extras, how loud the hi-fi is here), the same in every office opened
// from here. The page that asks may be another office's, so only these fields are kept, and only in their expected shapes.
const prefsFile = () => path.join(app.getPath('userData'), 'prefs.json');
// What the computer says about its power, for the office's saving pace (`pace.ts`, `powerSaving`): whether it runs on
// its battery, and its thermal state ('nominal' | 'fair' | 'serious' | 'critical'; null where the system does not say).
const powerState = () => {
  let thermal = null;
  try {
    const t = powerMonitor.getCurrentThermalState?.();
    thermal = t && t !== 'unknown' ? t : null;
  } catch {}
  return { battery: !!powerMonitor.isOnBatteryPower?.(), thermal };
};
ipcMain.handle('orch:power-get', () => powerState());
app.whenReady().then(() => {
  const tell = (thermal) => {
    const state = powerState();
    if (thermal) state.thermal = thermal === 'unknown' ? null : thermal;
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('orch:power', state);
  };
  powerMonitor.on('on-battery', () => tell());
  powerMonitor.on('on-ac', () => tell());
  powerMonitor.on('thermal-state-change', (e) => tell(e && typeof e === 'object' ? e.state : e));
});

ipcMain.handle('orch:prefs-get', () => {
  try {
    return JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
  } catch {
    return null;
  }
});
ipcMain.handle('orch:prefs-set', (_event, input) => {
  const p = input && typeof input === 'object' ? input : {};
  const keys = {};
  for (const [id, code] of Object.entries(p.keybindings && typeof p.keybindings === 'object' ? p.keybindings : {}).slice(0, 64)) {
    if (typeof code === 'string' && code && code.length <= 40 && id.length <= 40) keys[id] = code;
  }
  const prefs = {
    quality: ['low', 'medium', 'high'].includes(p.quality) ? p.quality : 'medium',
    keybindings: keys,
    projectZones: p.projectZones === true,
    approachZoom: p.approachZoom === true,
    radioVolume: typeof p.radioVolume === 'number' && Number.isFinite(p.radioVolume) ? Math.min(1, Math.max(0, p.radioVolume)) : 0.6,
    radioMuted: p.radioMuted === true,
    voiceVolume: typeof p.voiceVolume === 'number' && Number.isFinite(p.voiceVolume) ? Math.min(1, Math.max(0, p.voiceVolume)) : 1,
    voiceMuted: p.voiceMuted === true,
    voiceMode: p.voiceMode === 'open' ? 'open' : 'hold',
    micGate: typeof p.micGate === 'number' && Number.isFinite(p.micGate) ? Math.min(0.1, Math.max(0.004, p.micGate)) : 0.02,
    micDevice: typeof p.micDevice === 'string' && p.micDevice.length <= 256 ? p.micDevice : '',
    outputDevice: typeof p.outputDevice === 'string' && p.outputDevice.length <= 256 ? p.outputDevice : '',
    theme: ['light', 'dark'].includes(p.theme) ? p.theme : 'system',
  };
  const file = prefsFile();
  // Written beside and renamed, so a crash half-way leaves the previous file.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(prefs, null, 2), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
  fs.chmodSync(file, 0o600);
  return true;
});
ipcMain.handle('orch:connect-context', () => ({
  ...connectContext,
  canStartLocal,
  // A saved connection made with an owner token (an office of your own on another machine).
  ownRemote: (loadConnection() || {}).url || null,
  joined: readJoined().map((j) => ({ id: j.id, office: j.office, guest: j.guest, role: j.role, lastUsedAt: j.lastUsedAt, usable: tokenOfJoined(j) !== null, atStart: j.atStart === true })),
}));
// ───────────── knocking: only the office's address is known ─────────────
// The app asks at the door; someone inside lets the person in and says as what. What comes back is an
// invitation like any other, kept on this computer, so the next time there is nothing to ask.

/**
 * An invitation link ("https://office.example.com/join/K7QF-M2XP-9TRD", with or without the https://) → where to
 * ask and with what, or null if it is not one. A link to an office's own address ends in the start of the
 * fingerprint of its certificate ("….3fa9c01b22d4e6a17c05"): the only certificate to accept there.
 */
function linkOf(text) {
  const m = /^(?:https:\/\/)?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(:\d{1,5})?\/join\/([A-Za-z0-9-]{4,40})(?:\.([0-9a-fA-F]{20}))?\/?$/.exec(String(text || '').trim());
  return m ? { origin: `https://${m[1].toLowerCase()}${m[2] || ''}`, code: m[3], pin: m[4] ? m[4].toLowerCase() : null } : null;
}

/** An https origin from what was typed ("office.example.com", "https://office.example.com/"), or null if it is not an address. */
function addressOf(text) {
  const t = String(text || '').trim().replace(/\/+$/, '');
  if (!t || /\s/.test(t) || /^orch-invite-v1\./.test(t)) return null;
  const m = /^(?:https:\/\/)?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(:\d{1,5})?$/.exec(t);
  return m ? `https://${m[1].toLowerCase()}${m[2] || ''}` : null;
}

/**
 * One request to an office's door, made only after its certificate has been checked: it must be one this computer
 * trusts for that name, or the one an invitation link names (`pin`: the start of its fingerprint). (ORCH_KNOCK_PIN
 * names one exact certificate to accept as well — for an office that has only its own certificate, in tests.)
 * Nothing — not even the name — is sent to anything else.
 */
function askDoor(origin, method, pathname, headers, body, pin) {
  return new Promise((resolve) => {
    const u = new URL(origin);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = https.request({ host: u.hostname, port: u.port || 443, path: pathname, method, rejectUnauthorized: false, timeout: 10000, agent: false });
    let checked = false;
    req.on('socket', (socket) => {
      socket.on('secureConnect', () => {
        const seen = String(socket.getPeerCertificate().fingerprint256 || '');
        const named = !!pin && seen.replace(/:/g, '').toLowerCase().startsWith(pin);
        if (!socket.authorized && !named && !(process.env.ORCH_KNOCK_PIN && seen === process.env.ORCH_KNOCK_PIN)) return req.destroy(new Error(pin ? 'PIN' : 'TRUST'));
        checked = true;
        for (const [k, v] of Object.entries(headers || {})) req.setHeader(k, v);
        if (payload) {
          req.setHeader('content-type', 'application/json');
          req.setHeader('content-length', payload.length);
        }
        req.end(payload || undefined);
      });
    });
    req.on('response', (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => {
        if (!checked) return resolve({ error: 'The certificate was not checked.' });
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          /* not an office */
        }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) =>
      resolve({
        error:
          e.message === 'PIN'
            ? `The computer at ${u.host} is not the one this invitation was made for (its certificate is different). Nothing was sent to it.`
            : e.message === 'TRUST'
              ? `The office at ${u.host} has no certificate this computer trusts, so it cannot be asked by its address alone. Ask someone inside for an invitation link: it names the exact computer to trust.`
              : `Could not reach ${u.host}.`,
      }),
    );
  });
}

let knocking = null;
ipcMain.handle('orch:knock', async (_event, input) => {
  const origin = addressOf(input && input.address);
  const name = String((input && input.name) || '').trim().slice(0, 40);
  if (!origin) return { error: 'Type the address of the office, for example office.example.com — or paste an invitation link.' };
  if (name.length < 2) return { error: 'Say who you are: the people inside see this name when you knock.' };
  const res = await askDoor(origin, 'POST', '/knock', {}, { name, via: 'app' });
  if (res.error) return { error: res.error };
  if (res.status !== 200 || !res.json || !res.json.id || !res.json.secret) return { error: res.json && res.json.error && res.status !== 404 ? res.json.error : `There is no Orchffice office at ${new URL(origin).host}, or it is not open to people from outside.` };
  knocking = { origin, id: res.json.id, secret: res.json.secret, name };
  return { ok: true, code: res.json.code, office: res.json.office || 'the office', anyoneIn: !!res.json.anyoneIn };
});
ipcMain.handle('orch:knock-poll', async () => {
  const k = knocking;
  if (!k) return { status: 'gone' };
  const res = await askDoor(k.origin, 'GET', `/knock/${k.id}`, { 'x-knock-secret': k.secret });
  if (knocking !== k) return { status: 'gone' };
  // The office did not answer this once: still waiting, ask again.
  if (res.error || res.status !== 200 || !res.json) return { status: 'waiting' };
  const a = res.json;
  if (a.status === 'waiting') return { status: 'waiting', anyoneIn: !!a.anyoneIn };
  knocking = null;
  if (a.status !== 'admitted') return { status: a.status === 'refused' ? 'refused' : 'gone' };
  let invite;
  try {
    invite = parseInvite(a.invite);
  } catch (e) {
    return { status: 'admitted', error: e.message };
  }
  // The address that was knocked on is known to work from here: try it first.
  const joinedRes = await joinOffice({ ...invite, addresses: [k.origin, ...invite.addresses.filter((x) => x !== k.origin)] }, true);
  return { status: 'admitted', role: a.role, error: joinedRes.error };
});
ipcMain.handle('orch:knock-cancel', async () => {
  const k = knocking;
  knocking = null;
  if (k) await askDoor(k.origin, 'DELETE', `/knock/${k.id}`, { 'x-knock-secret': k.secret });
  return true;
});

/**
 * An invitation link: its code is exchanged at the office's door, once, for what this computer keeps (where the
 * office is, which certificate is its own, and this person's credential). From then on it is a saved office.
 */
async function joinByLink(link) {
  const res = await askDoor(link.origin, 'POST', '/join', {}, { code: link.code }, link.pin);
  if (res.error) return { error: res.error };
  const said = res.json && typeof res.json.error === 'string' ? res.json.error : null;
  if (res.status === 410 || res.status === 429) return { error: said || 'This invitation link no longer works. Ask for a new one.' };
  if (res.status !== 200 || !res.json || !res.json.invite) return { error: `There is no Orchffice office at ${new URL(link.origin).host}, or it is not open to people from outside.` };
  let invite;
  try {
    invite = parseInvite(res.json.invite);
  } catch (e) {
    return { error: e.message };
  }
  // The address the link names is known to work from here: try it first.
  return joinOffice({ ...invite, addresses: [link.origin, ...invite.addresses.filter((x) => x !== link.origin)] }, true);
}

ipcMain.handle('orch:join', async (_event, input) => {
  const link = linkOf(input && input.invite);
  if (link) return joinByLink(link);
  let invite;
  try {
    invite = parseInvite(input && input.invite);
  } catch (e) {
    return { error: e.message };
  }
  return joinOffice(invite, true);
});
ipcMain.handle('orch:join-saved', async (_event, input) => {
  const j = readJoined().find((x) => x.id === String(input && input.id));
  const token = j ? tokenOfJoined(j) : null;
  if (!j || !token) return { error: 'That invitation is no longer stored on this computer; paste it again.' };
  const res = await joinOffice({ office: j.office, guest: j.guest, role: j.role, token, addresses: j.addresses, fingerprint: j.fingerprint }, false);
  if (res.ok) writeJoined(readJoined().map((x) => (x.id === j.id ? { ...x, lastUsedAt: new Date().toISOString() } : x)));
  return res;
});
// One saved office may be the one the app walks into by itself when it starts (the usual case: the office on a server).
ipcMain.handle('orch:joined-at-start', (_event, input) => {
  const id = String((input && input.id) || '');
  writeJoined(readJoined().map((x) => ({ ...x, atStart: x.id === id && input.on === true })));
  return true;
});
ipcMain.handle('orch:forget-joined', (_event, input) => {
  writeJoined(readJoined().filter((x) => x.id !== String(input && input.id)));
  return true;
});
ipcMain.handle('orch:open-own', async () => {
  try {
    await startOwn();
    return { ok: true };
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('orch:connect', async (_event, input) => {
  let target;
  try {
    target = { url: normalizeUrl(input && input.url), token: String((input && input.token) || '').trim() };
  } catch (e) {
    return { error: e.message };
  }
  if (!target.token) return { error: 'Enter the owner token.' };
  const problem = await probe(target);
  if (problem) return { error: problem };
  saveConnection(target);
  stopBackend();
  await openOffice(target);
  return { ok: true };
});
ipcMain.handle('orch:start-local', async () => {
  if (!canStartLocal) return { error: 'A local office cannot run on this platform.' };
  forgetConnection();
  await startOwn();
  return { ok: true };
});

// ───────────── the office window ─────────────

const OFFICE_SIZE = { width: 1680, height: 1050, minWidth: 1100, minHeight: 700 };

async function openOffice(target) {
  // The window of the start stays in front until this one has something to show, and this one opens in its place.
  const before = startWin;
  const next = new BrowserWindow({
    ...OFFICE_SIZE,
    ...(before ? before.getBounds() : {}),
    backgroundColor: groundNow(),
    title: 'ORCHFFICE',
    ...(WINDOW_ICON && fs.existsSync(WINDOW_ICON) ? { icon: WINDOW_ICON } : {}),
    autoHideMenuBar: true,
    // ORCH_HIDDEN: tests drive the windows without putting them on the person's screen.
    show: !before && !process.env.ORCH_SMOKE_SCREENSHOT && !process.env.ORCH_HIDDEN,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep rendering and terminal streams alive when the window is in the background.
      backgroundThrottling: false,
      // The office hi-fi starts in every window when someone in the office switches it on: no click happens here first.
      // (This is Electron's default; said here because the hi-fi depends on it.)
      autoplayPolicy: 'no-user-gesture-required',
      // (The office's address and the credential are asked for by the preload, over a channel that answers only
      // the office's own page: on a command line every other user of this computer could read them.)
      // The office TV is a real embedded browser (see setupTv): the only <webview> this window may create.
      webviewTag: true,
    },
  });
  // Whether the window can be seen: with background throttling off the page is never told that it was minimized or
  // hidden, and would go on drawing the office for nobody (`pace.ts`, `paceView`).
  const shown = () => !next.isDestroyed() && next.webContents.send('orch:window-shown', next.isVisible() && !next.isMinimized());
  for (const ev of ['minimize', 'restore', 'hide', 'show']) next.on(ev, shown);
  // The new window exists before the old ones close, so the app does not quit in between.
  const old = [win, connectWin].filter(Boolean);
  // Leaving an office takes this computer out of it (not when it is the one whose room stayed: it is taken back as it is).
  if (!behind || !sameOffice({ fingerprint: target.pin, token: target.token })) leaveWithThisComputer();
  win = next;
  win.on('closed', () => {
    if (win === next) {
      win = null;
      if (!behind) leaveWithThisComputer();
    }
  });
  for (const w of old) w.destroy();
  if (before) {
    let done = false;
    const takeOver = (drawn) => {
      if (done) return;
      done = true;
      if (!next.isDestroyed() && !process.env.ORCH_HIDDEN) {
        if (!before.isDestroyed() && before.isFullScreen()) next.setFullScreen(true);
        else if (!before.isDestroyed() && before.isMaximized()) next.maximize();
        else if (!before.isDestroyed()) next.setBounds(before.getBounds());
        if (!before.isDestroyed() && before.isMinimized()) next.minimize();
        else {
          // A window has nothing in it for its first frame: it is shown behind this one, which goes when that is painted.
          if (drawn && !before.isDestroyed()) {
            before.setAlwaysOnTop(true);
            setTimeout(leave, 400);
            next.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50))))').then(leave, leave);
          }
          if (drawn && !before.isDestroyed()) {
            next.showInactive();
            return;
          }
          next.show();
        }
      }
      leave();
    };
    const leave = () => {
      if (before.isDestroyed()) return;
      before.destroy();
      if (!next.isDestroyed() && next.isVisible()) next.focus();
    };
    next.once('ready-to-show', () => takeOver(true));
    // (A page that does not come is said by whoever opened it; this window must not stay in front of that.)
    next.webContents.once('did-fail-load', () => takeOver(false));
    next.once('closed', () => takeOver(false));
    // Closed meanwhile by the person: they do not want the office either.
    before.once('close', () => {
      if (done) return;
      done = true;
      startClosed = true;
      next.forceClose = true;
      if (!next.isDestroyed()) next.close();
    });
  }
  // A guest's office has a certificate made by its owner's computer: accept exactly the one the
  // invitation named, for that host only. Everything else is judged the normal way.
  const pinned = target.pin ? { host: new URL(target.url).hostname, print: `sha256/${Buffer.from(target.pin.replace(/:/g, ''), 'hex').toString('base64')}` } : null;
  win.webContents.session.setCertificateVerifyProc(pinned ? (request, done) => done(request.hostname === pinned.host && request.certificate.fingerprint === pinned.print ? 0 : -3) : null);
  // Closing the window stops the office on this computer; it is easy to do by accident.
  win.on('close', (e) => {
    if (next.forceClose || behind || app.isQuitting === 'confirmed' || !closeNeedsConfirming()) return;
    e.preventDefault();
    const own = !target.pin;
    // This computer's room in the office: keep it online after the app closes, or take it offline (asked, or as chosen).
    if (!own && roomUp()) {
      const chosen = room.roomChoice(ROOM_DIR());
      if (chosen === 'keep' && !ROOM_BACKGROUND) return closeButStay(next);
      if (chosen !== 'ask') keepRoomOnLeave = chosen === 'keep';
      else {
        const r = dialog.showMessageBoxSync(next, {
              // (Windows shows the app's own name otherwise, which is still the old one.)
              title: 'Orchffice',
              type: 'question',
              buttons: ['Keep my room online', 'Take my room offline', 'Cancel'],
              defaultId: 0,
              cancelId: 2,
              message: 'Leave this office — and your room?',
              detail: `Keep your room online: your employees on this computer go on working, and the office can reach them and give them tasks while Orchffice is closed.${ROOM_BACKGROUND ? '' : ' Orchffice stays as an icon by the clock.'} It is taken back when you open the office again. Take it offline: they stop being reachable until you come back (their tmux sessions stay).`,
            });
        if (r === 2) return;
        if (r === 0 && !ROOM_BACKGROUND) return closeButStay(next);
        keepRoomOnLeave = r === 0;
        next.forceClose = true;
        app.isQuitting = 'confirmed';
        next.close();
        return;
      }
    }
    const choice = dialog.showMessageBoxSync(next, {
      title: 'Orchffice',
      type: 'question',
      buttons: [own ? 'Close the office' : 'Leave', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: own ? 'Close the office?' : 'Leave this office?',
      detail: own ? 'Your employees keep working in their tmux sessions, but nobody watches them, answers their questions or hands them tasks until you open the office again.' : `You can come back with the same invitation.${roomUp() ? (keepRoomOnLeave ? ' Your room stays online (My room → when you leave).' : ' Your room goes offline (My room → when you leave).') : ''}`,
    });
    if (choice !== 0) keepRoomOnLeave = false;
    if (choice === 0) {
      next.forceClose = true;
      app.isQuitting = 'confirmed';
      next.close();
    }
  });
  // The office never navigates away; a web address opens in the real browser, and nothing else is opened at all
  // (a page must not be able to make the system open a file, a share or another program).
  const inOffice = [target.url, process.env.ORCH_UI_DEV_URL].filter(Boolean);
  win.webContents.setWindowOpenHandler(({ url }) => {
    const web = externalUrl(url);
    if (web) void shell.openExternal(web);
    return { action: 'deny' };
  });
  for (const ev of ['will-navigate', 'will-redirect']) {
    win.webContents.on(ev, (e, url) => {
      if (!staysInOffice(url, inOffice)) e.preventDefault();
    });
  }
  // What the page is given when it asks the system for something: the microphone (talking), the clipboard
  // (terminals), the mouse, full screen, a choice of loudspeaker — and only the office's own page. Electron's
  // answer to everything is yes unless it is told otherwise.
  const ses = next.webContents.session;
  ses.setPermissionRequestHandler((wc, permission, done, details) => done(pageMay(permission, (details && details.requestingUrl) || (wc && !wc.isDestroyed() ? wc.getURL() : ''), details, inOffice)));
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => pageMay(permission, requestingOrigin || (wc && !wc.isDestroyed() ? wc.getURL() : ''), details, inOffice));
  // What the preload hands the page (see `orch:boot`).
  const wcId = next.webContents.id;
  boots.set(wcId, { serverUrl: target.url, token: target.token, tvPartition: tvPartition(target.url, target.pin), inOffice, startedAt: before ? before.startedAt : 0 });
  next.webContents.once('destroyed', () => boots.delete(wcId));
  setupTv(next, target);
  keepUpdated(target, next);
  await win.loadURL(process.env.ORCH_UI_DEV_URL || `${target.url}/`);

  // Self-check used by the repository's smoke tests: render, save a screenshot, quit.
  if (process.env.ORCH_SMOKE_SCREENSHOT) {
    setTimeout(async () => {
      const image = await next.webContents.capturePage();
      fs.writeFileSync(process.env.ORCH_SMOKE_SCREENSHOT, image.toPNG());
      app.quit();
    }, Number(process.env.ORCH_SMOKE_WAIT_MS || 7000));
  }
}

/** Windows: this window closes, and the room goes on behind the icon by the clock. An update that waits is put in now. */
function closeButStay(w) {
  const t = myHostTarget;
  const j = readJoined().find((x) => x.fingerprint === t.fingerprint && tokenOfJoined(x) === t.token);
  try {
    stayBehind(j ? j.id : null, j ? j.office : '', j ? null : { office: '', addresses: [t.address], fingerprint: t.fingerprint, token: t.token }, true);
  } catch (e) {
    // (No icon, no way to see the room or to stop it: the window stays.)
    dialog.showErrorBox('Your room could not be kept online', `Orchffice could not put its icon by the clock: ${e.message}`);
    return;
  }
  if (j && restartIntoUpdate()) return;
  w.forceClose = true;
  w.close();
}

/** The icon by the clock: the office again (the window that is there, if one is opening already). */
function openFromTray() {
  const w = [win, connectWin, startWin].find((x) => x && !x.isDestroyed());
  if (w) return w.focus();
  if (!behind) return;
  const j = readJoined().find((x) => x.id === behind.id);
  const token = j ? tokenOfJoined(j) : null;
  startClosed = false;
  const opening = j && token ? openSaved(j, token) : behind.invite ? joinOffice(behind.invite, false).then((res) => res.error && openConnect(res.error)) : Promise.resolve(openConnect('That invitation is no longer stored on this computer; paste it again.'));
  opening.catch((e) => startClosed || openConnect(`The office could not be opened.\n${e.message}`));
}

/** Started with `--room-only` (after an update that was put in while the app was closed): the room, and no window. */
async function startBehind(id) {
  const j = readJoined().find((x) => x.id === id);
  const token = j ? tokenOfJoined(j) : null;
  if (!j || !token) return start();
  stayBehind(j.id, j.office, null, false);
  const mine = behind;
  for (let n = 0; behind === mine; n++) {
    for (const address of j.addresses) {
      const res = await askAsGuest(address, token, j.fingerprint);
      if (behind !== mine) return;
      if (res.me) {
        if (res.me.role === 'visitor') return app.quit();
        keepUpdated({ url: address, pin: j.fingerprint }, null);
        return bringThisComputer({ address, token, fingerprint: j.fingerprint }, true);
      }
      if (res.final) {
        openConnect(`${j.office} could not be opened.\n${res.error}`);
        return leaveWithThisComputer();
      }
    }
    await new Promise((r) => setTimeout(r, n < 12 ? 5000 : 30_000));
  }
}

// ───────────── the office TV: an embedded browser ─────────────

/** The TV's storage of the office that is open now (each office has its own: see `tvPartition`). */
let tvPartitionNow = null;

/**
 * The TV in the office is a web browser inside the window (a <webview>). It is a guest: its own
 * storage partition, no Node, no preload, sandboxed, http(s) only. It cannot open windows, cannot
 * reach the office's own server, and is refused camera, microphone, location and notifications.
 * What it shows is sent to the page about once a second, so the TV in the 3D office shows the real picture.
 */
function setupTv(officeWin, target) {
  const partition = tvPartition(target.url, target.pin);
  tvPartitionNow = partition;
  const tv = session.fromPartition(partition);
  const web = (url) => /^https?:\/\//i.test(String(url || ''));
  let office = null;
  try {
    office = new URL(target.url);
  } catch {
    office = null;
  }
  // A plain browser identity: some sites refuse or degrade for embedded browsers.
  tv.setUserAgent(officeWin.webContents.getUserAgent().replace(/\s(Electron|orchestrator[^\s]*|Orchestrator[^\s]*)\/[^\s]+/g, ''));
  tv.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'));
  tv.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');
  tv.webRequest.onBeforeRequest((details, done) => {
    let cancel = !/^(https?|wss?|data|blob|about|chrome-extension|devtools):/i.test(details.url);
    try {
      const u = new URL(details.url);
      // Pages on the TV have no business talking to the office itself.
      if (office && /^(https?|wss?):$/.test(u.protocol) && u.hostname === office.hostname && (u.port || (u.protocol.endsWith('s:') ? '443' : '80')) === (office.port || (office.protocol === 'https:' ? '443' : '80'))) cancel = true;
    } catch {
      cancel = true;
    }
    done({ cancel });
  });

  officeWin.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    // Links that ask for a new window are let through to the handler below, which opens them in the TV itself.
    params.allowpopups = true;
    // Only this office's own TV storage: the page that embeds the TV controls it, and must not get at what a person
    // signed in to on the TV of another office.
    if (params.partition !== partition || !web(params.src)) event.preventDefault();
    webPreferences.partition = partition;
  });

  officeWin.webContents.on('did-attach-webview', (_event, guest) => {
    const send = (channel, payload) => {
      if (!officeWin.isDestroyed()) officeWin.webContents.send(channel, payload);
    };
    // Links that want a new window open in the TV itself.
    guest.setWindowOpenHandler(({ url }) => {
      if (web(url)) setImmediate(() => !guest.isDestroyed() && guest.loadURL(url).catch(() => undefined));
      return { action: 'deny' };
    });
    guest.on('will-navigate', (e, url) => {
      if (!web(url)) e.preventDefault();
    });
    const state = () => !guest.isDestroyed() && send('orch:tv-state', { url: guest.getURL(), title: guest.getTitle(), audible: guest.isCurrentlyAudible(), loading: guest.isLoading(), canGoBack: guest.navigationHistory ? guest.navigationHistory.canGoBack() : guest.canGoBack(), canGoForward: guest.navigationHistory ? guest.navigationHistory.canGoForward() : guest.canGoForward() });
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading', 'media-started-playing', 'media-paused']) guest.on(ev, state);
    // The picture for the TV on the wall of the 3D office: the real page, about once a second.
    let busy = false;
    const frames = setInterval(async () => {
      if (guest.isDestroyed() || officeWin.isDestroyed()) return clearInterval(frames);
      if (busy) return;
      busy = true;
      try {
        const image = await guest.capturePage();
        const size = image.getSize();
        if (size.width > 0) send('orch:tv-frame', image.resize({ width: 480 }).toJPEG(60).toString('base64'));
        state();
      } catch {
        /* the page is navigating */
      }
      busy = false;
    }, 1000);
    guest.on('destroyed', () => {
      clearInterval(frames);
      send('orch:tv-state', null);
    });
  });
}

ipcMain.handle('orch:tv-forget', async () => {
  if (!tvPartitionNow) return false;
  const tv = session.fromPartition(tvPartitionNow);
  await tv.clearStorageData();
  await tv.clearCache();
  return true;
});

/**
 * Self-check used by the repository's smoke test of the connect screen (ORCH_SMOKE_CONNECT is
 * JSON {url, token, badToken}): type a wrong token, expect the refusal, then the right one.
 */
async function smokeConnect() {
  if (!process.env.ORCH_SMOKE_CONNECT || !connectWin) return;
  const plan = JSON.parse(process.env.ORCH_SMOKE_CONNECT);
  const page = (code) => connectWin.webContents.executeJavaScript(code, true);
  const submit = (url, token) => page(`(() => { document.getElementById('url').value = ${JSON.stringify(url)}; document.getElementById('token').value = ${JSON.stringify(token)}; document.getElementById('connect').click(); })()`);
  const record = (line) => process.env.ORCH_SMOKE_RESULT && fs.appendFileSync(process.env.ORCH_SMOKE_RESULT, `${line}\n`);
  const shownError = async () => {
    for (let i = 0; i < 100; i++) {
      const text = await page(`(() => { const e = document.getElementById('error'); return e.style.display === 'block' ? e.textContent : ''; })()`);
      if (text) return text;
      await new Promise((r) => setTimeout(r, 150));
    }
    return '';
  };
  await new Promise((r) => setTimeout(r, 400));
  record(`context: ${JSON.stringify(await page('window.orchConnect.context()'))}`);
  await submit('http://office.example.com', plan.token);
  record(`plain http to another machine: ${await shownError()}`);
  await submit(plan.url, plan.badToken);
  record(`wrong token: ${await shownError()}`);
  await submit(plan.url, plan.token);
  record('right token submitted');
}

/** Open the person's own office: one saved with an owner token, or the local one on this computer. */
async function startOwn() {
  if (process.env.ORCH_SERVER_URL && process.env.ORCH_TOKEN) return openOffice({ url: process.env.ORCH_SERVER_URL.replace(/\/+$/, ''), token: process.env.ORCH_TOKEN });
  const saved = loadConnection();
  if (saved) {
    const problem = await probe(saved);
    if (!problem) return openOffice(saved);
    return openConnect(`The office at ${saved.url} could not be opened.\n${problem}`, saved.url);
  }
  if (canStartLocal) {
    try {
      return await openOffice(await startBackend());
    } catch (e) {
      return openConnect(`A local office could not be started on this computer:\n${e.message}`);
    }
  }
  return openConnect(process.platform === 'win32' ? 'Claude Code workers run in tmux, so on Windows the office itself runs in WSL2 or on another machine. This app connects to it.' : '');
}

/** Tests and scripted runs go straight in; a person is asked first whose office to open. */
const scripted = () => !!(process.env.ORCH_SERVER_URL || process.env.ORCH_SMOKE_SCREENSHOT || process.env.ORCH_SMOKE_CONNECT || process.env.ORCH_SKIP_START_SCREEN);
// Skipping the start screen (ORCH_SKIP_START_SCREEN) is still a person's session: closing asks first.
const closeNeedsConfirming = () => !(process.env.ORCH_SERVER_URL || process.env.ORCH_SMOKE_SCREENSHOT || process.env.ORCH_SMOKE_CONNECT) && !process.env.ORCH_NO_CLOSE_CONFIRM;

/**
 * The usual office was not reached (no network yet, the office restarting): tried again as long as the person does
 * nothing on the start screen. A click or a key there is them choosing for themselves.
 */
async function keepEntering(screen, enter) {
  let left = false;
  screen.on('closed', () => (left = true));
  screen.webContents.on('input-event', (_e, input) => (input.type === 'mouseDown' || input.type === 'rawKeyDown' || input.type === 'keyDown') && (left = true));
  for (let n = 0; !left; n++) {
    await new Promise((r) => setTimeout(r, n < 12 ? 5000 : 30_000));
    if (left) return;
    const res = await enter(() => !left).catch((e) => ({ error: e.message }));
    if (!res.error || res.final) return;
  }
}

/** Open an office saved on this computer, with the starting picture until it is there. */
async function openSaved(usual, token) {
  const starting = openStarting(usual.office);
  const enter = async (wanted) => {
    const res = await joinOffice({ office: usual.office, guest: usual.guest, role: usual.role, token, addresses: usual.addresses, fingerprint: usual.fingerprint }, false, wanted);
    if (res.ok) writeJoined(readJoined().map((x) => (x.id === usual.id ? { ...x, lastUsedAt: new Date().toISOString() } : x)));
    return res;
  };
  const here = () => startWin === starting;
  let res = await enter(here);
  // Opened by Windows: the network may take a moment longer than the app.
  for (const until = Date.now() + (process.argv.includes(AT_LOGIN) ? 60_000 : 0); res.error && !res.final && Date.now() < until; ) {
    await new Promise((r) => setTimeout(r, 3000));
    res = here() ? await enter(here) : { dropped: true };
  }
  if (res.dropped || res.ok) return;
  if (res.final) return openConnect(`${usual.office} could not be opened.\n${res.error}`);
  return keepEntering(openConnect(`${usual.office} could not be opened; trying again by itself every few seconds.\n${res.error}`), enter);
}

async function start() {
  if (scripted()) return startOwn();
  // The office this person chose to open at start (Office → Switch office… still leads to the start screen).
  // (After an update that was put in while an office was open: that one.)
  const last = openAt(process.argv);
  const usual = readJoined().find((j) => j.id === last) || readJoined().find((j) => j.atStart === true);
  const token = usual ? tokenOfJoined(usual) : null;
  if (usual && token) return openSaved(usual, token);
  return openConnect('');
}

Menu.setApplicationMenu(
  Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'Office',
      submenu: [
        { label: 'Switch office…', click: () => openConnect('', (loadConnection() || {}).url) },
        {
          label: 'Use the local office',
          enabled: canStartLocal,
          click: () => {
            forgetConnection();
            void startOwn();
          },
        },
      ],
    },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]),
);

// Running from the repository on macOS, the Dock would show Electron's own icon: it is given the app's.
if (process.platform === 'darwin' && !app.isPackaged) app.whenReady().then(() => {
  const dockIcon = path.join(ICONS, 'icon-mac.png');
  if (fs.existsSync(dockIcon) && app.dock) app.dock.setIcon(dockIcon);
});
// (Windows: the taskbar groups the app by this id, and shows the window's icon for it.)
if (process.platform === 'win32') app.setAppUserModelId('local.orchestrator.desktop');

// One app at a time on Windows: opened by hand after Windows had opened it, there would be two of this computer in the office.
const second = process.platform === 'win32' && !scripted() && !app.requestSingleInstanceLock();
app.on('second-instance', () => {
  const w = [win, connectWin, startWin].find((x) => x && !x.isDestroyed());
  // (Closed, with its room online: opening the app takes it back.)
  if (!w) return openFromTray();
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
});

if (second) app.quit();
else app.whenReady().then(() =>
  (process.platform === 'win32' && roomOnly(process.argv) ? startBehind(roomOnly(process.argv)) : start()).catch((e) => {
    // (Closed by the person while the office was still loading: nothing went wrong.)
    if (startClosed) return;
    dialog.showErrorBox('Orchffice could not start', e.message);
    app.quit();
  }),
);
app.on('before-quit', (e) => {
  // Cmd+Q goes through the same question as closing the window.
  if (win && !win.isDestroyed() && !win.forceClose && app.isQuitting !== 'confirmed' && closeNeedsConfirming()) {
    e.preventDefault();
    win.close();
    return;
  }
  app.isQuitting = app.isQuitting || true;
  // Stops the server and agent. Employees' tmux sessions keep running.
  leaveWithThisComputer();
  stopBackend();
  // A newer app downloaded meanwhile: put in place once this one is gone (opened again only for "Restart").
  if (updates && updates.applyOnQuit(restartForUpdate, restartWith)) console.log('[update] the new app goes in place as this one closes');
});
// (Windows, the room kept online: the app stays behind its icon by the clock.)
app.on('window-all-closed', () => behind || app.quit());

// Closed to be replaced by a newer build (`scripts/update-mac-app.mjs`, run by the person whose app this is, or at
// their word): SIGUSR2 quits the app the way "Leave" does, without the question — there is nobody at the dialog to
// answer it, and the app is opened again a moment later. Only the same user of this computer can send it, which is
// whoever could close the app anyway. Employees' sessions keep running in tmux, as at any quit.
if (process.platform !== 'win32') {
  process.on('SIGUSR2', () => {
    app.isQuitting = 'confirmed';
    // (Nobody at a question: the room is kept online only for someone who chose that for every time.)
    keepRoomOnLeave = ROOM_BACKGROUND && room.roomChoice(ROOM_DIR()) === 'keep';
    if (win && !win.isDestroyed()) win.forceClose = true;
    app.quit();
  });
}
