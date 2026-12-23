"""
Separation API Routes - handles vocal separation using Demucs/Spleeter.
"""
import os
import time
import uuid
import asyncio
from fastapi import APIRouter, BackgroundTasks, UploadFile, File, HTTPException, Form
from typing import List, Optional

from config import tasks, add_notification, log_console, get_full_library, save_to_library
from models import SeparateRequest, FolderScanRequest, FileListScanRequest, FolderQueueProcessRequest
from services.separation_service import enqueue_separation, run_separation
from core.constants import (
    DEFAULT_MODEL,
    DEFAULT_ROFORMER_MODEL,
    DEFAULT_TIGER_TARGET,
    DEFAULT_TIGER_OVERLAP,
    DOWNLOAD_DIR,
    NOMUSIC_DIR,
)

router = APIRouter(prefix="/api", tags=["separation"])


def _create_separation_task(background_tasks: BackgroundTasks, file_path: str, filename: str,
                             metadata: dict, model: str, skip_video_encoding: bool, current_step: str,
                             roformer_model: str = DEFAULT_ROFORMER_MODEL,
                             tiger_target: str = DEFAULT_TIGER_TARGET, tiger_overlap: int = DEFAULT_TIGER_OVERLAP,
                             tiger_batch_size: int = 8, roformer_batch_size: int = 4, demucs_jobs: int = 2,
                             duration: int = None, export_instrumental: bool = False, remove_silence: bool = False,
                             super_keyframe: bool = False, resolution: str = "1080p", skip_docker_image: bool = True):
    """
    Shared bookkeeping for starting a single-file separation: creates the
    batch-parent task (for consistent UI polling across single/batch runs),
    the individual task entry, persists them, and schedules enqueue_separation.
    Used by both /separate (upload) and /separate-file (existing file).
    """
    from colorama import Fore, Style
    from services.persistence import save_tasks_sync

    task_id = str(uuid.uuid4())
    batch_id = str(uuid.uuid4())

    tasks[batch_id] = {
        "batch": True,
        "batch_id": batch_id,
        "total_files": 1,
        "processed": 0,
        "success": 0,
        "failed": 0,
        "files": []
    }

    tasks[task_id] = {
        "task_id": task_id,
        "batch_id": batch_id,
        "status": "pending",
        "progress": 0,
        "current_step": current_step,
        "result_files": [],
        "metadata": metadata,
        "file_path": file_path,
        "type": "separation",
        "created_at": time.time()
    }
    save_tasks_sync()

    tasks[batch_id]["files"] = [{
        "task_id": task_id,
        "file": file_path,
        "filename": filename,
        "status": "pending"
    }]

    print(f"Task ID: {task_id}")
    print(f"Batch ID: {batch_id}")
    print(f"{Fore.GREEN}✓ Separation queued (Resolution: {resolution}){Style.RESET_ALL}\n")

    enqueue_separation(
        task_id=task_id, file_path=file_path, duration=duration, model=model,
        roformer_model=roformer_model,
        tiger_target=tiger_target, tiger_overlap=tiger_overlap,
        tiger_batch_size=tiger_batch_size, roformer_batch_size=roformer_batch_size, demucs_jobs=demucs_jobs,
        skip_video_encoding=skip_video_encoding, super_keyframe=super_keyframe,
        resolution=resolution,
        export_instrumental=export_instrumental, remove_silence=remove_silence,
        skip_docker_image=skip_docker_image
    )

    return task_id, batch_id


@router.post("/separate")
async def separate_audio(background_tasks: BackgroundTasks, file: UploadFile = File(...), model: str = Form(DEFAULT_MODEL), roformer_model: str = Form(DEFAULT_ROFORMER_MODEL), tiger_target: str = Form(DEFAULT_TIGER_TARGET), tiger_overlap: int = Form(DEFAULT_TIGER_OVERLAP), tiger_batch_size: int = Form(8), roformer_batch_size: int = Form(4), demucs_jobs: int = Form(2), skip_video_encoding: bool = Form(False), super_keyframe: bool = Form(False), resolution: str = Form("1080p"), duration: Optional[int] = Form(None), export_instrumental: bool = Form(False), remove_silence: bool = Form(False), skip_docker_image: bool = Form(True)):
    """Upload and separate vocals from an audio file."""
    from colorama import Fore, Style
    from config import sanitize_filename
    from core.constants import _PROJECT_ROOT

    allowed_exts = {
        '.mp4', '.mkv', '.webm', '.avi', '.mov', '.m4v', '.ts', '.flv',
        '.mp3', '.m4a', '.wav', '.flac', '.aac', '.ogg', '.opus', '.wma',
    }
    safe_name = sanitize_filename(file.filename or "upload.mp3")
    ext = os.path.splitext(safe_name)[1].lower()
    if ext not in allowed_exts:
        raise HTTPException(status_code=400, detail=f"Unsupported media file type: {ext or 'none'}")

    upload_dir = os.path.join(_PROJECT_ROOT, "uploads")
    os.makedirs(upload_dir, exist_ok=True)
    file_path = os.path.join(upload_dir, f"{uuid.uuid4()}_{safe_name}")

    with open(file_path, "wb") as buffer:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            buffer.write(chunk)

    # Fast initial metadata, background worker will refine it
    metadata = {"filename": file.filename, "is_video": True, "resolution": resolution}

    print(f"\n{Fore.CYAN}=== File Upload Separation ==={Style.RESET_ALL}")
    print(f"File: {file_path}")
    if duration:
        print(f"{Fore.YELLOW}Preview mode: limiting to first {duration}s{Style.RESET_ALL}")

    task_id, batch_id = _create_separation_task(
        background_tasks, file_path, file.filename, metadata,
        model, skip_video_encoding, "File queued for separation",
        roformer_model=roformer_model,
        tiger_target=tiger_target, tiger_overlap=tiger_overlap,
        tiger_batch_size=tiger_batch_size, roformer_batch_size=roformer_batch_size, demucs_jobs=demucs_jobs,
        duration=duration,
        export_instrumental=export_instrumental, remove_silence=remove_silence,
        super_keyframe=super_keyframe, resolution=resolution,
        skip_docker_image=skip_docker_image
    )

    return {"task_id": task_id, "batch_id": batch_id, "metadata": metadata}


@router.post("/separate-file")
async def separate_file(background_tasks: BackgroundTasks, payload: SeparateRequest):
    """Separate vocals from an existing file on the server."""
    from colorama import Fore, Style

    raw_path = payload.file_path or ""
    resolved_path = os.path.abspath(os.path.normpath(raw_path)) if raw_path else ""

    if not resolved_path or not os.path.exists(resolved_path):
        # Fallback check in DOWNLOAD_DIR and NOMUSIC_DIR
        base_name = os.path.basename(raw_path)
        dl_candidate = os.path.join(DOWNLOAD_DIR, base_name)
        nomusic_candidate = os.path.join(NOMUSIC_DIR, base_name)
        if os.path.exists(dl_candidate):
            resolved_path = dl_candidate
        elif os.path.exists(nomusic_candidate):
            resolved_path = nomusic_candidate
        else:
            raise HTTPException(status_code=404, detail=f"File not found: {raw_path}")

    file_path = resolved_path
    model = payload.model
    roformer_model = payload.roformer_model or DEFAULT_ROFORMER_MODEL
    tiger_target = payload.tiger_target or DEFAULT_TIGER_TARGET
    tiger_overlap = payload.tiger_overlap or DEFAULT_TIGER_OVERLAP
    tiger_batch_size = payload.tiger_batch_size or 8
    roformer_batch_size = payload.roformer_batch_size or 4
    demucs_jobs = payload.demucs_jobs or 2
    skip_video_encoding = payload.skip_video_encoding
    super_keyframe = payload.super_keyframe
    resolution = payload.resolution or "1080p"
    duration = payload.duration
    export_instrumental = payload.export_instrumental

    filename = os.path.basename(file_path)
    metadata = {"filename": filename, "is_video": True, "resolution": resolution}

    print(f"\n{Fore.CYAN}=== Single File Separation ==={Style.RESET_ALL}")
    print(f"File: {file_path}")
    if duration:
        print(f"{Fore.YELLOW}Preview mode: limiting to first {duration}s{Style.RESET_ALL}")

    task_id, batch_id = _create_separation_task(
        background_tasks, file_path, filename, metadata,
        model, skip_video_encoding, "File queued for separation",
        roformer_model=roformer_model,
        tiger_target=tiger_target, tiger_overlap=tiger_overlap,
        tiger_batch_size=tiger_batch_size, roformer_batch_size=roformer_batch_size, demucs_jobs=demucs_jobs,
        duration=duration,
        export_instrumental=export_instrumental, remove_silence=payload.remove_silence,
        super_keyframe=super_keyframe, resolution=resolution,
        skip_docker_image=payload.skip_docker_image
    )

    return {"task_id": task_id, "batch_id": batch_id, "metadata": metadata}


@router.post("/folder/scan")
async def scan_folder(payload: FolderScanRequest):
    """Scan a folder and return list of media files."""
    from colorama import Fore, Style
    from modules.module_ffmpeg import get_file_metadata
    import asyncio
    
    def perform_scan():
        print(f"\n{Fore.CYAN}=== Folder Scan Request ==={Style.RESET_ALL}")
        print(f"Folder path: {payload.folder_path}")

        if not payload.folder_path or not os.path.isdir(payload.folder_path):
            print(f"{Fore.RED}Folder not found: {payload.folder_path}{Style.RESET_ALL}")
            return None

        video_extensions = ('.mp4', '.mkv', '.mov', '.avi', '.flv', '.webm', '.wmv')
        audio_extensions = ('.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma')
        supported_extensions = video_extensions + audio_extensions

        media_files = []
        for f in os.listdir(payload.folder_path):
            if f.lower().endswith(supported_extensions):
                file_path = os.path.join(payload.folder_path, f)
                try:
                    from modules.module_processor import is_file_processed
                    metadata = get_file_metadata(file_path)
                    existing_output = is_file_processed(file_path)
                    media_files.append({
                        "id": str(uuid.uuid4()),
                        "file_path": file_path,
                        "filename": f,
                        "metadata": metadata,
                        "selected": not bool(existing_output), # Auto-deselect if already processed
                        "already_processed": bool(existing_output),
                        "output_path": existing_output
                    })
                    if existing_output:
                        print(f"  Found (ALREADY PROCESSED): {f}")
                    else:
                        print(f"  Found: {f} ({metadata.get('duration', 'N/A')})")
                except Exception as e:
                    print(f"{Fore.YELLOW}Error getting metadata for {f}: {e}{Style.RESET_ALL}")
                    media_files.append({
                        "id": str(uuid.uuid4()),
                        "file_path": file_path,
                        "filename": f,
                        "metadata": {"duration": "N/A", "resolution": "N/A"},
                        "selected": True
                    })

        print(f"Total files found: {len(media_files)}")
        return media_files

    media_files = await asyncio.to_thread(perform_scan)
    
    if media_files is None:
        raise HTTPException(status_code=404, detail="Folder not found")

    if not media_files:
        print(f"{Fore.RED}No media files found in folder{Style.RESET_ALL}")
        raise HTTPException(status_code=400, detail="No media files found in folder")

    queue_id = str(uuid.uuid4())
    tasks[queue_id] = {
        "queue": True,
        "folder": payload.folder_path,
        "files": media_files,
        "created_at": time.time()
    }

    print(f"Queue ID: {queue_id}")
    print(f"{Fore.GREEN}✓ Folder scan complete{Style.RESET_ALL}\n")

    return {
        "queue_id": queue_id,
        "folder": payload.folder_path,
        "files": media_files,
        "total_files": len(media_files)
    }


@router.post("/folder/scan-files")
async def scan_file_list(payload: FileListScanRequest):
    """
    Build a folder-queue entry directly from an explicit list of file paths
    (e.g. a multi-select in the Library tab), skipping the directory-scan step.
    Reuses the same queue/batch machinery as /folder/scan + /folder-queue/process
    so bulk separation gets the same progress tracking as folder batch processing.
    """
    from colorama import Fore, Style
    from modules.module_ffmpeg import get_file_metadata
    from modules.module_processor import is_file_processed

    def build_media_files():
        media_files = []
        for file_path in payload.file_paths:
            if not file_path or not os.path.isfile(file_path):
                print(f"{Fore.YELLOW}Skipping missing file: {file_path}{Style.RESET_ALL}")
                continue
            try:
                metadata = get_file_metadata(file_path)
                existing_output = is_file_processed(file_path)
                media_files.append({
                    "id": str(uuid.uuid4()),
                    "file_path": file_path,
                    "filename": os.path.basename(file_path),
                    "metadata": metadata,
                    "selected": True,
                    "already_processed": bool(existing_output),
                    "output_path": existing_output
                })
            except Exception as e:
                print(f"{Fore.YELLOW}Error getting metadata for {file_path}: {e}{Style.RESET_ALL}")
                media_files.append({
                    "id": str(uuid.uuid4()),
                    "file_path": file_path,
                    "filename": os.path.basename(file_path),
                    "metadata": {"duration": "N/A", "resolution": "N/A"},
                    "selected": True
                })
        return media_files

    media_files = await asyncio.to_thread(build_media_files)

    if not media_files:
        raise HTTPException(status_code=400, detail="None of the selected files could be found")

    queue_id = str(uuid.uuid4())
    tasks[queue_id] = {
        "queue": True,
        "folder": None,
        "files": media_files,
        "created_at": time.time()
    }

    print(f"{Fore.GREEN}✓ Built queue {queue_id} from {len(media_files)} selected library file(s){Style.RESET_ALL}")

    return {
        "queue_id": queue_id,
        "files": media_files,
        "total_files": len(media_files)
    }


@router.post("/folder-queue/remove")
async def remove_from_folder_queue(payload: dict):
    """Remove a specific file from the queue."""
    queue_id = payload.get("queue_id")
    file_id = payload.get("file_id")

    if not queue_id or queue_id not in tasks:
        raise HTTPException(status_code=404, detail="Queue not found")

    queue_data = tasks[queue_id]
    if not queue_data.get("queue"):
        raise HTTPException(status_code=400, detail="Not a queue task")

    queue_data["files"] = [f for f in queue_data["files"] if f["id"] != file_id]

    return {"status": "ok", "files": queue_data["files"], "total_files": len(queue_data["files"])}


@router.post("/folder-queue/process")
async def process_folder_queue(background_tasks: BackgroundTasks, payload: FolderQueueProcessRequest):
    """Start processing the selected files in the queue."""
    from colorama import Fore, Style
    
    print(f"\n{Fore.CYAN}=== Batch Processing Request ==={Style.RESET_ALL}")
    print(f"Queue ID: {payload.queue_id}")
    print(f"Model: {payload.model}")

    if not payload.queue_id or payload.queue_id not in tasks:
        print(f"{Fore.RED}Queue not found: {payload.queue_id}{Style.RESET_ALL}")
        raise HTTPException(status_code=404, detail="Queue not found")

    queue_data = tasks[payload.queue_id]
    if not queue_data.get("queue"):
        print(f"{Fore.RED}Not a queue task{Style.RESET_ALL}")
        raise HTTPException(status_code=400, detail="Not a queue task")

    # Use explicitly selected files from payload if available, else use queue's internal state
    if payload.selected_files is not None:
        selected_files = [f for f in queue_data["files"] if f["file_path"] in payload.selected_files]
    else:
        selected_files = [f for f in queue_data["files"] if f.get("selected", True)]

    print(f"Total files in queue: {len(queue_data['files'])}")
    print(f"Selected files: {len(selected_files)}")

    if not selected_files:
        print(f"{Fore.RED}No files selected{Style.RESET_ALL}")
        raise HTTPException(status_code=400, detail="No files selected for processing")

    batch_id = str(uuid.uuid4())
    batch_tasks_data = {
        "batch_id": batch_id,
        "folder": queue_data["folder"],
        "queue_id": payload.queue_id,
        "total_files": len(selected_files),
        "processed": 0,
        "success": 0,
        "failed": 0,
        "files": []
    }

    print(f"Batch ID: {batch_id}")

    tasks[batch_id] = {
        "batch": True,
        **batch_tasks_data
    }

    for file_item in selected_files:
        task_id = str(uuid.uuid4())
        file_path = file_item["file_path"]

        print(f"  - Queuing: {file_item['filename']}")

        tasks[task_id] = {
            "task_id": task_id,
            "batch_id": batch_id,
            "status": "pending",
            "progress": 0,
            "current_step": "Queued",
            "file_path": file_path,
            "type": "separation",
            "result_files": [],
            "metadata": file_item.get("metadata", {})
        }

        batch_tasks_data["files"].append({
            "task_id": task_id,
            "file": file_path,
            "filename": file_item["filename"],
            "status": "pending"
        })

        enqueue_separation(
            task_id=task_id,
            file_path=file_path,
            duration=payload.duration if hasattr(payload, 'duration') else None,
            model=payload.model,
            roformer_model=payload.roformer_model or DEFAULT_ROFORMER_MODEL,
            tiger_target=payload.tiger_target or DEFAULT_TIGER_TARGET,
            tiger_overlap=payload.tiger_overlap or DEFAULT_TIGER_OVERLAP,
            tiger_batch_size=getattr(payload, 'tiger_batch_size', 8) or 8,
            roformer_batch_size=getattr(payload, 'roformer_batch_size', 4) or 4,
            demucs_jobs=getattr(payload, 'demucs_jobs', 2) or 2,
            skip_video_encoding=payload.skip_video_encoding,
            super_keyframe=payload.super_keyframe,
            resolution=payload.resolution or "1080p",
            export_instrumental=payload.export_instrumental,
            remove_silence=payload.remove_silence,
            skip_docker_image=payload.skip_docker_image
        )

    print(f"{Fore.GREEN}✓ Batch processing queued with {len(selected_files)} files{Style.RESET_ALL}\n")

    del tasks[payload.queue_id]

    return {"batch_id": batch_id, "total_files": len(selected_files), "files": batch_tasks_data["files"]}


@router.get("/folder-queue/{queue_id}")
async def get_folder_queue(queue_id: str):
    """Get the current queue status."""
    if queue_id not in tasks:
        raise HTTPException(status_code=404, detail="Queue not found")

    queue_data = tasks[queue_id]
    if not queue_data.get("queue"):
        raise HTTPException(status_code=400, detail="Not a queue task")

    return {
        "queue_id": queue_id,
        "folder": queue_data["folder"],
        "files": queue_data["files"],
        "total_files": len(queue_data["files"])
    }


@router.get("/batch-status/{batch_id}")
async def get_batch_status(batch_id: str):
    """Get batch processing status."""
    if batch_id not in tasks:
        raise HTTPException(status_code=404, detail="Batch not found")

    batch_data = tasks[batch_id]
    if not batch_data.get("batch"):
        raise HTTPException(status_code=400, detail="Not a batch task")

    # Update status for currently active tasks
    for file_item in batch_data.get("files", []):
        task_id = file_item.get("task_id")
        if task_id in tasks:
            task = tasks[task_id]
            file_item["status"] = task.get("status", file_item["status"])
            file_item["progress"] = task.get("progress", 0)
            file_item["current_step"] = task.get("current_step", "")

    return batch_data


@router.post("/separation-queue/clear")
async def clear_queue_route():
    """Clear all pending tasks in the separation queue."""
    from services.separation_service import clear_separation_queue
    cleared = clear_separation_queue()
    return {"status": "success", "cleared_tasks": cleared}


@router.get("/separation/queue")
async def separation_queue_snapshot():
    """What is running, what is waiting, and the latest finished separations."""
    from services.separation_service import get_queue_snapshot
    return get_queue_snapshot()


@router.post("/separation/cancel/{task_id}")
async def cancel_separation(task_id: str):
    from services.separation_service import cancel_separation_task
    result = cancel_separation_task(task_id)
    if result["status"] == "not_found":
        raise HTTPException(status_code=404, detail="Separation task not found")
    return result


@router.post("/separation/clear-finished")
async def clear_finished_separations():
    """Empty the queue panel's "Recently finished" list."""
    from services.separation_service import hide_finished_from_queue_list
    return {"status": "ok", "cleared": hide_finished_from_queue_list()}


@router.get("/separation/estimate")
async def separation_estimate(model: str, duration_seconds: float = 0, tiger_target: Optional[str] = None, file_path: Optional[str] = None):
    """Expected processing time, based on earlier runs of the same model."""
    from services.separation_stats import estimate, parse_duration
    media_seconds = duration_seconds
    if not media_seconds and file_path:
        try:
            from config import get_file_metadata_cached
            meta = get_file_metadata_cached(os.path.abspath(file_path)) or {}
            media_seconds = parse_duration(meta.get("duration_seconds") or meta.get("duration"))
        except Exception:
            media_seconds = 0
    result = await asyncio.to_thread(estimate, model, media_seconds, tiger_target)
    return {"estimate": result, "media_seconds": media_seconds}


@router.get("/separation/stats")
async def separation_stats():
    """How long each model has taken in the past (for the time-estimate cards)."""
    from services.separation_stats import summary
    return await asyncio.to_thread(summary)
