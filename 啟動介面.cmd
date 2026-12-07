@echo off
rem 在檔案總管雙擊就會打開 svs-video 的網頁介面。關掉這個視窗就會停止。
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || goto install
if not exist "node_modules\yaml" goto install
goto run

:install
echo 還沒安裝完成，先執行安裝程式...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -NoLink
if errorlevel 1 (
  echo 安裝失敗，請看上面的訊息。
  pause
  exit /b 1
)

:run
rem 用 PowerShell 重新讀取 PATH，剛裝好的 Node.js / FFmpeg 不用重開機也找得到。
powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User'); node bin\svs-video-ui.mjs"
pause
