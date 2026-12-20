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
  // Wysyłka na YouTube (electron/youtube.cjs)
  youtube: {
    status: () => ipcRenderer.invoke('kadr:yt-status'),
    configure: (o) => ipcRenderer.invoke('kadr:yt-configure', o),
    signIn: () => ipcRenderer.invoke('kadr:yt-signin'),
    signOut: () => ipcRenderer.invoke('kadr:yt-signout'),
    uploadStart: (o) => ipcRenderer.invoke('kadr:yt-upload-start', o),
    uploadChunk: (o) => ipcRenderer.invoke('kadr:yt-upload-chunk', o),
    uploadCancel: (o) => ipcRenderer.invoke('kadr:yt-upload-cancel', o),
    thumbnail: (o) => ipcRenderer.invoke('kadr:yt-thumbnail', o),
    open: (url) => ipcRenderer.invoke('kadr:yt-open', url),
  },
});
