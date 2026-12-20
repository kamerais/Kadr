// Punkt startowy: każdy moduł eksportuje funkcję init*, wywoływaną tu w ustalonej kolejności.
import { store } from './core/store.js';
import { initUI } from './ui/app.js';
import { initEngine } from './engine/player.js';
import { initMixer } from './audio/mixer.js';

async function boot() {
  const caps = {
    webcodecs: 'VideoEncoder' in window && 'VideoDecoder' in window,
    webgpu: 'gpu' in navigator,
    webgl2: !!document.createElement('canvas').getContext('webgl2'),
  };
  window.__caps = caps;
  await initMixer();
  await initEngine(document.getElementById('preview-canvas'));
  import('./fonts/fonts.js').then(m => m.initFonts()).catch(e => console.warn('[czcionki]', e)); // pobrane czcionki Google Fonts
  await initUI({ caps });
}
boot().catch(e => { console.error(e); document.body.insertAdjacentHTML('beforeend', `<pre style="color:#ff5470;padding:16px">Błąd startu: ${e.message}</pre>`); });
