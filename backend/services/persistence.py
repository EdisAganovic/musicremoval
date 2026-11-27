"""
JSON data loading and saving logic for persistence.
"""
import os
import asyncio
import threading
import json
import time
import uuid
from datetime import datetime
from typing import Dict, List, Optional
from colorama import Fore, Style

from core.constants import (
    LIBRARY_FILE, QUEUE_FILE, NOTIFICATIONS_FILE, 
    METADATA_CACHE_FILE, HASH_CACHE_FILE, TASKS_FILE, MAX_LOGS, MAX_NOTIFICATIONS
)
from core.state import (
    tasks, tasks_lock, download_queue, download_queue_lock,
    notifications, notifications_lock, metadata_cache, metadata_cache_lock,
    hash_cache, hash_cache_lock,
    console_logs, console_logs_lock, active_downloads, active_downloads_lock
)
from utils.file_ops import safe_makedirs


# Counter for time-based periodic metadata cache flushes
_metadata_save_counter = 0


def init_data_directory():
    """
    Ensure all required directories and JSON files exist on app startup.
    """
    from core.constants import DOWNLOAD_DIR, NOMUSIC_DIR

    # 1. Create required working directories
    required_dirs = [
        "data",
        DOWNLOAD_DIR,
        NOMUSIC_DIR,
        "uploads",
        "_temp",
        "_processing_intermediates",
        "pretrained_models"
    ]
    
    for d in required_dirs:
        path = os.path.abspath(d)
        if not os.path.exists(path):
            safe_makedirs(path, exist_ok=True)
            print(f"{Fore.GREEN}Created directory: {d}{Style.RESET_ALL}")

    # 2. Initialize required JSON files
    data_dir = "data"
    required_files = {
        "library.json": [],
        "download_queue.json": [],
        "notifications.json": [],
        "metadata_cache.json": {},
        "hash_cache.json": {},
        "tasks.json": {}
    }

    for filename, default_content in required_files.items():
        filepath = os.path.join(data_dir, filename)
        if not os.path.exists(filepath):
            try:
                with open(filepath, 'w', encoding='utf-8') as f:
                    json.dump(default_content, f, indent=4)
                print(f"{Fore.GREEN}Created {filepath}{Style.RESET_ALL}")
            except (OSError, IOError, TypeError) as e:
                print(f"{Fore.RED}Error creating {filepath}: {e}{Style.RESET_ALL}")

    # 3. Create video.json with default settings if missing
    video_config_path = os.path.join(data_dir, "video.json")
    if not os.path.exists(video_config_path):
        default_video_config = {
            "video": {"codec": "copy", "bitrate": None},
            "audio": {"codec": "aac", "bitrate": "192k"},
            "output": {"format": "mp4"},
            "processing": {"demucs_workers": 2}
        }
        try:
            with open(video_config_path, 'w', encoding='utf-8') as f:
                json.dump(default_video_config, f, indent=4)
            print(f"{Fore.GREEN}Created {video_config_path}{Style.RESET_ALL}")
        except (OSError, IOError, TypeError) as e:
            print(f"{Fore.RED}Error creating {video_config_path}: {e}{Style.RESET_ALL}")


# ============== Task State Persistence ==============

async def load_tasks_async():
    """Load tasks from disk on startup."""
    global tasks
    async with tasks_lock:
        if os.path.exists(TASKS_FILE) and os.path.getsize(TASKS_FILE) > 0:
            try:
                with open(TASKS_FILE, "r", encoding="utf-8") as f:
                    loaded_tasks = json.load(f)
                
                # Merge with current tasks if any exist (usually empty on startup)
                # Only load incomplete tasks (not completed/failed/cancelled)
                # OR recently completed tasks (last 5 minutes)
                now = time.time()
                active_tasks = {}
                for k, v in loaded_tasks.items():
                    status = v.get("status")
                    if status not in ["completed", "failed", "cancelled"]:
                        # Server restarted while task was in-flight; mark as cancelled so it doesn't block future downloads
                        v["status"] = "cancelled"
                        v["current_step"] = "Cancelled (interrupted by server restart)"
                        active_tasks[k] = v
                    elif v.get("created_at", 0) > now - 3600: # Keep recent for UI
                        active_tasks[k] = v
                
                tasks.update(active_tasks)
                print(f"{Fore.CYAN}Loaded {len(active_tasks)} tasks from persistence{Style.RESET_ALL}")
            except (json.JSONDecodeError, OSError, IOError) as e:
                print(f"{Fore.YELLOW}Warning: Could not load tasks: {e}{Style.RESET_ALL}")
        # If file doesn't exist, we just start with empty tasks (already initialized)


def _persistable_tasks(tasks_copy: dict) -> dict:
    """
    Filter out ephemeral diagnostic-test entries (task_id starting with
    "diag-", created by routes/diagnostics.py) so they don't pollute the
    real download/separation task history in tasks.json.
    """
    return {k: v for k, v in tasks_copy.items() if not k.startswith("diag-")}


async def save_tasks_async():
    """Save tasks to disk."""
    async with tasks_lock:
        try:
            # Copy to avoid "dictionary changed size during iteration" if another
            # thread/task mutates `tasks` while json.dump is iterating it.
            tasks_copy = _persistable_tasks(dict(tasks))
            with open(TASKS_FILE, "w", encoding="utf-8") as f:
                json.dump(tasks_copy, f, indent=4)
        except (OSError, IOError, TypeError) as e:
            print(f"Error saving tasks: {e}")


def save_tasks_sync():
    """Save tasks to disk (sync version, called from background threads)."""
    try:
        # Copy first: this runs from worker threads (asyncio.to_thread) while the
        # event loop can concurrently add/update entries in `tasks`.
        tasks_copy = _persistable_tasks(dict(tasks))
        with open(TASKS_FILE, "w", encoding="utf-8") as f:
            json.dump(tasks_copy, f, indent=4)
    except (OSError, IOError, TypeError) as e:
        print(f"Error saving tasks: {e}")


# ============== Thread-Safe Task Management Helpers ==============

async def get_task_async(task_id: str):
    """Get task by ID with lock protection."""
    async with tasks_lock:
        return tasks.get(task_id)


async def set_task_async(task_id: str, task_data: dict):
    """Set task with lock protection and persistence."""
    async with tasks_lock:
        tasks[task_id] = task_data
    await save_tasks_async()


async def update_task_async(task_id: str, updates: dict):
    """Update task fields with lock protection and persistence."""
    async with tasks_lock:
        if task_id in tasks:
            tasks[task_id].update(updates)
            # If status changed to completed/failed, ensure it's saved
            await _save_tasks_internal()
        else:
            # If task doesn't exist, create it if it has enough info
            if "status" in updates:
                tasks[task_id] = updates
                await _save_tasks_internal()

async def _save_tasks_internal():
    """Save tasks to disk - internal helper without lock (assumes caller has it)."""
    try:
        # Create a copy to avoid mutation during save, and drop diag-* entries
        tasks_copy = _persistable_tasks(dict(tasks))
        with open(TASKS_FILE, "w", encoding="utf-8") as f:
            json.dump(tasks_copy, f, indent=4)
    except (OSError, IOError, TypeError) as e:
        print(f"Error saving tasks: {e}")

async def delete_task_async(task_id: str):
    """Delete task with lock protection and persistence."""
    async with tasks_lock:
        tasks.pop(task_id, None)
        await _save_tasks_internal()


async def get_all_tasks_async():
    """Get all tasks with lock protection."""
    async with tasks_lock:
        return dict(tasks)


async def get_active_downloads_async():
    """Get active downloads with lock protection."""
    async with active_downloads_lock:
        return dict(active_downloads)


async def set_active_download_async(task_id: str, download_data: dict):
    """Set active download with lock protection."""
    async with active_downloads_lock:
        active_downloads[task_id] = download_data


async def delete_active_download_async(task_id: str):
    """Delete active download with lock protection."""
    async with active_downloads_lock:
        active_downloads.pop(task_id, None)


# ============== Library Functions ==============

def save_to_library(task_data):
    """Saves a completed task to the local JSON library (does not mutate caller's dict)."""
    task_data = dict(task_data)  # copy so we never mutate the caller's dict
    try:
        library = []
        if os.path.exists(LIBRARY_FILE) and os.path.getsize(LIBRARY_FILE) > 0:
            with open(LIBRARY_FILE, "r", encoding="utf-8") as f:
                try:
                    library = json.load(f)
                except json.JSONDecodeError:
                    print(f"Warning: {LIBRARY_FILE} was corrupted. Starting fresh.")
                    library = []

        existing_ids = {t.get("task_id") for t in library if isinstance(t, dict)}
        existing_urls = {t.get("url") for t in library if isinstance(t, dict) and t.get("url")}
        
        # New: Track by result file path to replace older versions of the same file
        existing_result_path_index = -1
        new_result_path = task_data.get("result_files", [None])[0]
        
        if new_result_path:
            for i, item in enumerate(library):
                if isinstance(item, dict) and item.get("result_files") and item["result_files"][0] == new_result_path:
                    existing_result_path_index = i
                    break

        # Copy dict to avoid mutating caller object
        task_data = dict(task_data)

        # Normalize paths in task_data before saving
        if "result_files" in task_data:
            task_data["result_files"] = [os.path.abspath(os.path.normpath(f)) for f in task_data["result_files"] if f]
        if "source_file" in task_data and task_data["source_file"]:
            task_data["source_file"] = os.path.abspath(os.path.normpath(task_data["source_file"]))
        if "file_path" in task_data and task_data["file_path"]:
            task_data["file_path"] = os.path.abspath(os.path.normpath(task_data["file_path"]))

        # Compute and persist SHA-512 content hash for reliable rename tracking
        if not task_data.get("sha512"):
            first_file = (task_data.get("result_files") or [None])[0]
            if first_file and os.path.isfile(first_file):
                task_data["sha512"] = compute_file_sha512(first_file)

        task_id = task_data.get("task_id")
        task_url = task_data.get("url")

        # Add created_at timestamp if not present
        if "created_at" not in task_data:
            task_data["created_at"] = time.time()

        # Replacement Logic
        replaced = False
        
        # 1. Replace by URL (Priority for downloads)
        if task_url and task_url in existing_urls:
            for i, item in enumerate(library):
                if item.get("url") == task_url:
                    if item.get("created_at"):
                        task_data["created_at"] = item["created_at"]
                    library[i] = task_data
                    replaced = True
                    break
        
        # 2. Replace by Result Path (Priority for separations)
        elif existing_result_path_index != -1:
            # Preserve original created_at
            old_item = library[existing_result_path_index]
            if old_item.get("created_at"):
                task_data["created_at"] = old_item["created_at"]
            library[existing_result_path_index] = task_data
            replaced = True
        
        # 3. Add new entry if NOT replaced and NOT a duplicate task_id
        if not replaced and task_id not in existing_ids:
            library.insert(0, task_data)

        library = library[:500]

        library_copy = list(library)
        with open(LIBRARY_FILE, "w", encoding="utf-8") as f:
            json.dump(library_copy, f, indent=4)

        try:
            from routes.library import invalidate_library_cache
            invalidate_library_cache()
        except ImportError:
            pass
    except (OSError, IOError, TypeError) as e:
        print(f"Error saving to library: {e}")


def get_full_library():
    """Reads all completed tasks and prunes missing files."""
    if not os.path.exists(LIBRARY_FILE) or os.path.getsize(LIBRARY_FILE) == 0:
        return []
    try:
        with open(LIBRARY_FILE, "r", encoding="utf-8") as f:
            library = json.load(f)

        valid_items = []
        changed = False
        for item in library:
            res_files = item.get("result_files", [])
            first_path = res_files[0] if (res_files and res_files[0]) else None

            if first_path and os.path.exists(first_path):
                # Backfill SHA-512 if missing so future renames can be tracked
                if not item.get("sha512") and os.path.isfile(first_path):
                    item["sha512"] = compute_file_sha512(first_path)
                    changed = True
                valid_items.append(item)
            else:
                # File path missing on disk. Keep entry if item has sha512 or separation metadata
                # so scan_library() can re-link it if the user renamed or moved the file on disk!
                if item.get("sha512") and first_path:
                    valid_items.append(item)
                else:
                    changed = True

        if changed:
            with open(LIBRARY_FILE, "w", encoding="utf-8") as f:
                json.dump(valid_items, f, indent=4)
            return valid_items

        return library
    except (json.JSONDecodeError, OSError, IOError):
        return []


# ============== Queue Functions ==============

def load_queue():
    """Loads the download queue from disk."""
    global download_queue
    if os.path.exists(QUEUE_FILE) and os.path.getsize(QUEUE_FILE) > 0:
        try:
            with open(QUEUE_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                download_queue.clear()
                download_queue.extend(loaded)
        except (json.JSONDecodeError, OSError, IOError):
            download_queue.clear()


async def load_queue_async():
    """Loads the download queue from disk with lock protection."""
    global download_queue
    async with download_queue_lock:
        if os.path.exists(QUEUE_FILE) and os.path.getsize(QUEUE_FILE) > 0:
            try:
                with open(QUEUE_FILE, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    download_queue.clear()
                    download_queue.extend(loaded)
            except (json.JSONDecodeError, OSError, IOError):
                download_queue.clear()


async def save_queue_async():
    """Saves the download queue to disk with lock protection."""
    async with download_queue_lock:
        try:
            queue_copy = list(download_queue)
            with open(QUEUE_FILE, "w", encoding="utf-8") as f:
                json.dump(queue_copy, f, indent=4)
        except (OSError, IOError, TypeError) as e:
            print(f"Error saving queue: {e}")


def save_queue():
    """Saves the download queue to disk."""
    try:
        queue_copy = list(download_queue)
        with open(QUEUE_FILE, "w", encoding="utf-8") as f:
            json.dump(queue_copy, f, indent=4)
    except (OSError, IOError, TypeError) as e:
        print(f"Error saving queue: {e}")


# ============== Notifications Functions ==============

async def load_notifications_async():
    """Loads notifications from disk with lock protection."""
    global notifications
    async with notifications_lock:
        if os.path.exists(NOTIFICATIONS_FILE) and os.path.getsize(NOTIFICATIONS_FILE) > 0:
            try:
                with open(NOTIFICATIONS_FILE, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    notifications.clear()
                    notifications.extend(loaded)
            except (json.JSONDecodeError, OSError, IOError):
                notifications.clear()


def load_notifications():
    """Loads notifications from disk."""
    global notifications
    if os.path.exists(NOTIFICATIONS_FILE) and os.path.getsize(NOTIFICATIONS_FILE) > 0:
        try:
            with open(NOTIFICATIONS_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                notifications.clear()
                notifications.extend(loaded)
        except (json.JSONDecodeError, OSError, IOError):
            notifications.clear()


async def save_notifications_async():
    """Saves notifications to disk with lock protection."""
    async with notifications_lock:
        try:
            notifs_copy = list(notifications)
            with open(NOTIFICATIONS_FILE, "w", encoding="utf-8") as f:
                json.dump(notifs_copy, f, indent=4)
        except (OSError, IOError, TypeError) as e:
            print(f"Error saving notifications: {e}")


def save_notifications():
    """Saves notifications to disk."""
    try:
        notifs_copy = list(notifications)
        with open(NOTIFICATIONS_FILE, "w", encoding="utf-8") as f:
            json.dump(notifs_copy, f, indent=4)
    except (OSError, IOError, TypeError) as e:
        print(f"Error saving notifications: {e}")


async def add_notification_async(type: str, title: str, message: str, data: dict = None):
    """Adds a new notification with lock protection."""
    async with notifications_lock:
        # Only display error and warning messages in notifications
        if type.lower() not in ["error", "warning"]:
            print(f"[{type.upper()}] (Notified to console only): {title} - {message}")
            return

        notification = {
            "id": str(uuid.uuid4()),
            "type": type,
            "title": title,
            "message": message,
            "data": data or {},
            "read": False,
            "created_at": time.time()
        }
        notifications.insert(0, notification)
        # Trim to max notifications
        while len(notifications) > MAX_NOTIFICATIONS:
            notifications.pop()
    await save_notifications_async()
    print(f"[NOTIFICATION] {type.upper()}: {title} - {message}")


def add_notification(type: str, title: str, message: str, data: dict = None):
    """Adds a new notification."""
    # Only display error and warning messages in notifications
    if type.lower() not in ["error", "warning"]:
        print(f"[{type.upper()}] (Notified to console only): {title} - {message}")
        return

    notification = {
        "id": str(uuid.uuid4()),
        "type": type,
        "title": title,
        "message": message,
        "data": data or {},
        "read": False,
        "created_at": time.time()
    }
    notifications.insert(0, notification)
    # Trim to max notifications
    while len(notifications) > MAX_NOTIFICATIONS:
        notifications.pop()
    save_notifications()
    print(f"[NOTIFICATION] {type.upper()}: {title} - {message}")


# ============== Metadata Cache Functions ==============

async def load_metadata_cache_async():
    """Loads metadata cache from disk with lock protection."""
    global metadata_cache
    async with metadata_cache_lock:
        if os.path.exists(METADATA_CACHE_FILE) and os.path.getsize(METADATA_CACHE_FILE) > 0:
            try:
                with open(METADATA_CACHE_FILE, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    metadata_cache.clear()
                    metadata_cache.update(loaded)
                _normalize_cache_keys()
                print(f"{Fore.CYAN}Loaded metadata cache with {len(metadata_cache)} entries{Style.RESET_ALL}")
            except (json.JSONDecodeError, OSError, IOError):
                metadata_cache.clear()
        else:
            metadata_cache.clear()


def _normalize_cache_keys():
    """Migrate any relative-path cache keys to absolute paths in-place."""
    # The backend CWD is the project root (one level above /backend)
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    to_add = {}
    to_remove = []
    for key, value in list(metadata_cache.items()):
        # Keys are "<path>:<mtime>"
        colon_idx = key.rfind(':')
        if colon_idx == -1:
            continue
        path_part = key[:colon_idx]
        mtime_part = key[colon_idx:]  # includes the ':'
        if not os.path.isabs(path_part):
            abs_path = os.path.normpath(os.path.join(project_root, path_part))
            new_key = abs_path + mtime_part
            if new_key != key:
                to_add[new_key] = value
                to_remove.append(key)
    for k in to_remove:
        del metadata_cache[k]
    metadata_cache.update(to_add)
    if to_remove:
        print(f"{Fore.CYAN}Migrated {len(to_remove)} relative cache keys to absolute paths{Style.RESET_ALL}")


def load_metadata_cache():
    """Loads metadata cache from disk."""
    global metadata_cache
    if os.path.exists(METADATA_CACHE_FILE) and os.path.getsize(METADATA_CACHE_FILE) > 0:
        try:
            with open(METADATA_CACHE_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                metadata_cache.clear()
                metadata_cache.update(loaded)
            _normalize_cache_keys()
            print(f"{Fore.CYAN}Loaded metadata cache with {len(metadata_cache)} entries{Style.RESET_ALL}")
        except (json.JSONDecodeError, OSError, IOError):
            metadata_cache.clear()
    else:
        metadata_cache.clear()


async def save_metadata_cache_async():
    """Saves metadata cache to disk with lock protection."""
    async with metadata_cache_lock:
        try:
            cache_copy = dict(metadata_cache)
            with open(METADATA_CACHE_FILE, "w", encoding="utf-8") as f:
                json.dump(cache_copy, f, indent=4)
        except (OSError, IOError, TypeError) as e:
            print(f"Error saving metadata cache: {e}")


def save_metadata_cache():
    """Saves metadata cache to disk."""
    try:
        cache_copy = dict(metadata_cache)
        with open(METADATA_CACHE_FILE, "w", encoding="utf-8") as f:
            json.dump(cache_copy, f, indent=4)
    except (OSError, IOError, TypeError) as e:
        print(f"Error saving metadata cache: {e}")


# ============== Console Log Functions ==============

async def log_console_async(message: str, level: str = "info"):
    """Add message to console logs with lock protection"""
    async with console_logs_lock:
        console_logs.append({
            "message": message,
            "level": level,
            "time": datetime.now().isoformat()
        })
        if len(console_logs) > MAX_LOGS:
            console_logs.pop(0)
    print(message)


def log_console(message: str, level: str = "info"):
    """Add message to console logs (sync version)"""
    console_logs.append({
        "message": message,
        "level": level,
        "time": datetime.now().isoformat()
    })
    if len(console_logs) > MAX_LOGS:
        console_logs.pop(0)
    print(message)


# ============== File Metadata Cache Helper ==============

def get_file_metadata_cached(file_path):
    """Gets file metadata using cache for fast repeated access."""
    from modules.module_ffmpeg import get_file_metadata

    # Normalize to absolute path for consistent cache keys
    abs_path = os.path.abspath(file_path)

    # Generate hash from file path + modification time for cache key
    try:
        mtime = os.path.getmtime(abs_path)
        cache_key = f"{abs_path}:{mtime}"
    except (OSError, ValueError):
        cache_key = abs_path

    # Check cache first
    if cache_key in metadata_cache:
        return metadata_cache[cache_key]

    # Not in cache, extract metadata
    try:
        metadata = get_file_metadata(abs_path)
    except (OSError, IOError, RuntimeError):
        metadata = {"duration": "N/A", "resolution": "N/A", "audio_codec": "N/A", "video_codec": "N/A", "is_video": False}

    # Save to cache
    metadata_cache[cache_key] = metadata

    # Periodically save cache (time-based flush so deletions still get saved)
    global _metadata_save_counter
    _metadata_save_counter += 1
    if _metadata_save_counter >= 100:
        _metadata_save_counter = 0
        save_metadata_cache()

    return metadata


# ============== SHA-512 Content Hash Cache Helpers ==============

_hash_cache_io_lock = threading.Lock()


def load_hash_cache():
    """Loads SHA-512 hash cache from disk."""
    with _hash_cache_io_lock:
        hash_cache.clear()
        if os.path.exists(HASH_CACHE_FILE) and os.path.getsize(HASH_CACHE_FILE) > 0:
            try:
                with open(HASH_CACHE_FILE, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict):
                    hash_cache.update(loaded)
                print(f"{Fore.CYAN}Loaded hash cache with {len(hash_cache)} entries{Style.RESET_ALL}")
            except (json.JSONDecodeError, OSError, IOError):
                pass


async def load_hash_cache_async():
    """Loads SHA-512 hash cache without blocking the event loop."""
    await asyncio.to_thread(load_hash_cache)


def save_hash_cache():
    """Saves SHA-512 hash cache to disk (thread-safe)."""
    with _hash_cache_io_lock:
        try:
            cache_copy = dict(hash_cache)
            tmp = HASH_CACHE_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(cache_copy, f)
            os.replace(tmp, HASH_CACHE_FILE)
        except (OSError, IOError, TypeError) as e:
            print(f"Error saving hash cache: {e}")


async def save_hash_cache_async():
    """Saves SHA-512 hash cache without blocking the event loop."""
    await asyncio.to_thread(save_hash_cache)


def compute_file_sha512(file_path: str) -> Optional[str]:
    """
    Computes or retrieves cached SHA-512 hex digest of a file.
    Fast chunked streaming (1MB buffers) ensures low memory footprint.
    Cached by `<abs_path>:<mtime>:<size>`.
    """
    if not file_path:
        return None
    abs_path = os.path.abspath(file_path)
    if not os.path.isfile(abs_path):
        return None

    try:
        stat = os.stat(abs_path)
        cache_key = f"{abs_path}:{stat.st_mtime}:{stat.st_size}"
    except (OSError, ValueError):
        cache_key = abs_path

    # Check memory cache
    if cache_key in hash_cache:
        return hash_cache[cache_key]

    # Calculate sha512
    import hashlib
    hasher = hashlib.sha512()
    try:
        with open(abs_path, "rb") as f:
            while chunk := f.read(1024 * 1024):
                hasher.update(chunk)
        sha_hex = hasher.hexdigest()
    except (OSError, IOError) as e:
        print(f"Error computing SHA-512 for {abs_path}: {e}")
        return None

    # Drop stale entries for this path (older mtime/size) before inserting
    with _hash_cache_io_lock:
        prefix = abs_path + ":"
        for stale in [k for k in hash_cache if k.startswith(prefix) and k != cache_key]:
            hash_cache.pop(stale, None)
        hash_cache[cache_key] = sha_hex

    # Persist right away: hashing a file is far costlier than one small JSON write
    save_hash_cache()

    return sha_hex