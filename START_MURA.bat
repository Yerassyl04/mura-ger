@echo off
rem MURA: start the AI try-on engine and the website, then open the site in the browser.
rem First time only: run vton_engine\setup.bat (packages + weights). Node.js 22.13+ must be installed.
setlocal
cd /d "%~dp0"
if not exist vton_engine\.venv\Scripts\python.exe (
  echo vton_engine is not set up yet: run vton_engine\setup.bat first.
  pause
  exit /b 1
)
start "MURA - AI engine" cmd /k vton_engine\.venv\Scripts\python.exe vton_engine\server.py
start "MURA - website" cmd /k npm start
echo Waiting for the website...
powershell -NoProfile -Command "for($i=0;$i -lt 60;$i++){ try { Invoke-WebRequest http://localhost:8000 -UseBasicParsing -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep 2 } }"
start "" http://localhost:8000
echo MURA is running. Close the two MURA windows to stop it.
endlocal
