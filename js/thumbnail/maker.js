// Generator miniatury YouTube (OPCJONALNY, domyślnie wyłączony – włącznik w Ustawieniach projektu → Dodatki).
// Klatka z głowicy + duży tytuł z obrysem + ramka; wynik 1280×720 JPEG (zalecenie YouTube: 16:9, do 2 MB).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { h } from '../ui/util.js';
import { modal, button, toast, textInput, select, slider, color, toggle } from '../ui/widgets.js';

const KEY_ON = 'kadr.thumbnail.enabled';
export const thumbnailEnabled = () => localStorage.getItem(KEY_ON) === '1';
export function setThumbnailEnabled(on) { on ? localStorage.setItem(KEY_ON, '1') : localStorage.removeItem(KEY_ON); bus.emit('thumbnail:toggle', { enabled: !!on }); }

const W = 1280, H = 720;
const LAYOUTS = [
  { value: 'left', label: 'Tekst z lewej' }, { value: 'right', label: 'Tekst z prawej' },
  { value: 'bottom', label: 'Na dole' }, { value: 'center', label: 'Na środku' },
];
const FONTS = [
  { value: '900 1em Inter, "Segoe UI", system-ui, sans-serif', label: 'Gruby bezszeryfowy' },
  { value: 'italic 900 1em Inter, "Segoe UI", system-ui, sans-serif', label: 'Gruby pochyły' },
  { value: '800 1em Georgia, "Times New Roman", serif', label: 'Szeryfowy' },
  { value: '700 1em "Cascadia Mono", Consolas, monospace', label: 'Maszynowy' },
];

/** Rysuje miniaturę. frame – canvas z klatką (dowolny rozmiar, przycinany do 16:9). */
export function drawThumbnail(g, frame, o) {
  g.save();
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (frame) {
    const s = Math.max(W / frame.width, H / frame.height) * o.zoom;
    const fw = frame.width * s, fh = frame.height * s;
    const ox = (W - fw) / 2 + o.panX * (fw - W) / 2, oy = (H - fh) / 2 + o.panY * (fh - H) / 2;
    g.filter = `saturate(${1 + o.pop * 0.6}) contrast(${1 + o.pop * 0.25}) brightness(${1 + o.pop * 0.05})`;
    g.drawImage(frame, ox, oy, fw, fh);
    g.filter = 'none';
  }
  // przyciemnienie pod tekst (gradient od strony tekstu)
  if (o.shade > 0) {
    const grd = o.layout === 'left' ? g.createLinearGradient(0, 0, W * 0.75, 0) : o.layout === 'right' ? g.createLinearGradient(W, 0, W * 0.25, 0)
      : o.layout === 'bottom' ? g.createLinearGradient(0, H, 0, H * 0.35) : g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.6);
    grd.addColorStop(0, `rgba(0,0,0,${0.75 * o.shade})`); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
  }
  // tekst
  const txt = String(o.text || '').split('\n').map(l => o.upper ? l.toLocaleUpperCase('pl') : l).filter(l => l.trim());
  if (txt.length) {
    const boxW = o.layout === 'center' || o.layout === 'bottom' ? W * 0.88 : W * 0.52;
    let size = o.size * H / 100;
    g.font = o.font.replace('1em', size + 'px');
    const widest = () => Math.max(...txt.map(l => g.measureText(l).width));
    while (widest() > boxW && size > 20) { size *= 0.95; g.font = o.font.replace('1em', size + 'px'); }
    const lh = size * 1.02, total = lh * txt.length;
    const pad = W * 0.05;
    const x = o.layout === 'left' ? pad : o.layout === 'right' ? W - pad : W / 2;
    const y0 = o.layout === 'bottom' ? H - pad - total : (H - total) / 2;
    g.textAlign = o.layout === 'left' ? 'left' : o.layout === 'right' ? 'right' : 'center';
    g.textBaseline = 'top'; g.lineJoin = 'round';
    txt.forEach((l, i) => {
      const y = y0 + i * lh;
      const col = i === o.accentLine - 1 ? o.accent : o.color;
      if (o.box) { // podświetlenie pod linią
        const w = g.measureText(l).width, bx = g.textAlign === 'left' ? x : g.textAlign === 'right' ? x - w : x - w / 2;
        g.fillStyle = o.accent; g.save(); g.translate(bx + w / 2, y + lh / 2); g.rotate(-0.02); g.fillRect(-w / 2 - size * 0.18, -lh / 2 + size * 0.02, w + size * 0.36, lh * 0.96); g.restore();
      }
      g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = size * 0.25; g.shadowOffsetY = size * 0.06;
      if (o.stroke > 0) { g.strokeStyle = o.strokeColor; g.lineWidth = size * o.stroke * 0.22; g.strokeText(l, x, y); }
      g.shadowColor = 'transparent';
      g.fillStyle = o.box && i === o.accentLine - 1 ? o.color : col; g.fillText(l, x, y);
    });
  }
  // ramka
  if (o.frameW > 0) {
    const fw = o.frameW * H / 100;
    g.lineWidth = fw; g.strokeStyle = o.frameColor;
    g.strokeRect(fw / 2, fw / 2, W - fw, H - fw);
  }
  g.restore();
}

/** Klatka z głowicy w pełnej jakości (dokładna klatka z oryginału). */
async function grabFrame() {
  const { renderAt } = await import('../engine/render.js');
  const src = await renderAt(store.playhead, { exact: true });
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

export async function openThumbnailMaker() {
  const o = Object.assign({ text: store.project.name || 'Tytuł filmu', upper: true, layout: 'left', font: FONTS[0].value, size: 17, color: '#ffffff', accent: '#ffc531', accentLine: 2, box: false,
    stroke: 0.6, strokeColor: '#000000', shade: 0.6, pop: 0.4, zoom: 1, panX: 0, panY: 0, frameW: 0, frameColor: '#ffc531' },
    (() => { try { return JSON.parse(localStorage.getItem('kadr.thumbnail.last')) || {}; } catch { return {}; } })());
  let frame = null;
  try { frame = await grabFrame(); } catch (e) { console.warn('[thumbnail]', e); }
  const cv = h('canvas.th-canvas', { width: W, height: H });
  const g = cv.getContext('2d');
  const redraw = () => { drawThumbnail(g, frame, o); localStorage.setItem('kadr.thumbnail.last', JSON.stringify({ ...o, text: undefined })); };
  const set = k => v => { o[k] = v; redraw(); };
  const textF = textInput({ label: 'Tekst (Enter = nowa linia)', value: o.text, multiline: true, onInput: set('text') });
  const side = h('div.th-side',
    textF,
    select({ label: 'Układ', value: o.layout, options: LAYOUTS, onChange: set('layout') }),
    select({ label: 'Krój', value: o.font, options: FONTS, onChange: set('font') }),
    slider({ label: 'Wielkość tekstu', min: 8, max: 30, step: 0.5, value: o.size, onInput: set('size') }),
    h('div.th-row', color({ label: 'Kolor', value: o.color, onInput: set('color') }), color({ label: 'Akcent', value: o.accent, onInput: set('accent') })),
    select({ label: 'Linia w kolorze akcentu', value: o.accentLine, options: [{ value: 0, label: 'Żadna' }, { value: 1, label: '1.' }, { value: 2, label: '2.' }, { value: 3, label: '3.' }], onChange: v => set('accentLine')(+v) }),
    toggle({ label: 'Podświetlenie pod linią akcentu', value: o.box, onChange: set('box') }),
    toggle({ label: 'WIELKIE LITERY', value: o.upper, onChange: set('upper') }),
    slider({ label: 'Obrys', min: 0, max: 1, value: o.stroke, onInput: set('stroke') }),
    slider({ label: 'Przyciemnienie pod tekstem', min: 0, max: 1, value: o.shade, onInput: set('shade') }),
    slider({ label: 'Podbicie kolorów', min: 0, max: 1, value: o.pop, onInput: set('pop') }),
    slider({ label: 'Powiększenie kadru', min: 1, max: 2.5, value: o.zoom, onInput: set('zoom') }),
    h('div.th-row', slider({ label: 'Przesuń X', min: -1, max: 1, value: o.panX, onInput: set('panX') }), slider({ label: 'Przesuń Y', min: -1, max: 1, value: o.panY, onInput: set('panY') })),
    h('div.th-row', slider({ label: 'Ramka', min: 0, max: 4, step: 0.1, value: o.frameW, onInput: set('frameW') }), color({ label: 'Kolor ramki', value: o.frameColor, onInput: set('frameColor') })));
  const body = h('div.th-wrap', h('div.th-preview', cv, h('div.th-tools',
    button('Weź klatkę z głowicy', async () => { try { frame = await grabFrame(); redraw(); } catch (e) { toast('Nie udało się pobrać klatki: ' + e.message, { kind: 'error' }); } }, { small: true, icon: 'image' }),
    h('span.rc-hint', 'Przewiń oś czasu do dobrego ujęcia i kliknij „Weź klatkę”. YouTube: 1280×720, do 2 MB.'))), side);
  redraw();
  modal({ title: 'Miniatura YouTube', body, width: 1100, actions: [
    { label: 'Zamknij', variant: 'ghost' },
    { label: 'Zapisz PNG', icon: 'save', onClick: () => { save('image/png'); return false; } },
    { label: 'Zapisz JPG', variant: 'primary', icon: 'export', onClick: () => { save('image/jpeg'); return false; } },
  ] });
  function save(type) {
    cv.toBlob(b => {
      if (!b) return toast('Nie udało się zapisać', { kind: 'error' });
      if (b.size > 2 * 1024 * 1024 && type === 'image/png') toast('PNG ma ponad 2 MB – YouTube go nie przyjmie, wybierz JPG', { kind: 'warn', ms: 4000 });
      const a = h('a', { href: URL.createObjectURL(b), download: `${(store.project.name || 'miniatura').replace(/[\\/:*?"<>|]+/g, '_')} - miniatura.${type === 'image/png' ? 'png' : 'jpg'}` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Zapisano miniaturę', { kind: 'ok' });
    }, type, 0.9);
  }
}
