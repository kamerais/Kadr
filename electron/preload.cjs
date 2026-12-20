// Minimalny, bezpieczny most do procesu głównego. Strona widzi window.kadrDesktop.
const { contextBridge, ipcRenderer } = require('electron');
const on = (channel, fn) => { const h = (_e, v) => fn(v); ipcRenderer.on(channel, h); return () => ipcRenderer.removeListener(channel, h); };
contextBridge.exposeInMainWorld('kadrDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: () => ipcRenderer.invoke('kadr:version'),
  gpuInfo: () => ipcRenderer.invoke('kadr:gpu-info'),
  gpuDevices: () => ipcRenderer.invoke('kadr:gpu-devices'),
  setLanguage: l => ipcRenderer.invoke('kadr:set-lang', l),
  setTheme: t => ipcRenderer.invoke('kadr:set-theme', t),
  getGpuDisabled: () => ipcRenderer.invoke('kadr:gpu-disabled'),
  setGpuDisabled: v => ipcRenderer.invoke('kadr:set-gpu-disabled', v),
  relaunch: () => ipcRenderer.invoke('kadr:relaunch'),
  onOpenSettings: fn => on('kadr:open-settings', fn),
  updates: {
    getState: () => ipcRenderer.invoke('kadr:update-state'),
    check: o => ipcRenderer.invoke('kadr:update-check', o),
    download: () => ipcRenderer.invoke('kadr:update-download'),
    installNow: () => ipcRenderer.invoke('kadr:update-install'),
    openReleases: () => ipcRenderer.invoke('kadr:update-releases'),
    onState: fn => on('kadr:update', fn),
  },
});
