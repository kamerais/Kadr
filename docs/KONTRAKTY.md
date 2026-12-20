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
  Film z dźwiękiem wstawiany na oś (`addMediaClip`) daje DWA klipy: obraz na ścieżce wideo i dźwięk (ten sam `mediaId`) na ścieżce audio, połączone polem `link` (wspólne id). Obraz ma wtedy `audio.detached = true` – mikser go pomija, dźwięk gra klip audio. Połączone klipy zaznaczają się, przesuwają, przycinają, tną i usuwają razem (Alt = tylko jeden). Menu klipu: „Odłącz obraz od dźwięku” / „Połącz” / „Wyodrębnij dźwięk” (dla starszych klipów, które grają dźwięk z obrazu). Klip wideo bez `audio.detached` (starsze projekty) nadal gra własny dźwięk. Klipy na ścieżkach audio – tylko dźwięk.
  Dekodowanie dźwięku (`decodeMedia`): najpierw mediabunny `AudioBufferSink` (strumieniowo – duże pliki, MOV/MKV, PCM; czasy bezwzględne jak klatki obrazu, wielokanałowy → stereo), zapasowo `decodeAudioData` dla plików < 1,5 GB. Przy błędzie zdarzenie `audio:decode-failed {mediaId}`.
- `js/core/media.js` – `mediaRegistry.get/url/file(mediaId)`, `importFiles(FileList, {meta})` (meta – dodatkowe pola mediów, np. `recorded:true`).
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
- LUT-y (`js/fx/lut.js`): `clip.color.lut = {id, name, strength 0..1, enabled}` (null = brak). Id `builtin:*` (wbudowane, generowane w kodzie: ciepły film, teal & orange, chłodny, cz-b) albo `lut_*` (plik użytkownika w magazynie IndexedDB `luts` {id, name, size, data:Float32Array N³·3, addedAt}).
  `parseCube(text)` (3D do 65³, 1D → 3D 33³), `importCubeFile(file)`, `listLuts()`, `deleteLut(id)`, `getLut(id)` (synchronicznie; ładuje i woła `render:request`), `loadLut(id)`, `preloadProjectLuts(project)` (render dokładny/eksport czeka na LUT-y), `lutStrip(lut)`.
  Kompozytor wgrywa LUT jako pasek 2D (szer. N·N, wys. N, plaster = niebieski) do `u_lut`, `u_lutSize`, siła w `u_lutEnabled`; LUT stosowany na końcu korekcji (sRGB). Brakujący LUT – ostrzeżenie raz, render bez niego. Kopiuj/wklej korekcję przenosi LUT.
- Wektoroskopy (`js/ui/scopes.js`, lewy panel strony Kolor): przebieg, parada, histogram, wektoroskop (Cb/Cr BT.709, linia skóry, cele 75%, wzmocnienie 1×/2×/4×) i tryb „Oba” (przebieg + wektoroskop).
- `js/fx/panels.js`: `renderColorPanel(el, clip)`, `renderEffectsPanel(el, clip)`, `renderTransitionPanel(el, clip)`, `renderFxLibrary(el)`.

### D. Animowane szablony B-roll — `js/templates/*`
- `js/templates/registry.js`: `TEMPLATES[id] = {id, name, category, defaultDuration, params:[{key,label,type:'text'|'textarea'|'number'|'color'|'media'|'select'|'bool', default, options?, min?, max?}], draw(ctx, {t, duration, w, h, params, getImage})}`.
  `draw` rysuje Canvas 2D na przezroczystym tle w rozdzielczości projektu, deterministycznie od `t` (bez stanu między klatkami – działa przy przewijaniu i eksporcie). `getImage(mediaId)` → obraz lub null.
- `js/templates/anim.js`: easingi, sprężyny, pomocnicze (zaokrąglone prostokąty, ikony wektorowe).
- `js/templates/panel.js`: `renderTemplatePanel(el, clip)`, `renderTemplateLibrary(el)` (miniatury animowane na hover).

### E. Audio + eksport — `js/audio/*`, `js/export/*`
- `js/audio/mixer.js`: `initMixer()`, `mixer.play(fromT)`, `mixer.stop()`, `mixer.now()` (s projektu), `mixer.isRunning()`, `mixer.getLevels() → {l, r}` (dBFS), `mixer.renderOffline(from, to) → Promise<AudioBuffer>`.
  Dźwięk z `AudioBuffer` (decodeAudioData pliku), planowany przez `AudioBufferSourceNode`; per klip gain/pan/EQ 3-pasmowy/fade/kompresor; mute ścieżki; master limiter.
- Ściszanie muzyki pod mową (OPCJONALNE, domyślnie wyłączone) – `js/audio/ducking.js`: `project.ducking = {enabled:false, amountDb:-12, threshold:-38, attack:0.15, release:0.6, hold:0.35}` (`duckSettings(p)` uzupełnia domyślne). Rola ścieżki `track.duckRole = 'voice'|'music'|'none'` (brak/`'auto'` = zgadywanie: nazwa ścieżki, dźwięk z nagrań wideo = mowa, pliki audio = muzyka; `trackRole(p, track)`). `duckEnvelope(p, getBuffer)` – deterministyczna krzywa dB (krok 20 ms) z RMS klipów mowy (histereza, podtrzymanie, próg ≥ szum tła + 9 dB, wyprzedzenie = attack); mikser wstawia GainNode na klipach ścieżek „Muzyka” i planuje krzywą (`scheduleDuck`) – identycznie w podglądzie i w `renderOffline`. UI: sekcja pod mikserem ścieżek (strona Audio) + wybór roli nad suwakiem ścieżki.
- Odszumianie mowy klipu (OPCJONALNE, domyślnie wyłączone) – `js/audio/denoise.js` + `denoise.worker.js`: `clip.audio.denoise = {enabled:false, strength:0.35|0.6|0.85}`. Bramkowanie widmowe (STFT 1024/256, profil szumu z 20% najcichszych ramek, Wiener z podłogą) w Web Workerze, wynik w pamięci per (mediaId, siła). Do końca liczenia podgląd gra oryginał (zdarzenie `audio:denoise {mediaId, strength, progress, done, error}`), eksport (`renderOffline`) czeka na wersję odszumioną.
- `js/audio/waveform.js`: `getPeaks(mediaId, samplesPerSecond) → Promise<Float32Array>` (dla osi czasu).
- `js/audio/panel.js`: `renderAudioPanel(el, clip)`.
- `js/export/presets.js`: presety platform (domyślnie YouTube), rozdzielczości 1080p/1440p/2160p (+ 9:16 Shorts/TikTok/Reels), FPS 24/25/30/50/60, kodeki H.264 i H.265 (HEVC) przez WebCodecs z `hardwareAcceleration:'prefer-hardware'` (NVENC na RTX).
- `js/export/exporter.js`: `exportVideo({width,height,fps,codec,bitrate,from,to,onProgress,signal}) → Promise<Blob>` (MP4 przez mediabunny). `js/export/dialog.js`: `openExportDialog()`.

## Moduły 0.3
### Baza – `js/core/db.js`
`idb(store, mode, fn)`, `db()`; IndexedDB `kadr` w wersji 3, magazyny: `kv`, `files`, `projects`, `proxies`, `versions`. Nowe magazyny dodawaj tylko tu (podbij `DB_VERSION`).

### Napisy z mowy – `js/subs/*`, `js/templates/t-subtitle.js` (OPCJONALNE, domyślnie wyłączone)
- `project.subtitles = {enabled:false, engine:'whisper-turbo'|'elevenlabs', language:'pl', style, position:'dol'|'srodek'|'gora', size, color, accent, upper}`; `ensureSubs(p)` uzupełnia.
- Plansze = klipy szablonu `templateId:'subtitle'` na ścieżce wideo z `track.role === 'subtitles'` (nazwa „Napisy”, pierwsza w `p.tracks`, czyli na wierzchu). Parametry: `text`, `words:[{w,s,e}]` (s od początku klipu), `style`, `position`, `size`, `color`, `accent`, `upper`.
- `draw` zależy tylko od `t, w, h, params` – eksport z inną proporcją rysuje ścieżki napisów na nowo w rozdzielczości wyjściowej.
- Inne moduły nie kładą klipów na ścieżce `role:'subtitles'` (`addTemplateClip` ją pomija). Szablon z `hidden:true` nie pojawia się w bibliotece.
- Silniki: Whisper large-v3 turbo lokalnie (transformers.js z `vendor/transformers`, WebGPU, model z huggingface.co w cache przeglądarki, Web Worker `js/subs/whisper.worker.js`) albo ElevenLabs Scribe (klucz w `localStorage['kadr.subs.elevenlabsKey']`). Tryb testowy: `?subsMock=1`.
- Zakładka lewego panelu `subs` (strony Montaż i Grafika); SRT/VTT import i eksport.

### Eksport pod platformy + auto-reframe – `js/export/reframe.js`
- `renderAt(t, {exact, canvas, project, hideTrackRoles})` – `hideTrackRoles` pomija ścieżki o danych rolach.
- `exportVideo({..., fit:'auto'|'center'|'contain'|'blur', offsetX (-1…1), reframe})`; faza postępu `'analyze'`; `blob.exportInfo` ma `fit`, `faces`.
- `analyzeReframe({from,to,outW,outH,project?,signal?,onProgress?,renderFrame?})` (cache wg treści projektu, zakresu, proporcji): FaceDetector (Electron: `enableBlinkFeatures:'FaceDetector'`) albo heurystyka ruch/krawędzie/skóra, wykrywanie cięć, wygładzanie jak operator kamery.
- Preset może mieć `vertical`, `hint`, `limit {max, soft?, note}`, `safe {top,bottom,left,right}` (strefy zasłonięte przez UI platformy).

### Proxy – `js/proxy/*`
- `mediaRegistry.previewUrl(id)` – adres do podglądu (proxy, gdy istnieje i przełącznik jest włączony); `url()/file()` zawsze oryginał (eksport, dokładne klatki). `setPreviewResolver(fn)` ustawia `js/proxy/proxy.js`.
- `frameSource.forgetPreview(mediaId)`; zdarzenie `proxy:changed {mediaId|null, status?, progress?, enabled?}`.
- Magazyn `proxies` {file, width, height, createdAt, sourceSize, sourceName}; localStorage `kadr.proxy.enabled|size|auto`.

### Historia wersji – `js/ui/history.js`
- Magazyn `versions`, klucz `${projectId}:${at}` {projectId, at, label, auto, name, clips, duration, thumb, project}.
- Migawka automatyczna najwyżej co 3 min pracy (i przy schowaniu okna), wersje z nazwą ręcznie (Ctrl+Alt+S); przerzedzanie automatycznych (2 h wszystkie, 2 dni co 30 min, potem 1 dziennie, maks. 60).
- `restoreVersion(v)` – zwykłe `store.update(…, 'restore')` (cofalne), przedtem migawka „Przed przywróceniem”. Zdarzenie `history:changed {projectId}`.

### Prędkość i stabilizacja – `js/ui/speed.js`, `js/engine/stabilize.js`
- Prędkość stała `clip.speed` albo rampa: `clip.keyframes.speed [{t,v,ease}]`. Czas źródła ZAWSZE przez `sourceTimeAt(clip, localT)` (= in + ∫ prędkość), chwilowa prędkość `speedAt`, odwrotność `localTimeForSource`, `hasSpeedRamp` (`js/core/model.js`). Mikser: automatyka `playbackRate` (setValueCurveAtTime). Połączony dźwięk dostaje tę samą prędkość/rampę.
- `clip.stabilize = {enabled, strength 0..1, zoom:'auto'|number, data:{mediaId, t0, fps, n, tx[], ty[], ta[]}}` – surowa skumulowana trajektoria (ułamki kadru źródła, rad); wygładzanie i korekta liczone w `stabilizationAt(clip, localT)`, stosowane w `Compositor.placement` (podgląd i eksport).
- Sekcje „Prędkość” i „Stabilizacja”: `renderTimeSections(el, clip, {stabilize})` (zakładka Obraz; dla klipów audio – zakładka Audio).
## Moduły 0.4 (narzędzia montażysty)
### Wykrywanie ujęć – `js/tools/shots.js`
- `analyzeShots(mediaId, from, to, {onProgress, signal})` – każda klatka źródła w 64×36 (mediabunny `CanvasSink`), krzywa zmian (histogram RGB 512 + siatka jasności 8×6), cache w pamięci.
- `pickCuts(analiza, czułość 0…1, minShot)` – lokalne maksima ponad średnią+k·odchylenie otoczenia i próg; `applyCuts(clipId, czasy, {split, markers})` – jeden krok cofania, dzieli też połączony dźwięk.
- `openShotDetection(clip?)` (strona Cięcie, menu klipu), `detectAndSplit(clipId, opts)` (dla reżysera AI).
### Mikser – `js/audio/mixer.js`, `js/audio/trackmixer.js`
- Szyna ścieżki: głośność/mute/solo → `track.eq {on, hpf, low, lowFreq, mid, midFreq, midQ, high, highFreq}` → `track.comp {on, threshold, ratio, attack, release, makeup}` → `track.pan` → mierniki. Ten sam graf w podglądzie i eksporcie. Kompresor zawsze w torze (wył. = 1:1), żeby opóźnienie było jednakowe.
- `mixer.getTrackLevels(trackId) → {l, r, lRms, rRms, gr}`, `trackEqResponse(track, freqs)`, `TRACK_EQ_DEFAULT/TRACK_COMP_DEFAULT`.
### Dopasowanie koloru – `js/tools/colormatch.js`
- `matchColor(target, ref) → {color, before, after}`: 3 klatki każdego klipu przez prawdziwy `COLOR_SHADER` (fx/runner), statystyki Lab, przeszukiwanie po współrzędnych (ekspozycja, kontrast, temperatura, odcień, nasycenie, cienie/światła, lift/gain RGB). `openColorMatch(ids?)` (strona Kolor, menu klipu).
### Podgląd przejść na żywo – `js/fx/livepreview.js`
- `startTransitionPreview(type) → stop()`: hover w bibliotece/panelu przejść gra przejście w podglądzie programu na cięciu zaznaczonego klipu (albo najbliższym głowicy), z kopii projektu – projekt się nie zmienia.
### Archiwum projektu – `js/tools/archive.js`
- `archiveProject({usedOnly})` → folder `<Nazwa> (archiwum)/` z `<Nazwa>.kadr.json` i `media/`; media dostają `archivePath`. File System Access API (`showDirectoryPicker`).
- `relinkFromFolder({onlyMissing})` – dopasowanie: `archivePath` → nazwa + rozmiar → nazwa; `openArchive()`; pasek „Brakuje N plików” w bibliotece mediów; menu „Archiwum” w pasku górnym.

## Moduły 0.4 (rytm, głośność, warstwy, zagnieżdżenia, usuwanie tła, skróty)
### Rytm muzyki – `js/audio/beats.js` (czyste funkcje), `js/audio/beatsui.js` (okno)
- `detectBeats(AudioBuffer|Float32Array[], sr, {from,to}) → {bpm, confidence, beats:[{t (s źródła), strength, bar 0–3}]}`; `pickBeats`, `rescaleBeats(res, 2|0.5)`.
- Wynik to tylko PROPOZYCJE: okno pokazuje je na przebiegu, pozwala odsłuchać z metronomem, zmienić gęstość/próg/przesunięcie i dopiero po zatwierdzeniu dodaje znaczniki. Nic nie jest cięte automatycznie.
- Znacznik rytmu: `{id, t, label, note, kind:'beat', bar, strength}` w `project.markers` (przyciąganie jak zwykłe znaczniki; oś rysuje je jako krótkie kreski). `removeBeatMarkers(from,to)`.
### Głośność – `js/audio/loudness.js`, `js/audio/loudnessui.js`
- `measureLoudness` (ITU-R BS.1770-4: filtr K, bramkowanie −70/−10, true peak 4×, LRA), `normalizeLoudness(buf, sr, {target, truePeak})` (wzmocnienie + limiter true-peak z wyprzedzeniem, maks. +24 dB).
- `exportVideo({..., loudness:{target, truePeak}})`; `blob.exportInfo.loudness`. Okno eksportu: pole „Głośność” (`localStorage['kadr.export.loudness']`: platform|-14|-16|-23|off; „wg platformy” = −14 LUFS, preset może mieć `loudness`). Strona Audio: przycisk „LUFS”.
### Warstwy korekcyjne i zagnieżdżenia – `js/core/compound.js`, `js/ui/nest.js`
- Klip `type:'adjust'` na ścieżce wideo: kompozytor stosuje jego kolor i efekty do już złożonego obrazu pod nim (`Compositor.applyAdjustment`), krycie = siła.
- `project.compounds[id] = {id, name, duration, tracks}`; klip `type:'compound', compoundId` pokazuje [in, in+duration·speed) swojej osi. Obraz: `gather` rekurencyjnie (maks. 4 poziomy) → `src.nested` → `Compositor.renderLayers` do bufora. Dźwięk: `flattenCompoundAudio` (wirtualne klipy `${outer}~${inner}` na szynie ścieżki zewnętrznej).
- `nestSelection(ids)`, `unnestClip(id)`, `addAdjustmentLayer(t, dur)`. Kompozytor składa teraz do bufora roboczego (`renderLayers(layers, target, W, H)`), a na końcu kopiuje na ekran.
- Menu osi czasu: `menuExtras.clip/empty` w `js/ui/timeline.js` (rejestracja w `js/ui/tools.js`).
### Usuwanie tła (OPCJONALNE, domyślnie wyłączone) – `js/bg/*`
- `clip.bgRemove = {enabled, model:'portrait'|'general', mode:'transparent'|'blur'|'color', color, threshold, softness, grow}`.
- Lokalnie i za darmo: transformers.js (`vendor/transformers`) w Web Workerze `js/bg/bg.worker.js`, WebGPU (zapasowo wasm); modele z huggingface.co w cache przeglądarki: `Xenova/modnet` (szybki, ludzie) albo `onnx-community/BiRefNet_lite-ONNX` (dokładny). Bez API i tokenów.
- `matteFor(clip, frame, srcT, mode)` → `src.matte` → `Compositor.applyMatte` (próg, miękkość, rozszerzenie krawędzi, tło przezroczyste/rozmyte/kolor). Podgląd przy odtwarzaniu nie czeka (najbliższa gotowa maska), eksport liczy maskę dla każdej klatki. Tryb testowy: `?bgMock=1`.
### Skróty – `js/ui/shortcuts.js`
- `ACTIONS` (id, grupa, opis, run), układy `PRESETS` kadr | premiere | davinci, własne zmiany w `localStorage['kadr.keymap.v1'] = {preset, overrides:{actionId:[combo]}}`. Zapis skrótu: `Ctrl+Alt+Shift+Klawisz`, litery/cyfry z `e.code` (niezależne od układu klawiatury). `openKeymapEditor()` (przycisk ⓘ na pasku, Ctrl+Alt+K).
## Moduły 0.4 – śledzenie, kluczowanie, multikamera, tytuły, kolejka
### Śledzenie ruchu – `js/track/*`
- `clip.trackers = [{id, name, color, w, h, samples:[[s, x, y, conf]]}]` – na klipie wideo; `s` = czas ŹRÓDŁA, `x/y` = środek obiektu jako ułamek klatki źródła (y od góry). Przesunięcie/przycięcie/podział klipu nie psuje ścieżki.
- Podążanie: `clip.follow = {trackerId, ref:{x,y}}` (cały klip, np. tekst) i `effect.follow = {trackerId, ref}` (obszar efektu z `region` albo maska rysowana). `ref` = punkt śledzenia (px projektu względem środka) w chwili podpięcia; przesunięcie = punkt(t) − ref.
- `js/track/core.js` (czyste funkcje): `trackerPoint(project, id, t)`, `followOffset(project, clip, localT)`, `effectShift(project, clip, fx, localT)`, `sourceToProject / projectToSource`. Kompozytor dodaje `followOffset` w `placement()` i `effectShift` do `u_x/u_y` efektów obszaru; gizmo i nakładki liczą tak samo.
- `js/track/tracker.js`: `trackObject({mediaId, box, from, to, step, onProgress, signal})` – NCC z przewidywaniem ruchu, podpikselowo, powolna aktualizacja wzorca; klatki z `getExactFrame` (wstecz paczkami po 24). `sampleColor`, `guessKeyColor` (pipeta kluczowania).
- `js/track/panel.js`: zakładka inspektora `track` („Śledzenie”), nakładka na podglądzie, `followControl(clipId, effect)` w kartach efektów, `pickPoint(hint)`.
- Szablon `tag-podazajacy` (Etykieta przy obiekcie) rysuje się względem środka kadru – do podpinania pod śledzenie.

### Kluczowanie i maski – `js/fx/registry.js`, `js/fx/keytools.js`
- `kluczowanie` (`ui:'key'`): parametry `choke` (zawężenie krawędzi, px), `view` (0 wynik / 1 maska). Pipeta i „Wykryj tło” ustawiają kolor i progi zależne od nasycenia klucza.
- `maska-rysowana` (`ui:'polymask'`): punkty w `effect.points = [[x, y]]` (ułamek kadru klipu, y od góry), wygładzenie Catmull-Rom (`maskOutline`), do 64 punktów w uniformie `u_pts`. Efekt może mieć `def.uniforms(fx, {clip, localT, shift, w, h})` – kompozytor dokleja wynik do uniformów.

### Multikamera – `js/multicam/*`
- `project.multicam = [{id, name, trackId, start, duration, angles:[{id, n, name, mediaId, offset, from, to}]}]`; ścieżka programu `role:'multicam'`. Ujęcia to zwykłe klipy mediów z `clip.mc = {groupId, angleId}` (`in = offset + (start − group.start)`), więc silnik i eksport działają bez zmian.
- `audioLag(peaksA, peaksB, sps)` – korelacja obwiedni dźwięku przez FFT; `buildGroup`, `switchAngle(p, groupId, angleId, t, 'cut'|'replace')`, `speakerPlan` (auto-montaż wg głośności kamer), `dissolveGroup`.
- Panel lewy `multicam` (strony Montaż i Cięcie): siatka kamer (`<video>` z proxy), klawisze 1–9.

### Tytuły i belki – `js/templates/t-titles.js`, `js/templates/inline.js`
- Kategorie „Belki” i „Tytuły”: wspólne parametry `font` (sans/serif/cond/mono), `size` (%), `side` (lewo/prawo/srodek/gora), `textColor`.
- Dwuklik w szablon na podglądzie → `openInlineEditor(clipId, rect)`: pola `text`/`textarea` w dymku, zmiany przez `store.live`, jeden wpis cofania.

### Kolejka renderowania – `js/export/queue.js`
- `enqueue({opts, fileName, label})` robi migawkę projektu (JSON) – można dalej montować albo zmienić projekt. `exportVideo({project})`, `mixer.renderOffline(from, to, project)`, `mixer.hasAudio(from, to, project)` przyjmują migawkę.
- Zadania po kolei (`startQueue`, `pauseQueue`, `cancelJob`, `retryJob`, `moveJob`), zapis do folderu (File System Access, bez nadpisywania) albo pobranie. Zdarzenia `queue:changed`, `queue:progress`. Przycisk w pasku górnym (`queueButton`), „Do kolejki” w oknie eksportu.

## Moduły 0.4 – udostępnianie
### Ustawienia aplikacji – `js/settings/*`, `css/themes.css`
- `prefs.js`: `prefs` (localStorage `kadr.prefs`: theme, custom, lang, encoder, updates, tutorialDone), `setPrefs(patch)` → zdarzenie `prefs:changed {keys, prefs}`.
- Okno: `bus.emit('ui:app-settings', {section?})` albo Ctrl/Cmd+, (sekcje: look, lang, render, updates, presets, help).
- Motyw: `<html data-theme="dark|light|custom">`; własny motyw ustawia tokeny CSS w `style` na `<html>`. Po zmianie zdarzenie `ui:theme` – kto rysuje na canvasie kolorami z tokenów, niech je wtedy przeczyta ponownie (oś czasu tak robi).
  **Nowe kolory w CSS: tylko przez tokeny** (`--bg-*`, `--text-*`, `--line`, `--accent*`). Wpisany na sztywno ciemny kolor zepsuje motyw jasny.
- Koder: `encoderMode()` w `js/settings/encoder.js` ('auto' | 'gpu' | 'cpu'); `codecSupport()` w eksporcie już go uwzględnia (`mode`, `supported`, `hardware`). `rawCodecSupport()` – surowe możliwości. `detectGpu()` – {vendor: nvidia|amd|intel|apple|software|other, encoder}.
- Presety do pliku `.kadrpreset`: `js/settings/bundle.js`. Automatycznie trafiają tam localStorage `kadr.*` (bez kluczy z `key|token|secret` w nazwie) i każdy magazyn IndexedDB poza `kv, files, projects, proxies, versions` – nowy magazyn presetów (np. `luts`) jest eksportowany sam. Własny rodzaj: `registerPresetKind({id, label, export: async () => dane, import: async dane => {}, restart?})`.
- Samouczek: `startTour()` / `showWelcome()` w `tutorial.js`; kroki wskazują `#left-panel, #viewer, #timeline, #inspector, #pagebar, #topbar .k-btn-primary, [data-kadr-settings]`.
### Języki – `js/i18n/*`
- Teksty w kodzie piszemy po polsku; tłumacz podmienia je w DOM wg `js/i18n/<kod>.js`. **Nowy tekst w UI → dopisz tłumaczenie do `js/i18n/en.js`** (`npm run i18n` pokazuje brakujące). Szczegóły: `docs/TLUMACZENIA.md`.
### Powłoka desktopowa – `electron/*`
- `electron/updater.cjs` – aktualizacje z GitHub Releases (`docs/AKTUALIZACJE.md`); `kadrDesktop.updates.*` w preload.
- `kadr-desktop.json` w katalogu danych: `gpuDisabled` (tryb zgodności – `app.disableHardwareAcceleration()`), `lang` (menu), `bg`.
- macOS: menu aplikacji z Edycją (kopiuj/wklej w polach), Cmd+, → Ustawienia; budowanie: `docs/MAC.md`.

## Cache renderu, układy ekranu, mapa podróży, czcionki, YouTube, wtyczki
### Cache renderu – `js/engine/rcache.js`
- Ciężkie fragmenty (koszt klatki ≥ 3: warstwy, efekty, szablony, przejścia, LUT) renderowane w tle `renderAt(t, {exact, canvas, cacheWork:true})` do `ImageBitmap` (540/720/1080p), gdy użytkownik nic nie robi; pauza przy odtwarzaniu, eksporcie (`exactBusy()` w render.js) i ukrytym oknie.
- Podpis fragmentu = hash JSON klipów wideo, które go dotykają (+ rozmiar/fps/jakość) – zmiana klipu unieważnia tylko jego fragment.
- `renderPreview(t, {playing:true})` najpierw pyta `cachedFrame(t)` → `Compositor.drawImageFull(bmp, W, H)`. Eksport zawsze renderuje od nowa.
- Zdarzenie `rcache:state`; `coverage()` → pasek na linijce (`addTimelineOverlay(fn)` w timeline.js). localStorage `kadr.rcache.enabled|mb|size`.
### Kadrowanie i układy – `js/ui/layouts.js`
- Transform klipu może mieć `cropL, cropT, cropR, cropB` (ułamki źródła), `radius` (px), `borderW` (px), `borderColor` – kompozytor rysuje je osobnym shaderem tylko, gdy są ustawione (reszta obrazu zostaje w miejscu, skala 1 = jak bez kadrowania). Działają klucze animacji `transform.cropL` itd.
- `applyLayout(id, {gap, radius, border, borderColor, swap})` – układy z `LAYOUTS` (2/3/4 okna, obraz w obrazie) na klipach zaznaczonych albo pod głowicą (jeden na ścieżkę, od górnej). Sekcja inspektora „Kadrowanie i ramka”.
### Mapa podróży – `js/map/geo.js`, `js/templates/t-map.js`
- Dane offline w `assets/map/` (Natural Earth – domena publiczna; GeoNames – CC BY 4.0, zob. `assets/map/ZRODLA.md`). `resolvePlace(text)`: miasto (pl/oryginał, „Miasto, Państwo”), państwo, „szer, dł” albo „Nazwa @szer,dł”. `searchOnline(q)` – Nominatim (OSM) tylko na kliknięcie.
- Szablon może mieć `prepare(params) → Promise` – render.js czeka na nie przed dokładnym renderem (eksport). Typ parametru `place` (pole z podpowiedziami).
### Czcionki – `js/fonts/*`
- Katalog `assets/fonts/google-fonts.json`; pobrane rodziny (łaciński + łaciński rozszerzony, wszystkie grubości) w magazynie `kv` (`font:<rodzina>`, indeks `fonts:index`), rejestrowane przez `FontFace` na starcie (`initFonts()`); zdarzenie `fonts:changed`.
- Każdy widoczny szablon dostaje parametr `fontFamily` (typ `font`); `withFont()` w anim.js podmienia FONT/SERIF w `font()` na czas rysowania klipu.
### YouTube – `js/youtube/dialog.js`, `electron/youtube.cjs`
- Zawsze: przygotowanie tytułu/opisu (rozdziały ze znaczników)/tagów/miniatury + otwarcie YouTube Studio. Opcjonalnie (desktop): własny klient OAuth użytkownika (Aplikacja komputerowa), logowanie pętlą zwrotną 127.0.0.1 + PKCE, token odświeżania w safeStorage, wysyłka wznawialna kawałkami 8 MB przez proces główny. `window.kadrDesktop.youtube`.
### Wtyczki – `js/plugins/*`, `docs/WTYCZKI.md`, `plugins/przyklad-wtyczki.js`
- Jeden plik JS (moduł ES) w magazynie `kv` (`plugin:<id>`, indeks `plugins:index`), import przez `blob:`; API 1: `registerEffect/Transition/Look/Template`, `addMenuItem`, `store`, `bus`, `renderAt`, `ui`, `settings`. Typy dostają prefiks `<id wtyczki>:`. Zdarzenie `plugins:changed`. Awaria w trakcie ładowania → następny start bez tej wtyczki.
- Menu „Narzędzia” w pasku górnym (`js/ui/toolsmenu.js`).

## Testy
Lokalnie: `cd /root/edytor-web && python3 serve.py 5173 --no-browser &`, Playwright z `/usr/bin/google-chrome` (`--use-angle=swiftshader --enable-unsafe-swiftshader`).
Materiały testowe: `/root/kadr-test/a.mp4`, `b.mp4` (1280x720, 30 fps, H.264+AAC), `music.mp3`.

### Znaczniki i rozdziały YouTube – `js/export/chapters.js`, `js/ui/markers.js`
- Znacznik: `{id, t, label, note, color:'yellow'|'red'|'green'|'blue'|'purple'|'pink', chapter:true}` (brak `chapter` = rozdział, brak `color` = żółty); `E.updateMarker(id, patch)`.
- `buildChapters(markers, {from, to, autoIntro}) → {chapters, text, problems:[{level:'error'|'info', text}], ok}` – czyste funkcje; czasy względem `from` (rozdział trwający w `from` zaczyna się od 0:00), zasady YouTube: 0:00, ≥3 rozdziały, każdy ≥10 s.
- Panel `markers` w lewym panelu (Montaż, Cięcie); okno eksportu: opcja „Rozdziały YouTube ze znaczników” (domyślnie przy poziomym presecie YouTube), po eksporcie zapis `<nazwa> - rozdzialy.txt` + schowek. localStorage `kadr.chapters.intro`.

### Klucze animacji (0.4)
- Ścieżki kluczy: `transform.x|y|scale|rotation|opacity`, `audio.gainDb`, `audio.pan`, `speed`. `ease` klucza opisuje dojście DO niego od poprzedniego (`hold` = skok na końcu odcinka). `EASE` eksportowane z `js/core/model.js`.
- Oś czasu: klucze zaznaczonego klipu na pasku u dołu klipu – przeciąganie przesuwa wszystkie klucze w tym czasie (przyciąganie do głowicy, Shift = bez), prawy klik = menu dojścia / usuwanie (usunięcie ostatniego klucza zostawia wartość stałą).

## Moduły 0.4 (studio)
### Nakładki podglądu – `js/viewer/overlays.js`, `css/studio.css`
- Elementy z klasą `.viewer-fit` w `#viewer-stage` są wymiarowane razem z podglądem (`fit()` w `app.js`).
- Strefy bezpieczne: `setSafeMode('off'|'tv'|<id presetu z polem safe>)` – dla projektu poziomego rysuje ramkę 9:16 ze strefami interfejsu.
- Przed / po: `toggleCompare(on)`; `render.js → setPreviewCompare(canvas|null, {only})` rysuje tę samą klatkę bez `color`, `effects` i ich klatek kluczowych drugim kompozytorem (tylko podgląd, eksport bez zmian). localStorage `kadr.viewer.v1`.
### Efekty retro – kategoria `retro` w `EFFECT_CATEGORIES`
`ziarno`, `aberracja`, `vhs`, `glitch` oraz `tasma-8mm`, `crt`, `rgb-drgania`, `przeciek-swiatla`, `kompresja`; looki `kino-8mm`, `stary-telewizor`, `glitch-art`.
### Nagrywanie – `js/record/capture.js`, `js/record/panel.js` (zakładka lewego panelu `record`, strony Montaż i Audio)
- `startCapture({video?, audio?, name, fps})` – zapis MediaStreamTrack przez mediabunny (`MediaStreamVideoTrackSource/AudioTrackSource`) do MP4 (H.264 + AAC/Opus) albo WebM; zapis na bieżąco do OPFS (`nagrania/`). `stop() → File` (`file.recordedDuration`).
- Lektor: ścieżka audio z `role:'voiceover'` („Lektor”). Media nagrań: `recorded:true`, `take:{group, n, start}`; klip: `take:{group, n}`. Nowe nagranie zaczęte ±0,3 s od klipu z dublem = kolejny dubel tej samej kwestii (poprzedni schodzi z osi, zostaje w bibliotece).
- Ekran + kamerka: osobne pliki; ekran przez `addMediaClip`, kamerka na ścieżce wideo nad nim (obraz w obrazie, `opt.corner`/`camSize`).
- Electron: `kadrDesktop.captureSources()/chooseCapture(id)` + `setDisplayMediaRequestHandler` (dźwięk systemu `loopback` na Windows).
- `pickTrack` pomija ścieżki z `role` (Napisy, Lektor) przy automatycznym wyborze.
### Biblioteka dźwięków – `js/sounds/*` (zakładka `sounds`, strony Montaż i Audio)
- Źródła: wbudowane efekty syntetyzowane w Kadr (`sfx.js`, CC0, offline), Wikimedia Commons (bez klucza), Freesound (darmowy klucz użytkownika w `localStorage['kadr.sounds.freesoundKey']`).
- Dozwolone licencje: CC0, domena publiczna, CC BY (`classifyLicense`); NC/ND/SA są odrzucane – utwory nadają się do filmów z reklamami.
- Media z biblioteki mają `license {itemId, code, attribution, url, title, author, source, pageUrl}`; `creditsText(media)` składa podziękowania do opisu; po eksporcie dialog pokazuje przypomnienie (`kadr:exported`).
- Pobieranie: Electron `kadrDesktop.fetchRemote(url)` (proces główny, tylko wikimedia.org / freesound.org), przeglądarka: `fetch` CORS, zapasowo `serve.py` → `/remote?url=` (te same hosty).
### Miniatura YouTube – `js/thumbnail/maker.js` (OPCJONALNA, domyślnie wyłączona)
- Włącznik w Ustawieniach projektu → Dodatki (`localStorage['kadr.thumbnail.enabled']`, zdarzenie `thumbnail:toggle`); przycisk „Miniatura” na stronach Montaż i Grafika.
- `drawThumbnail(ctx, frame, opts)` – 1280×720: klatka z głowicy (`renderAt(t, {exact:true})`), tytuł z obrysem/akcentem, przyciemnienie, ramka; zapis JPG/PNG.
