@echo off
rem MURA vton_engine: one-time setup on Windows (Python 3.12 + NVIDIA driver).
rem Creates vton_engine\.venv, installs the packages and downloads the open weights (~5 GB).
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  python -m venv .venv || goto :error
)
.venv\Scripts\python.exe -m pip install --upgrade pip || goto :error
.venv\Scripts\python.exe -m pip install -r requirements.txt || goto :error
.venv\Scripts\python.exe download_weights.py || goto :error
.venv\Scripts\python.exe prepare_dataset.py --skip-cutouts || goto :error
echo.
echo Ready. Start the engine with:  vton_engine\.venv\Scripts\python.exe vton_engine\server.py
exit /b 0
:error
echo Setup failed, see the messages above.
exit /b 1
