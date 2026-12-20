// Kadr – usuwanie tła w osobnym wątku (transformers.js + ONNX Runtime Web, WebGPU gdy dostępne).
// Lokalnie i za darmo: model pobiera się raz z huggingface.co i zostaje w pamięci podręcznej przeglądarki.
// Silnik ONNX (wasm) ładuje się WYŁĄCZNIE z vendor/transformers – nic z CDN, żadnych kluczy API.
import { pipeline, env, RawImage } from '../../vendor/transformers/transformers.min.js';

const VENDOR = new URL('../../vendor/transformers/', import.meta.url).href;
env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = {
  mjs: VENDOR + 'ort-wasm-simd-threaded.asyncify.mjs',
  wasm: VENDOR + 'ort-wasm-simd-threaded.asyncify.wasm',
};
env.backends.onnx.wasm.proxy = false;
env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(8, (self.navigator?.hardwareConcurrency || 4) - 1));

let pipe = null, pipeKey = '', device = null;

async function hasWebGPU() {
  try { return !!(await self.navigator?.gpu?.requestAdapter?.({ powerPreference: 'high-performance' })); } catch { return false; }
}
const DTYPES = { webgpu: ['fp16', 'fp32'], wasm: ['q8', 'fp32'] };

async function load(model) {
  if (pipe && pipeKey === model) return;
  if (pipe) { try { await pipe.dispose?.(); } catch { /* ignore */ } pipe = null; }
  const devs = (await hasWebGPU()) ? ['webgpu', 'wasm'] : ['wasm'];
  let lastErr = null;
  for (const dev of devs) {
    if (dev === 'wasm' && devs[0] === 'webgpu') postMessage({ type: 'status', phase: 'fallback' });
    for (const dtype of DTYPES[dev]) {
      try {
        pipe = await pipeline('background-removal', model, {
          device: dev, dtype,
          progress_callback: p => {
            if (p.status === 'progress_total') postMessage({ type: 'status', phase: 'download', progress: p.progress / 100, loaded: p.loaded, total: p.total });
            else if (p.status === 'ready') postMessage({ type: 'status', phase: 'init' });
          },
        });
        pipeKey = model; device = dev;
        postMessage({ type: 'status', phase: 'ready', device, dtype });
        return;
      } catch (e) { lastErr = e; console.warn('[bg] wariant niedostępny', dev, dtype, e?.message || e); }
    }
  }
  throw lastErr || new Error('Nie udało się wczytać modelu');
}

let canvas = null;
async function segment(bitmap) {
  const w = bitmap.width, h = bitmap.height;
  if (!canvas || canvas.width !== w || canvas.height !== h) canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, w, h); ctx.drawImage(bitmap, 0, 0); bitmap.close?.();
  const img = new RawImage(ctx.getImageData(0, 0, w, h).data, w, h, 4);
  const out = await pipe(img);
  const res = Array.isArray(out) ? out[0] : out; // RawImage RGBA, alfa = maska
  const src = res.data, ch = res.channels, n = res.width * res.height;
  const gray = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const a = ch === 4 ? src[i * 4 + 3] : src[i * ch]; const o = i * 4; gray[o] = gray[o + 1] = gray[o + 2] = a; gray[o + 3] = 255; }
  return createImageBitmap(new ImageData(gray, res.width, res.height));
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  const { id, type } = data || {};
  queue = queue.then(async () => {
    try {
      if (type === 'load') { await load(data.model); postMessage({ type: 'done', id, device }); }
      else if (type === 'segment') {
        await load(data.model);
        const t0 = performance.now();
        const mask = await segment(data.bitmap);
        postMessage({ type: 'done', id, mask, ms: performance.now() - t0, device }, [mask]);
      }
    } catch (e) {
      postMessage({ type: 'error', id, message: e?.message || String(e) });
    }
  });
};
