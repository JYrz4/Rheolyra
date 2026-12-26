Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
Name "Rheolyra ${VERSION} (prueba)"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Rheolyra-Aula-Prueba"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\LEER-PRIMERO.txt"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"

Function .onInit
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP "Esta prueba requiere Windows x64 (Intel o AMD)."
    Abort
  ${EndIf}
FunctionEnd

Section "Rheolyra (prueba)"
  SetShellVarContext current
  SetOverwrite on
  !include "${INSTALL_LIST}"
  IfErrors 0 finished_files
  MessageBox MB_ICONSTOP "No se copiaron todos los archivos. Cierra Rheolyra y vuelve a instalar."
  Abort
  finished_files:
  SetOutPath "$INSTDIR"
  CreateShortcut "$SMPROGRAMS\Rheolyra (prueba).lnk" "$INSTDIR\Rheolyra.exe"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rheolyra-Aula-Prueba" "DisplayName" "Rheolyra ${VERSION} (prueba)"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rheolyra-Aula-Prueba" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rheolyra-Aula-Prueba" "DisplayVersion" "${VERSION}"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rheolyra-Aula-Prueba" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rheolyra-Aula-Prueba" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Rheolyra (prueba).lnk"
  !include "${UNINSTALL_LIST}"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rheolyra-Aula-Prueba"
SectionEnd
