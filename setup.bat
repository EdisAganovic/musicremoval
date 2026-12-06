@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo     Audio Splitter Pro - First-time Setup
echo ==========================================
echo  Run this once on a new PC, and again after
echo  updating the app (new packages). Day to day,
echo  use run_app.bat - it starts much faster.
echo ==========================================
echo.

:: 1. uv
where uv >nul 2>nul
if errorlevel 1 (
    echo [System] 'uv' not found. Installing uv...
    powershell -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex"
    set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"
)

:: 2. Python environment
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -V >nul 2>nul
    if errorlevel 1 (
        echo [System] Existing .venv is invalid for this PC. Recreating...
        rmdir /s /q ".venv"
    )
)

if not exist ".venv\Scripts\python.exe" (
    echo [System] Creating Python 3.11 virtual environment [.venv]...
    uv venv --python 3.11
    if errorlevel 1 (
        echo [ERROR] Failed to create Python 3.11 virtual environment.
        pause
        exit /b 1
    )
)

:: 3. CUDA PyTorch
set "NEEDS_TORCH_CU128=0"
dir /b ".venv\Lib\site-packages\torch-*+cu128.dist-info" >nul 2>nul
if errorlevel 1 set "NEEDS_TORCH_CU128=1"
if not exist ".venv\Lib\site-packages\torchvision" set "NEEDS_TORCH_CU128=1"
if not exist ".venv\Lib\site-packages\torchaudio" set "NEEDS_TORCH_CU128=1"

if "%NEEDS_TORCH_CU128%"=="1" (
    if exist ".venv\Lib\site-packages\torch" (
        echo [System] Removing non-CUDA or incomplete PyTorch packages...
        uv pip uninstall torch torchvision torchaudio
    )
    echo [System] Installing CUDA 12.8 PyTorch [torch, torchvision, torchaudio]...
    uv pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu128
    if errorlevel 1 (
        echo [ERROR] Failed to install CUDA PyTorch packages.
        pause
        exit /b 1
    )
)

:: 4. Application dependencies
echo [System] Installing application dependencies into .venv...
uv pip install -e .
if errorlevel 1 (
    echo [ERROR] Failed to install Python dependencies.
    pause
    exit /b 1
)

:: 5. Frontend dependencies
if exist "frontend\package.json" (
    echo [System] Installing frontend dependencies [npm install]...
    pushd frontend
    call npm install
    if errorlevel 1 (
        popd
        echo [ERROR] Failed to install frontend dependencies.
        pause
        exit /b 1
    )
    popd
)

echo.
echo ==========================================
echo    Setup complete. Start the app with run_app.bat
echo ==========================================
echo.
pause
