@echo off
cd /d "%~dp0"
where py >nul 2>nul && (py serve.py & goto :eof)
where python >nul 2>nul && (python serve.py & goto :eof)
echo Nie znaleziono Pythona. Zainstaluj Pythona z python.org albo uruchom: npx http-server -p 5173
pause
