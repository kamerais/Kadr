# Kadr

Edytor wideo działający w przeglądarce i jako aplikacja desktopowa (Electron). Podgląd WebGL2, dekodowanie i eksport przez WebCodecs (H.264 / H.265, sprzętowo np. NVENC), mikser audio Web Audio, animowane szablony B-roll.

## Pobieranie

Gotowy instalator dla Windows znajdziesz w zakładce [Releases](../../releases):

- `Kadr-Setup-<wersja>.exe` – instalator (wybór folderu, skrót na pulpicie i w menu Start),
- `Kadr-<wersja>-portable.exe` – wersja przenośna, bez instalacji.

Instalator nie jest podpisany certyfikatem, więc Windows SmartScreen może pokazać ostrzeżenie: „Więcej informacji” → „Uruchom mimo to”.

## Uruchomienie ze źródeł

Wersja przeglądarkowa (wymaga Pythona):

```
start.bat            # albo: python serve.py
```

i otwórz http://localhost:5173 (Chrome / Edge).

Wersja desktopowa (wymaga Node.js):

```
npm ci
npm start
```

## Budowanie instalatora

Na Windows:

```
npm ci
npm run dist         # wynik w folderze release/
```

Na Linuksie (bez Wine): `npx electron-builder --win portable --x64`, potem `makensis build/installer.nsi` (pakiet `nsis`) – instalator trafi do `release/`.

Instalatory budujemy ręcznie, tylko na żądanie – repozytorium nie używa GitHub Actions.

## Struktura

- `js/engine` – kompozytor WebGL2, źródła klatek, odtwarzacz, render
- `js/ui` – oś czasu, inspektor, panele
- `js/fx` – efekty, filtry, przejścia (GLSL)
- `js/templates` – animowane szablony
- `js/audio` – mikser i panel audio
- `js/export` – eksport MP4 i presety platform
- `electron/` – powłoka desktopowa
- `docs/` – kontrakty modułów i plan prac

Biblioteka [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0) w `vendor/`.
