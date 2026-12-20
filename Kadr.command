#!/bin/bash
# Kadr – start z repozytorium na macOS i Linuksie: pobiera najnowszy kod (git pull),
# w razie potrzeby instaluje zależności (npm ci) i uruchamia aplikację.
# macOS: kliknij dwukrotnie w Finderze (za pierwszym razem: prawy klik → Otwórz).
# Wymagane: Node.js LTS (https://nodejs.org) i git (macOS: xcode-select --install).
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "[Kadr] Nie znaleziono Node.js. Zainstaluj wersję LTS z https://nodejs.org i uruchom ponownie."
  read -r -p "Enter, aby zamknąć…" _; exit 1
fi

if [ -d .git ] && command -v git >/dev/null 2>&1; then
  echo "[Kadr] Pobieram najnowszą wersję z repozytorium…"
  git pull --ff-only || { echo "[Kadr] Nie udało się pobrać zmian (brak internetu albo lokalne zmiany). Uruchamiam obecną wersję."; sleep 3; }
fi

if [ ! -f node_modules/electron/package.json ] || ! cmp -s package-lock.json node_modules/.kadr-package-lock.json; then
  echo "[Kadr] Instaluję zależności (npm ci) – pierwszy raz może to potrwać kilka minut…"
  npm ci --no-audit --no-fund || { echo "[Kadr] Instalacja zależności nie powiodła się."; read -r -p "Enter, aby zamknąć…" _; exit 1; }
  cp package-lock.json node_modules/.kadr-package-lock.json
fi

if [ ! -d node_modules/electron/dist ]; then
  echo "[Kadr] Pobieram Electron…"
  node node_modules/electron/install.js
fi

# Start w tle – okno terminala można zamknąć.
nohup npx electron . >/dev/null 2>&1 &
