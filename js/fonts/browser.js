// Kadr – przeglądarka Google Fonts: szukanie, kategorie, podgląd na żywo własnym tekstem, pobieranie jednym kliknięciem.
import { h } from '../ui/util.js';
import { modal, button, toast } from '../ui/widgets.js';
import { bus } from '../core/bus.js';
import { catalog, CATEGORY, installFont, removeFont, isInstalled, installedFonts, previewFamily, initFonts } from './fonts.js';

const PAGE = 40;

/**
 * Otwiera okno czcionek.
 * @param {{onPick?:(family:string)=>void}} opts – onPick: po pobraniu/wybraniu czcionki (np. ustawienie jej w klipie)
 */
export async function openFontBrowser({ onPick } = {}) {
  await initFonts();
  let all = [];
  const state = { q: '', cat: '', pl: true, mine: false, sample: 'Zażółć gęślą jaźń 2025' };
  const list = h('div.kf-list');
  const status = h('div.kf-status', 'Wczytywanie katalogu…');
  const search = h('input.k-input.kf-search', { type: 'search', placeholder: 'Szukaj czcionki (np. Montserrat, Bebas)…' });
  const sample = h('input.k-input.kf-sample', { type: 'text', value: state.sample, title: 'Tekst podglądu' });
  for (const el of [search, sample]) el.addEventListener('keydown', e => e.stopPropagation());
  const chips = h('div.kf-chips');
  const plT = h('label.kf-check', h('input', { type: 'checkbox', checked: true, on: { change: e => { state.pl = e.target.checked; refresh(); } } }), 'Tylko z polskimi znakami');
  const mineT = h('label.kf-check', h('input', { type: 'checkbox', on: { change: e => { state.mine = e.target.checked; refresh(); } } }), 'Tylko pobrane');
  const cats = [['', 'Wszystkie'], ...Object.entries(CATEGORY)];
  const drawChips = () => chips.replaceChildren(...cats.map(([k, l]) => h('button.kf-chip', { type: 'button', class: state.cat === k ? 'on' : null, on: { click: () => { state.cat = k; drawChips(); refresh(); } } }, l)));
  drawChips();

  let shown = 0, filtered = [];
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target; io.unobserve(el);
      if (el.classList.contains('kf-more')) { el.remove(); more(); continue; }
      loadPreview(el);
    }
  }, { root: list, rootMargin: '200px' });

  const loadPreview = el => {
    const fam = el.dataset.family, pv = el.querySelector('.kf-preview');
    const text = state.sample || fam;
    pv.textContent = text;
    previewFamily(fam, text).then(alias => { pv.style.fontFamily = `"${alias}", var(--font)`; pv.classList.add('ready'); })
      .catch(() => { pv.classList.add('ready'); pv.title = 'Podgląd niedostępny (brak internetu?)'; });
  };

  const row = f => {
    const inst = isInstalled(f.family);
    const btn = inst
      ? h('div.kf-actions', onPick && button('Użyj', () => { onPick(f.family); m.close(); }, { variant: 'primary', small: true }),
        button('', async () => { await removeFont(f.family); toast(`Usunięto czcionkę ${f.family}`); rerow(el, f); }, { variant: 'ghost', icon: 'trash', small: true, title: 'Usuń z Kadru' }))
      : h('div.kf-actions', button('Pobierz', async e => {
        const b = e.currentTarget; b.disabled = true; b.querySelector('span').textContent = 'Pobieranie…';
        try {
          await installFont(f, { onProgress: k => { b.querySelector('span').textContent = `Pobieranie… ${Math.round(k * 100)}%`; } });
          toast(`Pobrano czcionkę ${f.family}`, { kind: 'ok' });
          if (onPick) { onPick(f.family); m.close(); return; }
          rerow(el, f);
        } catch (err) {
          console.error(err); b.disabled = false; b.querySelector('span').textContent = 'Pobierz';
          toast('Nie udało się pobrać czcionki – sprawdź połączenie z internetem', { kind: 'error' });
        }
      }, { variant: 'default', icon: 'import', small: true }));
    const el = h('div.kf-row', { dataset: { family: f.family } },
      h('div.kf-meta', h('div.kf-name', f.family, inst && h('span.kf-badge', 'pobrana')),
        h('div.kf-sub', `${CATEGORY[f.cat] || ''} · ${f.weights.length} ${f.weights.length === 1 ? 'grubość' : f.weights.length < 5 ? 'grubości' : 'grubości'}${f.ext ? '' : ' · bez polskich znaków'}`)),
      h('div.kf-preview', state.sample || f.family), btn);
    return el;
  };
  const rerow = (el, f) => { const n = row(f); el.replaceWith(n); loadPreview(n); };

  const more = () => {
    const part = filtered.slice(shown, shown + PAGE);
    for (const f of part) { const el = row(f); list.append(el); io.observe(el); }
    shown += part.length;
    if (shown < filtered.length) { const s = h('div.kf-more', 'Więcej…'); list.append(s); io.observe(s); }
  };
  const refresh = () => {
    const q = state.q.trim().toLowerCase();
    filtered = all.filter(f => (!q || f.family.toLowerCase().includes(q)) && (!state.cat || f.cat === state.cat) && (!state.pl || f.ext) && (!state.mine || isInstalled(f.family)));
    if (!q && !state.cat && !state.mine) filtered.sort((a, b) => (b.popular - a.popular));
    list.replaceChildren(); list.scrollTop = 0; shown = 0;
    status.textContent = `${filtered.length} ${filtered.length === 1 ? 'czcionka' : 'czcionek'} · pobrane: ${installedFonts().length}`;
    if (!filtered.length) list.append(h('div.kf-empty', 'Nic nie znaleziono.'));
    more();
  };
  let qT = 0;
  search.addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(() => { state.q = search.value; refresh(); }, 120); });
  sample.addEventListener('change', () => { state.sample = sample.value.slice(0, 60); refresh(); });

  const body = h('div.kf',
    h('div.kf-top', search, sample),
    h('div.kf-filters', chips, h('div.kf-spacer'), plT, mineT),
    list,
    h('div.kf-foot', status, h('div.kf-note', 'Czcionki z Google Fonts (licencje OFL / Apache – wolno ich używać w filmach, także komercyjnie). Pobrana czcionka zostaje w Kadrze i działa bez internetu.')));
  const m = modal({ title: 'Czcionki Google Fonts', body, width: 860, actions: [{ label: 'Zamknij', variant: 'ghost' }] });
  m.el.classList.add('kf-modal');
  const off = bus.on?.('fonts:changed', () => { status.textContent = `${filtered.length} czcionek · pobrane: ${installedFonts().length}`; });
  new MutationObserver((_, o) => { if (!m.el.isConnected) { io.disconnect(); off?.(); o.disconnect(); } }).observe(document.getElementById('modal-root') || document.body, { childList: true, subtree: true });
  try { all = await catalog(); refresh(); }
  catch (e) { status.textContent = 'Nie udało się wczytać katalogu czcionek.'; console.error(e); }
  setTimeout(() => search.focus(), 50);
  return m;
}
