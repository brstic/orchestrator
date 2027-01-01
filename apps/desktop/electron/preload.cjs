// Hands the page the server address and owner token, and one thing it may ask for: the system's folder dialog.
const { contextBridge, ipcRenderer } = require('electron');

// The office's address, the person's credential for it and the TV's storage: asked of the app, which answers only
// the office's own page (they used to be on this process's command line, where other users of the computer could read them).
const boot = (() => {
  try {
    return ipcRenderer.sendSync('orch:boot') || {};
  } catch {
    return {};
  }
})();

contextBridge.exposeInMainWorld(
  'orchestrator',
  Object.freeze({
    serverUrl: String(boot.serverUrl || ''),
    token: String(boot.token || ''),
    platform: process.platform,
    /** When the window before this one began to show the start of the office; the page goes on from there (docs/START.md). 0: there was none. */
    startedAt: Number(boot.startedAt) || 0,
    /** The system's folder dialog; resolves to the chosen path, or null when cancelled. */
    pickFolder: () => ipcRenderer.invoke('orch:pick-folder'),
    pickFolders: () => ipcRenderer.invoke('orch:pick-folders'),
    /** This computer's own preferences (graphics, keys, extras): one file for every office opened from here. */
    prefs: Object.freeze({
      get: () => ipcRenderer.invoke('orch:prefs-get'),
      set: (prefs) => ipcRenderer.invoke('orch:prefs-set', prefs),
    }),
    /** This computer's own host in an office someone else runs: { state: none|starting|online|unavailable|stopped, reason, hostId }. */
    /** A newer app from the office (updater.cjs): { state: none|downloading|ready|error, version, build, reason }; restart() puts it in place now. */
    updates: Object.freeze({
      get: () => ipcRenderer.invoke('orch:update'),
      restart: () => ipcRenderer.invoke('orch:update-restart'),
      /** Ask the office for a newer app now (the page calls it each time it is connected to the office). */
      check: () => ipcRenderer.invoke('orch:update-check'),
      onState: (cb) => {
        const fn = (_e, state) => cb(state);
        ipcRenderer.on('orch:update', fn);
        return () => ipcRenderer.removeListener('orch:update', fn);
      },
    }),
    myHost: Object.freeze({
      get: () => ipcRenderer.invoke('orch:my-host'),
      /** Windows: WSL2 is not there (state.fix === 'wsl') — set it up, in a window of Windows' own. */
      installWsl: () => ipcRenderer.invoke('orch:my-host-install-wsl'),
      /** Try to bring this computer in again (after setting something up). */
      retry: () => ipcRenderer.invoke('orch:my-host-retry'),
      /** What is done with the room when the app is closed: 'ask', 'keep' (stays online: in the background, on Windows behind an icon by the clock) or 'stop'. */
      roomChoice: () => ipcRenderer.invoke('orch:room-choice'),
      setRoomChoice: (onLeave) => ipcRenderer.invoke('orch:room-choice-set', onLeave),
      /** Windows: does the app open when this person signs in? { on, blocked, office }; null: not here. */
      startWithWindows: () => ipcRenderer.invoke('orch:start-with-windows'),
      setStartWithWindows: (on) => ipcRenderer.invoke('orch:start-with-windows-set', on === true),
      onState: (cb) => {
        const fn = (_e, state) => cb(state);
        ipcRenderer.on('orch:my-host-state', fn);
        return () => ipcRenderer.removeListener('orch:my-host-state', fn);
      },
    }),
    /**
     * Servers of this person's own in an office someone else runs: the app reaches them over SSH with the keys on this
     * computer. Adding and removing ask the person in a dialog of the app's own first.
     */
    servers: Object.freeze({
      list: () => ipcRenderer.invoke('orch:servers'),
      add: (input) => ipcRenderer.invoke('orch:servers-add', input),
      reconnect: (id) => ipcRenderer.invoke('orch:servers-reconnect', id),
      setRoots: (id, roots) => ipcRenderer.invoke('orch:servers-roots', id, roots),
      browse: (id, dir) => ipcRenderer.invoke('orch:servers-browse', id, dir),
      remove: (id) => ipcRenderer.invoke('orch:servers-remove', id),
      onChange: (cb) => {
        const fn = () => cb();
        ipcRenderer.on('orch:servers-changed', fn);
        return () => ipcRenderer.removeListener('orch:servers-changed', fn);
      },
    }),
    /** What the computer says about its power: { battery, thermal } now, and each time it changes. */
    power: Object.freeze({
      get: () => ipcRenderer.invoke('orch:power-get'),
      onChange: (cb) => {
        const fn = (_e, state) => cb(state);
        ipcRenderer.on('orch:power', fn);
        return () => ipcRenderer.removeListener('orch:power', fn);
      },
    }),
    /** Told when the window is minimized or hidden (false) and shown again (true). */
    onShown: (cb) => {
      const fn = (_e, shown) => cb(!!shown);
      ipcRenderer.on('orch:window-shown', fn);
      return () => ipcRenderer.removeListener('orch:window-shown', fn);
    },
    /** The office TV (an embedded browser): its page state and picture, and forgetting what it stored. */
    tv: Object.freeze({
      partition: String(boot.tvPartition || 'persist:orch-tv'),
      onState: (cb) => {
        const fn = (_e, state) => cb(state);
        ipcRenderer.on('orch:tv-state', fn);
        return () => ipcRenderer.removeListener('orch:tv-state', fn);
      },
      onFrame: (cb) => {
        const fn = (_e, jpegBase64) => cb(jpegBase64);
        ipcRenderer.on('orch:tv-frame', fn);
        return () => ipcRenderer.removeListener('orch:tv-frame', fn);
      },
      forget: () => ipcRenderer.invoke('orch:tv-forget'),
    }),
  }),
);
