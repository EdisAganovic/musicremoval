"""
Separation service - handles vocal separation using Demucs/Spleeter with FIFO Queue processing.
"""
import os
import time
import queue
import threading
from colorama import Fore, Style
from config import tasks, add_notification, log_console, get_full_library, save_to_library
from services.persistence import save_tasks_sync
from core.constants import (
    DEFAULT_MODEL,
    DEFAULT_ROFORMER_MODEL,
    DEFAULT_TIGER_TARGET,
    DEFAULT_TIGER_OVERLAP,
)

# Thread-safe FIFO separation queue
_separation_queue = queue.Queue()
_worker_lock = threading.Lock()
_worker_thread = None
_current_running_task_id = None
_cancel_requested = set()


class SeparationCancelled(Exception):
    """Raised inside the running separation when the user cancels it."""


def get_queue_snapshot():
    """Running task, waiting tasks (in order) and the most recent finished ones."""
    with _separation_queue.mutex:
        waiting_ids = [item.get("task_id") for item in list(_separation_queue.queue)]
    running_id = _current_running_task_id

    def describe(task_id, position=None):
        t = tasks.get(task_id) or {}
        meta = t.get("metadata") or {}
        from services.separation_stats import parse_duration, estimate
        started = t.get("start_time")
        media_seconds = parse_duration(meta.get("duration_seconds") or meta.get("duration"))
        est = estimate(t.get("model"), media_seconds, t.get("tiger_target")) if t.get("model") and media_seconds else None
        return {
            "task_id": task_id,
            "filename": os.path.basename(t.get("file_path") or meta.get("filename") or "") or "(unknown)",
            "status": t.get("status"),
            "progress": t.get("progress", 0),
            "current_step": t.get("current_step", ""),
            "file_path": t.get("file_path"),
            "model": t.get("model"),
            "tiger_target": t.get("tiger_target"),
            "media_seconds": media_seconds,
            "estimate_seconds": (est or {}).get("seconds"),
            "queued_at": t.get("queued_at") or t.get("created_at"),
            "started_at": started,
            "finished_at": t.get("end_time"),
            "processing_time": t.get("processing_time"),
            "result_files": t.get("result_files") or [],
            "instrumental_file": t.get("instrumental_file"),
            "error": t.get("error"),
            "position": position,
        }

    running = describe(running_id) if running_id and running_id in tasks else None
    waiting = [
        describe(tid, index + 1)
        for index, tid in enumerate(waiting_ids)
        if tid in tasks and tasks[tid].get("status") not in ("cancelled",)
    ]
    finished = [
        t for t in tasks.values()
        if isinstance(t, dict) and t.get("type") == "separation"
        and t.get("status") in ("completed", "failed", "cancelled")
        and not t.get("queue_hidden")
    ]
    finished.sort(key=lambda t: t.get("end_time") or t.get("created_at") or 0, reverse=True)
    recent = [describe(t["task_id"]) for t in finished[:8] if t.get("task_id")]
    return {"running": running, "waiting": waiting, "recent": recent}


def hide_finished_from_queue_list():
    """Takes finished, failed and cancelled jobs off the queue panel's history. The tasks themselves are kept."""
    hidden = 0
    for t in tasks.values():
        if (isinstance(t, dict) and t.get("type") == "separation"
                and t.get("status") in ("completed", "failed", "cancelled") and not t.get("queue_hidden")):
            t["queue_hidden"] = True
            hidden += 1
    if hidden:
        save_tasks_sync()
    return hidden


def cancel_separation_task(task_id: str):
    """Cancel a waiting task right away, or stop the running one (kills its ffmpeg/demucs children)."""
    t = tasks.get(task_id)
    if not t or t.get("type") != "separation":
        return {"status": "not_found"}
    if t.get("status") in ("completed", "failed", "cancelled"):
        return {"status": "already_finished"}
    if task_id == _current_running_task_id:
        _cancel_requested.add(task_id)
        t["current_step"] = "Cancelling..."
        from services.process_manager import kill_tracked_children
        kill_tracked_children("separation cancelled")
        save_tasks_sync()
        return {"status": "cancelling"}
    t["status"] = "cancelled"
    t["current_step"] = "Cancelled by user"
    batch_id = t.get("batch_id")
    if batch_id in tasks:
        tasks[batch_id]["processed"] = tasks[batch_id].get("processed", 0) + 1
        for file_item in tasks[batch_id].get("files", []):
            if file_item.get("task_id") == task_id:
                file_item["status"] = "cancelled"
        if tasks[batch_id]["processed"] >= tasks[batch_id].get("total_files", 1):
            tasks[batch_id]["status"] = "completed"
            tasks[batch_id]["current_step"] = "Finished"
    save_tasks_sync()
    return {"status": "cancelled"}


def get_current_separation_task_id():
    """Returns the task_id of the currently executing separation, or None."""
    global _current_running_task_id
    return _current_running_task_id


def get_separation_queue_length():
    """Returns the number of tasks currently waiting in the separation queue."""
    return _separation_queue.qsize()


def clear_separation_queue():
    """Drains all pending items from the separation queue."""
    cleared = 0
    while not _separation_queue.empty():
        try:
            item = _separation_queue.get_nowait()
            t_id = item.get("task_id")
            if t_id and t_id in tasks:
                tasks[t_id]["status"] = "cancelled"
                tasks[t_id]["current_step"] = "Cancelled by user"
            _separation_queue.task_done()
            cleared += 1
        except queue.Empty:
            break
    save_tasks_sync()
    return cleared


def cleanup_stale_tasks_on_boot():
    """Marks any leftover pending/processing tasks from a previous crashed/reloaded session as cancelled."""
    modified = False
    for t_id, t_data in list(tasks.items()):
        if isinstance(t_data, dict) and t_data.get("status") in ["pending", "processing"]:
            t_data["status"] = "cancelled"
            t_data["current_step"] = "Cancelled (server restarted)"
            modified = True
    modified = bool(hide_finished_from_queue_list()) or modified  # a fresh start shows a fresh list
    if modified:
        save_tasks_sync()


# Run startup cleanup
cleanup_stale_tasks_on_boot()


def enqueue_separation(task_id: str, file_path: str, duration=None, model=DEFAULT_MODEL,
                       roformer_model=DEFAULT_ROFORMER_MODEL,
                       tiger_target=DEFAULT_TIGER_TARGET, tiger_overlap=DEFAULT_TIGER_OVERLAP,
                       tiger_batch_size=8, roformer_batch_size=4, demucs_jobs=2,
                       skip_video_encoding=False, super_keyframe=False, resolution="1080p", export_instrumental=False, remove_silence=False, skip_docker_image=True):
    """
    Adds a separation task to the FIFO queue and ensures the background worker is running.
    Tasks are processed strictly one at a time to prevent GPU VRAM contention and process collisions.
    """
    global _worker_thread

    # Queue item dictionary
    item = {
        "task_id": task_id,
        "file_path": file_path,
        "duration": duration,
        "model": model,
        "roformer_model": roformer_model,
        "tiger_target": tiger_target,
        "tiger_overlap": tiger_overlap,
        "tiger_batch_size": tiger_batch_size,
        "roformer_batch_size": roformer_batch_size,
        "demucs_jobs": demucs_jobs,
        "skip_video_encoding": skip_video_encoding,
        "super_keyframe": super_keyframe,
        "resolution": resolution,
        "export_instrumental": export_instrumental,
        "remove_silence": remove_silence,
        "skip_docker_image": skip_docker_image
    }

    if task_id in tasks:
        tasks[task_id].update({
            "type": "separation",
            "model": model,
            "tiger_target": tiger_target,
            "queued_at": time.time(),
            "preview_seconds": duration,
        })

    # Enqueue and ensure worker thread is active under _worker_lock (prevents exit race)
    with _worker_lock:
        _separation_queue.put(item)
        q_len = _separation_queue.qsize()

        if _current_running_task_id is not None or q_len > 1:
            if task_id in tasks:
                tasks[task_id]["status"] = "pending"
                tasks[task_id]["current_step"] = f"Queued (waiting in line, position #{q_len})"
                save_tasks_sync()
            print(f"{Fore.CYAN}[Separation Queue] Task {task_id} queued at position #{q_len} ({os.path.basename(file_path)}){Style.RESET_ALL}")
        else:
            if task_id in tasks:
                tasks[task_id]["status"] = "pending"
                tasks[task_id]["current_step"] = "Queued"
                save_tasks_sync()

        if _worker_thread is None or not _worker_thread.is_alive():
            _worker_thread = threading.Thread(target=_separation_worker_loop, daemon=True, name="SeparationWorker")
            _worker_thread.start()


def _separation_worker_loop():
    """
    Continuous worker loop that pulls separation tasks from the FIFO queue and processes them sequentially.
    """
    global _current_running_task_id, _worker_thread

    while True:
        try:
            # Block briefly to wait for next item or timeout to allow thread lifecycle management
            item = _separation_queue.get(timeout=3.0)
        except queue.Empty:
            # Re-check under lock so items enqueued right as we time out are never stranded
            with _worker_lock:
                if not _separation_queue.empty():
                    continue
                _current_running_task_id = None
                _worker_thread = None
                break

        task_id = item["task_id"]
        _current_running_task_id = task_id

        # Check if task was cancelled while sitting in queue
        if task_id in tasks and tasks[task_id].get("status") == "cancelled":
            print(f"{Fore.YELLOW}[Separation Queue] Skipping cancelled task {task_id}{Style.RESET_ALL}")
            _current_running_task_id = None
            _separation_queue.task_done()
            continue

        try:
            print(f"\n{Fore.GREEN}[Separation Queue] Starting execution of task {task_id} ({os.path.basename(item['file_path'])}){Style.RESET_ALL}")
            _execute_separation(
                task_id=task_id,
                file_path=item["file_path"],
                duration=item["duration"],
                model=item["model"],
                roformer_model=item.get("roformer_model", DEFAULT_ROFORMER_MODEL),
                tiger_target=item.get("tiger_target", DEFAULT_TIGER_TARGET),
                tiger_overlap=item.get("tiger_overlap", DEFAULT_TIGER_OVERLAP),
                tiger_batch_size=item.get("tiger_batch_size", 8),
                roformer_batch_size=item.get("roformer_batch_size", 4),
                demucs_jobs=item.get("demucs_jobs", 2),
                skip_video_encoding=item.get("skip_video_encoding", False),
                super_keyframe=item.get("super_keyframe", False),
                resolution=item.get("resolution", "1080p"),
                export_instrumental=item.get("export_instrumental", False),
                remove_silence=item.get("remove_silence", False),
                skip_docker_image=item.get("skip_docker_image", True)
            )
        except Exception as e:
            print(f"{Fore.RED}[Separation Queue] Unhandled exception in task {task_id}: {e}{Style.RESET_ALL}")
        finally:
            _current_running_task_id = None
            _cancel_requested.discard(task_id)
            _separation_queue.task_done()
            save_tasks_sync()


def _execute_separation(task_id: str, file_path: str, duration=None, model=DEFAULT_MODEL,
                        roformer_model=DEFAULT_ROFORMER_MODEL,
                        tiger_target=DEFAULT_TIGER_TARGET, tiger_overlap=DEFAULT_TIGER_OVERLAP,
                        tiger_batch_size=8, roformer_batch_size=4, demucs_jobs=2,
                        skip_video_encoding=False, super_keyframe=False, resolution="1080p", export_instrumental=False, remove_silence=False, skip_docker_image=True):
    """
    Internal execution of vocal separation on a single file.
    """
    from modules.module_processor import process_file
    from modules.module_ffmpeg import download_ffmpeg

    filename = os.path.basename(file_path)
    try:
        tasks[task_id]["status"] = "processing"
        tasks[task_id]["current_step"] = "Starting separation..."
        tasks[task_id]["start_time"] = time.time()

        # Update batch parent if exists
        batch_id = tasks[task_id].get("batch_id")
        if batch_id and batch_id in tasks:
            tasks[batch_id]["status"] = "processing"
            processed_count = tasks[batch_id].get("processed", 0)
            total_count = tasks[batch_id].get("total_files", 1)
            tasks[batch_id]["current_step"] = f"Processing file {processed_count + 1}/{total_count}..."

        if not download_ffmpeg():
            raise Exception("FFmpeg download failed")

        # Refine metadata in background worker
        if task_id in tasks and not tasks[task_id].get("metadata", {}).get("duration"):
            try:
                from modules.module_ffmpeg import get_file_metadata
                meta = get_file_metadata(file_path)
                if meta:
                    tasks[task_id]["metadata"] = meta
            except Exception:
                pass

        def on_progress(step, progress):
            if task_id in _cancel_requested:
                raise SeparationCancelled()
            if task_id in tasks:
                tasks[task_id]["current_step"] = step
                tasks[task_id]["progress"] = progress
                
                # Periodically save to disk (every 10%)
                if int(progress) % 10 == 0:
                    save_tasks_sync()

            # Update batch parent progress
            batch_id = tasks.get(task_id, {}).get("batch_id")
            if batch_id and batch_id in tasks:
                tasks[batch_id]["current_step"] = f"{step} ({progress}%)"
                tasks[batch_id]["progress"] = progress
                # Update file status in batch
                for file_item in tasks[batch_id].get("files", []):
                    if file_item.get("task_id") == task_id:
                        file_item["status"] = "processing"
                        file_item["progress"] = progress
                        file_item["current_step"] = step

        filename = os.path.basename(file_path)
        success_result, phase_timings, instrumental_path = process_file(
            file_path, keep_temp=False, duration=duration, progress_callback=on_progress,
            model=model, roformer_model=roformer_model,
            tiger_target=tiger_target, tiger_overlap=tiger_overlap,
            tiger_batch_size=tiger_batch_size, roformer_batch_size=roformer_batch_size, demucs_jobs=demucs_jobs,
            skip_video_encoding=skip_video_encoding, super_keyframe=super_keyframe,
            resolution=resolution,
            export_instrumental=export_instrumental, remove_silence=remove_silence,
            skip_docker_image=skip_docker_image
        )

        if success_result:
            tasks[task_id]["status"] = "completed"
            tasks[task_id]["progress"] = 100
            tasks[task_id]["current_step"] = "Separation complete"
            tasks[task_id]["end_time"] = time.time()
            tasks[task_id]["processing_time"] = tasks[task_id]["end_time"] - tasks[task_id]["start_time"]
            tasks[task_id]["timings"] = phase_timings

            # Keep the numbers so later runs can show a time estimate
            try:
                from services.separation_stats import record_run, parse_duration
                meta = tasks[task_id].get("metadata") or {}
                # Short preview runs say nothing about real speed, so they are not recorded
                if not duration:
                    media_seconds = parse_duration(meta.get("duration_seconds") or meta.get("duration"))
                    record_run(model, media_seconds, tasks[task_id]["processing_time"], tiger_target, bool(meta.get("is_video")))
            except Exception:
                pass

            save_tasks_sync()

            # Update parent batch counters
            batch_id = tasks[task_id].get("batch_id")
            if batch_id and batch_id in tasks:
                tasks[batch_id]["processed"] = tasks[batch_id].get("processed", 0) + 1
                tasks[batch_id]["success"] = tasks[batch_id].get("success", 0) + 1
                total_files = tasks[batch_id].get("total_files", 1)
                if tasks[batch_id]["processed"] >= total_files:
                    tasks[batch_id]["status"] = "completed"
                    tasks[batch_id]["current_step"] = "All files processed"
                    tasks[batch_id]["progress"] = 100
                
                # Update file status in batch
                for file_item in tasks[batch_id].get("files", []):
                    if file_item.get("task_id") == task_id:
                        file_item["status"] = "completed"
                        file_item["progress"] = 100
                        file_item["current_step"] = "Complete"

            # Find output files - relative to project root
            from core.constants import NOMUSIC_DIR
            output_dir = NOMUSIC_DIR

            # Support both audio and video filenames by stripping UUID if present
            raw_name = filename
            if "_" in raw_name and len(raw_name.split("_")[0]) == 36:
                clean_name_base = os.path.splitext("_".join(raw_name.split("_")[1:]))[0]
            else:
                clean_name_base = os.path.splitext(raw_name)[0]

            result_files = []
            if os.path.exists(output_dir):
                for f in os.listdir(output_dir):
                    if clean_name_base in f and f != filename:
                        result_files.append(os.path.join(output_dir, f))

            # Fallback to the direct return value if we couldn't find matching files via scan
            if not result_files and isinstance(success_result, str):
                result_files = [success_result]

            tasks[task_id]["result_files"] = result_files
            if instrumental_path:
                tasks[task_id]["instrumental_file"] = instrumental_path

            # Compute and include SHA-512 content hash for permanent method tracking even after renames
            from services.persistence import get_file_metadata_cached, compute_file_sha512
            file_sha512 = compute_file_sha512(result_files[0]) if result_files else None
            tasks[task_id]["sha512"] = file_sha512
            save_tasks_sync()

            # Remember where the source file was downloaded from (if it was)
            origin_url = ""
            try:
                norm_src = os.path.normcase(os.path.abspath(file_path))
                for lib_item in get_full_library():
                    lib_files = lib_item.get("result_files") or []
                    if lib_files and lib_files[0] and os.path.normcase(os.path.abspath(lib_files[0])) == norm_src:
                        origin_url = lib_item.get("source_url") or lib_item.get("url") or ""
                        break
            except Exception:
                origin_url = ""

            # Save to library
            library_entry = {
                "task_id": task_id,
                "url": origin_url,
                "source_url": origin_url,
                "title": filename,
                "result_files": result_files,
                "instrumental_file": instrumental_path,
                "status": "completed",
                "format": "separation",
                "source_file": file_path,
                "sha512": file_sha512,
                "metadata": get_file_metadata_cached(result_files[0]) if result_files else {},
                "model": model,
                "roformer_model": roformer_model,
                "tiger_target": tiger_target,
                "tiger_overlap": tiger_overlap,
                "skip_video_encoding": skip_video_encoding,
                "start_time": tasks[task_id].get("start_time"),
                "end_time": tasks[task_id].get("end_time"),
                "processing_time": tasks[task_id].get("processing_time"),
                "timings": tasks[task_id].get("timings")
            }
            save_to_library(library_entry)

            # Refresh library to ensure UI gets updated data
            get_full_library()

            add_notification(
                "success",
                "Separation Complete",
                f"Vocals separated from {filename}",
                {"task_id": task_id, "files": result_files}
            )
        elif task_id in _cancel_requested:
            _mark_cancelled(task_id)
        else:
            tasks[task_id]["status"] = "failed"
            tasks[task_id]["current_step"] = "Separation failed (process_file returned False)"
            log_console(f"Separation failed for {filename} (model={model})", "error")

            # Update parent batch counters
            batch_id = tasks[task_id].get("batch_id")
            if batch_id and batch_id in tasks:
                tasks[batch_id]["processed"] = tasks[batch_id].get("processed", 0) + 1
                tasks[batch_id]["failed"] = tasks[batch_id].get("failed", 0) + 1
                total_files = tasks[batch_id].get("total_files", 1)
                if tasks[batch_id]["processed"] >= total_files:
                    tasks[batch_id]["status"] = "completed" if tasks[batch_id]["success"] > 0 else "failed"
                    tasks[batch_id]["current_step"] = "Batch finished"
                
                # Update file status in batch
                for file_item in tasks[batch_id].get("files", []):
                    if file_item.get("task_id") == task_id:
                        file_item["status"] = "failed"
                        file_item["current_step"] = "Failed"

            add_notification("error", "Separation Failed", f"Failed to process {filename}")

    except Exception as e:
        if isinstance(e, SeparationCancelled) or task_id in _cancel_requested:
            _mark_cancelled(task_id)
            return
        import traceback
        tb = traceback.format_exc()
        error_msg = str(e) or "Unknown separation error"
        print(f"{Fore.RED}Separation error for {file_path}:\n{tb}{Style.RESET_ALL}")
        log_console(f"Separation error for {filename}: {error_msg}\n{tb}", "error")
        tasks[task_id]["status"] = "failed"
        tasks[task_id]["error"] = error_msg
        tasks[task_id]["current_step"] = f"Error: {error_msg[:100]}"

        # Update parent batch counters
        batch_id = tasks[task_id].get("batch_id")
        if batch_id and batch_id in tasks:
            tasks[batch_id]["processed"] = tasks[batch_id].get("processed", 0) + 1
            tasks[batch_id]["failed"] = tasks[batch_id].get("failed", 0) + 1
            total_files = tasks[batch_id].get("total_files", 1)
            if tasks[batch_id]["processed"] >= total_files:
                tasks[batch_id]["status"] = "completed" if tasks[batch_id]["success"] > 0 else "failed"
                tasks[batch_id]["current_step"] = "Batch finished"
            
            # Update file status in batch
            for file_item in tasks[batch_id].get("files", []):
                if file_item.get("task_id") == task_id:
                    file_item["status"] = "failed"
                    file_item["current_step"] = f"Error: {error_msg[:50]}"

        add_notification("error", "Separation Error", f"Error processing '{file_path}': {error_msg[:100]}")


def _mark_cancelled(task_id: str):
    """Final bookkeeping for a separation the user stopped."""
    t = tasks.get(task_id)
    if not t:
        return
    t["status"] = "cancelled"
    t["current_step"] = "Cancelled by user"
    t["end_time"] = time.time()
    batch_id = t.get("batch_id")
    if batch_id and batch_id in tasks:
        batch = tasks[batch_id]
        batch["processed"] = batch.get("processed", 0) + 1
        if batch["processed"] >= batch.get("total_files", 1):
            batch["status"] = "completed" if batch.get("success", 0) > 0 else "failed"
            batch["current_step"] = "Batch finished"
        for file_item in batch.get("files", []):
            if file_item.get("task_id") == task_id:
                file_item["status"] = "cancelled"
                file_item["current_step"] = "Cancelled"
    log_console(f"Separation cancelled: {os.path.basename(t.get('file_path') or '')}", "warning")
    save_tasks_sync()


def run_separation(task_id: str, file_path: str, duration=None, model="both",
                   skip_video_encoding=False, super_keyframe=False, resolution="1080p", export_instrumental=False, remove_silence=False, skip_docker_image=True):
    """
    Backwards-compatible interface. Automatically routes through the FIFO separation queue.
    """
    enqueue_separation(
        task_id=task_id,
        file_path=file_path,
        duration=duration,
        model=model,
        skip_video_encoding=skip_video_encoding,
        super_keyframe=super_keyframe,
        resolution=resolution,
        export_instrumental=export_instrumental,
        remove_silence=remove_silence,
        skip_docker_image=skip_docker_image
    )
