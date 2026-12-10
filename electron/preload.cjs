'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gitBoard', Object.freeze({
  addRepository: () => ipcRenderer.invoke('board:add-repository'),
  snapshot: (force = false) => ipcRenderer.invoke('board:snapshot', force === true),
  open: (path, action, terminal) => ipcRenderer.invoke('board:open', path, action, terminal),
  setRemoteMode: auto => ipcRenderer.invoke('board:remote-mode', auto),
  removeWorktree: (repoId, path, missing) => ipcRenderer.invoke('board:remove-worktree', repoId, path, missing),
  fetchRemote: () => ipcRenderer.invoke('board:fetch'),
  onRemoteResult: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('board:remote-result', listener);
    return () => ipcRenderer.removeListener('board:remote-result', listener);
  },
}));
