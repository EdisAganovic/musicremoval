"""
Thread-safe SQLite (WAL mode) persistence store for application state.

Replaces full-file JSON rewrites with atomic, crash-resilient SQLite transactions
while preserving one-time automatic migration from legacy data/*.json files.
"""
import json
import os
import sqlite3
import threading
import time
from typing import Any, Optional

from core.constants import DATA_DIR


class SQLiteStore:
    """Thread-safe SQLite WAL store for KV state and library items."""

    def __init__(self, db_path: Optional[str] = None):
        self.db_path = db_path or os.path.join(DATA_DIR, "app_state.db")
        self._lock = threading.RLock()
        self._conn: Optional[sqlite3.Connection] = None

    def _get_conn(self) -> sqlite3.Connection:
        with self._lock:
            os.makedirs(os.path.dirname(os.path.abspath(self.db_path)), exist_ok=True)
            if self._conn is None:
                conn = sqlite3.connect(
                    self.db_path,
                    check_same_thread=False,
                    timeout=30.0,
                )
                conn.execute("PRAGMA journal_mode=WAL;")
                conn.execute("PRAGMA synchronous=NORMAL;")
                conn.execute("PRAGMA busy_timeout=10000;")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS kv_store (
                        key TEXT PRIMARY KEY,
                        value_json TEXT NOT NULL,
                        updated_at REAL NOT NULL
                    );
                    """
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS library_items (
                        position INTEGER NOT NULL,
                        task_id TEXT,
                        url TEXT,
                        result_path TEXT,
                        created_at REAL,
                        data_json TEXT NOT NULL
                    );
                    """
                )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_library_task_id ON library_items(task_id);"
                )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_library_created_at ON library_items(created_at);"
                )
                conn.commit()
                self._conn = conn
            return self._conn

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    def get_kv(
        self,
        key: str,
        default: Any = None,
        legacy_json_path: Optional[str] = None,
    ) -> Any:
        with self._lock:
            conn = self._get_conn()
            row = conn.execute(
                "SELECT value_json FROM kv_store WHERE key = ?",
                (key,),
            ).fetchone()
            if row is not None:
                try:
                    return json.loads(row[0])
                except json.JSONDecodeError:
                    print(f"[SQLiteStore] Warning: corrupt JSON for key '{key}', returning default")
                    return default

            if legacy_json_path and os.path.exists(legacy_json_path) and os.path.getsize(legacy_json_path) > 0:
                try:
                    with open(legacy_json_path, "r", encoding="utf-8") as f:
                        migrated = json.load(f)
                    self.set_kv(key, migrated)
                    return migrated
                except (json.JSONDecodeError, OSError, IOError):
                    return default
            return default

    def set_kv(self, key: str, value: Any) -> None:
        now = time.time()
        with self._lock:
            payload = json.dumps(value, ensure_ascii=False)
            conn = self._get_conn()
            with conn:
                conn.execute(
                    """
                    INSERT INTO kv_store (key, value_json, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET
                        value_json = excluded.value_json,
                        updated_at = excluded.updated_at;
                    """,
                    (key, payload, now),
                )

    def get_library(self, legacy_json_path: Optional[str] = None) -> list[dict]:
        with self._lock:
            conn = self._get_conn()
            rows = conn.execute(
                "SELECT data_json FROM library_items ORDER BY position ASC"
            ).fetchall()
            if rows:
                items = []
                for (raw,) in rows:
                    try:
                        parsed = json.loads(raw)
                        if isinstance(parsed, dict):
                            items.append(parsed)
                    except json.JSONDecodeError:
                        continue
                return items

            # Check whether library was already initialized (even if empty)
            marker = conn.execute(
                "SELECT 1 FROM kv_store WHERE key = '__library_migrated__'"
            ).fetchone()
            if marker is None and legacy_json_path and os.path.exists(legacy_json_path) and os.path.getsize(legacy_json_path) > 0:
                try:
                    with open(legacy_json_path, "r", encoding="utf-8") as f:
                        legacy_items = json.load(f)
                    if isinstance(legacy_items, list):
                        clean = [item for item in legacy_items if isinstance(item, dict)]
                        self.replace_library(clean)
                        return clean
                except (json.JSONDecodeError, OSError, IOError):
                    pass
            return []

    def replace_library(self, items: list[dict]) -> None:
        rows = []
        for idx, item in enumerate(items):
            if not isinstance(item, dict):
                continue
            res_files = item.get("result_files") or []
            first_path = res_files[0] if res_files else None
            rows.append(
                (
                    idx,
                    item.get("task_id"),
                    item.get("url"),
                    first_path,
                    item.get("created_at"),
                    json.dumps(item, ensure_ascii=False),
                )
            )
        now = time.time()
        with self._lock:
            conn = self._get_conn()
            with conn:
                conn.execute("DELETE FROM library_items")
                if rows:
                    conn.executemany(
                        """
                        INSERT INTO library_items (position, task_id, url, result_path, created_at, data_json)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        rows,
                    )
                conn.execute(
                    """
                    INSERT INTO kv_store (key, value_json, updated_at)
                    VALUES ('__library_migrated__', 'true', ?)
                    ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at;
                    """,
                    (now,),
                )


_default_store = SQLiteStore()


def get_store() -> SQLiteStore:
    return _default_store
