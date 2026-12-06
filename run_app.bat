@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo         Audio Splitter Pro Startup
echo ==========================================
echo.

:: Setup is a separate one-time step (setup.bat), so starting is quick.
set "NEEDS_SETUP=0"
where uv >nul 2>nul
if errorlevel 1 set "NEEDS_SETUP=1"
if not exist ".venv\Scripts\python.exe" set "NEEDS_SETUP=1"
if exist "frontend\package.json" if not exist "frontend\node_modules" set "NEEDS_SETUP=1"
if "%NEEDS_SETUP%"=="1" (
    echo [System] First-time setup has not been done on this PC yet.
    echo          Run setup.bat once, then start the app again with run_app.bat.
    echo.
    pause
    exit /b 1
)

:: 1. Free port 5170 if an old backend is still running
echo [1/3] Checking Port 5170...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":5170 .*LISTENING"') do (
    echo [System] Found active process on 5170 [PID %%p]. Stopping it...
    taskkill /F /PID %%p >nul 2>nul
)

:: 2. Launch Backend
echo [2/3] Launching Backend...
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1
REM Using 'uv run --no-sync python -m uvicorn' ensures fast startup without file locking or broken exe shims.
start "AudioSplitter-Backend" cmd /k "set PYTHONIOENCODING=utf-8&& set PYTHONUTF8=1&& uv run --no-sync python -m uvicorn backend.backend:app --host 0.0.0.0 --port 5170 --reload --reload-dir backend --timeout-graceful-shutdown 3 --log-level warning"

:: 3. Launch Frontend, then open the browser as soon as both answer
echo [3/3] Launching Frontend...
if exist "frontend" (
    start "AudioSplitter-Frontend" cmd /k "cd frontend && npm run dev"
    echo Waiting for Backend and Frontend to be ready...
    powershell -NoProfile -Command "$deadline = (Get-Date).AddSeconds(120); $backendUp = $false; $frontendUp = $false; while ((Get-Date) -lt $deadline) { if (-not $backendUp) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5170/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $backendUp = $true } } catch {} }; if (-not $frontendUp) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5173' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $frontendUp = $true } } catch {} }; if ($backendUp -and $frontendUp) { Write-Host '[System] Backend and Frontend are up! Opening http://localhost:5173 ...'; Start-Process 'http://localhost:5173'; exit 0 }; Start-Sleep -Milliseconds 250 }; Write-Host '[WARN] Timed out waiting for servers. Open http://localhost:5173 manually.'"
)

echo.
echo ==========================================
echo    Startup complete! Check new windows.
echo ==========================================
echo.
pause
