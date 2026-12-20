// Kadr – powłoka desktopowa (Electron). Ładuje aplikację z własnego protokołu kadr://,
// dzięki czemu działa jak bezpieczna strona (moduły ES, WebCodecs, WebGPU) bez lokalnego serwera.
const { app, BrowserWindow, protocol, net, shell, Menu, dialog, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { setupYouTube } = require('./youtube.cjs');

const ROOT = path.join(__dirname, '..');

// GPU: wymuszamy sprzętowe dekodowanie/kodowanie wideo (NVDEC/NVENC przez Media Foundation / D3D11) i WebGPU.
app.commandLine.appendSwitch('enable-features', [
  'PlatformHEVCEncoderSupport', 'PlatformHEVCDecoderSupport', 'D3D11VideoDecoder', 'MediaFoundationD3D11VideoCapture', 'Vulkan',
].join(','));
app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([{
  scheme: 'kadr',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true },
}]);

function serveApp() {
  protocol.handle('kadr', async (req) => {
    const { pathname } = new URL(req.url);
    let rel = decodeURIComponent(pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT)) return new Response('Forbidden', { status: 403 });
    if (!fs.existsSync(file)) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    if (file.endsWith('.js') || file.endsWith('.mjs')) headers.set('Content-Type', 'text/javascript');
    else if (file.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm'); // ONNX Runtime (napisy z mowy)
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    return new Response(res.body, { status: res.status, headers });
  });
}

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 680,
    backgroundColor: '#0f1013', title: 'Kadr', show: false,
    icon: path.join(ROOT, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, // eksport nie zwalnia, gdy okno jest w tle
      enableBlinkFeatures: 'FaceDetector', // FaceDetector (Windows: FaceAnalysis) – auto-reframe przy eksporcie do pionu
    },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.loadURL('kadr://app/index.html');

  // Linki zewnętrzne – w domyślnej przeglądarce.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('kadr://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });

  // Ostrzeżenie przed zamknięciem (np. w trakcie eksportu) – strona ustawia beforeunload.
  win.webContents.on('will-prevent-unload', (e) => {
    const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Zamknij', 'Anuluj'], defaultId: 1, cancelId: 1, title: 'Kadr', message: 'Zamknąć Kadr?', detail: 'Niezapisane zmiany lub trwający eksport zostaną utracone.' });
    if (r === 0) e.preventDefault();
  });
}

const template = [
  { label: 'Plik', submenu: [{ role: 'quit', label: 'Zakończ' }] },
  { label: 'Widok', submenu: [
    { role: 'reload', label: 'Odśwież' }, { role: 'toggleDevTools', label: 'Narzędzia deweloperskie' },
    { type: 'separator' }, { role: 'resetZoom', label: 'Rzeczywisty rozmiar' }, { role: 'zoomIn', label: 'Powiększ' }, { role: 'zoomOut', label: 'Pomniejsz' },
    { type: 'separator' }, { role: 'togglefullscreen', label: 'Pełny ekran' },
    { label: 'Informacje o GPU', click: () => { const w = new BrowserWindow({ width: 900, height: 800, title: 'GPU' }); w.loadURL('chrome://gpu'); } },
  ] },
];

ipcMain.handle('kadr:gpu-info', () => app.getGPUFeatureStatus());
ipcMain.handle('kadr:version', () => app.getVersion());

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    serveApp();
    setupYouTube(); // opcjonalna wysyłka na YouTube (własny klient OAuth użytkownika)
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
