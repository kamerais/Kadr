// Minimalny, bezpieczny most do procesu głównego. Strona widzi window.kadrDesktop.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kadrDesktop', {
  isDesktop: true,
  version: () => ipcRenderer.invoke('kadr:version'),
  gpuInfo: () => ipcRenderer.invoke('kadr:gpu-info'),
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
