"""Thread-safe, bounded snapshots of GPU file-part inference work."""
from copy import deepcopy
import os
import threading
import time
import uuid

_lock = threading.RLock()
_jobs = {}
_current = threading.local()


def mark_current_part_retry():
    current = getattr(_current, "part", None)
    if current:
        tracker, index = current
        with _lock:
            part = _jobs[tracker.id]["parts"][index]
            part["retries"] += 1
            part["progress"] = None


class GpuWorkloadStats:
    def __init__(self, model, source, parts):
        self.id = str(uuid.uuid4())
        with _lock:
            completed = [key for key, job in _jobs.items()
                         if any(p["status"] == "failed" for p in job["parts"])
                         or all(p["status"] in ("finished", "failed") for p in job["parts"])]
            for key in completed[:-4]:
                del _jobs[key]
            while len(_jobs) >= 20:
                oldest = next(iter(_jobs))
                del _jobs[oldest]
            _jobs[self.id] = {"id": self.id, "model": model, "file": os.path.basename(source),
                "pipeline_step": None,
                "parts": [{"device": device, "assigned_seconds": duration,
                           "chunk_index": idx + 1, "total_chunks": len(parts),
                           "chunk_step": "Queued",
                           "status": "queued", "progress": None, "started": None,
                           "ended": None, "retries": 0} for idx, (device, duration) in enumerate(parts)]}

    def set_pipeline_step(self, step_title: str):
        with _lock:
            if self.id in _jobs:
                _jobs[self.id]["pipeline_step"] = str(step_title) if step_title else None

    def update(self, index, progress, step=None):
        with _lock:
            part = _jobs[self.id]["parts"][index]
            if part["status"] == "running":
                part["progress"] = max(part["progress"] or 0, min(99.9, max(0, float(progress))))
            if step is not None:
                part["chunk_step"] = str(step)

    def overall_progress(self):
        with _lock:
            parts = _jobs[self.id]["parts"]
            total = sum(part["assigned_seconds"] for part in parts)
            return sum(part["assigned_seconds"] * (part["progress"] or 0) for part in parts) / total if total else 0

    def run(self, index, function, *args, **kwargs):
        previous = getattr(_current, "part", None)
        _current.part = (self, index)
        with _lock:
            part = _jobs[self.id]["parts"][index]
            part.update(status="running", chunk_step="Starting...", started=time.monotonic())
        try:
            result = function(*args, **kwargs)
        except BaseException:
            with _lock:
                part.update(status="failed", chunk_step="Failed", ended=time.monotonic())
            raise
        else:
            with _lock:
                part.update(status="finished", progress=100, chunk_step="Finished", ended=time.monotonic())
            return result
        finally:
            _current.part = previous


def recommend_gpu_split(devices):
    """Recommend a split from the latest comparable completed run, per model."""
    keys = [device.get("device_str", f"cuda:{device.get('id')}") for device in devices]
    if len(keys) != 2:
        return []
    snapshots = get_gpu_workload_stats()["jobs"]
    recommendations, seen = [], set()
    for job in reversed(snapshots):
        parts = job["parts"]
        if job["model"] in seen or len(parts) != 2 or {part["device"] for part in parts} != set(keys):
            continue
        if any(part["status"] != "finished" or part["retries"] or part["elapsed_seconds"] <= 0 or part["assigned_seconds"] < 30 for part in parts):
            continue
        speeds = {part["device"]: part["assigned_seconds"] / part["elapsed_seconds"] for part in parts}
        first = min(95, max(5, round(20 * speeds[keys[0]] / sum(speeds.values())) * 5))
        recommendations.append({"model": job["model"], "load_split": {keys[0]: first, keys[1]: 100 - first}})
        seen.add(job["model"])
    return recommendations


def update_active_pipeline_step(step_title: str):
    """Sets the active post-GPU pipeline step (e.g. Assembling chunks, Syncing audio, Normalizing, Muxing with video) on the latest active or running job."""
    with _lock:
        for job in reversed(list(_jobs.values())):
            if any(p["status"] == "running" for p in job["parts"]) or not all(
                p["status"] in ("finished", "failed") for p in job["parts"]
            ):
                job["pipeline_step"] = str(step_title) if step_title else None
                break


def get_gpu_workload_stats():
    now = time.monotonic()
    with _lock:
        jobs = deepcopy(list(_jobs.values()))
    for job in jobs:
        for part in job["parts"]:
            start, end = part.pop("started"), part.pop("ended")
            part["elapsed_seconds"] = max(0, (end or now) - start) if start is not None else 0
    return {"jobs": jobs}
