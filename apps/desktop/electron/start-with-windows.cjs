/**
 * After a restart of a Windows computer its room comes back without a click (docs/BACK-TO-WORK.md):
 *  - `loginItem`: the app opens when this person signs in to Windows, if they switched that on in My room (off until
 *    then). It is Windows' own list (Settings → Apps → Startup), written for this user only; the person can switch it
 *    off there as well, and that is respected.
 *  - `roomRetry`: a room that did not come up (WSL was slow, the network was not there yet) or that stopped is tried again.
 * Nothing here can run before somebody signs in: WSL belongs to that person's session of Windows.
 */
const fs = require('node:fs');
const path = require('node:path');

const AT_LOGIN = '--at-login';

/** @param app Electron's `app` */
function loginItem(app, { platform = process.platform, exe = process.execPath } = {}) {
  // (From the repository the program is Electron itself, which has to be told which app.)
  const what = { path: exe, args: [...(app.isPackaged ? [] : [app.getAppPath()]), AT_LOGIN] };
  // Windows keeps one command line: a word with a space in it goes in quotes.
  const args = what.args.map((a) => (/\s/.test(a) ? `"${a}"` : a));
  const get = () => {
    if (platform !== 'win32') return null;
    const s = app.getLoginItemSettings({ path: what.path, args });
    // `blocked`: it is in the list, and was switched off there (Task Manager, Settings → Apps → Startup).
    return { on: !!s.openAtLogin, blocked: !!s.openAtLogin && s.executableWillLaunchAtLogin === false };
  };
  const set = (on) => {
    if (platform !== 'win32') return null;
    app.setLoginItemSettings({ openAtLogin: on === true, path: what.path, args, ...(on === true ? { enabled: true } : {}) });
    return get();
  };
  return { get, set };
}

/** After each failure in a row; then the last one again and again. */
const DELAYS_MS = [10_000, 30_000, 60_000, 120_000, 300_000];
/** In the office this long: the next failure counts from the beginning. */
const STEADY_MS = 5 * 60_000;

/**
 * Tries this computer's room again by itself. `seen(state)` is told every state of the room and gives back what to show;
 * `again` brings the computer in anew. A computer that has never been in an office and has no WSL is not tried: WSL has
 * to be set up there first, and that is the person's step.
 */
function roomRetry({ dir, again, delays = DELAYS_MS, now = Date.now }) {
  const file = path.join(dir, 'room-was-online.json');
  let n = 0;
  let onlineSince = 0;
  let timer = null;
  const been = () => fs.existsSync(file);
  const stop = () => {
    clearTimeout(timer);
    timer = null;
  };
  return {
    stop,
    seen(state) {
      if (state.state === 'online') {
        stop();
        onlineSince = onlineSince || now();
        if (!been()) {
          try {
            fs.writeFileSync(file, JSON.stringify({ at: new Date(now()).toISOString() }));
          } catch {
            /* tried again only for what surely can come back */
          }
        }
        return state;
      }
      if (state.state !== 'unavailable') return state;
      if (onlineSince && now() - onlineSince >= STEADY_MS) n = 0;
      onlineSince = 0;
      if (state.fix === 'wsl' && !been()) return state;
      stop();
      const ms = delays[Math.min(n++, delays.length - 1)];
      timer = setTimeout(() => {
        timer = null;
        again();
      }, ms);
      timer.unref?.();
      return { ...state, reason: `${state.reason || 'This computer could not be brought in.'} Trying again by itself in ${ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : ms === 60_000 ? 'a minute' : `${Math.round(ms / 60_000)} minutes`}.` };
    },
  };
}

module.exports = { AT_LOGIN, loginItem, roomRetry };
