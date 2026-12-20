// Wspólny arkusz stylów narzędzi (wykrywanie ujęć, dopasowanie koloru, archiwum projektu).
export function ensureToolsCss() {
  if (document.querySelector('link[data-kadr-tools]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = new URL('../../css/tools.css', import.meta.url).href; l.dataset.kadrTools = '1';
  document.head.append(l);
}
