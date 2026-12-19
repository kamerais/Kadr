Vendored for Kadr subtitles (speech recognition, js/subs/whisper.worker.js):
- transformers.min.js – @huggingface/transformers 4.3.2 (Apache-2.0, see transformers.LICENSE), self-contained ES module (bundles ONNX Runtime Web 1.31.0-dev.20260911-2a43ec07e).
- ort-wasm-simd-threaded.asyncify.{mjs,wasm} – from onnxruntime-web@1.31.0-dev.20260911-2a43ec07e (MIT, © Microsoft), the exact build the bundle above expects.
Loaded only from this folder (env.backends.onnx.wasm.wasmPaths) – no CDN. Models are downloaded from huggingface.co on first use.
