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

### Skrót, który zawsze uruchamia najnowszą wersję (Windows)

Jeśli masz sklonowane repozytorium, możesz startować Kadr prosto z niego – przy każdym uruchomieniu pobierze najnowszy kod.

Wymagane: [Git](https://git-scm.com/download/win) i [Node.js LTS](https://nodejs.org).

1. Sklonuj repozytorium (jeśli jeszcze go nie masz): `git clone https://github.com/kamerais/kadr.git`
2. W folderze repozytorium kliknij dwukrotnie **`utworz-skrot.cmd`** – na pulpicie pojawi się skrót **„Kadr (najnowszy)”**.
3. Uruchamiaj Kadr tym skrótem.

Skrót odpala `Kadr.cmd`, który:
- robi `git pull` (bez internetu albo przy lokalnych zmianach w plikach po prostu startuje obecną wersję),
- instaluje zależności (`npm ci`) tylko za pierwszym razem i wtedy, gdy zmienił się `package-lock.json`,
- uruchamia aplikację (Electron) i zamyka okno konsoli.

Pierwsze uruchomienie trwa kilka minut (pobieranie Electrona), kolejne kilka sekund. Projekty są wspólne z zainstalowaną wersją Kadr. Skrót możesz też zrobić ręcznie: prawy klik na `Kadr.cmd` → „Wyślij do” → „Pulpit (utwórz skrót)”.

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
- `js/export` – eksport MP4, presety platform, auto-reframe do pionu
- `js/subs` – napisy z mowy (opcjonalne)
- `js/proxy` – lżejsze kopie ciężkich plików do podglądu
- `js/track` – śledzenie ruchu (tekst, maska, rozmycie jadą za obiektem)
- `js/multicam` – multikamera: synchronizacja po dźwięku, przełączanie kamer
- `electron/` – powłoka desktopowa
- `docs/` – kontrakty modułów i plan prac

Biblioteki w `vendor/`: [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0) oraz [Transformers.js](https://github.com/huggingface/transformers.js) z ONNX Runtime Web (Apache-2.0 / MIT) do lokalnego rozpoznawania mowy.

## Napisy z mowy (opcjonalne)

Domyślnie wyłączone – zakładka **Napisy** w lewym panelu, przełącznik „Napisy w projekcie”. Silniki:
- **Whisper large-v3 turbo** – lokalnie, na karcie graficznej (WebGPU). Przy pierwszym użyciu pobiera model (ok. 1,5 GB) z huggingface.co, potem działa bez internetu.
- **ElevenLabs Scribe** – w chmurze, najdokładniejszy dla polskiego; wymaga klucza API (dźwięk jest wysyłany do ElevenLabs).
