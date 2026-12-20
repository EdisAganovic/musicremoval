"""
Queue service - handles download queue processing.

Up to 3 items download at the same time (a setting). A finished download that should be
separated goes to the Separation queue, so separating never holds up the next download.
"""
import asyncio
import os
import random
import time
import uuid
from colorama import Fore, Style

import core.state as state
from config import save_queue, tasks
from services.download_service import run_yt_dlp

MAX_CONCURRENCY = 3
_CONCURRENCY_KEY = "download_concurrency"


def get_download_concurrency() -> int:
    """How many items download at once (1-3); remembered between app starts."""
    value = getattr(state, "download_concurrency", None)
    if value is None:
        try:
            from services.sqlite_store import get_store
            value = get_store().get_kv(_CONCURRENCY_KEY, 1)
        except Exception:
            value = 1
        state.download_concurrency = value
    try:
        return max(1, min(MAX_CONCURRENCY, int(value)))
    except (TypeError, ValueError):
        return 1


def set_download_concurrency(value) -> int:
    try:
        value = max(1, min(MAX_CONCURRENCY, int(value)))
    except (TypeError, ValueError):
        value = 1
    state.download_concurrency = value
    try:
        from services.sqlite_store import get_store
        get_store().set_kv(_CONCURRENCY_KEY, value)
    except Exception as e:
        print(f"[Queue] Could not save download concurrency: {e}")
    return value


def _record_result(item, task_status):
    """Keep what the queue panel shows for a finished item: the file, its size and resolution, its separation."""
    if task_status.get("separation_task_id"):
        item["separation_task_id"] = task_status["separation_task_id"]
    if task_status.get("separation_error"):
        item["separation_error"] = task_status["separation_error"]
    downloaded = task_status.get("downloaded_file")
    if not downloaded:
        return
    item["file"] = downloaded
    try:
        item["file_size"] = os.path.getsize(downloaded)
    except OSError:
        pass
    resolution = (task_status.get("metadata") or {}).get("resolution") or ""
    if "x" in resolution:
        try:
            item["height"] = int(resolution.split("x")[1])
        except ValueError:
            pass


def _separation_positions():
    """task_id -> place in the Separation queue (1 = next)."""
    try:
        from services.separation_service import _separation_queue
        with _separation_queue.mutex:
            waiting = [i.get("task_id") for i in list(_separation_queue.queue)]
        return {tid: n + 1 for n, tid in enumerate(waiting)}
    except Exception:
        return {}


def queue_view(items):
    """Queue items as the panel needs them: each one handed to separation carries that separation's live state."""
    positions = None
    out = []
    for item in items:
        sep_id = item.get("separation_task_id") if isinstance(item, dict) else None
        if not sep_id:
            out.append(item)
            continue
        if positions is None:
            positions = _separation_positions()
        task = tasks.get(sep_id) or {}
        view = dict(item)
        view["separation"] = {
            "task_id": sep_id,
            "status": task.get("status") or "unknown",
            "progress": task.get("progress", 0),
            "current_step": task.get("current_step", ""),
            "position": positions.get(sep_id),
            "result_files": task.get("result_files") or [],
            "instrumental_file": task.get("instrumental_file"),
            "error": task.get("error"),
        }
        out.append(view)
    return out


async def _download_item(item):
    """Download one queue item and record how it went."""
    print(f"{Fore.GREEN}[Queue] Processing item: {item.get('title')} ({item.get('url')}){Style.RESET_ALL}")
    task_id = str(uuid.uuid4())
    item["task_id"] = task_id
    item["started_at"] = time.time()
    item.pop("finished_at", None)
    save_queue()
    try:
        await asyncio.to_thread(
            run_yt_dlp,
            task_id,
            item["url"],
            item.get("format_type", "audio"),
            item.get("format_id"),
            None,
            item.get("auto_separate", False),
            item.get("subfolder"),
            item.get("options"),
        )
        task_status = tasks.get(task_id, {})
        final_status = task_status.get("status")
        item["finished_at"] = time.time()
        _record_result(item, task_status)
        if final_status == "completed":
            item["status"] = "completed"
            item["result_files"] = task_status.get("result_files", [])
            print(f"{Fore.GREEN}[Queue] Item finished successfully: {item.get('title')}{Style.RESET_ALL}")
        elif final_status == "cancelled":
            item["status"] = "cancelled"
            print(f"{Fore.YELLOW}[Queue] Item cancelled: {item.get('title')}{Style.RESET_ALL}")
        else:
            item["status"] = "failed"
            item["error"] = task_status.get("error_reason") or task_status.get("current_step")
            print(f"{Fore.RED}[Queue] Item failed: {item.get('title')}{Style.RESET_ALL}")
    except Exception as e:
        print(f"{Fore.RED}[Queue] Error processing item {task_id}: {e}{Style.RESET_ALL}")
        item["status"] = "failed"
        item["finished_at"] = time.time()
    finally:
        save_queue()


def _next_pending():
    """Claim the next waiting item. No await in here, so two workers never take the same one."""
    for item in state.download_queue:
        if item.get("status") == "pending":
            item["status"] = "downloading"
            return item
    return None


async def _worker(number):
    if number:
        await asyncio.sleep(number * 1.5)  # do not hit the site with several requests at the same instant
    while state.queue_processing:
        item = _next_pending()
        if not item:
            return
        await _download_item(item)
        if not any(i.get("status") == "pending" for i in state.download_queue):
            return
        # Random delay between downloads (anti-bot measure); minimal safety delay otherwise
        delay = random.randint(8, 15) if state.random_delay_enabled else 2
        if state.random_delay_enabled:
            print(f"{Fore.YELLOW}Waiting {delay} seconds (Random Delay Active) before next download...{Style.RESET_ALL}")
        await asyncio.sleep(delay)


def _announce_finished(run_started):
    """One notification for the whole run: '<playlist>: 28 done, 2 failed'."""
    from config import add_notification
    finished = [i for i in state.download_queue if (i.get("finished_at") or 0) >= run_started]
    if not finished:
        return
    done = sum(1 for i in finished if i.get("status") == "completed")
    failed = sum(1 for i in finished if i.get("status") in ("failed", "cancelled"))
    groups = sorted({i.get("group") for i in finished if i.get("group")})
    name = groups[0] if len(groups) == 1 else ("Download queue" if not groups else f"{len(groups)} playlists")
    parts = [f"{done} done"] + ([f"{failed} failed"] if failed else [])
    add_notification(
        "warning" if failed else "success",
        "Queue finished",
        f"{name}: {', '.join(parts)}",
        {"kind": "queue_finished", "done": done, "failed": failed, "groups": groups},
    )


async def process_queue():
    """Process download queue items, up to the concurrency setting at a time."""

    # Check via the canonical state module so stop_queue() changes are visible
    if state.queue_processing:
        print(f"{Fore.YELLOW}[Queue] process_queue() invoked but queue is already active (state.queue_processing is True).{Style.RESET_ALL}")
        return

    state.queue_processing = True
    run_started = time.time()
    workers = get_download_concurrency()
    print(f"{Fore.CYAN}[Queue] Starting queue processing ({workers} at a time)...{Style.RESET_ALL}")

    try:
        await asyncio.gather(*(_worker(n) for n in range(workers)))
        if state.queue_processing:  # ran out of work, not paused
            print(f"{Fore.GREEN}[Queue] All queue items have finished processing.{Style.RESET_ALL}")
            _announce_finished(run_started)
    except Exception as e:
        print(f"{Fore.RED}[Queue] Unexpected loop error: {e}{Style.RESET_ALL}")
    finally:
        state.queue_processing = False
        print(f"{Fore.CYAN}[Queue] Queue processing ended (state.queue_processing = False).{Style.RESET_ALL}")
