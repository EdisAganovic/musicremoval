"""
SQLite (WAL mode) + thread-safe persistence layer with automatic one-time
migration from legacy data/*.json files.
"""
import os
import asyncio
import threading
import json
import time
import uuid
from datetime import datetime
from typing import Optional
from colorama import Fore, Style

from core.constants import (
    LIBRARY_FILE, QUEUE_FILE, NOTIFICATIONS_FILE,
    METADATA_CACHE_FILE, HASH_CACHE_FILE, TASKS_FILE, MAX_LOGS, MAX_NOTIFICATIONS
)
from core.state import (
    state_lock,
    tasks, tasks_lock, download_queue, download_queue_lock,
    notifications, notifications_lock, metadata_cache, metadata_cache_lock,
    hash_cache, hash_cache_lock,
    console_logs, console_logs_lock, active_downloads, active_downloads_lock
)
from services.sqlite_store import get_store
from utils.file_ops import safe_makedirs

_metadata_save_counter = 0


def init_data_directory():
    """Ensure all required directories, SQLite store, and video.json exist on startup."""
    from core.constants import DOWNLOAD_DIR, NOMUSIC_DIR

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

    # Initialize SQLite WAL store
    get_store()._get_conn()

    # Create video.json with default settings if missing
    video_config_path = os.path.join("data", "video.json")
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
    """Load tasks from SQLite (migrating legacy tasks.json on first run)."""
    async with tasks_lock:
        loaded_tasks = await asyncio.to_thread(
            get_store().get_kv, "tasks", {}, TASKS_FILE
        )
        if not isinstance(loaded_tasks, dict):
            loaded_tasks = {}

        now = time.time()
        active_tasks = {}
        for k, v in loaded_tasks.items():
            if not isinstance(v, dict):
                continue
            status = v.get("status")
            if status not in ["completed", "failed", "cancelled"]:
                v["status"] = "cancelled"
                v["current_step"] = "Cancelled (interrupted by server restart)"
                active_tasks[k] = v
            elif v.get("created_at", 0) > now - 3600:
                active_tasks[k] = v

        with state_lock:
            tasks.update(active_tasks)
        print(f"{Fore.CYAN}Loaded {len(active_tasks)} tasks from SQLite persistence{Style.RESET_ALL}")


def _persistable_tasks(tasks_copy: dict) -> dict:
    """Filter out ephemeral diagnostic-test entries (diag-*)."""
    return {k: v for k, v in tasks_copy.items() if not k.startswith("diag-")}


async def save_tasks_async():
    """Save tasks to SQLite."""
    async with tasks_lock:
        try:
            with state_lock:
                tasks_copy = _persistable_tasks(dict(tasks))
            await asyncio.to_thread(get_store().set_kv, "tasks", tasks_copy)
        except Exception as e:
            print(f"Error saving tasks: {e}")


def save_tasks_sync():
    """Save tasks to SQLite (sync version, called from background threads)."""
    try:
        with state_lock:
            tasks_copy = _persistable_tasks(dict(tasks))
        get_store().set_kv("tasks", tasks_copy)
    except Exception as e:
        print(f"Error saving tasks: {e}")


# ============== Thread-Safe Task Management Helpers ==============

async def get_task_async(task_id: str):
    async with tasks_lock:
        with state_lock:
            return tasks.get(task_id)


async def set_task_async(task_id: str, task_data: dict):
    async with tasks_lock:
        with state_lock:
            tasks[task_id] = task_data
    await save_tasks_async()


async def update_task_async(task_id: str, updates: dict):
    async with tasks_lock:
        changed = False
        with state_lock:
            if task_id in tasks:
                tasks[task_id].update(updates)
                changed = True
            elif "status" in updates:
                tasks[task_id] = updates
                changed = True
        if changed:
            await _save_tasks_internal()


async def _save_tasks_internal():
    try:
        with state_lock:
            tasks_copy = _persistable_tasks(dict(tasks))
        await asyncio.to_thread(get_store().set_kv, "tasks", tasks_copy)
    except Exception as e:
        print(f"Error saving tasks: {e}")


async def delete_task_async(task_id: str):
    async with tasks_lock:
        with state_lock:
            tasks.pop(task_id, None)
        await _save_tasks_internal()


async def get_all_tasks_async():
    async with tasks_lock:
        with state_lock:
            return dict(tasks)


async def get_active_downloads_async():
    async with active_downloads_lock:
        with state_lock:
            return dict(active_downloads)


async def set_active_download_async(task_id: str, download_data: dict):
    async with active_downloads_lock:
        with state_lock:
            active_downloads[task_id] = download_data


async def delete_active_download_async(task_id: str):
    async with active_downloads_lock:
        with state_lock:
            active_downloads.pop(task_id, None)


# ============== Library Functions ==============

def save_to_library(task_data):
    """Saves a completed task to the SQLite library (does not mutate caller's dict)."""
    task_data = dict(task_data)
    try:
        # Normalize paths and compute SHA-512 BEFORE acquiring state_lock
        # to avoid AB-BA deadlock with _hash_cache_io_lock and prevent stalling API requests.
        if "result_files" in task_data:
            task_data["result_files"] = [os.path.abspath(os.path.normpath(f)) for f in task_data["result_files"] if f]
        if "source_file" in task_data and task_data["source_file"]:
            task_data["source_file"] = os.path.abspath(os.path.normpath(task_data["source_file"]))
        if "file_path" in task_data and task_data["file_path"]:
            task_data["file_path"] = os.path.abspath(os.path.normpath(task_data["file_path"]))

        if not task_data.get("sha512"):
            first_file = (task_data.get("result_files") or [None])[0]
            if first_file and os.path.isfile(first_file):
                task_data["sha512"] = compute_file_sha512(first_file)

        new_result_path = (task_data.get("result_files") or [None])[0]
        new_result_norm = os.path.normcase(new_result_path) if new_result_path else None
        task_id = task_data.get("task_id")
        task_url = task_data.get("url")
        task_fmt = task_data.get("format")

        with state_lock:
            library = get_store().get_library(LIBRARY_FILE)
            existing_ids = {t.get("task_id") for t in library if isinstance(t, dict)}

            existing_result_path_index = -1
            if new_result_norm:
                for i, item in enumerate(library):
                    if isinstance(item, dict) and item.get("result_files") and item["result_files"][0]:
                        item_norm = os.path.normcase(os.path.abspath(os.path.normpath(item["result_files"][0])))
                        if item_norm == new_result_norm:
                            existing_result_path_index = i
                            break

            if "created_at" not in task_data:
                task_data["created_at"] = time.time()

            replaced = False
            if existing_result_path_index != -1:
                old_item = library[existing_result_path_index]
                if old_item.get("created_at"):
                    task_data["created_at"] = old_item["created_at"]
                library[existing_result_path_index] = task_data
                replaced = True
            elif task_url and task_fmt != "separation":
                for i, item in enumerate(library):
                    if (
                        isinstance(item, dict)
                        and item.get("url") == task_url
                        and item.get("format") == task_fmt
                    ):
                        if item.get("created_at"):
                            task_data["created_at"] = item["created_at"]
                        library[i] = task_data
                        replaced = True
                        break

            if not replaced and task_id not in existing_ids:
                library.insert(0, task_data)

            library = library[:500]
            get_store().replace_library(library)

        try:
            from routes.library import invalidate_library_cache
            invalidate_library_cache()
        except ImportError:
            pass
    except Exception as e:
        print(f"Error saving to library: {e}")


def get_full_library():
    """Reads all completed tasks from SQLite and prunes missing files."""
    try:
        with state_lock:
            library = get_store().get_library(LIBRARY_FILE)
            valid_items = []
            changed = False
            for item in library:
                res_files = item.get("result_files", [])
                first_path = res_files[0] if (res_files and res_files[0]) else None

                if first_path and os.path.exists(first_path):
                    valid_items.append(item)
                else:
                    if (item.get("sha512") or item.get("source_url")) and first_path:
                        valid_items.append(item)
                    else:
                        changed = True

            if changed:
                get_store().replace_library(valid_items)
                return valid_items
            return library
    except Exception:
        return []


# ============== Queue Functions ==============

def load_queue():
    with state_lock:
        loaded = get_store().get_kv("download_queue", [], QUEUE_FILE)
        download_queue.clear()
        if isinstance(loaded, list):
            # Nothing can be downloading while the queue loads: an item saved as "downloading"
            # was cut off by a restart, so it goes back to pending (partial files resume).
            for item in loaded:
                if isinstance(item, dict) and item.get("status") == "downloading":
                    item["status"] = "pending"
                    item["task_id"] = None
            # Done items older than a week leave the list on their own (files stay on disk)
            week_ago = time.time() - 7 * 24 * 3600
            loaded = [
                item for item in loaded
                if not (isinstance(item, dict) and item.get("status") == "completed"
                        and (item.get("finished_at") or item.get("added_at") or time.time()) < week_ago)
            ]
            download_queue.extend(loaded)


async def load_queue_async():
    async with download_queue_lock:
        await asyncio.to_thread(load_queue)


async def save_queue_async():
    async with download_queue_lock:
        with state_lock:
            queue_copy = list(download_queue)
        await asyncio.to_thread(get_store().set_kv, "download_queue", queue_copy)


def save_queue():
    try:
        with state_lock:
            queue_copy = list(download_queue)
        get_store().set_kv("download_queue", queue_copy)
    except Exception as e:
        print(f"Error saving queue: {e}")


# ============== Notifications Functions ==============

async def load_notifications_async():
    async with notifications_lock:
        await asyncio.to_thread(load_notifications)


def load_notifications():
    with state_lock:
        loaded = get_store().get_kv("notifications", [], NOTIFICATIONS_FILE)
        notifications.clear()
        if isinstance(loaded, list):
            notifications.extend(loaded)


async def save_notifications_async():
    async with notifications_lock:
        with state_lock:
            notifs_copy = list(notifications)
        await asyncio.to_thread(get_store().set_kv, "notifications", notifs_copy)


def save_notifications():
    try:
        with state_lock:
            notifs_copy = list(notifications)
        get_store().set_kv("notifications", notifs_copy)
    except Exception as e:
        print(f"Error saving notifications: {e}")


async def add_notification_async(type: str, title: str, message: str, data: dict = None):
    async with notifications_lock:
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
        with state_lock:
            notifications.insert(0, notification)
            while len(notifications) > MAX_NOTIFICATIONS:
                notifications.pop()
    await save_notifications_async()
    print(f"[NOTIFICATION] {type.upper()}: {title} - {message}")


def add_notification(type: str, title: str, message: str, data: dict = None):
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
    with state_lock:
        notifications.insert(0, notification)
        while len(notifications) > MAX_NOTIFICATIONS:
            notifications.pop()
    save_notifications()
    print(f"[NOTIFICATION] {type.upper()}: {title} - {message}")


# ============== Metadata Cache Functions ==============

async def load_metadata_cache_async():
    async with metadata_cache_lock:
        await asyncio.to_thread(load_metadata_cache)


def _normalize_cache_keys():
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    to_add = {}
    to_remove = []
    for key, value in list(metadata_cache.items()):
        colon_idx = key.rfind(':')
        if colon_idx == -1:
            continue
        path_part = key[:colon_idx]
        mtime_part = key[colon_idx:]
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
    with state_lock:
        loaded = get_store().get_kv("metadata_cache", {}, METADATA_CACHE_FILE)
        metadata_cache.clear()
        if isinstance(loaded, dict):
            metadata_cache.update(loaded)
        _normalize_cache_keys()
        print(f"{Fore.CYAN}Loaded metadata cache with {len(metadata_cache)} entries{Style.RESET_ALL}")


async def save_metadata_cache_async():
    async with metadata_cache_lock:
        with state_lock:
            cache_copy = dict(metadata_cache)
        await asyncio.to_thread(get_store().set_kv, "metadata_cache", cache_copy)


def save_metadata_cache():
    try:
        with state_lock:
            cache_copy = dict(metadata_cache)
        get_store().set_kv("metadata_cache", cache_copy)
    except Exception as e:
        print(f"Error saving metadata cache: {e}")


# ============== Console Log Functions ==============

async def log_console_async(message: str, level: str = "info"):
    async with console_logs_lock:
        with state_lock:
            console_logs.append({
                "message": message,
                "level": level,
                "time": datetime.now().isoformat()
            })
            if len(console_logs) > MAX_LOGS:
                console_logs.pop(0)
    print(message)


def log_console(message: str, level: str = "info"):
    with state_lock:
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
    from modules.module_ffmpeg import get_file_metadata

    abs_path = os.path.abspath(file_path)
    try:
        mtime = os.path.getmtime(abs_path)
        cache_key = f"{abs_path}:{mtime}"
    except (OSError, ValueError):
        cache_key = abs_path

    with state_lock:
        if cache_key in metadata_cache:
            return metadata_cache[cache_key]

    try:
        metadata = get_file_metadata(abs_path)
    except (OSError, IOError, RuntimeError):
        metadata = {"duration": "N/A", "resolution": "N/A", "audio_codec": "N/A", "video_codec": "N/A", "is_video": False}

    should_flush = False
    with state_lock:
        metadata_cache[cache_key] = metadata
        global _metadata_save_counter
        _metadata_save_counter += 1
        if _metadata_save_counter >= 100:
            _metadata_save_counter = 0
            should_flush = True

    if should_flush:
        save_metadata_cache()

    return metadata


# ============== SHA-512 Content Hash Cache Helpers ==============

_hash_cache_io_lock = threading.Lock()


def load_hash_cache():
    with _hash_cache_io_lock:
        with state_lock:
            hash_cache.clear()
            loaded = get_store().get_kv("hash_cache", {}, HASH_CACHE_FILE)
            if isinstance(loaded, dict):
                hash_cache.update(loaded)
            print(f"{Fore.CYAN}Loaded hash cache with {len(hash_cache)} entries{Style.RESET_ALL}")


async def load_hash_cache_async():
    await asyncio.to_thread(load_hash_cache)


def save_hash_cache():
    with _hash_cache_io_lock:
        try:
            with state_lock:
                cache_copy = dict(hash_cache)
            get_store().set_kv("hash_cache", cache_copy)
        except Exception as e:
            print(f"Error saving hash cache: {e}")


async def save_hash_cache_async():
    await asyncio.to_thread(save_hash_cache)


def compute_file_sha512(file_path: str) -> Optional[str]:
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

    with state_lock:
        if cache_key in hash_cache:
            return hash_cache[cache_key]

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

    with _hash_cache_io_lock:
        with state_lock:
            prefix = abs_path + ":"
            for stale in [k for k in hash_cache if k.startswith(prefix) and k != cache_key]:
                hash_cache.pop(stale, None)
            hash_cache[cache_key] = sha_hex

    save_hash_cache()
    return sha_hex
