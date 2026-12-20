"""
WebSocket Live Events Route - streams real-time state updates to the frontend.

Replaces high-frequency HTTP polling for task progress, console logs,
notifications, and download queue updates with a single delta-pushed WebSocket.
"""
import asyncio
import json
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from core import state

router = APIRouter(prefix="/api", tags=["websocket"])

POLL_INTERVAL_SECONDS = 0.4


def _build_state_slices() -> dict:
    """Capture a thread-safe, JSON-serializable snapshot of live backend state."""
    notifs = list(state.notifications)
    unread_count = sum(1 for n in notifs if not n.get("read", False))

    logs_slice = state.console_logs[-100:]
    console_logs = list(reversed(logs_slice))

    # Shallow-copy dict items so background thread mutations cannot raise
    # RuntimeError: dictionary changed size during iteration.
    tasks_snapshot = {}
    for tid in list(state.tasks.keys()):
        task_data = state.tasks.get(tid)
        if isinstance(task_data, dict):
            tasks_snapshot[tid] = dict(task_data)

    from services.queue_service import queue_view
    queue_snapshot = queue_view(list(state.download_queue))

    return {
        "notifications": {
            "notifications": notifs,
            "unread_count": unread_count,
        },
        "console_logs": console_logs,
        "tasks": tasks_snapshot,
        "queue": {
            "items": queue_snapshot,
            "processing": bool(state.queue_processing),
        },
    }


def _fingerprint(value) -> str:
    """Deterministic serialization for delta detection."""
    return json.dumps(value, sort_keys=True, default=str, ensure_ascii=False)


@router.websocket("/ws/events")
async def websocket_events(websocket: WebSocket):
    """Stream initial state snapshot and incremental slice updates."""
    await websocket.accept()
    last_fingerprints: dict[str, str] = {}

    try:
        initial = _build_state_slices()
        for key, val in initial.items():
            last_fingerprints[key] = _fingerprint(val)

        await websocket.send_text(
            json.dumps({"type": "snapshot", "data": initial}, default=str, ensure_ascii=False)
        )

        while True:
            await asyncio.sleep(POLL_INTERVAL_SECONDS)
            current = _build_state_slices()
            changed: dict = {}

            for key, val in current.items():
                fp = _fingerprint(val)
                if fp != last_fingerprints.get(key):
                    last_fingerprints[key] = fp
                    changed[key] = val

            if changed:
                await websocket.send_text(
                    json.dumps({"type": "update", "data": changed}, default=str, ensure_ascii=False)
                )
    except WebSocketDisconnect:
        return
    except Exception:
        return
