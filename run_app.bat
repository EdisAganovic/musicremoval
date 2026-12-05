@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo     Audio Splitter Pro Startup Utility
echo ==========================================
echo.

:: 0. Auto-bootstrap environment on fresh PCs / clones
where uv >nul 2>nul
if errorlevel 1 (
    echo [System] 'uv' not found. Installing uv...
    powershell -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex"
    set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"
)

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

echo [System] Syncing application dependencies into .venv...
uv pip install -e .
if errorlevel 1 (
    echo [ERROR] Failed to install Python dependencies.
    pause
    exit /b 1
)

if exist "frontend\package.json" (
    if not exist "frontend\node_modules" (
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
)

:: 1. Clear the port using PowerShell (much more robust)
echo [1/4] Checking Port 5170...
powershell -Command "$p = Get-NetTCPConnection -LocalPort 5170 -ErrorAction SilentlyContinue; if ($p) { echo '[System] Found active process on 5170. Killing...'; $p | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }"

:: 2. Launch Backend
echo [2/4] Launching Backend...
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1
REM Using 'uv run --no-sync python -m uvicorn' ensures fast startup without file locking or broken exe shims.
start "AudioSplitter-Backend" cmd /k "set PYTHONIOENCODING=utf-8&& set PYTHONUTF8=1&& uv run --no-sync python -m uvicorn backend.backend:app --host 0.0.0.0 --port 5170 --reload --reload-dir backend --timeout-graceful-shutdown 3 --log-level warning"

:: 3. Launch Frontend
echo [3/4] Launching Frontend...
if exist "frontend" (
    start "AudioSplitter-Frontend" cmd /k "cd frontend && npm run dev"
    echo [4/4] Waiting for Backend and Frontend to be ready...
    powershell -NoProfile -Command "$deadline = (Get-Date).AddSeconds(120); $backendUp = $false; $frontendUp = $false; while ((Get-Date) -lt $deadline) { if (-not $backendUp) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5170/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $backendUp = $true } } catch {} }; if (-not $frontendUp) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5173' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $frontendUp = $true } } catch {} }; if ($backendUp -and $frontendUp) { Write-Host '[System] Backend and Frontend are up! Opening http://localhost:5173 ...'; Start-Process 'http://localhost:5173'; exit 0 }; Start-Sleep -Milliseconds 500 }; Write-Host '[WARN] Timed out waiting for servers. Open http://localhost:5173 manually.'"
)

echo.
echo ==========================================
echo    Startup complete! Check new windows.
echo ==========================================
echo.
pause
