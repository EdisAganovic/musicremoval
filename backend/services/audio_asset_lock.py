"""Shared reentrant lock protecting audio assets across export snapshots and edits."""
import threading

audio_asset_lock = threading.RLock()
