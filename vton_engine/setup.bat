@echo off
rem MURA vton_engine: one-time setup on Windows (Python 3.12 + NVIDIA driver).
rem Creates vton_engine\.venv, installs the packages and downloads the open weights (~5 GB).
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  python -m venv .venv || goto :error
)
.venv\Scripts\python.exe -m pip install --upgrade pip || goto :error
rem PyTorch strictly from the CUDA index first (PyPI only has CPU builds for Windows)
.venv\Scripts\python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu126 || goto :error
.venv\Scripts\python.exe -m pip install -r requirements.txt || goto :error
.venv\Scripts\python.exe -c "import torch, sys; sys.exit(0 if torch.cuda.is_available() else 1)" && goto :cuda_ok
rem a CPU-only torch of the same version was already there: replace it with the CUDA build
.venv\Scripts\python.exe -m pip install --force-reinstall --no-deps torch torchvision --index-url https://download.pytorch.org/whl/cu126 || goto :error
.venv\Scripts\python.exe -c "import torch, sys; sys.exit(0 if torch.cuda.is_available() else 1)" || goto :nocuda
:cuda_ok
.venv\Scripts\python.exe -c "import torch; print('CUDA OK:', torch.__version__, torch.cuda.get_device_name(0))"
.venv\Scripts\python.exe download_weights.py || goto :error
.venv\Scripts\python.exe prepare_dataset.py --skip-cutouts || goto :error
echo.
echo Ready. Start the engine with:  vton_engine\.venv\Scripts\python.exe vton_engine\server.py
exit /b 0
:nocuda
echo PyTorch does not see the NVIDIA GPU: update the NVIDIA driver and run setup.bat again.
exit /b 1
:error
echo Setup failed, see the messages above.
exit /b 1
