# Kadr

Edytor wideo działający w przeglądarce i jako aplikacja desktopowa (Electron) na **Windows, macOS i Linuksa**. Podgląd WebGL2, dekodowanie i eksport przez WebCodecs (H.264 / H.265 / AV1 / VP9) – sprzętowo na kartach NVIDIA (NVENC), AMD (AMF), Intel (Quick Sync) i Macach (VideoToolbox) albo na procesorze, mikser audio Web Audio, animowane szablony B-roll. Interfejs po polsku i angielsku, motyw ciemny, jasny lub własne kolory.

## Pobieranie

Gotowy instalator dla Windows znajdziesz w zakładce [Releases](../../releases):

- `Kadr-Setup-<wersja>.exe` – instalator (wybór folderu, skrót na pulpicie i w menu Start),
- `Kadr-<wersja>-portable.exe` – wersja przenośna, bez instalacji.

Instalator nie jest podpisany certyfikatem, więc Windows SmartScreen może pokazać ostrzeżenie: „Więcej informacji” → „Uruchom mimo to”.

Zainstalowany Kadr sam sprawdza nowe wydania i instaluje je przy następnym uruchomieniu (Ustawienia → Aktualizacje, opis w [docs/AKTUALIZACJE.md](docs/AKTUALIZACJE.md)).

**Mac:** `Kadr-<wersja>-mac-arm64.dmg` (Apple Silicon) albo `…-mac-x64.dmg` (Intel) – szczegóły, podpis i Gatekeeper w [docs/MAC.md](docs/MAC.md).

## Ustawienia (Ctrl+, / Cmd+,)

- **Wygląd** – motyw ciemny, jasny albo własne kolory (gotowe zestawy + wybór tła i akcentów).
- **Język** – polski, angielski; nowy język to jeden plik słownika ([docs/TLUMACZENIA.md](docs/TLUMACZENIA.md)).
- **Renderowanie** – koder przy eksporcie: automatycznie, karta graficzna albo procesor (dla komputerów bez dobrej karty; H.264, VP9, AV1). Tryb zgodności wyłącza akcelerację GPU w całej aplikacji.
- **Aktualizacje** – sprawdzanie przy starcie, „Sprawdź teraz”.
- **Presety** – zapis i wczytanie ustawień, układu paneli i presetów (np. LUT-y, szablony) do pliku `.kadrpreset`.
- **Samouczek** – wycieczka po interfejsie (pokazuje się też przy pierwszym uruchomieniu).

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

Na macOS/Linuksie to samo robi **`Kadr.command`** (dwuklik w Finderze).

Skrót odpala `Kadr.cmd`, który:
- robi `git pull` (bez internetu albo przy lokalnych zmianach w plikach po prostu startuje obecną wersję),
- instaluje zależności (`npm ci`) tylko za pierwszym razem i wtedy, gdy zmienił się `package-lock.json`,
- uruchamia aplikację (Electron) i zamyka okno konsoli.

Pierwsze uruchomienie trwa kilka minut (pobieranie Electrona), kolejne kilka sekund. Projekty są wspólne z zainstalowaną wersją Kadr. Skrót możesz też zrobić ręcznie: prawy klik na `Kadr.cmd` → „Wyślij do” → „Pulpit (utwórz skrót)”.

## Narzędzia (menu „Narzędzia”)

- **Podzielony ekran / obraz w obrazie** – 2, 3 lub 4 okna albo małe okno w rogu; kadrowanie, rogi i ramka w inspektorze (Obraz → Kadrowanie i ramka).
- **Czcionki Google Fonts** – szukaj, podglądaj i pobieraj jednym kliknięciem; czcionkę wybierasz w każdym szablonie. Pobrane działają offline.
- **Cache renderu** – ciężkie fragmenty (efekty, kilka warstw, szablony) liczą się w tle, a podgląd gra je płynnie. Pasek na linijce osi czasu: pomarańczowy = do policzenia, zielony = gotowe.
- **Wyślij na YouTube** – tytuł, opis z rozdziałami ze znaczników, tagi i miniatura gotowe do wklejenia w YouTube Studio. W aplikacji desktopowej można też wysyłać bezpośrednio – wymaga jednorazowego utworzenia własnego klienta OAuth w Google Cloud (instrukcja w oknie). Uwaga: Google ustawia na stałe jako prywatne filmy wysłane przez API z projektu, który nie przeszedł audytu YouTube.
- **Wtyczki** – nowe efekty, przejścia, looki, szablony i narzędzia od innych osób; jak napisać własną: [docs/WTYCZKI.md](docs/WTYCZKI.md).
- Szablon **Mapa podróży** (Szablony → Wskazanie) – animowana trasa z A do B, działa offline.

### Dane i licencje

Mapa: kontury i miasta z [Natural Earth](https://www.naturalearthdata.com) (domena publiczna), miejscowości z [GeoNames](https://www.geonames.org) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)); opcjonalne wyszukiwanie w internecie: [OpenStreetMap Nominatim](https://nominatim.openstreetmap.org) (© współtwórcy OpenStreetMap). Szczegóły: [assets/map/ZRODLA.md](assets/map/ZRODLA.md). Czcionki: [Google Fonts](https://fonts.google.com) (OFL / Apache 2.0).

## Budowanie instalatora

Na Windows:

```
npm ci
npm run dist         # wynik w folderze release/
```

Na Linuksie (bez Wine): `npx electron-builder --win portable --x64`, potem `makensis -DVERSION=<wersja> build/installer.nsi` (pakiet `nsis`) – instalator trafi do `release/`.

Mac: `npm run dist:mac` (na Macu – [docs/MAC.md](docs/MAC.md)). Linux: `npm run dist:linux` (AppImage).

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
- `js/settings` – ustawienia aplikacji: motywy, koder, presety, aktualizacje, samouczek
- `js/i18n` – tłumaczenia interfejsu
- `electron/` – powłoka desktopowa i aktualizacje
- `docs/` – kontrakty modułów i plan prac

Kontynuujesz projekt z pomocą AI (Claude Code, Codex, Cursor, Copilot…)? Zasady dla asystentów są w [AGENTS.md](AGENTS.md).

Biblioteki w `vendor/`: [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0) oraz [Transformers.js](https://github.com/huggingface/transformers.js) z ONNX Runtime Web (Apache-2.0 / MIT) do lokalnego rozpoznawania mowy.

## Napisy z mowy (opcjonalne)

Domyślnie wyłączone – zakładka **Napisy** w lewym panelu, przełącznik „Napisy w projekcie”. Silniki:
- **Whisper large-v3 turbo** – lokalnie, na karcie graficznej (WebGPU). Przy pierwszym użyciu pobiera model (ok. 1,5 GB) z huggingface.co, potem działa bez internetu.
- **ElevenLabs Scribe** – w chmurze, najdokładniejszy dla polskiego; wymaga klucza API (dźwięk jest wysyłany do ElevenLabs).
