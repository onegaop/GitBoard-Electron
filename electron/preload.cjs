'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gitBoard', Object.freeze({
  nativeTitlebar: process.platform === 'darwin',
  copyWorktreeOverview: text => ipcRenderer.invoke('board:copy-worktree-overview', text),
  copyBranch: branch => ipcRenderer.invoke('board:copy-branch', branch),
  addRepository: () => ipcRenderer.invoke('board:add-repository'),
  snapshot: (force = false) => ipcRenderer.invoke('board:snapshot', force === true),
  open: (path, action, terminal) => ipcRenderer.invoke('board:open', path, action, terminal),
  setRemoteMode: auto => ipcRenderer.invoke('board:remote-mode', auto),
  inspectWorktreeRemoval: (repoId, path, missing) => ipcRenderer.invoke('board:inspect-worktree-removal', repoId, path, missing),
  removeWorktree: (repoId, path, missing, token) => ipcRenderer.invoke('board:remove-worktree', repoId, path, missing, token),
  fetchRemote: () => ipcRenderer.invoke('board:fetch'),
  lastManualFetch: () => ipcRenderer.invoke('board:last-manual-fetch'),
  onFetchProgress: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('board:fetch-progress', listener);
    return () => ipcRenderer.removeListener('board:fetch-progress', listener);
  },
  onRemoteResult: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('board:remote-result', listener);
    return () => ipcRenderer.removeListener('board:remote-result', listener);
  },
}));
