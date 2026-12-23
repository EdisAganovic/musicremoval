"""Serialize inference jobs while allowing each job's GPU workers to run together."""
from functools import wraps
import threading
import gc
import os
import shutil
import traceback

_job_lock = threading.RLock()
_cache_lock = threading.Lock()
_caches = {}
_engine = None
_local = threading.local()


def register_temp_directory(directory, parent):
    target, root = os.path.realpath(directory), os.path.realpath(parent)
    if target == root or os.path.commonpath([target, root]) != root:
        raise ValueError("Temporary GPU directory is outside its parent")
    owned = getattr(_local, "directories", None)
    if owned is not None:
        owned.append((target, root))


def register_cache(engine, release):
    with _cache_lock:
        _caches[engine] = release


def serialized_gpu_job(engine):
    def decorate(function):
        @wraps(function)
        def run(*args, **kwargs):
            global _engine
            with _job_lock:
                if _engine != engine:
                    with _cache_lock:
                        releases = [release for name, release in _caches.items() if name != engine]
                    for release in releases:
                        release()
                    gc.collect()
                    # Release allocator blocks after references to dormant models are removed.
                    import torch
                    if torch.cuda.is_available():
                        torch.cuda.empty_cache()
                    _engine = engine
                previous = getattr(_local, "directories", None)
                _local.directories = []
                try:
                    return function(*args, **kwargs)
                except BaseException:
                    for target, root in reversed(_local.directories):
                        resolved = os.path.realpath(target)
                        if resolved != root and os.path.commonpath([resolved, root]) == root:
                            shutil.rmtree(resolved, ignore_errors=True)
                    raise
                finally:
                    _local.directories = previous
        return run
    return decorate


def retry_part(function, *args, on_retry=None, **kwargs):
    """Retry only this part, once; cancellation/system exceptions propagate immediately."""
    try:
        return function(*args, **kwargs)
    except Exception as error:
        if type(error).__name__ == "SeparationCancelled":
            raise
        from services.gpu_workload_stats import mark_current_part_retry
        mark_current_part_retry()
        if on_retry:
            on_retry(error)
        traceback.clear_frames(error.__traceback__)
        error.__traceback__ = None
        error.__context__ = None
        error.__cause__ = None
    # The exception handler and its failed inference frames are gone before retry.
    gc.collect()
    import torch
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return function(*args, **kwargs)
