// Harness deweloperski: kompiluje KAŻDY shader z rejestru i rysuje arkusz kontaktowy wyników.
import { COLOR_SHADER, EFFECTS, TRANSITIONS, LOOKS, colorUniforms } from '../js/fx/registry.js';
import { createFxRunner, makeScene } from '../js/fx/runner.js';
import { DEFAULT_COLOR } from '../js/core/model.js';

const W = 384, H = 216;
const params = new URLSearchParams(location.search);
const report = { errors: [], count: 0 };
window.__fxReport = report;

function loadVideoFrame(src, t) {
  return new Promise((res) => {
    const v = document.createElement('video'); v.muted = true; v.src = src; v.crossOrigin = 'anonymous';
    v.onloadeddata = () => { v.currentTime = t; };
    v.onseeked = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(v, 0, 0, W, H); res(c); };
    v.onerror = () => res(null);
    setTimeout(() => res(null), 8000);
  });
}

const sheet = document.getElementById('sheet');
function section(title) { const h = document.createElement('h2'); h.textContent = title; sheet.append(h); const g = document.createElement('div'); g.className = 'grid'; sheet.append(g); return g; }
function cell(grid, label, sub, fn) {
  const fig = document.createElement('figure');
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const cap = document.createElement('figcaption'); cap.innerHTML = `<b>${label}</b><span>${sub || ''}</span>`;
  fig.append(c, cap); grid.append(fig);
  report.count++;
  try { const out = fn(); c.getContext('2d').drawImage(out, 0, 0); }
  catch (e) { fig.classList.add('err'); cap.innerHTML = `<b>${label}</b><span>BŁĄD</span>`; report.errors.push(`${label}: ${e.message}`); }
}

async function main() {
  const r = createFxRunner(W, H);
  r.setSource('a', makeScene('a', W, H)); r.setSource('b', makeScene('b', W, H));
  r.setSource('green', makeScene('green', W, H)); r.setSource('alpha', makeScene('alpha', W, H));
  const va = await loadVideoFrame('media/a.mp4', 2), vb = await loadVideoFrame('media/b.mp4', 2);
  if (va) r.setSource('va', va); if (vb) r.setSource('vb', vb);
  const vid = va ? 'va' : 'a';

  const sel = params.get('only');
  if (!sel || sel === 'color') {
    const g = section('Korekcja kolorów (COLOR_SHADER)');
    const C = (o) => ({ ...DEFAULT_COLOR(), ...o });
    const cases = [
      ['Oryginał', {}], ['Domyślne (identyczność)', C({})], ['Ekspozycja +1', C({ exposure: 1 })], ['Ekspozycja −1', C({ exposure: -1 })],
      ['Kontrast +0.6', C({ contrast: 0.6 })], ['Kontrast −0.6', C({ contrast: -0.6 })], ['Nasycenie −1', C({ saturation: -1 })], ['Nasycenie +0.6', C({ saturation: 0.6 })],
      ['Jaskrawość +1', C({ vibrance: 1 })], ['Temperatura +0.8', C({ temperature: 0.8 })], ['Temperatura −0.8', C({ temperature: -0.8 })], ['Odcień +0.8', C({ tint: 0.8 })],
      ['Światła −1', C({ highlights: -1 })], ['Cienie +1', C({ shadows: 1 })], ['Lift niebieski', C({ lift: [-0.2, 0, 0.3] })], ['Gamma +0.5', C({ gamma: [0.5, 0.5, 0.5] })],
      ['Gain pomarańcz', C({ gain: [0.3, 0.1, -0.25] })], ['Winieta +1', C({ vignette: 1 })], ['Winieta −1', C({ vignette: -1 })],
    ];
    for (const src of ['a', vid]) for (const [label, col] of cases.slice(0, src === 'a' ? cases.length : 6))
      cell(g, label, src === 'a' ? 'scena' : 'wideo', () => label === 'Oryginał' ? r.renderChain(src, []) : r.renderChain(src, [{ frag: COLOR_SHADER, uniforms: colorUniforms(col) }]));
    cell(g, 'Na przezroczystym', 'alpha', () => r.renderChain('alpha', [{ frag: COLOR_SHADER, uniforms: colorUniforms(C({ temperature: -1, exposure: 0.5 })) }]));
  }
  if (!sel || sel === 'effects') {
    const g = section('Efekty (EFFECTS) – parametry domyślne');
    const srcFor = { kluczowanie: 'green', cien: 'alpha', kontur: 'alpha' };
    for (const e of Object.values(EFFECTS)) {
      const src = srcFor[e.type] || (['poswiata', 'aberracja'].includes(e.type) ? 'b' : (e.type === 'rozmycie-obszaru' ? 'a' : vid));
      cell(g, e.label, e.type, () => r.renderClip(src, { effects: [{ type: e.type, params: {} }] }, { time: 1.37 }));
    }
    cell(g, 'Rozmycie obszaru – postać', 'x .27 y .62', () => r.renderClip('a', { effects: [{ type: 'rozmycie-obszaru', params: { x: 0.29, y: 0.6, w: 0.12, h: 0.3, feather: 0.02 } }] }));
    cell(g, 'Rozmycie obszaru – pikseliz.', 'prostokąt', () => r.renderClip('a', { effects: [{ type: 'rozmycie-obszaru', params: { shape: 0, x: 0.29, y: 0.6, w: 0.12, h: 0.3, mode: 1, radius: 20 } }] }));
    cell(g, 'Rozmycie 60px', 'radius', () => r.renderClip(vid, { effects: [{ type: 'rozmycie', params: { radius: 60 } }] }));
    cell(g, 'Soczewka −1', 'poduszka', () => r.renderClip(vid, { effects: [{ type: 'soczewka', params: { strength: -1 } }] }));
    cell(g, 'Maska odwrócona, obrót', '', () => r.renderClip(vid, { effects: [{ type: 'maska', params: { invert: 1, angle: 20, shape: 0 } }] }));
    cell(g, 'Kluczowanie + tło', 'green→vb', () => r.renderClip('green', { effects: [{ type: 'kluczowanie', params: {} }, { type: 'cien', params: {} }] }));
  }
  if (!sel || sel === 'transitions') {
    const g = section('Przejścia (TRANSITIONS) – postęp 0.3 / 0.5 / 0.7');
    const from = vid, to = vb ? 'vb' : 'b';
    for (const t of Object.values(TRANSITIONS)) for (const p of [0.3, 0.5, 0.7])
      cell(g, t.label, `${t.type} · ${p}`, () => r.renderTransition(t.type, from, to, p));
  }
  if (!sel || sel === 'looks') {
    const g = section('Looki (LOOKS)');
    for (const src of [vid, 'a']) for (const l of LOOKS)
      cell(g, l.label, l.id, () => r.renderClip(src, { color: { ...DEFAULT_COLOR(), ...l.color }, effects: l.effects }, { time: 0.5 }));
  }
  const st = document.getElementById('status');
  st.textContent = report.errors.length ? `${report.errors.length} błędów / ${report.count} testów` : `OK – ${report.count} renderów bez błędów`;
  st.className = report.errors.length ? 'bad' : 'ok';
  document.getElementById('log').textContent = report.errors.join('\n\n');
  report.done = true;

  if (params.has('panels')) await mountPanels(r);
  report.panelsDone = true;
}

async function mountPanels(r) {
  document.getElementById('panelSection').hidden = false;
  const { store } = await import('../js/core/store.js');
  const { createClip } = await import('../js/core/model.js');
  const panels = await import('../js/fx/panels.js');
  const clip = createClip({ mediaId: 'm1', duration: 6, name: 'Test' });
  clip.effects.push({ id: 'e1', type: 'rozmycie-obszaru', enabled: true, params: {} }, { id: 'e2', type: 'ziarno', enabled: true, params: {} });
  clip.transitionIn = { type: 'przenikanie', duration: 0.8 };
  clip.color.lift = [0.05, 0.02, -0.05]; clip.color.gain = [-0.1, 0.0, 0.12]; clip.color.contrast = 0.2;
  store.project.media.push({ id: 'm1', name: 'a.mp4', kind: 'video', width: 1280, height: 720, duration: 10 });
  store.project.tracks[1].clips.push(clip);
  store.select([clip.id]);
  const pv = document.getElementById('preview-canvas');
  pv.getContext('2d').drawImage(document.querySelector('figure canvas'), 0, 0, pv.width, pv.height);
  const rerender = () => {
    const c = store.selectedClip();
    panels.renderColorPanel(document.getElementById('colorpane'), c);
    panels.renderEffectsPanel(document.getElementById('fxpane'), c);
    panels.renderTransitionPanel(document.getElementById('trpane'), c);
  };
  panels.renderFxLibrary(document.getElementById('libpane'));
  rerender();
  const { bus } = await import('../js/core/bus.js');
  bus.on('project:changed', ({ reason }) => { if (reason !== 'live') rerender(); });
  window.__rerender = rerender;
}
main().catch(e => { document.getElementById('log').textContent = e.stack; report.errors.push(e.message); report.done = true; report.panelsDone = true; });
