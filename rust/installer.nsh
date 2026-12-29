; Дополнения к установщику Tauri: замена версии на Electron и полное удаление данных.
; Старая версия запускает обновление так: Setup.exe /S --updated --force-run
!define SML_UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall"
Var SmlOldKey

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  Push $2
  StrCpy $SmlOldKey ""
  StrCpy $0 0
  sml_next:
    EnumRegKey $1 HKCU "${SML_UNINST}" $0
    StrCmp $1 "" sml_none
    IntOp $0 $0 + 1
    StrCmp $1 "${PRODUCTNAME}" sml_next ; это мы сами
    ReadRegStr $2 HKCU "${SML_UNINST}\$1" "DisplayName"
    StrCmp $2 "${PRODUCTNAME}" 0 sml_next
  StrCpy $SmlOldKey $1
  ReadRegStr $2 HKCU "${SML_UNINST}\$1" "InstallLocation"
  ; признак версии на Electron; без него чужую папку не трогаем
  IfFileExists "$2\resources\app.asar" 0 sml_none
  nsis_tauri_utils::KillProcessCurrentUser "${MAINBINARYNAME}.exe"
  Pop $0
  Sleep 1500
  ; только свои файлы: рядом могли лежать файлы игрока
  RMDir /r "$2\resources"
  RMDir /r "$2\locales"
  Delete "$2\*.pak"
  Delete "$2\*.dll"
  Delete "$2\*.bin"
  Delete "$2\icudtl.dat"
  Delete "$2\version"
  Delete "$2\vk_swiftshader_icd.json"
  Delete "$2\LICENSE*"
  Delete "$2\${MAINBINARYNAME}.exe"
  ; та же папка и то же имя файла: ярлыки и закреплённые значки продолжают работать
  StrCpy $INSTDIR $2
  SetOutPath $INSTDIR
  sml_none:
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  StrCmp $SmlOldKey "" sml_fresh
    DeleteRegKey HKCU "${SML_UNINST}\$SmlOldKey"
    ; отметка для полного удаления: старой программы больше нет, её данные принадлежат новой
    IfFileExists "$APPDATA\${PRODUCTNAME}\*.*" 0 sml_fresh
    FileOpen $0 "$APPDATA\${PRODUCTNAME}\replaced-by-rust" w
    FileClose $0
  sml_fresh:
  ${If} ${Silent}
    ClearErrors
    ${GetOptions} $CMDLINE "--force-run" $0
    ${IfNot} ${Errors}
      Exec '"$INSTDIR\${MAINBINARYNAME}.exe"'
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Вместе с данными удалятся все сборки, миры, скриншоты и резервные копии. Вернуть их будет нельзя. Удалить?" /SD IDNO IDNO sml_keep
    IfFileExists "$APPDATA\${PRODUCTNAME}\replaced-by-rust" 0 +2
      RMDir /r "$APPDATA\${PRODUCTNAME}"
    RMDir /r "$APPDATA\${PRODUCTNAME} Rust"
    sml_keep:
  ${EndIf}
!macroend
