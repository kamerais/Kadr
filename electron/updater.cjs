// Aktualizacje z GitHub Releases. Czyta tylko wydania, które opublikuje autor (releases/latest – bez szkiców i wersji testowych).
//  Windows (instalator): pobiera Kadr-Setup-<wersja>.exe, instaluje po cichu przy zamknięciu albo przy następnym starcie.
//  Windows (portable):  tylko informuje i otwiera stronę pobierania.
//  macOS:               pobiera .dmg pasujący do procesora (arm64 / x64 / universal) i otwiera go – użytkownik przeciąga Kadr do Aplikacji.
//  Linux (AppImage):    podmienia plik AppImage przy zamknięciu.
// Repozytorium z wydaniami: package.json → "kadr": {"updateRepo": "właściciel/repo"}; musi być publiczne
// (zapytanie idzie bez logowania).
const { app, net, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const PKG = require('../package.json');
const REPO = (PKG.kadr && PKG.kadr.updateRepo) || 'kamerais/kadr';
const DIR = () => path.join(app.getPath('userData'), 'updates');
const PENDING = () => path.join(DIR(), 'pending.json');

let state = { state: 'idle', current: app.getVersion(), platform: process.platform };
let send = () => {};
let latest = null; // {version, asset, notes, url}
let downloading = null;

const isPortable = () => !!process.env.PORTABLE_EXECUTABLE_FILE;
const isAppImage = () => !!process.env.APPIMAGE;
const installKind = () => !app.isPackaged ? 'dev'
  : process.platform === 'win32' ? (isPortable() ? 'portable' : 'nsis')
  : process.platform === 'darwin' ? 'dmg'
  : isAppImage() ? 'appimage' : 'other';

function set(patch) { state = { ...state, ...patch }; send(state); }

/** 1.2.10 > 1.2.9; „v” na początku i dopiski po „-” ignorowane. */
function newer(a, b) {
  const p = v => String(v).replace(/^v/i, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

function pickAsset(assets) {
  const kind = installKind();
  const by = re => assets.find(a => re.test(a.name));
  if (kind === 'nsis') return by(/setup.*\.exe$/i) || null;
  if (kind === 'dmg') {
    const arch = process.arch === 'arm64' ? /arm64/i : /x64|intel/i;
    return assets.find(a => /\.dmg$/i.test(a.name) && arch.test(a.name)) || by(/universal.*\.dmg$/i) || assets.find(a => /\.dmg$/i.test(a.name) && !/arm64|x64/i.test(a.name)) || null;
  }
  if (kind === 'appimage') return assets.find(a => /\.AppImage$/i.test(a.name) && (process.arch === 'arm64' ? /arm64|aarch64/i : /x86_64|x64|amd64/i).test(a.name)) || by(/\.AppImage$/i) || null;
  return null;
}

async function check({ manual = false } = {}) {
  if (installKind() === 'dev') { set({ state: 'dev', manual }); return state; }
  if (state.state === 'downloading' || state.state === 'ready') { set({ manual }); return state; }
  set({ state: 'checking', manual, error: null });
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Kadr-Updater', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (res.status === 404) throw new Error('Brak opublikowanych wydań (albo repozytorium z wydaniami nie jest publiczne).');
    if (!res.ok) throw new Error(`GitHub odpowiedział ${res.status}.`);
    const rel = await res.json();
    const version = String(rel.tag_name || '').replace(/^v/i, '');
    const lastCheck = Date.now();
    if (!version || !newer(version, app.getVersion())) { set({ state: 'none', lastCheck, version }); return state; }
    const asset = pickAsset(rel.assets || []);
    latest = { version, asset, notes: (rel.body || '').slice(0, 1500), url: rel.html_url };
    set({ state: 'available', version, notes: latest.notes, canInstall: !!asset, lastCheck, size: asset?.size });
  } catch (e) {
    set({ state: 'error', error: navigatorError(e), lastCheck: Date.now() });
  }
  return state;
}
const navigatorError = e => /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ENOTFOUND/.test(String(e?.message)) ? 'Brak połączenia z internetem.' : (e?.message || String(e));

async function download() {
  if (!latest?.asset || downloading) return;
  const { asset, version } = latest;
  fs.mkdirSync(DIR(), { recursive: true });
  const file = path.join(DIR(), asset.name);
  const part = file + '.part';
  set({ state: 'downloading', progress: 0 });
  downloading = (async () => {
    try {
      const res = await net.fetch(asset.browser_download_url, { headers: { 'User-Agent': 'Kadr-Updater' } });
      if (!res.ok || !res.body) throw new Error(`Pobieranie nie powiodło się (${res.status}).`);
      const total = Number(res.headers.get('content-length')) || asset.size || 0;
      const out = fs.createWriteStream(part);
      const hash = crypto.createHash('sha256');
      const reader = res.body.getReader();
      let got = 0, lastSent = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value); got += value.length;
        if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
        if (total && Date.now() - lastSent > 250) { lastSent = Date.now(); set({ progress: got / total }); }
      }
      await new Promise((r, j) => out.end(err => err ? j(err) : r()));
      if (asset.size && got !== asset.size) throw new Error('Pobrany plik jest niekompletny.');
      const digest = String(asset.digest || '');
      if (digest.startsWith('sha256:') && digest.slice(7).toLowerCase() !== hash.digest('hex')) throw new Error('Suma kontrolna pobranego pliku się nie zgadza.');
      fs.renameSync(part, file);
      fs.writeFileSync(PENDING(), JSON.stringify({ version, file, kind: installKind() }));
      set({ state: 'ready', progress: 1, version });
    } catch (e) {
      try { fs.rmSync(part, { force: true }); } catch { /* ignoruj */ }
      set({ state: 'error', error: navigatorError(e) });
    } finally { downloading = null; }
  })();
  return downloading;
}

function readPending() {
  try {
    const p = JSON.parse(fs.readFileSync(PENDING(), 'utf8'));
    if (!fs.existsSync(p.file) || !newer(p.version, app.getVersion())) { cleanup(); return null; }
    return p;
  } catch { return null; }
}
function cleanup() { try { fs.rmSync(DIR(), { recursive: true, force: true }); } catch { /* ignoruj */ } }

/** Uruchamia instalację pobranej wersji. relaunch = po instalacji otwórz Kadr ponownie. Zwraca true, gdy aplikacja ma się zamknąć. */
function install(p, { relaunch }) {
  if (p.kind === 'nsis' && process.platform === 'win32') {
    const dir = path.dirname(process.execPath);
    const exe = process.execPath;
    // cmd czeka na instalator (/S – po cichu, /D – ten sam folder), potem opcjonalnie uruchamia nową wersję
    const cmd = `start "" /wait "${p.file}" /S /D=${dir}` + (relaunch ? ` & start "" "${exe}"` : '');
    spawn('cmd.exe', ['/d', '/s', '/c', `"${cmd}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
    fs.rmSync(PENDING(), { force: true });
    return true;
  }
  if (p.kind === 'appimage' && isAppImage()) {
    const target = process.env.APPIMAGE;
    const script = `sleep 1; cp -f "${p.file}" "${target}.new" && chmod +x "${target}.new" && mv -f "${target}.new" "${target}"` + (relaunch ? ` && "${target}" &` : '');
    spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore' }).unref();
    fs.rmSync(PENDING(), { force: true });
    return true;
  }
  if (p.kind === 'dmg') { shell.openPath(p.file); return false; }
  return false;
}

function installNow() {
  const p = readPending();
  if (!p) return;
  if (install(p, { relaunch: true })) app.quit();
}

/** Przy starcie: jeśli poprzednio pobrano wersję, a instalacja przy zamknięciu nie zaszła – instaluj teraz. */
function applyPendingOnStartup() {
  const p = readPending();
  if (!p) { cleanup(); return false; }
  if (p.kind === 'dmg') { state = { ...state, state: 'ready', version: p.version }; return false; }
  return install(p, { relaunch: true });
}

function init({ ipcMain, onSend }) {
  send = onSend;
  ipcMain.handle('kadr:update-state', () => state);
  ipcMain.handle('kadr:update-check', (_e, o) => check(o));
  ipcMain.handle('kadr:update-download', () => download());
  ipcMain.handle('kadr:update-install', () => installNow());
  ipcMain.handle('kadr:update-releases', () => shell.openExternal(latest?.url || `https://github.com/${REPO}/releases`));
  // instalacja po cichu przy zamknięciu (Windows / AppImage)
  app.on('will-quit', () => {
    const p = state.state === 'ready' ? readPending() : null;
    if (p && p.kind !== 'dmg') install(p, { relaunch: false });
  });
}

module.exports = { init, check, applyPendingOnStartup, newer };
