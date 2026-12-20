// Kadr – wysyłka na YouTube z aplikacji desktopowej (opcjonalna).
// Każdy użytkownik loguje się WŁASNYM kontem Google i używa WŁASNEGO klienta OAuth typu „Aplikacja komputerowa”
// (Google Cloud, YouTube Data API v3) – Kadr nie ma serwera ani wspólnego klucza.
// Logowanie: przeglądarka systemowa + przekierowanie na 127.0.0.1 (pętla zwrotna) + PKCE (RFC 8252).
// Token odświeżania jest szyfrowany przez safeStorage (Windows: DPAPI) w folderze danych aplikacji.
const { app, ipcMain, shell, safeStorage } = require('electron');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

const file = () => path.join(app.getPath('userData'), 'youtube.json');
const enc = s => (s && safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(s).toString('base64') : s || '');
const dec = s => (s && s.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')) : s || '');

function load() {
  try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); return { clientId: d.clientId || '', clientSecret: dec(d.clientSecret), refreshToken: dec(d.refreshToken), channel: d.channel || null }; }
  catch { return { clientId: '', clientSecret: '', refreshToken: '', channel: null }; }
}
function save(c) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ clientId: c.clientId, clientSecret: enc(c.clientSecret), refreshToken: enc(c.refreshToken), channel: c.channel }, null, 1));
}

let cfg = null;
let access = { token: '', exp: 0 };
const b64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function tokenRequest(params) {
  const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error_description || j.error || `token ${r.status}`); e.code = j.error; throw e; }
  return j;
}

async function accessToken() {
  if (access.token && Date.now() < access.exp - 60_000) return access.token;
  if (!cfg.refreshToken) throw new Error('Nie zalogowano do YouTube');
  try {
    const j = await tokenRequest({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: 'refresh_token' });
    access = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
    return access.token;
  } catch (e) {
    if (e.code === 'invalid_grant') { cfg.refreshToken = ''; cfg.channel = null; save(cfg); e.message = 'Logowanie wygasło – zaloguj się ponownie (w trybie „Testowanie” Google unieważnia je po 7 dniach).'; }
    throw e;
  }
}

async function api(method, url, { body, headers = {} } = {}) {
  const tok = await accessToken();
  const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + tok, ...headers }, body });
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch { j = { raw: text }; }
  return { status: r.status, ok: r.ok, json: j, headers: r.headers };
}
const apiError = (res, what) => {
  const er = res.json?.error;
  const reason = er?.errors?.[0]?.reason || '';
  let msg = er?.message || `${what}: HTTP ${res.status}`;
  if (reason === 'quotaExceeded' || reason === 'uploadLimitExceeded') msg = 'Wyczerpany dzienny limit wysyłek YouTube API dla Twojego projektu Google Cloud – spróbuj jutro.';
  if (reason === 'youtubeSignupRequired') msg = 'To konto Google nie ma jeszcze kanału YouTube – załóż kanał na youtube.com.';
  return Object.assign(new Error(msg), { reason, status: res.status });
};

async function fetchChannel() {
  const r = await api('GET', `${API}/channels?part=snippet&mine=true`);
  const it = r.json?.items?.[0];
  return it ? { id: it.id, title: it.snippet?.title || '', thumb: it.snippet?.thumbnails?.default?.url || '' } : null;
}

function signIn() {
  return new Promise((resolve, reject) => {
    if (!cfg.clientId) { reject(new Error('Najpierw wpisz identyfikator klienta OAuth')); return; }
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const stateTok = b64url(crypto.randomBytes(16));
    let done = false;
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/') { res.writeHead(404); res.end(); return; }
      const page = (title, text) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><meta charset="utf-8"><title>Kadr</title><body style="font:16px system-ui;background:#0f1013;color:#eceef2;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2>${title}</h2><p>${text}</p></div>`); };
      if (u.searchParams.get('state') !== stateTok) { page('Błąd logowania', 'Nieprawidłowa odpowiedź – spróbuj ponownie z Kadru.'); return; }
      const code = u.searchParams.get('code');
      if (!code) { page('Logowanie anulowane', 'Możesz zamknąć tę kartę.'); finish(new Error(u.searchParams.get('error') === 'access_denied' ? 'Logowanie anulowane' : (u.searchParams.get('error') || 'Brak kodu'))); return; }
      try {
        const port = server.address().port;
        const j = await tokenRequest({ client_id: cfg.clientId, client_secret: cfg.clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: `http://127.0.0.1:${port}` });
        if (j.refresh_token) cfg.refreshToken = j.refresh_token;
        access = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
        cfg.channel = await fetchChannel().catch(() => null);
        save(cfg);
        page('Zalogowano', 'Możesz zamknąć tę kartę i wrócić do Kadru.');
        finish(null, status());
      } catch (e) { page('Błąd logowania', String(e.message || e)); finish(e); }
    });
    const timer = setTimeout(() => finish(new Error('Upłynął czas na zalogowanie (5 min)')), 5 * 60_000);
    function finish(err, val) { if (done) return; done = true; clearTimeout(timer); setTimeout(() => server.close(), 500); err ? reject(err) : resolve(val); }
    server.on('error', e => finish(e));
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const q = new URLSearchParams({
        client_id: cfg.clientId, redirect_uri: `http://127.0.0.1:${port}`, response_type: 'code', scope: SCOPES.join(' '),
        code_challenge: challenge, code_challenge_method: 'S256', state: stateTok, access_type: 'offline', prompt: 'consent',
      });
      shell.openExternal(`${AUTH_URL}?${q}`);
    });
  });
}

function status() {
  return { configured: !!cfg.clientId, signedIn: !!cfg.refreshToken, channel: cfg.channel, clientId: cfg.clientId, encrypted: safeStorage.isEncryptionAvailable() };
}

const uploads = new Map(); // id -> {url, total}

function setup() {
  cfg = load();
  ipcMain.handle('kadr:yt-status', () => status());
  ipcMain.handle('kadr:yt-configure', (_e, { clientId, clientSecret }) => {
    const id = String(clientId || '').trim();
    if (id && !/\.apps\.googleusercontent\.com$/.test(id)) throw new Error('Identyfikator klienta powinien kończyć się na .apps.googleusercontent.com');
    if (id !== cfg.clientId) { cfg.refreshToken = ''; cfg.channel = null; access = { token: '', exp: 0 }; }
    cfg.clientId = id; cfg.clientSecret = String(clientSecret || '').trim();
    save(cfg); return status();
  });
  ipcMain.handle('kadr:yt-signin', () => signIn());
  ipcMain.handle('kadr:yt-signout', async () => {
    const tok = cfg.refreshToken;
    cfg.refreshToken = ''; cfg.channel = null; access = { token: '', exp: 0 }; save(cfg);
    if (tok) fetch(`${REVOKE_URL}?token=${encodeURIComponent(tok)}`, { method: 'POST' }).catch(() => {});
    return status();
  });
  // Wysyłka wznawialna: start → kawałki (po 8 MB) → zasób wideo
  ipcMain.handle('kadr:yt-upload-start', async (_e, { meta, size, mime }) => {
    const res = await api('POST', `${UPLOAD}/videos?uploadType=resumable&part=snippet,status`, {
      body: JSON.stringify(meta),
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': mime || 'video/mp4' },
    });
    const url = res.headers.get('location');
    if (!res.ok || !url) throw apiError(res, 'start wysyłki');
    const id = crypto.randomUUID();
    uploads.set(id, { url, total: size });
    return id;
  });
  ipcMain.handle('kadr:yt-upload-chunk', async (_e, { id, offset, data }) => {
    const u = uploads.get(id); if (!u) throw new Error('Nieznana wysyłka');
    const buf = Buffer.from(data);
    const end = offset + buf.length - 1;
    let lastErr;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const tok = await accessToken();
        const r = await fetch(u.url, { method: 'PUT', headers: { Authorization: 'Bearer ' + tok, 'Content-Length': String(buf.length), 'Content-Range': `bytes ${offset}-${end}/${u.total}` }, body: buf });
        if (r.status === 308) { const rg = r.headers.get('range'); return { done: false, next: rg ? +rg.split('-')[1] + 1 : end + 1 }; }
        if (r.ok) { uploads.delete(id); const j = await r.json(); return { done: true, video: { id: j.id, status: j.status, title: j.snippet?.title } }; }
        const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
        if (r.status >= 500) { lastErr = new Error(`YouTube ${r.status}`); await new Promise(s => setTimeout(s, 1000 * 2 ** attempt)); continue; }
        throw apiError({ status: r.status, json: j }, 'wysyłka');
      } catch (e) { lastErr = e; if (e.status && e.status < 500) throw e; await new Promise(s => setTimeout(s, 1000 * 2 ** attempt)); }
    }
    throw lastErr;
  });
  ipcMain.handle('kadr:yt-upload-cancel', (_e, { id }) => { uploads.delete(id); });
  ipcMain.handle('kadr:yt-thumbnail', async (_e, { videoId, data, mime }) => {
    const res = await api('POST', `${UPLOAD}/thumbnails/set?videoId=${encodeURIComponent(videoId)}`, { body: Buffer.from(data), headers: { 'Content-Type': mime || 'image/jpeg' } });
    if (!res.ok) {
      const e = apiError(res, 'miniatura');
      if (res.status === 403) e.message = 'YouTube nie przyjął miniatury – własne miniatury wymagają kanału zweryfikowanego numerem telefonu (youtube.com/verify). Film został wysłany.';
      throw e;
    }
    return true;
  });
  ipcMain.handle('kadr:yt-open', (_e, url) => { if (/^https:\/\/(studio\.youtube\.com|www\.youtube\.com|youtu\.be|console\.cloud\.google\.com|support\.google\.com|developers\.google\.com)\//.test(url)) shell.openExternal(url); });
}

module.exports = { setupYouTube: setup };
