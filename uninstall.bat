@echo off
setlocal
chcp 65001 >nul
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\manage-plugin.ps1" -Action uninstall %*
set "EC=%errorlevel%"
if /i not "%AGY_NO_PAUSE%"=="1" (echo "%cmdcmdline:"=%" | find /i "/c" >nul && pause)
exit /b %EC%
