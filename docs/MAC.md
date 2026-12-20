# Kadr na Macu

Kod Kadr jest wspólny dla Windows, macOS i Linuksa (Electron + strona w przeglądarce). Na Macu działa wszystko,
co na Windows: podgląd na karcie graficznej (Metal przez WebGL2), sprzętowe kodowanie H.264 i H.265 przez
**VideoToolbox** (Apple Silicon M1–M4 i Intele z Quick Sync), kodowanie na procesorze, motywy, języki,
aktualizacje. Skróty z Ctrl działają też z Cmd (Cmd+Z, Cmd+S, Cmd+, = Ustawienia).

## Uruchomienie ze źródeł (najprościej, bez podpisywania)

1. Zainstaluj [Node.js LTS](https://nodejs.org) i git (`xcode-select --install` w Terminalu).
2. `git clone https://github.com/kamerais/kadr.git`
3. W folderze repozytorium kliknij dwukrotnie **`Kadr.command`** (za pierwszym razem: prawy klik → Otwórz).
   Skrypt robi `git pull`, w razie potrzeby `npm ci` i uruchamia Kadr – tak jak `Kadr.cmd` na Windows.

Albo ręcznie: `npm ci && npm start`.

## Zbudowanie aplikacji (.dmg)

Na Macu (najlepiej): `npm ci && npm run dist:mac` → w `release/` powstaną
`Kadr-<wersja>-mac-arm64.dmg` (Apple Silicon) i `Kadr-<wersja>-mac-x64.dmg` (Intel) oraz pliki .zip.
electron-builder sam podpisze aplikację podpisem lokalnym (ad-hoc), więc uruchomi się na tym Macu.

Na Windows/Linuksie da się zbudować tylko `.zip` (`npx electron-builder --mac zip --arm64`) i **bez podpisu**.
Taka aplikacja na Apple Silicon pokaże „Kadr jest uszkodzony”. Odbiorca musi wtedy w Terminalu wykonać:

```
xattr -cr /Applications/Kadr.app
codesign --force --deep -s - /Applications/Kadr.app
```

Dlatego wersję dla Maca lepiej budować na Macu albo w CI z maszyną macOS (np. GitHub Actions `macos-latest` –
w tym repozytorium Actions są wyłączone, więc to tylko opcja na przyszłość).

## Podpis i Gatekeeper (dla innych osób)

Mac blokuje aplikacje pobrane z internetu, jeśli nie są podpisane i notaryzowane przez Apple:

| Wariant | Co widzi odbiorca | Koszt |
|---|---|---|
| Bez podpisu / ad-hoc | „Nie można otworzyć, bo pochodzi od niezidentyfikowanego dewelopera” → Ustawienia systemowe → Prywatność i ochrona → „Otwórz mimo to” (raz) | 0 zł |
| Developer ID + notaryzacja | Otwiera się normalnie, bez ostrzeżeń | Apple Developer Program, 99 USD rocznie |

Do notaryzacji: certyfikat „Developer ID Application” w pęku kluczy, potem
`APPLE_ID=… APPLE_APP_SPECIFIC_PASSWORD=… APPLE_TEAM_ID=… npm run dist:mac`
(electron-builder podpisze, wyśle do Apple i „zszyje” notaryzację; uprawnienia są w `build/entitlements.mac.plist`).

## Aktualizacje na Macu

Kadr sprawdza wydania na GitHubie tak jak na Windows. Na Macu pobiera `.dmg` pasujący do procesora
(nazwa zawiera `arm64` albo `x64`) i otwiera go – użytkownik przeciąga Kadr do folderu Aplikacje.
Pełna automatyczna podmiana (jak na Windows) wymagałaby podpisu Developer ID.
