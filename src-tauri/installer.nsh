; What the installer of Tauri does not know about. `Mochi Mail` is the name in `main.rs` and
; `autostart.rs`. An update keeps all of it.
!define /ifndef MOCHI "Mochi Mail"

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; While Mochi can still find its tokens in the credential store.
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --forget'
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${MOCHI}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${MOCHI}"
    DeleteRegKey HKCU "Software\Classes\AppUserModelId\${BUNDLEID}"
    ${If} $DeleteAppDataCheckboxState = 1
      RmDir /r "$LOCALAPPDATA\${MOCHI}"
    ${EndIf}
  ${EndIf}
!macroend
