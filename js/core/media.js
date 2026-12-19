// Rejestr plików w pamięci (File + objectURL) – poza modelem JSON.
import { store } from './store.js';
import { bus } from './bus.js';
import { uid } from './ids.js';

const files = new Map(); // mediaId -> {file, url}
let previewResolver = null; // (mediaId) => url lekkiej kopii (proxy) albo null – ustawia js/proxy/proxy.js
export const mediaRegistry = {
  get(id) { return files.get(id); },
  url(id) { return files.get(id)?.url; },
  // Adres dla PODGLĄDU (pula <video>, miniatury): proxy, jeśli jest i włączone, inaczej oryginał.
  // Eksport i dokładne klatki zawsze używają file()/url() – oryginału.
  previewUrl(id) { const u = files.get(id)?.url; return (u && previewResolver?.(id)) || u; },
  setPreviewResolver(fn) { previewResolver = fn; },
  file(id) { return files.get(id)?.file; },
  // Ponowne podpięcie pliku po wczytaniu projektu (dopasowanie po nazwie).
  relink(mediaId, file) { files.set(mediaId, { file, url: URL.createObjectURL(file) }); },
};

function probe(url, kind) {
  return new Promise((res) => {
    if (kind === 'image') { const im = new Image(); im.onload = () => res({ duration: 5, width: im.naturalWidth, height: im.naturalHeight }); im.onerror = () => res({ duration: 5 }); im.src = url; return; }
    const el = document.createElement(kind === 'audio' ? 'audio' : 'video');
    el.preload = 'metadata'; el.muted = true;
    el.onloadedmetadata = () => res({ duration: el.duration, width: el.videoWidth, height: el.videoHeight, hasAudio: kind === 'audio' ? true : undefined });
    el.onerror = () => res({ duration: 0 });
    el.src = url;
  });
}

export async function importFiles(fileList) {
  const added = [];
  for (const file of fileList) {
    const kind = file.type.startsWith('video') ? 'video' : file.type.startsWith('audio') ? 'audio' : file.type.startsWith('image') ? 'image' : null;
    if (!kind) continue;
    const id = uid('med'); const url = URL.createObjectURL(file);
    files.set(id, { file, url });
    const meta = await probe(url, kind);
    const media = { id, name: file.name, kind, size: file.size, ...meta, hasAudio: kind !== 'image' };
    store.update(p => p.media.push(media), 'import');
    bus.emit('media:added', { media }); added.push(media);
  }
  return added;
}
