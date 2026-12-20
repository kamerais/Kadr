// Minimalny, bezpieczny most do procesu głównego. Strona widzi window.kadrDesktop.
const { contextBridge, ipcRenderer } = require('electron');
const on = (channel, fn) => { const h = (_e, v) => fn(v); ipcRenderer.on(channel, h); return () => ipcRenderer.removeListener(channel, h); };
contextBridge.exposeInMainWorld('kadrDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: () => ipcRenderer.invoke('kadr:version'),
  gpuInfo: () => ipcRenderer.invoke('kadr:gpu-info'),
  captureSources: () => ipcRenderer.invoke('kadr:capture-sources'),
  chooseCapture: id => ipcRenderer.invoke('kadr:capture-choose', id),
  fetchRemote: url => ipcRenderer.invoke('kadr:fetch-remote', url),
});
