; NSIS hooks for the Windows installer (bundle.windows.nsis.installerHooks).
;
; GOAMP's P2P node runs as a separate process, goamp-node.exe. If it is still
; running when the installer copies files (an update started from the app, or
; a manual install over a running copy), Windows locks the file and the
; install stops with "Error opening file for writing". Stop it first.

!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /T /IM goamp-node.exe'
  Pop $0
  Sleep 500
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /T /IM goamp-node.exe'
  Pop $0
  Sleep 500
!macroend
