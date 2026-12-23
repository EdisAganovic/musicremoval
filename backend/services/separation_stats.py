"""
Separation run statistics: how long each model took for how much audio.

Every finished separation is recorded (model, media length, processing time) in
data/separation_stats.json. The first time the file is needed it is seeded from the
runs already stored in the library, so estimates work from day one.
Estimates are the median of seconds-of-work per second-of-media for the same model.
"""
import json
import os
import threading
import time
from statistics import median

from core.constants import DATA_DIR

STATS_FILE = os.path.join(DATA_DIR, "separation_stats.json")
MAX_RECORDS = 500
_lock = threading.Lock()
_records = None  # loaded lazily


def parse_duration(value) -> float:
    """'1:05:49', '3:17', 125 or '125.5' -> seconds."""
    if value in (None, "", "N/A"):
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    try:
        parts = [float(p) for p in str(value).split(":")]
    except ValueError:
        return 0.0
    seconds = 0.0
    for part in parts:
        seconds = seconds * 60 + part
    return seconds


def _save():
    import tempfile
    tmp_path = None
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=DATA_DIR, delete=False, suffix=".tmp") as f:
            tmp_path = f.name
            json.dump(_records[-MAX_RECORDS:], f)
        os.replace(tmp_path, STATS_FILE)
        tmp_path = None
    except OSError:
        pass
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _seed_from_library():
    seeded = []
    try:
        from config import get_full_library
        items = list(get_full_library())
        # Older installs kept run times in the legacy library.json only
        try:
            from core.constants import LIBRARY_FILE
            if os.path.exists(LIBRARY_FILE):
                with open(LIBRARY_FILE, "r", encoding="utf-8") as f:
                    legacy = json.load(f)
                if isinstance(legacy, list):
                    items.extend(legacy)
        except (OSError, ValueError):
            pass
        seen = set()
        for item in items:
            if not isinstance(item, dict):
                continue
            took = item.get("processing_time")
            media = parse_duration((item.get("metadata") or {}).get("duration"))
            if not item.get("model") or not took or took < 5 or media < 5:
                continue
            key = (item.get("task_id"), round(float(took)))
            if key in seen:
                continue
            seen.add(key)
            seeded.append({
                "model": item.get("model"),
                "tiger_target": item.get("tiger_target"),
                "media_seconds": media,
                "processing_seconds": float(took),
                "is_video": bool((item.get("metadata") or {}).get("is_video")),
                "at": item.get("end_time") or item.get("start_time") or time.time(),
            })
    except Exception:
        pass
    seeded.sort(key=lambda r: r["at"])
    return seeded


def _load():
    global _records
    if _records is not None:
        return
    if os.path.exists(STATS_FILE):
        try:
            with open(STATS_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if loaded:
                _records = loaded
                return
        except (OSError, ValueError):
            pass
    _records = _seed_from_library()
    _save()


def record_run(model, media_seconds, processing_seconds, tiger_target=None, is_video=False):
    """Called after a separation finishes successfully."""
    if not model or media_seconds < 5 or processing_seconds < 5:
        return
    with _lock:
        _load()
        _records.append({
            "model": model,
            "tiger_target": tiger_target if model == "tiger" else None,
            "media_seconds": float(media_seconds),
            "processing_seconds": float(processing_seconds),
            "is_video": bool(is_video),
            "at": time.time(),
        })
        _save()


def _ratios(model, tiger_target=None):
    pool = [r for r in _records if r.get("model") == model]
    if model == "tiger" and tiger_target:
        same_target = [r for r in pool if r.get("tiger_target") == tiger_target]
        if len(same_target) >= 2:
            pool = same_target
    pool = pool[-20:]
    return [r["processing_seconds"] / r["media_seconds"] for r in pool if r.get("media_seconds")], pool


def estimate(model, media_seconds, tiger_target=None):
    """Expected processing time for a file, or None when this model has no history."""
    with _lock:
        _load()
        ratios, pool = _ratios(model, tiger_target)
    if not ratios or media_seconds <= 0:
        return None
    ratios.sort()
    typical = median(ratios)
    low = ratios[len(ratios) // 4]
    high = ratios[(3 * len(ratios)) // 4]
    return {
        "seconds": round(typical * media_seconds),
        "low": round(low * media_seconds),
        "high": round(high * media_seconds),
        "based_on": len(ratios),
    }


def summary():
    """Per-model history for the UI, with typical times for a 1 hour and a 2 hour file."""
    with _lock:
        _load()
        models = sorted({r.get("model") for r in _records if r.get("model")})
        out = []
        for model in models:
            ratios, pool = _ratios(model)
            if not ratios:
                continue
            ratio = median(ratios)
            out.append({
                "model": model,
                "runs": len([r for r in _records if r.get("model") == model]),
                "seconds_per_media_hour": round(ratio * 3600),
                "one_hour": round(ratio * 3600),
                "two_hours": round(ratio * 7200),
                "last": pool[-1],
            })
        return {"models": out, "total_runs": len(_records)}
