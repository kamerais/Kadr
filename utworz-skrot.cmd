@echo off
rem Tworzy na pulpicie skrot "Kadr (najnowszy)", ktory uruchamia Kadr.cmd z tego folderu.
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Kadr (najnowszy).lnk'));" ^
  "$s.TargetPath=(Join-Path '%~dp0' 'Kadr.cmd'); $s.WorkingDirectory='%~dp0'; $s.Description='Kadr - pobiera najnowszy kod z repozytorium i uruchamia aplikacje';" ^
  "$ico=Join-Path '%~dp0' 'node_modules\electron\dist\electron.exe'; if (Test-Path $ico) { $s.IconLocation=$ico+',0' };" ^
  "$s.Save(); Write-Host ('Utworzono skrot: ' + (Join-Path $d 'Kadr (najnowszy).lnk'))"
pause
