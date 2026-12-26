// The start screen can ask the main process to open an office — the person's own, or one they were invited to — and nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'orchConnect',
  Object.freeze({
    context: () => ipcRenderer.invoke('orch:connect-context'),
    connect: (target) => ipcRenderer.invoke('orch:connect', { url: String(target?.url ?? ''), token: String(target?.token ?? '') }),
    startLocal: () => ipcRenderer.invoke('orch:start-local'),
    openOwn: () => ipcRenderer.invoke('orch:open-own'),
    join: (invite) => ipcRenderer.invoke('orch:join', { invite: String(invite ?? '') }),
    // With only the office's address: ask at its door and wait for someone inside to answer.
    knock: (address, name) => ipcRenderer.invoke('orch:knock', { address: String(address ?? ''), name: String(name ?? '') }),
    knockPoll: () => ipcRenderer.invoke('orch:knock-poll'),
    knockCancel: () => ipcRenderer.invoke('orch:knock-cancel'),
    joinSaved: (id) => ipcRenderer.invoke('orch:join-saved', { id: String(id ?? '') }),
    joinedAtStart: (id, on) => ipcRenderer.invoke('orch:joined-at-start', { id: String(id ?? ''), on: on === true }),
    // While the usual office is being opened (starting.html): choose another one after all.
    other: () => ipcRenderer.invoke('orch:start-other'),
    forgetJoined: (id) => ipcRenderer.invoke('orch:forget-joined', { id: String(id ?? '') }),
  }),
);
