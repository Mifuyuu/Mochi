; What the installer of Tauri does not know about: the names in `main.rs` and `autostart.rs`, with the
; one until 0.2.8. An update keeps all of it.
!define /ifndef MOCHI "Mochi"
!define /ifndef MOCHI_OLD "Mochi Mail"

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
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${MOCHI_OLD}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${MOCHI}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${MOCHI_OLD}"
    DeleteRegKey HKCU "Software\Classes\AppUserModelId\${BUNDLEID}"
    ${If} $DeleteAppDataCheckboxState = 1
      RmDir /r "$LOCALAPPDATA\${MOCHI}\data"
      Delete "$LOCALAPPDATA\${MOCHI}\data.lock"
      RmDir /r "$LOCALAPPDATA\${MOCHI_OLD}"
      ; Only if nothing else is in there.
      RmDir "$LOCALAPPDATA\${MOCHI}"
    ${EndIf}
  ${EndIf}
!macroend
