Unicode true
SetCompressor /SOLID lzma
!include "MUI2.nsh"

!define APPNAME "Kadr"
!ifndef VERSION
  !define VERSION "0.1.0" ; makensis -DVERSION=0.2.0 build/installer.nsi
!endif
!define SRC "../release/win-unpacked"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\pl.kadr.editor"

Name "${APPNAME} ${VERSION}"
OutFile "../release/Kadr-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Kadr"
InstallDirRegKey HKCU "Software\Kadr" "InstallDir"
RequestExecutionLevel user
BrandingText "Kadr ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileDescription" "Kadr – instalator"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "kamerais"

!define MUI_ICON "../release/.icon-ico/icon.ico"
!define MUI_UNICON "../release/.icon-ico/icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Kadr.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Polish"

Section "Kadr"
  nsExec::Exec 'taskkill /IM Kadr.exe /F'
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRC}/*"
  File "/oname=icon.ico" "../release/.icon-ico/icon.ico"
  WriteUninstaller "$INSTDIR\Odinstaluj Kadr.exe"
  CreateShortcut "$DESKTOP\Kadr.lnk" "$INSTDIR\Kadr.exe" "" "$INSTDIR\Kadr.exe" 0
  CreateShortcut "$SMPROGRAMS\Kadr.lnk" "$INSTDIR\Kadr.exe" "" "$INSTDIR\Kadr.exe" 0
  WriteRegStr HKCU "Software\Kadr" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "kamerais"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\Kadr.exe"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Odinstaluj Kadr.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM Kadr.exe /F'
  Delete "$DESKTOP\Kadr.lnk"
  Delete "$SMPROGRAMS\Kadr.lnk"
  Delete "$INSTDIR\Kadr.exe"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\Odinstaluj Kadr.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\Kadr"
SectionEnd
