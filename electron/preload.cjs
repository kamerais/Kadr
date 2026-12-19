// Minimalny, bezpieczny most do procesu głównego. Strona widzi window.kadrDesktop.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kadrDesktop', {
  isDesktop: true,
  version: () => ipcRenderer.invoke('kadr:version'),
  gpuInfo: () => ipcRenderer.invoke('kadr:gpu-info'),
});
