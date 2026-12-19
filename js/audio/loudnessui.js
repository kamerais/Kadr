// Kadr – przycisk „Zmierz głośność” (strona Audio): miks całego projektu offline → LUFS, true-peak, LRA.
import { store } from '../core/store.js';
import { projectDuration } from '../core/model.js';
import { mixer } from './mixer.js';
import { measureLoudness, fmtLufs, TRUE_PEAK_CEILING } from './loudness.js';
import { h } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { modal, toast } from '../ui/widgets.js';

export function loudnessButton() {
  const b = h('button.tmx-btn.tmx-lufs', { type: 'button', title: 'Zmierz głośność całego miksu (LUFS) – tak jak mierzą ją YouTube czy TikTok' }, icon('wave', 12), 'LUFS');
  b.addEventListener('click', async () => {
    const dur = projectDuration(store.project);
    if (!(dur > 0) || !mixer.hasAudio(0, dur)) { toast('Brak dźwięku do zmierzenia', { kind: 'warn' }); return; }
    b.disabled = true; b.classList.add('busy');
    try {
      const buf = await mixer.renderOffline(0, dur);
      const m = measureLoudness(buf);
      showResult(m);
    } catch (e) { console.error(e); toast('Pomiar nie powiódł się: ' + e.message, { kind: 'error' }); }
    finally { b.disabled = false; b.classList.remove('busy'); }
  });
  return b;
}

function showResult(m) {
  const d = v => (Number.isFinite(v) ? v.toFixed(1).replace('.', ',').replace('-', '−') : '−∞');
  const diff = Number.isFinite(m.integrated) ? -14 - m.integrated : 0;
  const verdict = !Number.isFinite(m.integrated) ? 'Miks jest cichy jak cisza – nic do zmierzenia.'
    : Math.abs(diff) < 1 ? 'Głośność pasuje do YouTube/TikTok/Instagram (−14 LUFS).'
    : diff > 0 ? `Miks jest o ${d(diff)} dB za cichy względem −14 LUFS – na platformie zabrzmi ciszej niż inne filmy.`
    : `Miks jest o ${d(-diff)} dB za głośny względem −14 LUFS – platforma go ściszy (dynamika przepadnie na darmo).`;
  const tpWarn = m.truePeak > TRUE_PEAK_CEILING ? `Szczyty przekraczają ${d(TRUE_PEAK_CEILING)} dBTP – po kompresji AAC mogą trzeszczeć.` : null;
  modal({
    title: 'Głośność miksu', width: 420,
    body: h('div.lufs-res',
      h('dl.insp-facts',
        h('dt', 'Zintegrowana'), h('dd', h('b', fmtLufs(m.integrated) + ' LUFS')),
        h('dt', 'Najgłośniejsze 3 s'), h('dd', fmtLufs(m.shortTermMax) + ' LUFS'),
        h('dt', 'Szczyt (true peak)'), h('dd', d(m.truePeak) + ' dBTP'),
        h('dt', 'Zakres (LRA)'), h('dd', d(m.lra) + ' LU')),
      h('p', verdict), tpWarn ? h('p.warn', tpWarn) : null,
      h('p.muted', 'Przy eksporcie Kadr może sam wyrównać głośność do celu platformy (pole „Głośność” w oknie eksportu).')),
    actions: [{ label: 'Zamknij', variant: 'primary' }],
  });
}
