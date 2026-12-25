; Included by electron-builder: puts the folder of mqx in the PATH, and takes it out again (ARC-047).
!macro mqxPath ACTION
  InitPluginsDir
  File "/oname=$PLUGINSDIR\path.ps1" "${BUILD_RESOURCES_DIR}\path.ps1"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\path.ps1" ${ACTION} "$INSTDIR\resources\bin" $installMode'
  Pop $0
  ${If} $0 != 0
    DetailPrint "The PATH was not changed ($0)"
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro mqxPath add
!macroend

; An update runs the old uninstaller first, so a changed folder is no problem.
!macro customUnInstall
  !insertmacro mqxPath remove
!macroend
