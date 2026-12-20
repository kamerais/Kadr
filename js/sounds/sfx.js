// Wbudowane efekty dźwiękowe – syntetyzowane w Kadr (Web Audio, OfflineAudioContext), więc są nasze:
// licencja CC0, działają bez internetu i bez podawania autora. Wynik: plik WAV 48 kHz stereo.

const SR = 48000;
const noiseBuf = (ctx, sec) => {
  const b = ctx.createBuffer(2, Math.ceil(sec * ctx.sampleRate), ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let s = 12345 + c * 999; for (let i = 0; i < d.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = s / 2147483648 - 1; } }
  return b;
};
const env = (g, t, pts) => { g.gain.setValueAtTime(pts[0][1], t + pts[0][0]); for (const [dt, v, k] of pts.slice(1)) (k === 'exp' ? g.gain.exponentialRampToValueAtTime(Math.max(v, 1e-4), t + dt) : g.gain.linearRampToValueAtTime(v, t + dt)); };
function noise(ctx, dur) { const s = ctx.createBufferSource(); s.buffer = noiseBuf(ctx, dur); return s; }
function osc(ctx, type, f) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; }

/** id → {label, desc, dur, build(ctx, out)} */
export const SFX = [
  { id: 'whoosh', label: 'Whoosh', desc: 'Szybki przelot – przejścia, wejścia napisów', dur: 0.9, build(ctx, out) {
    const n = noise(ctx, 0.9), bp = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
    bp.type = 'bandpass'; bp.Q.value = 1.2; bp.frequency.setValueAtTime(300, 0); bp.frequency.exponentialRampToValueAtTime(3500, 0.45); bp.frequency.exponentialRampToValueAtTime(500, 0.9);
    p.pan.setValueAtTime(-0.8, 0); p.pan.linearRampToValueAtTime(0.8, 0.9);
    env(g, 0, [[0, 0], [0.4, 0.9], [0.9, 0.001, 'exp']]); n.connect(bp).connect(g).connect(p).connect(out); n.start(0); } },
  { id: 'riser', label: 'Narastanie', desc: 'Rosnące napięcie przed cięciem lub odsłoną', dur: 3, build(ctx, out) {
    const n = noise(ctx, 3), hp = ctx.createBiquadFilter(), g = ctx.createGain();
    hp.type = 'bandpass'; hp.Q.value = 3; hp.frequency.setValueAtTime(200, 0); hp.frequency.exponentialRampToValueAtTime(6000, 3);
    env(g, 0, [[0, 0.001], [2.9, 0.7, 'exp'], [3, 0]]); n.connect(hp).connect(g).connect(out); n.start(0);
    const o = osc(ctx, 'sawtooth', 110), og = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
    o.frequency.exponentialRampToValueAtTime(880, 3); env(og, 0, [[0, 0.001], [2.9, 0.18, 'exp'], [3, 0]]); o.connect(lp).connect(og).connect(out); o.start(0); o.stop(3); } },
  { id: 'impact', label: 'Uderzenie', desc: 'Mocny, niski akcent – tytuł, cięcie na bit', dur: 2, build(ctx, out) {
    const o = osc(ctx, 'sine', 120), g = ctx.createGain(); o.frequency.setValueAtTime(140, 0); o.frequency.exponentialRampToValueAtTime(38, 0.6);
    env(g, 0, [[0, 1], [1.8, 0.001, 'exp']]); o.connect(g).connect(out); o.start(0); o.stop(2);
    const n = noise(ctx, 0.5), lp = ctx.createBiquadFilter(), ng = ctx.createGain(); lp.type = 'lowpass'; lp.frequency.value = 2500;
    env(ng, 0, [[0, 0.8], [0.35, 0.001, 'exp']]); n.connect(lp).connect(ng).connect(out); n.start(0); } },
  { id: 'pop', label: 'Pop', desc: 'Krótkie „pyk” – wyskakujące grafiki, emoji', dur: 0.25, build(ctx, out) {
    const o = osc(ctx, 'sine', 600), g = ctx.createGain(); o.frequency.setValueAtTime(380, 0); o.frequency.exponentialRampToValueAtTime(1400, 0.06);
    env(g, 0, [[0, 0], [0.005, 0.8], [0.2, 0.001, 'exp']]); o.connect(g).connect(out); o.start(0); o.stop(0.25); } },
  { id: 'click', label: 'Klik', desc: 'Kliknięcie myszy – poradniki, kursor na ekranie', dur: 0.12, build(ctx, out) {
    const n = noise(ctx, 0.12), bp = ctx.createBiquadFilter(), g = ctx.createGain(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 4;
    env(g, 0, [[0, 1], [0.03, 0.001, 'exp']]); n.connect(bp).connect(g).connect(out); n.start(0);
    const n2 = noise(ctx, 0.12), bp2 = ctx.createBiquadFilter(), g2 = ctx.createGain(); bp2.type = 'bandpass'; bp2.frequency.value = 2200; bp2.Q.value = 5;
    env(g2, 0, [[0, 0], [0.05, 0], [0.055, 0.6], [0.09, 0.001, 'exp']]); n2.connect(bp2).connect(g2).connect(out); n2.start(0); } },
  { id: 'ding', label: 'Dzwonek', desc: 'Jasne „ding” – powiadomienie, dobra odpowiedź', dur: 1.6, build(ctx, out) {
    for (const [f, a] of [[1318.5, 0.5], [2637, 0.18], [3955, 0.08]]) { const o = osc(ctx, 'sine', f), g = ctx.createGain(); env(g, 0, [[0, 0], [0.004, a], [1.5, 0.001, 'exp']]); o.connect(g).connect(out); o.start(0); o.stop(1.6); } } },
  { id: 'error', label: 'Błąd', desc: 'Niskie „bzzt” – zła odpowiedź, wpadka', dur: 0.6, build(ctx, out) {
    const o = osc(ctx, 'square', 140), g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200;
    env(g, 0, [[0, 0.3], [0.22, 0.3], [0.25, 0], [0.3, 0.3], [0.55, 0.3], [0.6, 0]]); o.connect(lp).connect(g).connect(out); o.start(0); o.stop(0.6); } },
  { id: 'glitch', label: 'Zakłócenie', desc: 'Cyfrowy trzask – do efektu glitch', dur: 0.7, build(ctx, out) {
    const n = noise(ctx, 0.7), g = ctx.createGain(), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2; bp.frequency.value = 1500;
    let t = 0, k = 0; g.gain.setValueAtTime(0, 0);
    while (t < 0.68) { const on = (k++ * 7919) % 5 < 3; g.gain.setValueAtTime(on ? 0.7 : 0, t); bp.frequency.setValueAtTime(400 + (k * 3571) % 5000, t); t += 0.02 + ((k * 104729) % 7) / 150; }
    g.gain.setValueAtTime(0, 0.7); n.connect(bp).connect(g).connect(out); n.start(0); } },
  { id: 'shutter', label: 'Migawka', desc: 'Zdjęcie aparatem – stop-klatka, zrzut ekranu', dur: 0.35, build(ctx, out) {
    for (const [t0, f] of [[0, 4000], [0.11, 2600]]) { const n = noise(ctx, 0.35), bp = ctx.createBiquadFilter(), g = ctx.createGain(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 1.5;
      env(g, 0, [[0, 0], [t0, 0], [t0 + 0.003, 0.9], [t0 + 0.07, 0.001, 'exp']]); n.connect(bp).connect(g).connect(out); n.start(0); } } },
  { id: 'rewind', label: 'Przewijanie', desc: 'Taśma przewijana do tyłu – retrospekcja', dur: 1.4, build(ctx, out) {
    const o = osc(ctx, 'sawtooth', 300), g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2500;
    const lfo = osc(ctx, 'sine', 18), lg = ctx.createGain(); lg.gain.value = 120; lfo.connect(lg).connect(o.frequency);
    o.frequency.setValueAtTime(200, 0); o.frequency.exponentialRampToValueAtTime(1400, 1.3); lfo.frequency.linearRampToValueAtTime(40, 1.3);
    env(g, 0, [[0, 0], [0.05, 0.25], [1.3, 0.25], [1.4, 0]]); o.connect(lp).connect(g).connect(out); o.start(0); o.stop(1.4); lfo.start(0); lfo.stop(1.4); } },
];

/** Renderuje efekt do AudioBuffer. */
export async function renderSfx(id) {
  const fx = SFX.find(s => s.id === id); if (!fx) throw new Error('Nieznany efekt ' + id);
  const ctx = new OfflineAudioContext(2, Math.ceil((fx.dur + 0.05) * SR), SR);
  const master = ctx.createDynamicsCompressor(); master.threshold.value = -6; master.ratio.value = 4;
  const g = ctx.createGain(); g.gain.value = 0.9; master.connect(g).connect(ctx.destination);
  fx.build(ctx, master);
  return ctx.startRendering();
}

/** AudioBuffer → WAV (PCM 16 bit). */
export function toWav(buf) {
  const ch = buf.numberOfChannels, n = buf.length, data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o, s) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); data.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); data.setUint16(22, ch, true); data.setUint32(24, buf.sampleRate, true); data.setUint32(28, buf.sampleRate * ch * 2, true);
  data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true); w(36, 'data'); data.setUint32(40, n * ch * 2, true);
  const chans = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c][i])); data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([data.buffer], { type: 'audio/wav' });
}

export async function sfxFile(id) {
  const fx = SFX.find(s => s.id === id);
  return new File([toWav(await renderSfx(id))], `${fx.label}.wav`, { type: 'audio/wav' });
}
