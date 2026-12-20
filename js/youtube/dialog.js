// Kadr – wysyłka gotowego filmu na YouTube.
// 1) Przez YouTube Studio (zawsze, bez konfiguracji): Kadr przygotowuje tytuł, opis z rozdziałami ze znaczników,
//    tagi i miniaturę, a Studio otwiera się w przeglądarce – plik przeciągasz tam sam.
// 2) Bezpośrednio z Kadru (aplikacja desktopowa, opcjonalnie): własne konto Google + własny klient OAuth
//    (electron/youtube.cjs). Uczciwie opisujemy ograniczenia Google dla niezweryfikowanych projektów API.
import { store } from '../core/store.js';
import { h } from '../ui/util.js';
import { modal, button, toast } from '../ui/widgets.js';

const YT = () => window.kadrDesktop?.youtube || null;
const CATEGORIES = [[22, 'Ludzie i blogi'], [19, 'Podróże i wydarzenia'], [24, 'Rozrywka'], [27, 'Edukacja'], [28, 'Nauka i technika'], [26, 'Poradniki i styl'], [20, 'Gry'], [10, 'Muzyka'], [17, 'Sport'], [2, 'Motoryzacja'], [1, 'Film i animacja'], [23, 'Komedia'], [25, 'Wiadomości i polityka'], [15, 'Zwierzęta'], [29, 'Organizacje non-profit']];
const PRIVACY = [['private', 'Prywatny'], ['unlisted', 'Niepubliczny (z linkiem)'], ['public', 'Publiczny']];
const CHUNK = 8 * 1024 * 1024; // wielokrotność 256 KiB – wymóg wysyłki wznawialnej
const lsKey = () => 'kadr.yt.meta.' + store.project.id;

/** Rozdziały YouTube ze znaczników projektu: pierwszy 00:00, co najmniej 3, każdy ≥ 10 s. */
export function chaptersFromMarkers(project = store.project) {
  const ms = (project.markers || []).filter(m => m.t >= 0).sort((a, b) => a.t - b.t);
  const fmt = t => { t = Math.floor(t); const hh = Math.floor(t / 3600), mm = Math.floor(t / 60) % 60, ss = t % 60; const p2 = n => String(n).padStart(2, '0'); return (hh ? hh + ':' + p2(mm) : p2(mm)) + ':' + p2(ss); };
  const list = [];
  if (!ms.length || ms[0].t >= 1) list.push({ t: 0, label: 'Wstęp' });
  for (const m of ms) { if (list.length && m.t - list[list.length - 1].t < 10) continue; list.push({ t: list.length ? m.t : 0, label: m.label || 'Rozdział' }); }
  if (list.length < 3) return { text: '', ok: false, count: list.length };
  return { text: list.map(c => `${fmt(c.t)} ${c.label}`).join('\n'), ok: true, count: list.length };
}

async function frameThumbnail() {
  const { renderAt } = await import('../engine/render.js');
  const src = await renderAt(store.playhead, { exact: true });
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 1280, 720);
  const k = Math.max(1280 / src.width, 720 / src.height);
  g.drawImage(src, (1280 - src.width * k) / 2, (720 - src.height * k) / 2, src.width * k, src.height * k);
  return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
}
async function fileThumbnail(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 1280, 720);
  const k = Math.max(1280 / bmp.width, 720 / bmp.height);
  g.drawImage(bmp, (1280 - bmp.width * k) / 2, (720 - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
  bmp.close();
  return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
}
const download = (blob, name) => { const u = URL.createObjectURL(blob); const a = Object.assign(document.createElement('a'), { href: u, download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(u), 4000); };
const openExt = url => { if (YT()) YT().open(url); else window.open(url, '_blank', 'noopener'); };

/**
 * @param {{blob?:Blob, fileName?:string}} o – świeżo wyeksportowany film (opcjonalnie; inaczej wybór pliku przy wysyłce bezpośredniej)
 */
export function openYouTubeDialog({ blob = null, fileName = '' } = {}) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(lsKey()) || '{}'); } catch { return {}; } })();
  const st = {
    title: saved.title || store.project.name || '', description: saved.description || '', tags: saved.tags || '',
    category: saved.category || 22, privacy: saved.privacy || 'private', kids: saved.kids ?? false, thumb: null, file: blob,
  };
  const persist = () => localStorage.setItem(lsKey(), JSON.stringify({ title: st.title, description: st.description, tags: st.tags, category: st.category, privacy: st.privacy, kids: st.kids }));
  const stop = e => e.stopPropagation();

  // ── metadane
  const titleIn = h('input.k-input', { type: 'text', maxLength: 100, value: st.title, on: { keydown: stop, input: e => { st.title = e.target.value; cnt.textContent = `${st.title.length}/100`; persist(); } } });
  const cnt = h('span.ky-count', `${st.title.length}/100`);
  const descIn = h('textarea.k-input.k-textarea.ky-desc', { rows: 6, maxLength: 5000, on: { keydown: stop, input: e => { st.description = e.target.value; persist(); } } });
  descIn.value = st.description;
  const ch = chaptersFromMarkers();
  const chBtn = button('Dodaj rozdziały ze znaczników', () => {
    const c = chaptersFromMarkers();
    if (!c.ok) { toast('Potrzebne są co najmniej 3 znaczniki (klawisz M) odległe o ≥ 10 s', { kind: 'warn', ms: 4000 }); return; }
    st.description = (st.description.replace(/\n*(?:^|\n)(?:\d{1,2}:)?\d{2}:\d{2} .*(?:\n(?:\d{1,2}:)?\d{2}:\d{2} .*)*\s*$/, '').trim() + '\n\n' + c.text).trim();
    descIn.value = st.description; persist();
  }, { small: true, icon: 'marker', title: ch.ok ? `${ch.count} rozdziałów z nazw znaczników` : 'Dodaj znaczniki na osi czasu, nazwij je – staną się rozdziałami' });
  const tagsIn = h('input.k-input', { type: 'text', value: st.tags, placeholder: 'np. vlog, podróże, lizbona', on: { keydown: stop, input: e => { st.tags = e.target.value; persist(); } } });
  const sel = (opts, val, on) => { const s = h('select.k-select', opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val) }, l))); s.addEventListener('change', () => on(s.value)); return h('div.k-select-wrap', s); };
  const catSel = sel(CATEGORIES, st.category, v => { st.category = +v; persist(); });
  const privSel = sel(PRIVACY, st.privacy, v => { st.privacy = v; persist(); });
  const kidsSel = sel([['no', 'Nie, film nie jest przeznaczony dla dzieci'], ['yes', 'Tak, jest przeznaczony dla dzieci']], st.kids ? 'yes' : 'no', v => { st.kids = v === 'yes'; persist(); });

  // ── miniatura
  const thumbImg = h('img.ky-thumb', { alt: '' });
  const thumbBox = h('div.ky-thumbbox', thumbImg, h('span.ky-thumb-empty', 'Brak miniatury'));
  const setThumb = b => { st.thumb = b; if (thumbImg.src) URL.revokeObjectURL(thumbImg.src); thumbImg.src = b ? URL.createObjectURL(b) : ''; thumbBox.classList.toggle('has', !!b); };
  const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, on: { change: async e => { const f = e.target.files[0]; if (f) setThumb(await fileThumbnail(f)); } } });
  const thumbBtns = h('div.k-row',
    button('Z klatki w głowicy', async () => { try { setThumb(await frameThumbnail()); } catch (e) { console.error(e); toast('Nie udało się pobrać klatki', { kind: 'error' }); } }, { small: true, icon: 'image' }),
    button('Z pliku…', () => fileIn.click(), { small: true, icon: 'open' }),
    button('Zapisz JPG', () => st.thumb ? download(st.thumb, (st.title || 'miniatura').replace(/[\\/:*?"<>|]+/g, '_') + '.jpg') : toast('Najpierw wybierz miniaturę', { kind: 'warn' }), { small: true, icon: 'save' }), fileIn);

  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`Skopiowano ${what}`, { kind: 'ok' }); } catch { toast('Nie udało się skopiować', { kind: 'error' }); } };

  // ── ścieżka 1: YouTube Studio
  const studio = h('section.ky-card',
    h('h3', 'Wyślij przez YouTube Studio ', h('span.ky-tag', 'zalecane')),
    h('p.ky-p', 'Działa od razu, bez konfiguracji. Otwórz Studio, przeciągnij plik MP4 i wklej przygotowane teksty.'),
    h('div.k-row',
      button('Otwórz YouTube Studio', () => openExt('https://studio.youtube.com/'), { variant: 'primary', small: true, icon: 'export' }),
      button('Kopiuj tytuł', () => copy(st.title, 'tytuł'), { small: true }),
      button('Kopiuj opis', () => copy(st.description, 'opis'), { small: true }),
      button('Kopiuj tagi', () => copy(st.tags.split(',').map(s => s.trim()).filter(Boolean).join(', '), 'tagi'), { small: true }),
      blob ? button('Zapisz film ponownie', () => download(blob, fileName || 'film.mp4'), { small: true, icon: 'save' }) : null));

  // ── ścieżka 2: bezpośrednio (desktop)
  const direct = h('section.ky-card.ky-direct');
  const renderDirect = async (ov = {}) => {
    const api = YT();
    direct.replaceChildren(h('h3', 'Wyślij bezpośrednio z Kadru ', h('span.ky-tag.ky-tag-adv', 'zaawansowane')));
    if (!api) { direct.append(h('p.ky-p', 'Dostępne w aplikacji desktopowej Kadr (Windows). W przeglądarce użyj YouTube Studio powyżej.')); return; }
    const s = { ...(await api.status()), ...ov };
    const warn = h('div.ky-warn',
      h('b', 'Ważne – zasady Google: '),
      'filmy wysłane przez YouTube API z projektu Google Cloud, który nie przeszedł audytu YouTube, są ', h('b', 'na stałe ustawione jako prywatne'),
      ' (nie da się ich potem upublicznić). Audyt jest bezpłatny (formularz „YouTube API Services – Audit and Quota Extension”), ale trwa. Do czasu audytu publikuj przez YouTube Studio. ',
      h('a', { href: '#', on: { click: e => { e.preventDefault(); openExt('https://support.google.com/youtube/contact/yt_api_form'); } } }, 'Formularz audytu'));
    if (!s.configured || s._edit) {
      const idIn = h('input.k-input', { type: 'text', placeholder: '1234-abc.apps.googleusercontent.com', value: s.clientId || '', on: { keydown: stop } });
      const secIn = h('input.k-input', { type: 'password', placeholder: 'GOCSPX-…', on: { keydown: stop } });
      direct.append(
        h('p.ky-p', 'Jednorazowa konfiguracja (ok. 10 min, za darmo, bez karty). Kadr nie ma własnego serwera – logujesz się swoim kontem Google przez swój projekt:'),
        h('ol.ky-steps',
          h('li', 'Otwórz ', h('a', { href: '#', on: { click: e => { e.preventDefault(); openExt('https://console.cloud.google.com/projectcreate'); } } }, 'Google Cloud Console'), ' i utwórz projekt (np. „Kadr – wysyłki”).'),
          h('li', 'W „Interfejsy API i usługi → Biblioteka” włącz ', h('b', 'YouTube Data API v3'), '.'),
          h('li', 'W „Google Auth Platform” skonfiguruj ekran zgody: typ ', h('b', 'Zewnętrzny'), ', nazwa aplikacji, Twój e-mail; w sekcji „Odbiorcy” dodaj swój adres jako ', h('b', 'użytkownika testowego'), '.'),
          h('li', 'W „Klienci” utwórz klienta OAuth typu ', h('b', 'Aplikacja komputerowa'), ' i wklej poniżej identyfikator i tajny klucz klienta.')),
        h('label.k-label', 'Identyfikator klienta'), idIn,
        h('label.k-label', 'Tajny klucz klienta'), secIn,
        h('p.ky-small', 'Dane zapisują się tylko na tym komputerze (zaszyfrowane przez system). W trybie testowym Google wylogowuje po 7 dniach – wtedy wystarczy zalogować się ponownie.'),
        h('div.k-row', button('Zapisz', async () => {
          try { await api.configure({ clientId: idIn.value, clientSecret: secIn.value }); toast('Zapisano dane klienta', { kind: 'ok' }); renderDirect(); }
          catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), { kind: 'error', ms: 5000 }); }
        }, { variant: 'primary', small: true }), s.configured ? button('Anuluj', () => renderDirect(), { small: true, variant: 'ghost' }) : null),
        warn);
      return;
    }
    if (!s.signedIn) {
      direct.append(h('p.ky-p', 'Zaloguj się kontem Google z kanałem YouTube – otworzy się przeglądarka.'),
        h('div.k-row', button('Zaloguj przez Google', async e => {
          const b = e.currentTarget; b.disabled = true;
          try { await api.signIn(); toast('Zalogowano do YouTube', { kind: 'ok' }); } catch (err) { toast(cleanErr(err), { kind: 'error', ms: 5000 }); }
          renderDirect();
        }, { variant: 'primary', small: true }), button('Zmień klienta OAuth', () => renderDirect({ _edit: true }), { small: true, variant: 'ghost' })), warn);
      return;
    }
    const prog = h('div.ky-prog', { hidden: true }, h('div.ky-bar', h('i')), h('span.ky-prog-t'));
    const pick = h('input', { type: 'file', accept: 'video/mp4,video/*', hidden: true, on: { change: e => { st.file = e.target.files[0] || st.file; fileLbl.textContent = st.file ? `${st.file.name || fileName} · ${(st.file.size / 1048576).toFixed(1)} MB` : 'Nie wybrano pliku'; } } });
    const fileLbl = h('span.ky-small', st.file ? `${fileName || st.file.name || 'film.mp4'} · ${(st.file.size / 1048576).toFixed(1)} MB` : 'Nie wybrano pliku');
    const upBtn = button('Wyślij na YouTube', () => upload(upBtn, prog), { variant: 'primary', small: true, icon: 'export' });
    direct.append(
      h('p.ky-p', 'Kanał: ', h('b', s.channel?.title || 'zalogowano'), ' · ',
        h('a', { href: '#', on: { click: async e => { e.preventDefault(); await api.signOut(); renderDirect(); } } }, 'Wyloguj')),
      h('div.k-row', upBtn, button('Inny plik…', () => pick.click(), { small: true }), fileLbl, pick), prog, warn);
  };
  const cleanErr = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  async function upload(btn, prog) {
    const api = YT();
    if (!st.file) { toast('Wybierz plik MP4 („Inny plik…”)', { kind: 'warn' }); return; }
    if (!st.title.trim()) { toast('Wpisz tytuł', { kind: 'warn' }); return; }
    btn.disabled = true; prog.hidden = false;
    const bar = prog.querySelector('i'), txt = prog.querySelector('.ky-prog-t');
    const meta = {
      snippet: { title: st.title.trim().slice(0, 100), description: st.description.slice(0, 5000), tags: st.tags.split(',').map(s => s.trim()).filter(Boolean).slice(0, 30), categoryId: String(st.category), defaultLanguage: 'pl' },
      status: { privacyStatus: st.privacy, selfDeclaredMadeForKids: !!st.kids },
    };
    try {
      const file = st.file, total = file.size;
      txt.textContent = 'Rozpoczynanie…';
      const id = await api.uploadStart({ meta, size: total, mime: file.type || 'video/mp4' });
      let off = 0, res = null; const t0 = performance.now();
      while (!res) {
        const data = await file.slice(off, Math.min(total, off + CHUNK)).arrayBuffer();
        const r = await api.uploadChunk({ id, offset: off, data });
        if (r.done) { res = r.video; break; }
        off = r.next;
        const k = off / total, el = (performance.now() - t0) / 1000;
        bar.style.width = (k * 100).toFixed(1) + '%';
        txt.textContent = `${Math.floor(k * 100)}% · ${(off / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB${k > 0.02 ? ` · zostało ok. ${Math.ceil(el / k * (1 - k) / 60)} min` : ''}`;
      }
      bar.style.width = '100%';
      let thumbNote = '';
      if (st.thumb && res?.id) {
        txt.textContent = 'Wysyłanie miniatury…';
        try { await api.thumbnail({ videoId: res.id, data: await st.thumb.arrayBuffer(), mime: 'image/jpeg' }); }
        catch (e) { thumbNote = ' ' + cleanErr(e); }
      }
      const url = `https://studio.youtube.com/video/${res.id}/edit`;
      txt.replaceChildren(`Wysłano! YouTube przetwarza film.${thumbNote} `, h('a', { href: '#', on: { click: e => { e.preventDefault(); openExt(url); } } }, 'Otwórz w YouTube Studio'));
      toast('Film wysłany na YouTube', { kind: 'ok' });
    } catch (e) {
      console.error(e); txt.textContent = 'Błąd: ' + cleanErr(e); toast('Wysyłka nie powiodła się', { kind: 'error' });
    } finally { btn.disabled = false; }
  }

  const field = (label, el, extra) => h('div.ky-field', h('label.k-label', label, extra), el);
  const body = h('div.ky',
    h('div.ky-cols',
      h('div.ky-meta',
        field('Tytuł', titleIn, cnt),
        field('Opis', descIn),
        h('div.k-row', chBtn),
        field('Tagi (po przecinku)', tagsIn),
        h('div.ky-grid2', field('Kategoria', catSel), field('Widoczność', privSel)),
        field('Dla dzieci? (wymóg YouTube)', kidsSel)),
      h('div.ky-side', h('label.k-label', 'Miniatura (1280×720)'), thumbBox, thumbBtns)),
    studio, direct);
  const m = modal({ title: 'Wyślij na YouTube', body, width: 820, actions: [{ label: 'Zamknij', variant: 'ghost' }] });
  m.el.classList.add('ky-modal');
  renderDirect();
  return m;
}
