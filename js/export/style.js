// Wstrzykuje css/export.css (style modułu E: panel audio, mierniki, okno eksportu) przy pierwszym użyciu.
let done = false;
export function ensureExportCss() {
  if (done || document.querySelector('link[data-kadr="export-css"]')) { done = true; return; }
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = new URL('../../css/export.css', import.meta.url).href;
  l.dataset.kadr = 'export-css';
  document.head.appendChild(l);
  done = true;
}
