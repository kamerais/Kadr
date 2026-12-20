// Kadr – system wtyczek. Wtyczka to jeden plik JavaScript (moduł ES), który inni mogą napisać i udostępnić.
// Przechowywane w IndexedDB (magazyn kv: 'plugins:index' + 'plugin:<id>'), ładowane na starcie przez import()
// z adresu blob:. API dla wtyczek (wersja 1) – zob. docs/WTYCZKI.md i plugins/przyklad-wtyczki.js.
// UWAGA: wtyczka działa z pełnym dostępem do Kadru i projektów – instalować tylko z zaufanych źródeł.
import { idb } from '../core/db.js';
import { bus } from '../core/bus.js';
import { store } from '../core/store.js';

export const API_VERSION = 1;
const INDEX = 'plugins:index';
const CODE = id => 'plugin:' + id;
const SAFE_FLAG = 'kadr.plugins.loading'; // ustawiony w trakcie ładowania – gdy zostanie po awarii, start bez wtyczek

let index = [];            // [{id, name, version, author, description, enabled, installedAt, size, source}]
const active = new Map();  // id -> {meta, registered:{effects:[], transitions:[], templates:[], looks:[]}, menu:[], error}
const menuItems = [];      // {pluginId, label, icon, run}

export const listPlugins = () => index.map(p => ({ ...p, loaded: active.has(p.id) && !active.get(p.id).error, error: active.get(p.id)?.error || null }));
export const pluginMenuItems = () => menuItems.slice();

const saveIndex = () => idb('kv', 'readwrite', s => s.put(index, INDEX));
const slug = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

async function importCode(code) {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try { return await import(/* webpackIgnore: true */ url); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** Odczyt metadanych bez aktywacji (import modułu wykonuje jego kod najwyższego poziomu). */
async function readMeta(code) {
  const mod = await importCode(code);
  const meta = mod.meta || mod.default?.meta || {};
  const activate = typeof mod.default === 'function' ? mod.default : typeof mod.activate === 'function' ? mod.activate : mod.default?.activate;
  if (typeof activate !== 'function') throw new Error('Plik nie wygląda na wtyczkę Kadru: brak „export default function (kadr) { … }”.');
  if (meta.apiVersion && meta.apiVersion > API_VERSION) throw new Error(`Wtyczka wymaga nowszego Kadru (API ${meta.apiVersion}, ten Kadr: ${API_VERSION}).`);
  const name = String(meta.name || 'Wtyczka bez nazwy').slice(0, 60);
  return { mod, activate, meta: { id: slug(meta.id || name) || 'wtyczka', name, version: String(meta.version || '1.0'), author: String(meta.author || ''), description: String(meta.description || '').slice(0, 300) } };
}

/** API przekazywane wtyczce. Rejestracje są zapamiętywane, by wyłączenie wtyczki je cofnęło. */
async function makeApi(pluginId, rec) {
  const [FX, TPL, UI, W, R] = await Promise.all([import('../fx/registry.js'), import('../templates/registry.js'), import('../ui/util.js'), import('../ui/widgets.js'), import('../engine/render.js')]);
  const ns = t => (String(t).includes(':') ? String(t) : `${pluginId}:${t}`);
  const changed = () => bus.emit('plugins:changed', { id: pluginId });
  return Object.freeze({
    apiVersion: API_VERSION,
    pluginId,
    /** Efekt GLSL: {type, label, category:'filtr'|'efekt'|'stylizacja', params:[{key,label,min,max,step,default}], body | frag, desc} */
    registerEffect(d) {
      const type = ns(d.type);
      const def = d.frag ? { ...d, type, category: d.category || 'efekt', params: d.params || [] }
        : FX.makeEffect(type, d.label || type, d.category || 'efekt', d.params || [], d.body || 'void main(){ outColor = texture(u_src, v_uv); }', { desc: d.desc, animated: d.animated });
      def.plugin = pluginId;
      FX.EFFECTS[type] = def; rec.effects.push(type); changed();
      return type;
    },
    /** Przejście GLSL: {type, label, body | frag, desc} – body ma dostęp do fromC(uv), toC(uv), u_progress, easeIO(x). */
    registerTransition(d) {
      const type = ns(d.type);
      const def = d.frag ? { ...d, type } : FX.makeTransition(type, d.label || type, d.body, d.desc);
      def.plugin = pluginId;
      FX.TRANSITIONS[type] = def; rec.transitions.push(type); changed();
      return type;
    },
    /** Look: {id, label, color:{…}, effects:[{type, params}]} */
    registerLook(d) {
      const id = ns(d.id);
      FX.LOOKS.push({ ...d, id, plugin: pluginId }); rec.looks.push(id); changed();
      return id;
    },
    /** Szablon Canvas 2D: {id, name, category, defaultDuration, params:[…], draw(ctx, {t, duration, w, h, params, getImage})} */
    registerTemplate(d) {
      const id = ns(d.id);
      TPL.registerTemplate({ ...d, id, plugin: pluginId }); rec.templates.push(id); changed();
      return id;
    },
    /** Pozycja w menu Narzędzia → Wtyczki: {label, icon?, run()} */
    addMenuItem(d) {
      if (typeof d?.run !== 'function') throw new Error('addMenuItem: brak run()');
      const it = { pluginId, label: String(d.label || 'Wtyczka'), icon: d.icon || 'bolt', run: d.run };
      menuItems.push(it); rec.menu.push(it); changed();
    },
    // dostęp do aplikacji
    store, bus,
    renderAt: R.renderAt,
    ui: Object.freeze({ h: UI.h, modal: W.modal, toast: W.toast, button: W.button, confirm: W.confirmDialog, prompt: W.promptDialog }),
    /** Trwałe ustawienia wtyczki (localStorage, JSON). */
    settings: Object.freeze({
      get: (k, def) => { try { const v = localStorage.getItem(`kadr.plugin.${pluginId}.${k}`); return v == null ? def : JSON.parse(v); } catch { return def; } },
      set: (k, v) => localStorage.setItem(`kadr.plugin.${pluginId}.${k}`, JSON.stringify(v)),
    }),
  });
}

async function unregister(id) {
  const rec = active.get(id); if (!rec) return;
  const [FX, TPL] = await Promise.all([import('../fx/registry.js'), import('../templates/registry.js')]);
  for (const t of rec.effects) delete FX.EFFECTS[t];
  for (const t of rec.transitions) delete FX.TRANSITIONS[t];
  for (const l of rec.looks) { const i = FX.LOOKS.findIndex(x => x.id === l); if (i >= 0) FX.LOOKS.splice(i, 1); }
  for (const t of rec.templates) delete TPL.TEMPLATES[t];
  for (const m of rec.menu) { const i = menuItems.indexOf(m); if (i >= 0) menuItems.splice(i, 1); }
  try { await rec.deactivate?.(); } catch (e) { console.warn('[wtyczki] deactivate', id, e); }
  active.delete(id);
}

async function activate(p) {
  const code = await idb('kv', 'readonly', s => s.get(CODE(p.id)));
  if (!code) throw new Error('Brak kodu wtyczki w bazie');
  const rec = { effects: [], transitions: [], templates: [], looks: [], menu: [], error: null, deactivate: null };
  active.set(p.id, rec);
  try {
    const { activate: fn, mod } = await readMeta(code);
    const res = await fn(await makeApi(p.id, rec));
    rec.deactivate = typeof res === 'function' ? res : typeof mod.deactivate === 'function' ? mod.deactivate : null;
  } catch (e) {
    console.error('[wtyczki]', p.id, e);
    await unregister(p.id).catch(() => {});
    active.set(p.id, { ...rec, effects: [], transitions: [], templates: [], looks: [], menu: [], error: String(e?.message || e) });
  }
}

let initP = null;
export function initPlugins() {
  initP ||= (async () => {
    try { index = (await idb('kv', 'readonly', s => s.get(INDEX))) || []; } catch (e) { console.warn('[wtyczki] baza', e); index = []; }
    const crashed = localStorage.getItem(SAFE_FLAG);
    if (crashed || /[?&]bezWtyczek\b/.test(location.search)) {
      localStorage.removeItem(SAFE_FLAG);
      if (index.some(p => p.enabled)) {
        // poprzedni start przerwał się w trakcie ładowania wtyczek – uruchamiamy bez nich
        const W = await import('../ui/widgets.js');
        W.toast('Kadr uruchomił się bez wtyczek (poprzednio coś przerwało ich ładowanie). Włączysz je w Narzędzia → Wtyczki.', { kind: 'warn', ms: 7000 });
        if (crashed) { for (const p of index) if (p.enabled && p.id === crashed) p.enabled = false; await saveIndex(); }
        return;
      }
    }
    for (const p of index) {
      if (!p.enabled) continue;
      localStorage.setItem(SAFE_FLAG, p.id);
      await activate(p);
    }
    localStorage.removeItem(SAFE_FLAG);
    if (index.length) bus.emit('plugins:changed', {});
  })();
  return initP;
}

/** Instaluje (lub aktualizuje) wtyczkę z kodu. Zwraca metadane. */
export async function installPlugin(code, { source = 'plik' } = {}) {
  if (typeof code !== 'string' || !code.trim()) throw new Error('Pusty plik');
  if (code.length > 2_000_000) throw new Error('Plik wtyczki jest za duży (maks. 2 MB)');
  const { meta } = await readMeta(code);
  const prev = index.find(p => p.id === meta.id);
  if (prev) await unregister(meta.id);
  await idb('kv', 'readwrite', s => s.put(code, CODE(meta.id)));
  const entry = { ...meta, enabled: true, installedAt: prev?.installedAt || Date.now(), updatedAt: Date.now(), size: code.length, source };
  index = prev ? index.map(p => (p.id === meta.id ? entry : p)) : [...index, entry];
  await saveIndex();
  await activate(entry);
  bus.emit('plugins:changed', { id: meta.id });
  return { ...entry, error: active.get(meta.id)?.error || null, updated: !!prev };
}

export async function setPluginEnabled(id, on) {
  const p = index.find(x => x.id === id); if (!p) return;
  p.enabled = !!on; await saveIndex();
  if (on) await activate(p); else await unregister(id);
  bus.emit('plugins:changed', { id });
  store.project && bus.emit('render:request');
}

export async function removePlugin(id) {
  await unregister(id);
  index = index.filter(p => p.id !== id);
  await idb('kv', 'readwrite', s => s.delete(CODE(id)));
  await saveIndex();
  bus.emit('plugins:changed', { id });
}

export async function pluginCode(id) { return idb('kv', 'readonly', s => s.get(CODE(id))); }
