!ifndef APP_VERSION
  !define APP_VERSION "1.0.925"
!endif
!ifndef SRC_DIR
  !define SRC_DIR ".."
!endif
!ifndef OUT_FILE
  !define OUT_FILE "agy-sidebar-v${APP_VERSION}-Setup.exe"
!endif
!ifndef EST_SIZE_KB
  !define EST_SIZE_KB 6000
!endif

!define APP_NAME "哈基米"
!define APP_FULL_NAME "哈基米 (Antigravity 側邊欄監控 × 桌面貓貓掛件)"
!define APP_PUBLISHER "AC4796"
!define APP_URL "https://github.com/AC4796/Antigravity-sidebar"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\agy-sidebar"

Unicode True
SetCompressor /SOLID lzma
RequestExecutionLevel user

!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"

Name "${APP_NAME} v${APP_VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\agy-sidebar"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
BrandingText "${APP_NAME} · Antigravity Sidebar v${APP_VERSION}"

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=1028 "ProductName" "${APP_FULL_NAME}"
VIAddVersionKey /LANG=1028 "FileDescription" "${APP_FULL_NAME} 安裝程式"
VIAddVersionKey /LANG=1028 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1028 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1028 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=1028 "LegalCopyright" "Copyright (c) ${APP_PUBLISHER}"

!define MUI_ICON "${SRC_DIR}\packaging\logo.ico"
!define MUI_UNICON "${SRC_DIR}\packaging\logo.ico"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "歡迎安裝 ${APP_NAME} v${APP_VERSION}"
!define MUI_WELCOMEPAGE_TEXT "本程式將安裝或更新 Antigravity 繁體中文監控側邊欄與 Windows 透明桌面貓貓掛件（agy-sidebar）。$\r$\n$\r$\n• 安裝位置：%USERPROFILE%\.gemini\config\plugins\agy-sidebar$\r$\n• 無須系統管理員權限、不修改 app.asar、無須開啟偵錯連接埠$\r$\n• 更新或移除皆會完整保留個人設定、語錄、自訂皮膚與音效$\r$\n$\r$\n請按「下一步」開始安裝。"

!define MUI_FINISHPAGE_TITLE "${APP_NAME} v${APP_VERSION} 安裝完成"
!define MUI_FINISHPAGE_TEXT "已將 ${APP_NAME}（agy-sidebar v${APP_VERSION}）安裝／更新至 Antigravity 外掛目錄。$\r$\n$\r$\n• 首次安裝：請於 Antigravity 的 Plugins 面板啟用「哈基米」。$\r$\n• 生效方式：請重啟 Antigravity，側邊欄與桌面貓貓掛件將同步啟動。$\r$\n• 隨時可從「已安裝的應用程式」中解除安裝（會保留個人設定）。"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "TradChinese"

Var PsExe

Function ResolvePowerShell
  ${If} ${RunningX64}
    IfFileExists "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" 0 +3
      StrCpy $PsExe "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
      Return
  ${EndIf}
  StrCpy $PsExe "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
FunctionEnd

Function un.ResolvePowerShell
  ${If} ${RunningX64}
    IfFileExists "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" 0 +3
      StrCpy $PsExe "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
      Return
  ${EndIf}
  StrCpy $PsExe "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
FunctionEnd

Function .onInit
  ${If} ${RunningX64}
    SetRegView 64
  ${EndIf}
FunctionEnd

Function un.onInit
  ${If} ${RunningX64}
    SetRegView 64
  ${EndIf}
FunctionEnd

Section "MainSection" SEC_MAIN
  SetOutPath "$INSTDIR"

  ; Remove previous staged plugin/scripts/test inside $INSTDIR to avoid stale files
  RMDir /r "$INSTDIR\plugin"
  RMDir /r "$INSTDIR\scripts"
  RMDir /r "$INSTDIR\test"

  File "${SRC_DIR}\README.md"
  File "${SRC_DIR}\install.bat"
  File "${SRC_DIR}\install.sh"
  File "${SRC_DIR}\uninstall.bat"
  File "${SRC_DIR}\uninstall.sh"

  SetOutPath "$INSTDIR\plugin"
  File /r "${SRC_DIR}\plugin\*.*"

  SetOutPath "$INSTDIR\scripts"
  File /r "${SRC_DIR}\scripts\*.*"

  SetOutPath "$INSTDIR\test"
  File /r "${SRC_DIR}\test\*.*"

  SetOutPath "$INSTDIR"
  DetailPrint "正在安裝／更新 agy-sidebar 外掛至 Antigravity..."
  Call ResolvePowerShell
  nsExec::ExecToLog '"$PsExe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\manage-plugin.ps1" -Action install'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_ICONSTOP|MB_OK "外掛安裝失敗（錯誤代碼：$0）。$\r$\n請先確認 Antigravity 未鎖定相關檔案，再重新執行安裝程式。" /SD IDOK
    Abort
  ${EndIf}

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_FULL_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "URLInfoAbout" "${APP_URL}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\Uninstall.exe,0"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" ${EST_SIZE_KB}
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

  DetailPrint "安裝完成！請重啟 Antigravity 以套用 ${APP_NAME} v${APP_VERSION}。"
SectionEnd

Section "Uninstall"
  Call un.ResolvePowerShell
  IfFileExists "$INSTDIR\scripts\manage-plugin.ps1" 0 skip_ps
    DetailPrint "正在從 Antigravity 移除 agy-sidebar 外掛（保留個人設定）..."
    nsExec::ExecToLog '"$PsExe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\manage-plugin.ps1" -Action uninstall'
    Pop $0
  skip_ps:

  RMDir /r "$INSTDIR\plugin"
  RMDir /r "$INSTDIR\scripts"
  RMDir /r "$INSTDIR\test"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\install.bat"
  Delete "$INSTDIR\install.sh"
  Delete "$INSTDIR\uninstall.bat"
  Delete "$INSTDIR\uninstall.sh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DetailPrint "已解除安裝 ${APP_NAME}，個人設定與貓貓語錄已保留。"
SectionEnd
