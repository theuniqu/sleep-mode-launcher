const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('setup', {
  chooseDir: (cur) => ipcRenderer.invoke('setup:chooseDir', cur),
  install: (opts) => ipcRenderer.invoke('setup:install', opts),
  launch: (exe) => ipcRenderer.invoke('setup:launch', exe),
  close: () => ipcRenderer.send('setup:close'),
  minimize: () => ipcRenderer.send('setup:min'),
  onProgress: (cb) => ipcRenderer.on('setup:progress', (_e, p) => cb(p))
});
