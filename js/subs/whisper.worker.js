// Kadr – rozpoznawanie mowy Whisper w osobnym wątku (transformers.js + ONNX Runtime Web, WebGPU gdy dostępne).
// Model pobiera się z huggingface.co przy pierwszym użyciu i zostaje w pamięci podręcznej przeglądarki.
// Silnik ONNX (wasm) ładuje się WYŁĄCZNIE z vendor/transformers – nic z CDN.
import { pipeline, env } from '../../vendor/transformers/transformers.min.js';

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

async function pickDevice(pref) {
  if (pref === 'wasm') return 'wasm';
  try {
    const a = await self.navigator?.gpu?.requestAdapter?.({ powerPreference: 'high-performance' });
    if (a) return 'webgpu';
  } catch { /* brak WebGPU */ }
  return 'wasm';
}

// Kolejne warianty wag (gdy któregoś pliku nie ma w repozytorium modelu – próbujemy następnego).
const DTYPES = {
  webgpu: [
    { encoder_model: 'fp16', decoder_model_merged: 'q4' },
    { encoder_model: 'fp16', decoder_model_merged: 'q4f16' },
    { encoder_model: 'fp16', decoder_model_merged: 'fp16' },
  ],
  wasm: [
    { encoder_model: 'q8', decoder_model_merged: 'q8' },
    'q8',
  ],
};

async function load({ model, prefer }) {
  const key = model + '|' + prefer;
  if (pipe && pipeKey === key) return { device };
  if (pipe) { try { await pipe.dispose?.(); } catch { /* ignore */ } pipe = null; }
  const first = await pickDevice(prefer);
  let lastErr = null;
  for (const dev of first === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm']) {
    if (dev === 'wasm' && first === 'webgpu') postMessage({ type: 'progress', phase: 'fallback' });
    for (const dtype of DTYPES[dev]) {
      try {
        pipe = await pipeline('automatic-speech-recognition', model, {
          device: dev, dtype,
          progress_callback: p => {
            if (p.status === 'progress_total') postMessage({ type: 'progress', phase: 'download', progress: p.progress / 100, loaded: p.loaded, total: p.total });
            else if (p.status === 'ready') postMessage({ type: 'progress', phase: 'init' });
          },
        });
        pipeKey = key; device = dev;
        postMessage({ type: 'loaded', device, dtype });
        return { device };
      } catch (e) {
        lastErr = e;
        console.warn('[whisper] wariant niedostępny', dev, dtype, e?.message || e);
      }
    }
  }
  throw lastErr || new Error('Nie udało się wczytać modelu');
}

async function run({ audio, language }) {
  const out = await pipe(audio, {
    language: language || 'pl',
    task: 'transcribe',
    return_timestamps: 'word',
  });
  return (out?.chunks || []).map(c => ({ text: c.text, s: c.timestamp?.[0], e: c.timestamp?.[1] }));
}

self.onmessage = async ({ data }) => {
  const { id, type } = data || {};
  try {
    if (type === 'load') { const r = await load(data); postMessage({ type: 'done', id, ...r }); }
    else if (type === 'run') { const words = await run(data); postMessage({ type: 'done', id, words }); }
    else if (type === 'ping') postMessage({ type: 'done', id, ok: true, version: env.version });
  } catch (e) {
    postMessage({ type: 'error', id, message: e?.message || String(e) });
  }
};
