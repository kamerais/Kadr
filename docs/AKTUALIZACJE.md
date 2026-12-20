# Aktualizacje Kadr (GitHub Releases)

Zainstalowany Kadr przy starcie (po ok. 6 s, jeśli w Ustawieniach → Aktualizacje jest włączone „Sprawdzaj przy starcie”)
pyta `https://api.github.com/repos/<repo>/releases/latest`. Repozytorium ustawia `package.json` → `"kadr": {"updateRepo": "kamerais/kadr"}`.

- Czytane są **tylko opublikowane wydania** – szkice (draft) i wersje testowe (pre-release) są pomijane.
- Zapytanie idzie **bez logowania**, więc repozytorium z wydaniami musi być **publiczne**. Jeśli kod ma zostać prywatny,
  można założyć osobne publiczne repozytorium tylko na wydania (np. `kamerais/kadr-releases`) i wpisać je w `updateRepo`.
- Nowsza wersja = numer w tagu (`v0.2.0` albo `0.2.0`) większy niż `version` w `package.json` zainstalowanej aplikacji.

## Jak wydać nową wersję

1. Podbij `version` w `package.json` (np. `0.2.0`).
2. Zbuduj instalatory (patrz README):
   - Windows: `npm run dist` albo na Linuksie `npx electron-builder --win portable --x64` + `makensis -DVERSION=0.2.0 build/installer.nsi`,
   - Mac: `npm run dist:mac` (na Macu, patrz docs/MAC.md),
   - Linux: `npm run dist:linux`.
3. Na GitHubie: Releases → Draft a new release → tag `v0.2.0` → opis zmian (pokaże się w okienku aktualizacji) →
   dołącz pliki → Publish.

## Nazwy plików, po których Kadr rozpoznaje instalator

| System | Plik w wydaniu | Co robi Kadr |
|---|---|---|
| Windows (instalator) | `Kadr-Setup-<wersja>.exe` | pobiera w tle, instaluje po cichu (`/S`) przy zamknięciu albo przy następnym starcie; przycisk „Uruchom ponownie teraz” instaluje od razu |
| Windows (portable) | – | tylko informuje i otwiera stronę wydania |
| macOS | `Kadr-<wersja>-mac-arm64.dmg`, `…-mac-x64.dmg` | pobiera .dmg pasujący do procesora i go otwiera |
| Linux | `Kadr-<wersja>-linux-x86_64.AppImage` | podmienia plik AppImage przy zamknięciu |

Pobrany plik jest sprawdzany: rozmiar oraz suma SHA-256, jeśli GitHub ją podaje (pole `digest` zasobu).
Uruchomienie ze źródeł (`npm start`, `Kadr.cmd`, `Kadr.command`) nie sprawdza wydań – tam aktualizuje `git pull`.
