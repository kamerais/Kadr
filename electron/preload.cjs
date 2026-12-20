// Minimalny, bezpieczny most do procesu głównego. Strona widzi window.kadrDesktop.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kadrDesktop', {
  isDesktop: true,
  version: () => ipcRenderer.invoke('kadr:version'),
  gpuInfo: () => ipcRenderer.invoke('kadr:gpu-info'),
  captureSources: () => ipcRenderer.invoke('kadr:capture-sources'),
  chooseCapture: id => ipcRenderer.invoke('kadr:capture-choose', id),
  fetchRemote: url => ipcRenderer.invoke('kadr:fetch-remote', url),
});
