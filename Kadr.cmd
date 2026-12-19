@echo off
rem Kadr - start z repozytorium: pobiera najnowszy kod (git pull), w razie potrzeby instaluje zaleznosci i uruchamia aplikacje.
rem Skrypt dziala w folderze, w ktorym lezy, wiec repozytorium moze byc w dowolnym miejscu.
rem git pull moze podmienic ten plik w trakcie dzialania, a cmd czyta skrypt na biezaco -
rem dlatego wlasciwa praca odbywa sie z kopii w folderze TEMP.
if /i not "%~1"=="--z-kopii" (
  copy /y "%~f0" "%TEMP%\kadr-start.cmd" >nul
  "%TEMP%\kadr-start.cmd" --z-kopii "%~dp0."
)
setlocal
cd /d "%~2"
title Kadr - aktualizacja i start

where node >nul 2>nul || (
  echo [Kadr] Nie znaleziono Node.js. Zainstaluj wersje LTS z https://nodejs.org i uruchom ponownie.
  pause & exit /b 1
)

rem 1) Najnowszy kod z GitHuba
if not exist ".git" goto :deps
where git >nul 2>nul
if errorlevel 1 (
  echo [Kadr] Brak programu git - uruchamiam bez aktualizacji.
  goto :deps
)
echo [Kadr] Pobieram najnowsza wersje z repozytorium...
git pull --ff-only
if errorlevel 1 (
  echo [Kadr] Nie udalo sie pobrac zmian ^(brak internetu albo lokalne zmiany w plikach^). Uruchamiam obecna wersje.
  timeout /t 4 >nul
)

:deps
rem 2) Zaleznosci: tylko gdy ich brak albo zmienil sie package-lock.json
set "NEED_INSTALL="
if not exist "node_modules\electron\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\.kadr-package-lock.json" set "NEED_INSTALL=1"
if not defined NEED_INSTALL (
  fc /b "package-lock.json" "node_modules\.kadr-package-lock.json" >nul 2>nul || set "NEED_INSTALL=1"
)
if defined NEED_INSTALL (
  echo [Kadr] Instaluje zaleznosci ^(npm ci^) - pierwszy raz moze to potrwac kilka minut...
  call npm ci --no-audit --no-fund
  if errorlevel 1 (
    echo [Kadr] Instalacja zaleznosci nie powiodla sie.
    pause & exit /b 1
  )
  copy /y "package-lock.json" "node_modules\.kadr-package-lock.json" >nul
)

rem 3) Plik electron.exe (npm moze pominac skrypt pobierajacy Electron)
if not exist "node_modules\electron\dist\electron.exe" (
  echo [Kadr] Pobieram Electron...
  node "node_modules\electron\install.js"
  if not exist "node_modules\electron\dist\electron.exe" (
    echo [Kadr] Nie udalo sie pobrac Electron.
    pause & exit /b 1
  )
)

rem 4) Start aplikacji (okno konsoli zamyka sie samo)
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
