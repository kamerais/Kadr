# Kadr – kontrakty między modułami

Przeglądarkowy edytor wideo uruchamiany lokalnie (http://localhost:5173 przez `serve.py`).
Bez FFmpeg i bez kroku budowania: czyste moduły ES (`<script type="module">`), żadnych zależności z CDN.
Jedyna biblioteka zewnętrzna: `vendor/mediabunny.min.mjs` (demux/mux MP4/WebM na WebCodecs, MPL-2.0, typy w `vendor/mediabunny.d.ts`).
Cel sprzętowy: Windows, Chrome/Edge, RTX 4070 (NVENC/NVDEC przez WebCodecs, WebGL2 do podglądu).
Wygląd: oryginalny styl "Kadr" (tokeny w `css/tokens.css`), NIE kopia DaVinci Resolve ani wyglądu/marki YouTube.
Teksty interfejsu po polsku.

## Rdzeń (gotowy, nie zmieniaj sygnatur)
- `js/core/bus.js` – `bus.on/off/emit`. Zdarzenia: `project:changed {reason}`, `selection:changed {clipIds}`, `playhead:changed {t}`, `playback:state {playing}`, `media:added {media}`, `render:request`, `ui:page {page}` (zmiana strony), `ui:home {open}` (ekran projektów), `projects:changed {id}` (biblioteka projektów), `ui:inspector-tab {tab, prefer}`.
- `js/engine/render.js` – `onPreviewDrawn(fn(canvas,{playing}))`: wołane zaraz po narysowaniu klatki podglądu (miniatury, wektoroskopy – `js/ui/snapshot.js`).
- `js/core/store.js` – `store.project`, `store.selection`, `store.playhead`, `store.playing`.
  Mutacje: `store.update(fn, reason)` (z undo), dla gestów/suwaków: `store.beginGesture()` → wiele `store.live(fn)` → `store.commitGesture()`.
  `store.undo/redo/load/select/setPlayhead/findClip/selectedClip`.
- `js/core/model.js` – `createProject, createTrack, createClip, DEFAULT_COLOR, DEFAULT_TRANSFORM, DEFAULT_AUDIO, clipEnd, projectDuration, valueAt(clip, path, localT), activeVideoClips(project, t)`.
  Ścieżka może mieć `gainDb` (głośność ścieżki, domyślnie 0) i `solo` (mikser na stronie Audio).
  Ścieżki: kolejność w `project.tracks` = kolejność na ekranie od góry; wideo wyżej = na wierzchu.
  Klip: `{id, type:'media'|'template', mediaId, templateId, params, start, in, duration, speed, name, transform{x,y,scale,rotation,opacity}, color{...}, effects[{id,type,enabled,params}], transitionIn{type,duration}|null, keyframes{path:[{t,v,ease}]}, audio{gainDb,pan,fadeIn,fadeOut,eq{low,mid,high},compressor,mute}}`.
  transform.x/y w pikselach projektu względem środka; scale 1 = dopasowanie (contain) do kadru.
  Klip wideo z dźwiękiem leży na ścieżce wideo; jego dźwięk gra mixer (parametry z `clip.audio`). Klipy na ścieżkach audio – tylko dźwięk.
- `js/core/media.js` – `mediaRegistry.get/url/file(mediaId)`, `importFiles(FileList)`.
- `js/ai/director.js` – zarezerwowane miejsce na reżysera AI (format planu w komentarzu).

## Moduły roju (kto jest właścicielem plików)
### A. Wygląd + interfejs + oś czasu — `css/app.css`, `js/ui/*`
- `js/ui/app.js` eksportuje `initUI({caps})`. Wypełnia `#topbar, #left-panel, #transport, #inspector, #timeline, #statusbar` (szkielet w `index.html`).
- Inspektor ma zakładki i woła panele innych modułów (każdy: `render…Panel(el, clip)`, przerysowanie przy `selection:changed` / `project:changed` z reason ≠ 'live').
- Lewy panel: Media (import przez przycisk i drag&drop plików), Szablony (`renderTemplateLibrary(el)` z modułu D), Efekty/Przejścia/Looki (`renderFxLibrary(el)` z modułu C).
- Przeciąganie na oś czasu: `dataTransfer` typów `application/x-kadr-media` (mediaId), `application/x-kadr-template` (templateId), `application/x-kadr-effect` (type), `application/x-kadr-transition` (type).
- Transport: play/pauza, klatka ±, czas `HH:MM:SS:FF`, pętla. Woła `player` z modułu B.

### B. Silnik podglądu — `js/engine/*`
- `js/engine/player.js`: `initEngine(canvas)`, `player.play() / pause() / toggle() / seek(t) / stepFrames(n) / isPlaying()`. Zegar przy odtwarzaniu = `mixer.now()` z modułu E (gdy brak dźwięku – performance.now()).
- `js/engine/compositor.js`: WebGL2; dla każdego aktywnego klipu: źródło → `COLOR_SHADER` → kolejne `EFFECTS` → transform/krycie → blend na wynik; przejścia przez `TRANSITIONS`.
- `js/engine/frameSource.js`: podgląd z puli `<video>` (wyciszone), dokładne klatki do eksportu przez mediabunny + WebCodecs `VideoDecoder`.
- `js/engine/render.js`: `renderAt(t, {exact}) → Promise<HTMLCanvasElement|OffscreenCanvas>` (używa eksport).
- Szablony: rysuje `TEMPLATES[id].draw(ctx, …)` na OffscreenCanvas w rozdzielczości projektu i wgrywa jako teksturę.

### C. Kolor, filtry, efekty, przejścia — `js/fx/*`
- `js/fx/registry.js`:
  - `COLOR_SHADER` (GLSL ES 3.00 fragment) + `colorUniforms(color) → {u_name: number|number[]}`.
  - `EFFECTS[type] = {type, label, category:'filtr'|'efekt'|'stylizacja', params:[{key,label,min,max,step,default}], frag}`.
  - `TRANSITIONS[type] = {type, label, frag}`.
  - `LOOKS = [{id, label, color:{…częściowe DEFAULT_COLOR}, effects:[{type, params}]}]`.
- Konwencja shaderów: `#version 300 es`, `precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_src; uniform vec2 u_res; uniform float u_time;` + `uniform float u_<key>` dla każdego parametru. Przejścia: `u_from, u_to, u_progress (0..1), u_res`. Kolory w teksturach są w premultiplied alpha.
- `js/fx/panels.js`: `renderColorPanel(el, clip)`, `renderEffectsPanel(el, clip)`, `renderTransitionPanel(el, clip)`, `renderFxLibrary(el)`.

### D. Animowane szablony B-roll — `js/templates/*`
- `js/templates/registry.js`: `TEMPLATES[id] = {id, name, category, defaultDuration, params:[{key,label,type:'text'|'textarea'|'number'|'color'|'media'|'select'|'bool', default, options?, min?, max?}], draw(ctx, {t, duration, w, h, params, getImage})}`.
  `draw` rysuje Canvas 2D na przezroczystym tle w rozdzielczości projektu, deterministycznie od `t` (bez stanu między klatkami – działa przy przewijaniu i eksporcie). `getImage(mediaId)` → obraz lub null.
- `js/templates/anim.js`: easingi, sprężyny, pomocnicze (zaokrąglone prostokąty, ikony wektorowe).
- `js/templates/panel.js`: `renderTemplatePanel(el, clip)`, `renderTemplateLibrary(el)` (miniatury animowane na hover).

### E. Audio + eksport — `js/audio/*`, `js/export/*`
- `js/audio/mixer.js`: `initMixer()`, `mixer.play(fromT)`, `mixer.stop()`, `mixer.now()` (s projektu), `mixer.isRunning()`, `mixer.getLevels() → {l, r}` (dBFS), `mixer.renderOffline(from, to) → Promise<AudioBuffer>`.
  Dźwięk z `AudioBuffer` (decodeAudioData pliku), planowany przez `AudioBufferSourceNode`; per klip gain/pan/EQ 3-pasmowy/fade/kompresor; mute ścieżki; master limiter.
- `js/audio/waveform.js`: `getPeaks(mediaId, samplesPerSecond) → Promise<Float32Array>` (dla osi czasu).
- `js/audio/panel.js`: `renderAudioPanel(el, clip)`.
- `js/export/presets.js`: presety platform (domyślnie YouTube), rozdzielczości 1080p/1440p/2160p (+ 9:16 Shorts/TikTok/Reels), FPS 24/25/30/50/60, kodeki H.264 i H.265 (HEVC) przez WebCodecs z `hardwareAcceleration:'prefer-hardware'` (NVENC na RTX).
- `js/export/exporter.js`: `exportVideo({width,height,fps,codec,bitrate,from,to,onProgress,signal}) → Promise<Blob>` (MP4 przez mediabunny). `js/export/dialog.js`: `openExportDialog()`.

## Testy
Lokalnie: `cd /root/edytor-web && python3 serve.py 5173 --no-browser &`, Playwright z `/usr/bin/google-chrome` (`--use-angle=swiftshader --enable-unsafe-swiftshader`).
Materiały testowe: `/root/kadr-test/a.mp4`, `b.mp4` (1280x720, 30 fps, H.264+AAC), `music.mp3`.
