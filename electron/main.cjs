// Kadr – powłoka desktopowa (Electron) dla Windows, macOS i Linuksa. Ładuje aplikację z własnego protokołu kadr://,
// dzięki czemu działa jak bezpieczna strona (moduły ES, WebCodecs, WebGPU) bez lokalnego serwera.
const { app, BrowserWindow, protocol, net, shell, Menu, dialog, ipcMain, desktopCapturer, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { setupYouTube } = require('./youtube.cjs');

const updater = require('./updater.cjs');

const ROOT = path.join(__dirname, '..');
const IS_MAC = process.platform === 'darwin';

// Ustawienia powłoki (poza stroną, bo potrzebne przed startem okna): tryb zgodności GPU, język menu.
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'kadr-desktop.json');
function readSettings() { try { return JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')); } catch { return {}; } }
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  try { fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true }); fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(s, null, 1)); } catch (e) { console.error(e); }
  return s;
}
const settings = readSettings();

if (settings.gpuDisabled) {
  // Tryb zgodności: wszystko liczy procesor (podgląd przez SwiftShader, kodowanie programowe).
  app.disableHardwareAcceleration();
} else {
  // GPU: sprzętowe dekodowanie/kodowanie wideo – Windows: Media Foundation (NVENC / AMF / Quick Sync), macOS: VideoToolbox.
  const features = ['PlatformHEVCEncoderSupport', 'PlatformHEVCDecoderSupport'];
  if (process.platform === 'win32') features.push('D3D11VideoDecoder', 'MediaFoundationD3D11VideoCapture');
  if (process.platform !== 'darwin') features.push('Vulkan');
  app.commandLine.appendSwitch('enable-features', features.join(','));
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('enable-zero-copy');
  app.commandLine.appendSwitch('force_high_performance_gpu');
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Teksty powłoki (menu, okno zamykania) – w języku interfejsu.
const T = {
  pl: { file: 'Plik', settings: 'Ustawienia…', quit: 'Zakończ', edit: 'Edycja', view: 'Widok', window: 'Okno', help: 'Pomoc', reload: 'Odśwież', devtools: 'Narzędzia deweloperskie',
    resetZoom: 'Rzeczywisty rozmiar', zoomIn: 'Powiększ', zoomOut: 'Pomniejsz', fullscreen: 'Pełny ekran', gpu: 'Informacje o GPU', updates: 'Sprawdź aktualizacje…', tour: 'Samouczek', releases: 'Strona wydań',
    closeQ: 'Zamknąć Kadr?', closeD: 'Niezapisane zmiany lub trwający eksport zostaną utracone.', close: 'Zamknij', cancel: 'Anuluj' },
  en: { file: 'File', settings: 'Settings…', quit: 'Quit', edit: 'Edit', view: 'View', window: 'Window', help: 'Help', reload: 'Reload', devtools: 'Developer tools',
    resetZoom: 'Actual size', zoomIn: 'Zoom in', zoomOut: 'Zoom out', fullscreen: 'Full screen', gpu: 'GPU information', updates: 'Check for updates…', tour: 'Tutorial', releases: 'Releases page',
    closeQ: 'Close Kadr?', closeD: 'Unsaved changes or a running export will be lost.', close: 'Close', cancel: 'Cancel' },
};
let lang = settings.lang || null; // null = jak system (app.getLocale działa dopiero po starcie)
const tr = () => T[lang || (app.getLocale().toLowerCase().startsWith('pl') ? 'pl' : 'en')] || T.en;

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
    backgroundColor: settings.bg || '#0f1013', title: 'Kadr', show: false,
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
    const t = tr();
    const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: [t.close, t.cancel], defaultId: 1, cancelId: 1, title: 'Kadr', message: t.closeQ, detail: t.closeD });
    if (r === 0) e.preventDefault();
  });
}

const toPage = (channel, payload) => win?.webContents.send(channel, payload);
function buildMenu() {
  const t = tr();
  // Na Macu skróty idą przez menu (Cmd+C/V w polach tekstowych działają tylko z menu Edycja).
  const settingsItem = { label: t.settings, accelerator: 'CmdOrCtrl+,', registerAccelerator: false, click: () => toPage('kadr:open-settings') };
  const view = { label: t.view, submenu: [
    { role: 'reload', label: t.reload }, { role: 'toggleDevTools', label: t.devtools },
    { type: 'separator' }, { role: 'resetZoom', label: t.resetZoom }, { role: 'zoomIn', label: t.zoomIn }, { role: 'zoomOut', label: t.zoomOut },
    { type: 'separator' }, { role: 'togglefullscreen', label: t.fullscreen },
    { label: t.gpu, click: () => { const w = new BrowserWindow({ width: 900, height: 800, title: 'GPU' }); w.loadURL('chrome://gpu'); } },
  ] };
  const help = { role: 'help', label: t.help, submenu: [
    { label: t.tour, click: () => toPage('kadr:open-settings', 'help') },
    { label: t.updates, click: () => { toPage('kadr:open-settings', 'updates'); updater.check({ manual: true }); } },
    { label: t.releases, click: () => shell.openExternal(`https://github.com/${(require('../package.json').kadr || {}).updateRepo || 'kamerais/kadr'}/releases`) },
  ] };
  const template = IS_MAC ? [
    { role: 'appMenu', submenu: [{ role: 'about' }, { type: 'separator' }, settingsItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu', label: t.edit }, view, { role: 'windowMenu', label: t.window }, help,
  ] : [
    { label: t.file, submenu: [settingsItem, { type: 'separator' }, { role: 'quit', label: t.quit }] },
    view, help,
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('kadr:gpu-info', () => app.getGPUFeatureStatus());
ipcMain.handle('kadr:gpu-devices', async () => {
  try { const info = await app.getGPUInfo('basic'); return (info.gpuDevice || []).map(d => ({ vendorId: d.vendorId, deviceId: d.deviceId, active: !!d.active })); } catch { return []; }
});
ipcMain.handle('kadr:version', () => app.getVersion());
ipcMain.handle('kadr:platform', () => ({ platform: process.platform, arch: process.arch, packaged: app.isPackaged }));
ipcMain.handle('kadr:set-lang', (_e, l) => { if (l && l !== lang) { lang = l; writeSettings({ lang }); buildMenu(); } });
ipcMain.handle('kadr:set-theme', (_e, { bg } = {}) => { if (bg && /^#[0-9a-f]{3,8}$/i.test(bg)) { win?.setBackgroundColor(bg); if (bg !== settings.bg) { settings.bg = bg; writeSettings({ bg }); } } });
ipcMain.handle('kadr:gpu-disabled', () => !!readSettings().gpuDisabled);
ipcMain.handle('kadr:set-gpu-disabled', (_e, v) => { writeSettings({ gpuDisabled: !!v }); });
ipcMain.handle('kadr:relaunch', () => { app.relaunch(); app.exit(0); });
updater.init({ ipcMain, onSend: s => toPage('kadr:update', s) });

// Nagrywanie ekranu (getDisplayMedia): Electron nie ma własnego okna wyboru – strona pokazuje własny wybór
// (kadr:capture-sources → kadr:capture-choose), a ten handler oddaje wskazane źródło. Dźwięk systemu: 'loopback' (Windows).
let chosenSource = null;
ipcMain.handle('kadr:capture-sources', async () => {
  const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  return list.map(s => ({ id: s.id, name: s.name, kind: s.id.startsWith('screen') ? 'screen' : 'window', thumb: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL() }));
});
ipcMain.handle('kadr:capture-choose', (e, id) => { chosenSource = id || null; return true; });
function setupDisplayMedia() {
  session.defaultSession.setDisplayMediaRequestHandler(async (req, callback) => {
    try {
      const list = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const src = list.find(s => s.id === chosenSource) || list.find(s => s.id.startsWith('screen'));
      chosenSource = null;
      if (!src) return callback({});
      callback({ video: src, ...(req.audioRequested && process.platform === 'win32' && src.id.startsWith('screen') ? { audio: 'loopback' } : {}) });
    } catch (err) { console.error('[kadr] getDisplayMedia', err); callback({}); }
  });
}

// Biblioteka dźwięków (Wikimedia Commons, Freesound): zapytania i pobieranie plików z procesu głównego – bez ograniczeń CORS strony.
// Tylko HTTPS i tylko te serwisy (także po przekierowaniu).
const REMOTE_HOSTS = /(^|\.)(wikimedia\.org|freesound\.org)$/i;
ipcMain.handle('kadr:fetch-remote', async (e, url) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !REMOTE_HOSTS.test(u.hostname)) throw new Error('Niedozwolony adres: ' + u.hostname);
  const res = await net.fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Kadr/' + app.getVersion() + ' (edytor wideo)' } });
  if (!REMOTE_HOSTS.test(new URL(res.url || url).hostname)) throw new Error('Niedozwolone przekierowanie');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 300 * 1024 * 1024) throw new Error('Plik jest za duży');
  return { data: buf, type: res.headers.get('content-type') || '' };
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    // Pobrana wcześniej aktualizacja, której nie udało się zainstalować przy zamknięciu – instalujemy i startujemy nową wersję.
    if (updater.applyPendingOnStartup()) { app.quit(); return; }
    buildMenu();
    serveApp();
    setupYouTube(); // opcjonalna wysyłka na YouTube (własny klient OAuth użytkownika)
    setupDisplayMedia();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
