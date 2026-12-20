# Instrukcje dla asystentów AI (i nowych programistów)

Ten plik czytają Claude Code, Codex, Cursor, Copilot, Gemini i inne narzędzia AI. Opisuje, jak kontynuować
pracę nad Kadrem bez psucia tego, co już działa. `CLAUDE.md` i `.github/copilot-instructions.md` tylko tu odsyłają.

## Czym jest Kadr

Edytor wideo w przeglądarce (Chrome/Edge) i jako aplikacja desktopowa Electron (Windows, macOS, Linux).
Podgląd WebGL2, dekodowanie i eksport przez WebCodecs, dźwięk przez Web Audio, animowane szablony Canvas 2D.
Aplikacja jest udostępniana innym, nietechnicznym osobom – nie tylko autorowi.

## Przeczytaj najpierw

1. `README.md` – co aplikacja potrafi, jak ją uruchomić i zbudować.
2. `docs/KONTRAKTY.md` – **najważniejszy plik**: model projektu, zdarzenia, API każdego modułu i kto jest
   właścicielem których plików. Zanim zmienisz moduł, sprawdź jego kontrakt; gdy dodajesz moduł lub zmieniasz
   API – dopisz to tam.
3. `docs/PLAN.md` – co już zrobiono i co jest w planach („Później”).
4. Zależnie od zadania: `docs/TLUMACZENIA.md` (teksty interfejsu), `docs/WTYCZKI.md` (API wtyczek),
   `docs/AKTUALIZACJE.md` (wydania i aktualizacje), `docs/MAC.md` (macOS).

## Zasady architektury (nie łam ich)

- **Bez kroku budowania.** Czyste moduły ES ładowane bezpośrednio z `index.html` (`<script type="module">`).
  Żadnego bundlera, TypeScriptu, Reacta ani frameworka. Nie dodawaj zależności z CDN.
- **Bez FFmpeg.** Demux/mux przez `vendor/mediabunny.min.mjs` (typy w `vendor/mediabunny.d.ts`), kodowanie
  i dekodowanie przez WebCodecs. Biblioteki zewnętrzne trafiają do `vendor/` razem z plikiem licencji.
- **Zmiany projektu tylko przez store** (`js/core/store.js`): `store.update(fn, 'powód')` – wtedy działa
  Ctrl+Z. Dla suwaków/przeciągania: `store.beginGesture()` → `store.live(fn)` → `store.commitGesture()`.
  Nigdy nie modyfikuj `store.project` bezpośrednio.
- **Komunikacja między modułami przez `bus`** (`js/core/bus.js`, lista zdarzeń w KONTRAKTY.md).
- **Podgląd i eksport muszą dawać ten sam obraz i dźwięk.** Szablony `draw()` zależą tylko od `t` i parametrów
  (bez stanu między klatkami). Efekty audio działają identycznie w `mixer.play` i `mixer.renderOffline`.
  Czas źródła klipu zawsze przez `sourceTimeAt(clip, localT)` (obsługuje rampy prędkości).
- **IndexedDB** tylko przez `js/core/db.js`; nowy magazyn = podbij `DB_VERSION` tam i nigdzie indziej.
- **Starsze projekty muszą się otwierać.** Nowe pola modelu mają wartości domyślne uzupełniane przy odczycie
  (wzór: `ensureSubs`, `duckSettings`). Nie zmieniaj znaczenia istniejących pól.
- **Shadery**: GLSL ES 3.00, tekstury w premultiplied alpha (konwencja w KONTRAKTY.md, sekcja C).
- Punkt startowy: `js/main.js` (kolejność `init*`). Menu „Narzędzia”: `js/ui/toolsmenu.js`. Menu klipu na osi
  czasu: hak `menuExtras` w `js/ui/timeline.js`.

## Zasady produktowe (ustalone z właścicielem)

- **Interfejs po polsku.** Kod pisze teksty po polsku; tłumaczenie angielskie to słownik `js/i18n/en.js`.
  Każdy nowy tekst interfejsu dopisz do `en.js` (`npm run i18n` pokazuje brakujące).
- **Nic, co wymaga serwera, hostingu ani płatnego konta.** Odrzucone świadomie: linki do recenzji, eksport GIF.
  Funkcje AI są **opcjonalne, domyślnie wyłączone i darmowe/lokalne** (np. Whisper i usuwanie tła na GPU
  w przeglądarce). Usługa w chmurze może być tylko dodatkową opcją z własnym kluczem użytkownika.
- **Automaty tylko proponują.** Np. rytm muzyki dodaje znaczniki dopiero po zatwierdzeniu; właściciel nie ufa
  automatycznemu wycinaniu ciszy. Wszystko, co AI zmienia w projekcie, musi być cofalne (Ctrl+Z).
- **Oryginalny wygląd.** Nie kopiuj wyglądu DaVinci Resolve/Premiere ani logo i marek platform
  (YouTube, Instagram, Twitch…) w szablonach. Kolory i odstępy z `css/tokens.css` i `css/themes.css`.
- Klucze API nigdy nie trafiają do presetów, projektów ani repozytorium.

## Uruchamianie i testy

- Przeglądarka: `python serve.py` → http://localhost:5173 (serwer ustawia nagłówki COOP/COEP potrzebne
  WebCodecs/WebGPU; port to argument pozycyjny: `python3 serve.py 5173 --no-browser`).
- Desktop: `npm ci && npm start`.
- Brak frameworka testów jednostkowych. Sprawdzaj zmiany w prawdziwej aplikacji (np. Playwright + Chromium):
  - ustaw `locale: 'pl-PL'` – aplikacja bierze język z przeglądarki, a selektory szukają polskich tekstów;
  - Chromium z Playwrighta może nie mieć dekodera H.264/AAC – do testów używaj plików VP9/Opus albo PCM;
  - strony w `dev/` (`engine.html`, `export.html`, `fx.html`, `templates.html`) to stanowiska testowe
    poszczególnych modułów; `dev/templates.html` ma `window.renderSheet` do arkuszy szablonów;
  - tryby testowe bez pobierania modeli: `?subsMock=1` (napisy), `?bgMock=1` (usuwanie tła),
    `?bezWtyczek` (start bez wtyczek).
- Po zmianie sprawdź konsolę (F12) i czy aplikacja w ogóle startuje – błąd importu wyłącza cały interfejs.

## Praca z repozytorium

- Każda funkcja na osobnej gałęzi i w osobnym PR do `main`. Opisy commitów i PR po polsku.
- Kilka PR-ów powstaje równolegle. Przed oddaniem PR scal aktualne `main` i rozwiąż konflikty, tak żeby PR
  dało się scalić bez edycji. **Po scaleniu sprawdź, że aplikacja startuje** – wcześniej przy ręcznym
  rozwiązywaniu konfliktów ginęły importy w `js/ui/app.js`, `electron/preload.cjs` i `index.html`.
- **Bez GitHub Actions** (limit minut wyczerpany) – nie dodawaj workflow.
- Instalatory i wydania (Releases) buduj **tylko na wyraźną prośbę** właściciela, nigdy automatycznie.
  Instrukcja: README („Budowanie instalatora”) i `docs/AKTUALIZACJE.md`. Numer wersji w `package.json`.
- Nie commituj `node_modules/`, `release/`, nagrań, filmów ani modeli AI.
- Po skończeniu funkcji dopisz ją do `docs/PLAN.md` (sekcja „Zrobione”) i, jeśli zmienia API, do
  `docs/KONTRAKTY.md`; funkcje widoczne dla użytkownika opisz krótko w `README.md`.

## Mapa katalogów

| Katalog | Zawartość |
|---|---|
| `js/core` | store, bus, model projektu, media, IndexedDB, zagnieżdżenia |
| `js/engine` | kompozytor WebGL2, źródła klatek, odtwarzacz, render, cache renderu, stabilizacja |
| `js/ui` | interfejs: oś czasu, inspektor, panele, strony, skróty, menu |
| `js/fx` | korekcja koloru, efekty, przejścia, looki, LUT-y, kluczowanie |
| `js/templates` | animowane szablony B-roll (tytuły, belki, dokument, social, mapa, napisy) |
| `js/audio` | mikser, panel audio, ściszanie, odszumianie, głośność LUFS, rytm |
| `js/export` | eksport MP4, presety platform, auto-reframe, kolejka, rozdziały |
| `js/subs`, `js/bg` | opcjonalne AI: napisy z mowy, usuwanie tła |
| `js/tools`, `js/track`, `js/multicam` | wykrywanie ujęć, dopasowanie koloru, archiwum, śledzenie, multikamera |
| `js/record`, `js/sounds`, `js/fonts`, `js/map` | nagrywanie, biblioteka dźwięków, Google Fonts, dane mapy |
| `js/settings`, `js/i18n`, `js/plugins` | ustawienia aplikacji, tłumaczenia, wtyczki |
| `js/ai/director.js` | zarezerwowane miejsce na reżysera AI (format planu w komentarzu) |
| `electron/` | powłoka desktopowa, protokół `kadr://`, aktualizacje (`updater.cjs`) |
| `vendor/` | mediabunny, transformers.js + ONNX Runtime Web (z licencjami) |
| `assets/` | dane mapy, katalog czcionek Google Fonts |
| `dev/` | stanowiska testowe i skrypty pomocnicze |
| `build/` | ikona, skrypt instalatora NSIS, uprawnienia macOS |
