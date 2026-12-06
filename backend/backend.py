"""
FastAPI Backend for DemucsPleeter - Main Entry Point.

This is the main entry point that imports and mounts all route modules.
The actual business logic is in the services/ and routes/ modules.
"""
import os
import sys
import signal
import asyncio
from contextlib import asynccontextmanager

# Ensure UTF-8 stdout/stderr on Windows to handle unicode filenames safely
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

# Add backend directory to sys.path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Add project root to sys.path so modules can be imported
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Add modules folder to sys.path for inter-module imports
modules_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'modules')
sys.path.insert(0, modules_path)

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from colorama import init

# Initialize colorama
init(autoreset=True)

# ============== Startup/Shutdown Lifespan ==============

@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    """Initialize resources on startup and clean up on shutdown."""
    from config import (
        init_data_directory, load_queue, load_notifications, load_metadata_cache, load_hash_cache,
        load_tasks_async, cleanup_metadata_cache, cleanup_temp_files, log_console,
        save_queue, save_notifications, save_metadata_cache, start_cleanup_scheduler,
        save_tasks_async, stop_cleanup_scheduler
    )
    from colorama import Fore, Style
    from services.process_manager import cleanup_all_children

    print(f"\n{Fore.GREEN}{'='*60}{Style.RESET_ALL}")
    print(f"{Fore.GREEN}  DemucsPleeter Backend Starting...{Style.RESET_ALL}")
    print(f"{Fore.GREEN}{'='*60}{Style.RESET_ALL}\n")

    # Initialize data directory and create missing JSON files
    init_data_directory()

    # Ensure FFmpeg is present (custom static build for FDK-AAC)
    from modules.module_ffmpeg import download_ffmpeg
    download_ffmpeg()

    # Load persisted data
    load_queue()
    load_notifications()
    load_metadata_cache()
    load_hash_cache()
    await load_tasks_async()

    # Start background cleanup scheduler (runs every hour)
    await start_cleanup_scheduler(interval_seconds=3600)

    # Warm the library cache in the background so the first visit to the Library tab is instant
    async def _warm_library_cache():
        try:
            from routes.library import get_library
            await get_library()
        except Exception as exc:  # never let a warm-up failure affect startup
            print(f"{Fore.YELLOW}Library warm-up skipped: {exc}{Style.RESET_ALL}")

    asyncio.create_task(_warm_library_cache())

    # Slow checks run after the server is already answering requests, so the window opens sooner.
    # Each runs in its own thread: torch import (GPU info), network check (yt-dlp), disk cleanup.
    def _timed(name, fn):
        import time as _t
        started = _t.time()
        try:
            fn()
            print(f"{Fore.CYAN}[Startup] {name} finished in {_t.time() - started:.1f}s{Style.RESET_ALL}")
        except Exception as exc:  # a failed background check must never affect the app
            print(f"{Fore.YELLOW}[Startup] {name} skipped: {exc}{Style.RESET_ALL}")

    def _ffmpeg_shared_and_gpu():
        from modules.module_ffmpeg_shared import ensure_ffmpeg_shared
        from modules.module_cuda import detect_and_save_nvidia_info
        _timed("FFmpeg shared libraries", ensure_ffmpeg_shared)
        _timed("GPU detection", detect_and_save_nvidia_info)

    def _ytdlp_check():
        from modules.module_ytdlp import check_and_update_ytdlp
        _timed("yt-dlp update check", check_and_update_ytdlp)

    def _cleanup():
        _timed("Old cache cleanup", cleanup_metadata_cache)
        _timed("Temp file cleanup", cleanup_temp_files)

    for _job in (_ffmpeg_shared_and_gpu, _ytdlp_check, _cleanup):
        asyncio.create_task(asyncio.to_thread(_job))

    log_console("Backend started successfully", "success")

    print(f"\n{Fore.CYAN}API available at: http://localhost:5170{Style.RESET_ALL}")
    print(f"{Fore.CYAN}Docs available at: http://localhost:5170/docs{Style.RESET_ALL}\n")

    try:
        yield
    finally:
        log_console("Backend shutting down...", "info")

        # Kill all tracked child processes first
        cleanup_all_children(reason="app shutdown")

        # Stop background cleanup scheduler
        await stop_cleanup_scheduler()

        # Save all state
        await save_tasks_async()
        save_metadata_cache()
        save_queue()
        save_notifications()

        print(f"\n{Fore.YELLOW}{'='*60}{Style.RESET_ALL}")
        print(f"{Fore.YELLOW}  DemucsPleeter Backend Stopped{Style.RESET_ALL}")
        print(f"{Fore.YELLOW}{'='*60}{Style.RESET_ALL}\n")


# Create FastAPI app
app = FastAPI(
    title="Audio Splitter Pro API",
    description="API for vocal separation, audio studio, and media downloading",
    version="0.0.24",
    lifespan=lifespan,
)

# Enable CORS for React frontend (including local network devices)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)

# Import and mount routes
from routes.downloads import router as downloads_router
from routes.separation import router as separation_router
from routes.library import router as library_router
from routes.notifications import router as notifications_router
from routes.diagnostics import router as diagnostics_router
from routes.audio_project import router as audio_project_router
from routes.studio_export_jobs import router as studio_export_jobs_router
from routes.music_analyzer import router as music_analyzer_router
from routes.ws import router as ws_router
from fastapi.staticfiles import StaticFiles

app.include_router(downloads_router)
app.include_router(separation_router)
app.include_router(library_router)
app.include_router(notifications_router)
app.include_router(diagnostics_router)
app.include_router(audio_project_router)
app.include_router(studio_export_jobs_router)
app.include_router(music_analyzer_router)
app.include_router(ws_router)

os.makedirs("projects", exist_ok=True)
app.mount("/projects", StaticFiles(directory="projects"), name="projects")


# ============== Health Check ==============

@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {"status": "healthy", "service": "demucspleeter-backend"}


# ============== Main Entry Point ==============

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend:app", host="0.0.0.0", port=5170, reload=True)
