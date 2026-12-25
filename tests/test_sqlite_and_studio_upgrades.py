import asyncio
import json
import os
import sys
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes import audio_project
from services import audio_project_service
from services.sqlite_store import SQLiteStore


class SQLiteStoreTests(unittest.TestCase):
    def test_wal_mode_kv_migration_and_library_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            legacy_tasks = root / "tasks.json"
            legacy_tasks.write_text(json.dumps({"t1": {"status": "completed"}}), encoding="utf-8")

            legacy_lib = root / "library.json"
            legacy_lib.write_text(
                json.dumps([{"task_id": "t1", "result_files": ["a.mp4"], "created_at": 100.0}]),
                encoding="utf-8",
            )

            store = SQLiteStore(str(root / "app_state.db"))
            try:
                conn = store._get_conn()
                mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
                self.assertEqual(mode.lower(), "wal")

                migrated_tasks = store.get_kv("tasks", {}, str(legacy_tasks))
                self.assertEqual(migrated_tasks["t1"]["status"], "completed")

                store.set_kv("tasks", {"t2": {"status": "processing"}})
                self.assertEqual(store.get_kv("tasks", {})["t2"]["status"], "processing")

                migrated_lib = store.get_library(str(legacy_lib))
                self.assertEqual(len(migrated_lib), 1)
                self.assertEqual(migrated_lib[0]["task_id"], "t1")

                store.replace_library([{"task_id": "t2", "result_files": ["b.mp4"], "created_at": 200.0}])
                self.assertEqual(store.get_library()[0]["task_id"], "t2")
            finally:
                store.close()


class StudioPeakCacheAndLufsTests(unittest.TestCase):
    def test_peak_caching_and_lufs_normalization(self):
        with tempfile.TemporaryDirectory() as tmp, chdir(tmp):
            p_dir = Path("projects") / "proj_lufs"
            stems_dir = p_dir / "stems"
            stems_dir.mkdir(parents=True)

            wav_path = stems_dir / "voice.wav"
            sr = 16000
            t = np.arange(sr * 2, dtype=np.float32) / sr
            quiet = 0.03 * np.sin(2.0 * np.pi * 440.0 * t)
            sf.write(wav_path, np.column_stack([quiet, quiet]), sr, subtype="PCM_16")

            project = {
                "id": "proj_lufs",
                "name": "LUFS Test",
                "tracks": [
                    {
                        "id": "tr_1",
                        "name": "Voice",
                        "file_path": str(wav_path),
                        "audio_url": "/projects/proj_lufs/stems/voice.wav",
                        "peaks": {"min": [], "max": []},
                    }
                ],
            }
            (p_dir / "project.json").write_text(json.dumps(project), encoding="utf-8")

            # First call computes and writes peaks_cache.json
            peaks1 = audio_project_service.compute_audio_peaks(str(wav_path))
            cache_file = p_dir / "peaks_cache.json"
            self.assertTrue(cache_file.exists())
            peaks2 = audio_project_service.compute_audio_peaks(str(wav_path))
            self.assertEqual(peaks1, peaks2)

            # LUFS normalization increases RMS toward -14 LUFS and refreshes peaks
            orig_rms = float(np.sqrt(np.mean(np.square(quiet))))
            with patch.object(audio_project_service, "PROJECTS_DIR", str(Path(tmp) / "projects")):
                res = asyncio.run(
                    audio_project.normalize_track("proj_lufs", "tr_1", mode="lufs", target_lufs=-14.0)
                )
            self.assertEqual(res["status"], "normalized")
            self.assertEqual(res["mode"], "lufs")

            norm_audio, _ = sf.read(res["project"]["tracks"][0]["file_path"], dtype="float32")
            new_rms = float(np.sqrt(np.mean(np.square(norm_audio))))
            self.assertGreater(new_rms, orig_rms * 2.0)


if __name__ == "__main__":
    unittest.main()
