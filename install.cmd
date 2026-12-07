@echo off
rem 在檔案總管雙擊這個檔案就會執行安裝（install.ps1）。
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "status=%ERRORLEVEL%"
echo.
pause
exit /b %status%
