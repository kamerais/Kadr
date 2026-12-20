// Kadr – okno „Rytm muzyki”: propozycje znaczników na uderzeniach, które użytkownik przegląda, odsłuchuje
// z metronomem i dopiero wtedy zatwierdza. Znaczniki (kind:'beat') służą do przyciągania przy ręcznym cięciu –
// nic nie jest cięte automatycznie.
import { store } from '../core/store.js';
import { uid } from '../core/ids.js';
import { decodeMedia } from './mixer.js';
import { detectBeats, pickBeats, rescaleBeats } from './beats.js';
import { h, timecode } from '../ui/util.js';
import { modal, toast, segmented, slider, toggle, button } from '../ui/widgets.js';
import { transport } from '../ui/transportctl.js';

/** Czy klip ma dźwięk, w którym da się szukać rytmu. */
export function canDetectBeats(p, clip) {
  if (clip?.type !== 'media' || !clip.mediaId) return false;
  const m = p.media.find(x => x.id === clip.mediaId);
  return !!m && m.kind !== 'image' && m.hasAudio !== false;
}

export const beatMarkers = p => (p.markers || []).filter(m => m.kind === 'beat');

/** Usuwa znaczniki rytmu (wszystkie albo z zakresu osi [from, to]). */
export function removeBeatMarkers(from = -Infinity, to = Infinity) {
  const n = beatMarkers(store.project).filter(m => m.t >= from && m.t <= to).length;
  if (!n) return 0;
  store.update(p => { p.markers = (p.markers || []).filter(m => !(m.kind === 'beat' && m.t >= from && m.t <= to)); }, 'beat-markers');
  return n;
}

export async function openBeatDialog(clipId) {
  const f = store.findClip(clipId);
  if (!f || !canDetectBeats(store.project, f.clip)) { toast('Ten klip nie ma dźwięku', { kind: 'warn' }); return; }
  const clip = JSON.parse(JSON.stringify(f.clip));
  const speed = clip.speed || 1;
  const srcFrom = clip.in || 0, srcTo = srcFrom + clip.duration * speed;
  const toTl = ts => clip.start + (ts - srcFrom) / speed;

  const status = h('div.bt-status', 'Analiza rytmu…');
  const cv = h('canvas.bt-canvas', { width: 900, height: 120 });
  const stats = h('div.bt-stats');
  const body = h('div.bt', status, stats, cv);
  let dlg = null, player = null;
  const close = () => { stopPreview(); };
  dlg = modal({
    title: 'Rytm muzyki – propozycje znaczników', width: 720, body, onClose: close,
    actions: [
      { label: 'Anuluj', variant: 'ghost' },
      { label: 'Dodaj znaczniki', variant: 'primary', onClick: () => { if (!commit()) return false; } },
    ],
  });
  const addBtn = [...dlg.el.querySelectorAll('button')].find(b => b.textContent.includes('Dodaj znaczniki'));
  if (addBtn) addBtn.disabled = true;

  const buf = await decodeMedia(clip.mediaId);
  if (!buf) { status.textContent = 'Nie udało się odczytać dźwięku tego pliku.'; return; }
  await new Promise(r => setTimeout(r, 30)); // pokaż „Analiza…” przed liczeniem
  let base;
  try { base = detectBeats(buf, buf.sampleRate, { from: srcFrom, to: srcTo }); }
  catch (e) { console.error(e); status.textContent = 'Analiza nie powiodła się: ' + e.message; return; }
  if (!base.beats.length) { status.textContent = 'Nie znaleziono wyraźnego rytmu (fragment za krótki albo bez perkusji).'; return; }

  const st = { res: base, every: 1, minStrength: 0, offsetMs: 0, barShift: 0, replace: true };
  const picked = () => pickBeats(st.res.beats.map(b => ({ ...b, bar: (b.bar + st.barShift) % 4 })), { every: st.every, minStrength: st.minStrength, offset: st.offsetMs / 1000 })
    .map(b => ({ ...b, tl: toTl(b.t) })).filter(b => b.tl >= clip.start - 1e-6 && b.tl <= clip.start + clip.duration + 1e-6);

  // ── kontrolki
  const conf = c => c > 0.6 ? 'wysoka' : c > 0.3 ? 'średnia' : 'niska – sprawdź odsłuchem';
  const bpmTxt = h('b');
  const dens = segmented({
    options: [{ value: 1, label: 'Każde uderzenie' }, { value: 2, label: 'Co drugie' }, { value: 4, label: 'Początek taktu' }],
    value: 1, onChange: v => { st.every = +v; redraw(); },
  });
  const strength = slider({ label: 'Tylko mocniejsze akcenty', min: 0, max: 0.9, step: 0.05, value: 0, format: v => v ? Math.round(v * 100) + '%' : 'wszystkie', onInput: v => { st.minStrength = v; redraw(); } });
  const offset = slider({ label: 'Przesunięcie', min: -120, max: 120, step: 1, value: 0, format: v => (v > 0 ? '+' : '') + v + ' ms', onInput: v => { st.offsetMs = v; redraw(); } });
  const replace = toggle({ label: 'Zastąp wcześniejsze znaczniki rytmu w tym zakresie', value: true, onChange: v => { st.replace = v; } });
  const tempoBtns = h('div.bt-tempo',
    button('×½ tempa', () => { st.res = rescaleBeats(st.res, 0.5); redraw(); }, { small: true, title: 'Algorytm złapał podwójne tempo' }),
    button('×2 tempa', () => { st.res = rescaleBeats(st.res, 2); redraw(); }, { small: true, title: 'Algorytm złapał połowę tempa' }),
    button('Przesuń początek taktu', () => { st.barShift = (st.barShift + 1) % 4; redraw(); }, { small: true, title: 'Pierwsza miara taktu jest zgadywana z basu – przesuń, jeśli trafia źle' }));
  const playBtn = button('Odsłuchaj z metronomem', () => (player ? stopPreview() : startPreview()), { small: true, icon: 'play' });
  const count = h('span.bt-count');
  status.replaceChildren(h('span', 'Tempo ≈ ', bpmTxt, ' BPM · pewność: ', conf(base.confidence)), tempoBtns);
  stats.replaceChildren(h('div.bt-row', dens), h('div.bt-grid', strength, offset), h('div.bt-row', replace), h('div.bt-row', playBtn, count,
    h('span.bt-note', 'Znaczniki tylko podpowiadają miejsca cięć (przyciąganie). Kadr niczego sam nie tnie.')));
  if (addBtn) addBtn.disabled = false;

  // ── rysowanie: przebieg fragmentu + propozycje
  const peaks = (() => {
    const N = 900, out = new Float32Array(N), ch = buf.getChannelData(0), sr = buf.sampleRate;
    const a = Math.floor(srcFrom * sr), b = Math.min(ch.length, Math.ceil(srcTo * sr)), step = Math.max(1, (b - a) / N);
    for (let i = 0; i < N; i++) { let m = 0; const s = Math.floor(a + i * step), e = Math.min(b, Math.floor(a + (i + 1) * step)); for (let k = s; k < e; k += 4) { const v = Math.abs(ch[k]); if (v > m) m = v; } out[i] = m; }
    return out;
  })();
  let playX = -1;
  function redraw() {
    bpmTxt.textContent = Math.round(st.res.bpm);
    const list = picked();
    count.textContent = `${list.length} znaczników`;
    if (addBtn) { addBtn.textContent = list.length ? `Dodaj ${list.length} znaczników` : 'Dodaj znaczniki'; addBtn.disabled = !list.length; }
    const ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#16181d'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(62,199,184,.45)';
    for (let i = 0; i < W; i++) { const v = peaks[i] * (H - 20) / 2; ctx.fillRect(i, H / 2 - v, 1, Math.max(1, v * 2)); }
    const x = ts => (ts - srcFrom) / (srcTo - srcFrom) * W;
    // wszystkie wykryte uderzenia (szare), wybrane – koral, początki taktu – grubsze
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    for (const b of st.res.beats) ctx.fillRect(Math.round(x(b.t + st.offsetMs / 1000)), 0, 1, H);
    for (const b of list) {
      ctx.fillStyle = (b.bar === 0) ? '#ff7a45' : 'rgba(255,122,69,.7)';
      ctx.fillRect(Math.round(x(b.t)) - (b.bar === 0 ? 1 : 0), b.bar === 0 ? 0 : 10, b.bar === 0 ? 2 : 1, b.bar === 0 ? H : H - 20);
    }
    if (playX >= 0) { ctx.fillStyle = '#fff'; ctx.fillRect(Math.round(playX * W), 0, 1, H); }
  }
  cv.addEventListener('click', e => {
    const r = cv.getBoundingClientRect();
    const ts = srcFrom + (e.clientX - r.left) / r.width * (srcTo - srcFrom);
    transport.seek(Math.max(0, toTl(ts)));
    if (player) { stopPreview(); startPreview(ts); }
  });
  redraw();

  // ── odsłuch: muzyka + kliknięcia na wybranych uderzeniach (osobny AudioContext, nie rusza miksu projektu)
  function startPreview(fromTs = srcFrom) {
    const ac = new AudioContext();
    const t0 = ac.currentTime + 0.08;
    const src = ac.createBufferSource(); src.buffer = buf; src.playbackRate.value = speed;
    const g = ac.createGain(); g.gain.value = 0.7; src.connect(g).connect(ac.destination);
    src.start(t0, fromTs, srcTo - fromTs);
    for (const b of picked()) {
      if (b.t < fromTs) continue;
      const at = t0 + (b.t - fromTs) / speed;
      const o = ac.createOscillator(), og = ac.createGain();
      o.frequency.value = b.bar === 0 ? 1760 : 1100;
      og.gain.setValueAtTime(0.0001, at); og.gain.exponentialRampToValueAtTime(0.5, at + 0.002); og.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
      o.connect(og).connect(ac.destination); o.start(at); o.stop(at + 0.06);
    }
    src.onended = () => stopPreview();
    let raf = 0;
    const tick = () => { if (!player) return; playX = (fromTs + (ac.currentTime - t0) * speed - srcFrom) / (srcTo - srcFrom); redraw(); raf = requestAnimationFrame(tick); };
    player = { ac, stop: () => cancelAnimationFrame(raf) };
    playBtn.lastChild.textContent = 'Zatrzymaj';
    tick();
  }
  function stopPreview() {
    if (!player) return;
    const p = player; player = null; p.stop(); p.ac.close().catch(() => {});
    playX = -1; playBtn.lastChild.textContent = 'Odsłuchaj z metronomem';
    if (cv.isConnected) redraw();
  }

  function commit() {
    const list = picked();
    if (!list.length) return false;
    stopPreview();
    const a = clip.start, b = clip.start + clip.duration;
    let bar = 0;
    store.update(p => {
      p.markers ||= [];
      if (st.replace) p.markers = p.markers.filter(m => !(m.kind === 'beat' && m.t >= a - 1e-6 && m.t <= b + 1e-6));
      for (const x of list) {
        if (x.bar === 0) bar++;
        p.markers.push({ id: uid('mrk'), t: Math.max(0, x.tl), label: x.bar === 0 ? `Takt ${bar}` : `♪ ${Math.max(1, bar)}.${x.bar + 1}`, note: `${Math.round(st.res.bpm)} BPM`, kind: 'beat', bar: x.bar, strength: +x.strength.toFixed(2) });
      }
      p.markers.sort((m1, m2) => m1.t - m2.t);
    }, 'beat-markers');
    toast(`Dodano ${list.length} znaczników rytmu (${timecode(a, store.project.fps)} – ${timecode(b, store.project.fps)}). Ctrl+Z cofa.`, { kind: 'ok', ms: 4000 });
    return true;
  }
}
