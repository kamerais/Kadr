// Kadr – sekcja „Usuń tło (AI)” w zakładce Obraz inspektora. Domyślnie wyłączona.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { h } from '../ui/util.js';
import { section, toggle, select, segmented, slider, color, confirmDialog, storeGesture } from '../ui/widgets.js';
import { BG_MODELS, DEFAULT_BG, status, preloadModel, mockEnabled } from './engine.js';

const ACK = 'kadr.bg.ack';
const getClip = (p, id) => { for (const t of p.tracks) { const c = t.clips.find(c => c.id === id); if (c) return c; } return null; };
const setBg = (p, id, patch) => { const c = getClip(p, id); if (c) c.bgRemove = { ...DEFAULT_BG(), ...(c.bgRemove || {}), ...patch }; };

export function renderBgRemovePanel(el, clip) {
  const id = clip.id;
  const o = { ...DEFAULT_BG(), ...(clip.bgRemove || {}) };
  const sec = section('Usuń tło (AI) · opcjonalne', { open: !!o.enabled });
  const stat = h('p.bg-status');
  const opts = h('div.bg-opts');
  const upd = patch => store.update(p => setBg(p, id, patch), 'bg-remove');
  const gest = key => storeGesture((p, v) => setBg(p, id, { [key]: v }));

  const en = toggle({
    label: 'Usuń tło bez green screena', value: o.enabled, onChange: async v => {
      if (v && !localStorage.getItem(ACK)) {
        const ok = await confirmDialog('Usuwanie tła – jak to działa',
          'Działa lokalnie na Twojej karcie graficznej (WebGPU) i jest darmowe – bez klucza API, bez tokenów, nic nie wysyłamy. ' +
          `Przy pierwszym użyciu przeglądarka pobierze model z huggingface.co (${BG_MODELS.portrait.mb} MB szybki albo ${BG_MODELS.general.mb} MB dokładny) i zachowa go na później. ` +
          'Uczciwie o jakości: to nie jest green screen. Dobrze wycina osobę na zwykłym tle; włosy i szybki ruch dają miękkie lub migające krawędzie, ' +
          'a przedmioty trzymane w ręku czasem znikają. Eksport z usuwaniem tła trwa dłużej, bo maska liczy się dla każdej klatki.',
          'Włącz', { cancelLabel: 'Nie teraz' });
        if (!ok) { en.setValue(false); return; }
        localStorage.setItem(ACK, '1');
      }
      upd({ enabled: v });
      if (v) preloadModel(o.model).catch(() => {});
    },
  });
  sec.append(en, opts, stat);

  opts.append(...[
    select({ label: 'Model', value: o.model, options: Object.entries(BG_MODELS).map(([k, m]) => ({ value: k, label: `${m.label} · ${m.mb} MB` })), onChange: v => { upd({ model: v }); preloadModel(v).catch(() => {}); } }),
    h('p.insp-hint', BG_MODELS[o.model]?.note || ''),
    h('div.k-field', h('label.k-label', 'Tło'), segmented({
      options: [{ value: 'transparent', label: 'Przezroczyste', title: 'Widać ścieżki pod spodem' }, { value: 'blur', label: 'Rozmyte' }, { value: 'color', label: 'Kolor' }],
      value: o.mode, onChange: v => upd({ mode: v }),
    })),
    o.mode === 'color' ? color({ label: 'Kolor tła', value: o.color, onCommit: v => upd({ color: v }) }) : null,
    slider({ label: 'Próg maski', min: 0.15, max: 0.85, step: 0.01, value: o.threshold, defaultValue: 0.5, format: v => Math.round(v * 100) + '%', ...gest('threshold') }),
    slider({ label: 'Miękkość krawędzi', min: 0, max: 0.35, step: 0.01, value: o.softness, defaultValue: 0.1, format: v => Math.round(v * 100) + '%', ...gest('softness') }),
    slider({ label: 'Krawędź (zwęź / poszerz)', min: -3, max: 3, step: 0.5, value: o.grow, defaultValue: 0, format: v => (v > 0 ? '+' : '') + v + ' px', ...gest('grow') }),
  ].filter(Boolean));
  opts.hidden = !o.enabled;

  const showStatus = s => {
    if (!o.enabled) { stat.textContent = 'Wyłączone – nic się nie pobiera ani nie liczy.'; return; }
    if (mockEnabled()) { stat.textContent = 'Tryb testowy (bez modelu).'; return; }
    const dev = s.device === 'webgpu' ? 'karta graficzna (WebGPU)' : s.device === 'wasm' ? 'procesor (wolniej – brak WebGPU)' : '';
    stat.textContent = s.phase === 'download' ? `Pobieranie modelu… ${Math.round((s.progress || 0) * 100)}%`
      : s.phase === 'loading' || s.phase === 'init' ? 'Wczytywanie modelu…'
      : s.phase === 'fallback' ? 'Brak WebGPU – liczę na procesorze (wolno).'
      : s.phase === 'error' ? (/fetch|network/i.test(s.error || '') ? 'Nie udało się pobrać modelu – sprawdź internet (potrzebny tylko za pierwszym razem).' : `Błąd: ${s.error}`)
      : s.phase === 'ready' ? `Gotowe · ${dev}${s.ms ? ` · ~${Math.round(s.ms)} ms na klatkę` : ''}`
      : 'Maska policzy się przy pierwszym podglądzie.';
    stat.classList.toggle('err', s.phase === 'error');
  };
  showStatus(status);
  const off = bus.on('bg:status', s => { if (!el.isConnected) { off(); return; } showStatus(s); });
  el.append(sec);
}
