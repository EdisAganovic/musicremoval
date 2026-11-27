import copy
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from routes import audio_project, studio_export_jobs as routes
from services.studio_export_jobs import ExportJobCreate, StudioExportManager


class ExportQueueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.manager = StudioExportManager(self.root / "queue.json", self.root / "projects")
        self.source = self.root / "source.wav"
        signal = np.zeros((44100 * 7, 2), dtype=np.float32)
        signal[44100 * 3:44100 * 4] = .2 * np.sin(np.arange(44100)[:, None] * 2 * np.pi * 440 / 44100)
        sf.write(self.source, signal, 44100)
        self.project = {"id": "example", "name": "Example", "tracks": [{"id": "vocals", "file_path": str(self.source), "volume": 1, "pan": 0, "muted": False, "solo": False, "cuts": [], "peaks": [1]}]}
        self.loader = patch.object(audio_project, "load_project_json", return_value=self.project)
        self.loader.start()

    def tearDown(self):
        if self.manager.worker:
            self.manager.cancel()
            self.manager.worker.join(10)
        self.loader.stop()
        self.temp.cleanup()

    def spec(self, **kwargs):
        return ExportJobCreate(project_id="example", format="wav", **kwargs)

    def finish(self):
        worker = self.manager.worker
        if worker:
            worker.join(20)
            self.assertFalse(worker.is_alive(), "Export worker did not finish")

    def test_prepare_is_atomic_and_snapshot_isolated(self):
        with self.assertRaises(HTTPException):
            self.manager.prepare([self.spec(), self.spec(tracks=[{"id": "missing"}])])
        self.assertEqual(self.manager.list_jobs(), [])
        self.manager.prepare([self.spec(tracks=[{"id": "vocals", "volume": .4, "file_path": "untrusted"}])])
        self.project["tracks"][0]["volume"] = .9
        snapshot = self.manager.jobs[0]["snapshot"]["tracks"][0]
        self.assertEqual(snapshot["volume"], .4)
        self.assertNotEqual(snapshot["file_path"], str(self.source))
        self.assertTrue(Path(snapshot["file_path"]).is_file())
        self.assertEqual(Path(snapshot["file_path"]).read_bytes(), self.source.read_bytes())
        self.assertNotIn("peaks", snapshot)
        self.assertNotIn("snapshot", self.manager.list_jobs()[0])

    def test_queued_cancel_and_restart_recovery(self):
        jobs = self.manager.prepare([self.spec(), self.spec()])
        self.manager.cancel(jobs[0]["id"])
        self.manager.jobs[1].update(status="running", ready=True)
        self.manager._save()
        recovered = StudioExportManager(self.manager.jobs_file, self.manager.projects_dir)
        self.assertEqual([job["status"] for job in recovered.list_jobs()], ["cancelled", "cancelled"])
        self.assertTrue(all(not job["ready"] for job in recovered.jobs))

    def test_running_cancel_cleans_only_export_directory(self):
        entered, release = threading.Event(), threading.Event()
        def blocked_render(*args, **kwargs):
            directory = Path(kwargs["output_dir"])
            directory.mkdir(parents=True, exist_ok=True)
            (directory / "partial.wav").write_bytes(b"partial")
            entered.set()
            release.wait(5)
            kwargs["check_cancel"]()
        job = self.manager.prepare([self.spec()])[0]
        with patch.object(audio_project, "render_project_mixdown", side_effect=blocked_render):
            self.manager.start()
            self.assertTrue(entered.wait(5))
            self.assertEqual(self.manager.cancel(job["id"])["status"], "cancelling")
            release.set()
            self.finish()
        self.assertEqual(self.manager.list_jobs()[0]["status"], "cancelled")
        self.assertTrue(self.source.exists())
        self.assertFalse((self.manager.projects_dir / "example" / "exports" / job["id"]).exists())

    def test_newly_prepared_jobs_wait_for_start(self):
        entered, release = threading.Event(), threading.Event()
        real_render = audio_project.render_project_mixdown
        def blocked_render(*args, **kwargs):
            entered.set()
            release.wait(5)
            return real_render(*args, **kwargs)
        self.manager.prepare([self.spec()])
        with patch.object(audio_project, "render_project_mixdown", side_effect=blocked_render):
            self.manager.start()
            self.assertTrue(entered.wait(5))
            self.manager.prepare([self.spec()])
            release.set()
            self.finish()
        self.assertEqual([job["status"] for job in self.manager.list_jobs()], ["completed", "queued"])
        self.manager.start()
        self.finish()
        self.assertEqual(self.manager.list_jobs()[1]["status"], "completed")

    def test_real_formats_and_shared_silence_trim(self):
        original = self.source.read_bytes()
        specs = [ExportJobCreate(project_id="example", format=fmt, trim_silence=True) for fmt in ["mp3", "aac", "wav"]]
        self.manager.prepare(specs)
        self.manager.start()
        self.finish()
        jobs = self.manager.list_jobs()
        self.assertEqual([job["status"] for job in jobs], ["completed"] * 3, jobs)
        self.assertEqual([job["filename"] for job in jobs], ["mix.mp3", "mix.m4a", "mix.wav"])
        for job in jobs:
            output = self.manager.projects_dir / "example" / "exports" / job["id"] / job["filename"]
            self.assertGreater(output.stat().st_size, 100)
            self.assertGreater(job["removed_seconds"], 3)
            self.assertEqual(len(list(output.parent.iterdir())), 1)
        self.assertEqual(original, self.source.read_bytes())

    def test_routes_validate_and_round_trip(self):
        app = FastAPI()
        app.include_router(routes.router)
        with patch.object(routes, "get_manager", return_value=self.manager), TestClient(app) as client:
            for payload in [{"jobs": []}, {"jobs": [{"project_id": "../outside", "format": "mp3"}]}, {"jobs": [{"project_id": "example", "format": "mp3", "tracks": [{"id": "vocals", "cuts": [{"start": 2, "end": 1}]}]}]}]:
                self.assertEqual(client.post("/api/studio-export-jobs", json=payload).status_code, 422)
            response = client.post("/api/studio-export-jobs", json={"jobs": [{"project_id": "example", "format": "aac"}]})
            self.assertEqual(response.status_code, 200)
            job_id = response.json()["jobs"][0]["id"]
            self.assertEqual(client.get("/api/studio-export-jobs").json()["jobs"][0]["status"], "queued")
            self.assertEqual(client.post(f"/api/studio-export-jobs/{job_id}/cancel").json()["status"], "cancelled")
            self.assertEqual(client.post("/api/studio-export-jobs/missing/cancel").status_code, 404)

    def test_fade_requests_15sec_accepted(self):
        spec = ExportJobCreate(
            project_id="example",
            format="wav",
            tracks=[{
                "id": "vocals",
                "cuts": [{"id": "c1", "start": 0.5, "end": 2.0, "fade_in_ms": 15000, "fade_out_ms": 15000}]
            }]
        )
        self.assertEqual(spec.tracks[0].cuts[0].fade_in_ms, 15000)
        self.assertEqual(spec.tracks[0].cuts[0].fade_out_ms, 15000)
        jobs = self.manager.prepare([spec])
        self.assertEqual(len(jobs), 1)

    def test_mutation_and_deletion_after_prepare_preserves_stable_bytes(self):
        self.manager.prepare([self.spec()])
        # Mutate the original source file on disk
        self.source.write_bytes(b"MUTATED_GARBAGE_BYTES")
        self.manager.start()
        self.finish()
        job = self.manager.list_jobs()[0]
        self.assertEqual(job["status"], "completed")
        output = self.manager.projects_dir / "example" / "exports" / job["id"] / job["filename"]
        self.assertTrue(output.exists())
        out_audio, _ = sf.read(output)
        self.assertGreater(float(np.max(np.abs(out_audio))), 0.05)

        # Now test deletion after prepare
        source2 = self.root / "source2.wav"
        signal = np.zeros((44100 * 7, 2), dtype=np.float32)
        signal[44100 * 3:44100 * 4] = .2 * np.sin(np.arange(44100)[:, None] * 2 * np.pi * 440 / 44100)
        sf.write(source2, signal, 44100)
        self.project["tracks"][0]["file_path"] = str(source2)
        job2 = self.manager.prepare([self.spec()])[1]
        source2.unlink()
        self.assertFalse(source2.exists())
        self.manager.start()
        self.finish()
        job2_res = self.manager.list_jobs()[1]
        self.assertEqual(job2_res["status"], "completed")

    def test_cleanup_on_cancel_and_completion_retaining_export(self):
        job = self.manager.prepare([self.spec()])[0]
        job_dir = self.manager.projects_dir / "example" / "exports" / job["id"]
        snapshot_dir = job_dir / "snapshot"
        self.assertTrue(snapshot_dir.is_dir())

        # Test queued cancel cleanup
        self.manager.cancel(job["id"])
        self.assertFalse(snapshot_dir.exists())
        self.assertFalse(job_dir.exists())

        # Test completion cleanup retains export
        job2 = self.manager.prepare([self.spec()])[-1]
        job2_dir = self.manager.projects_dir / "example" / "exports" / job2["id"]
        self.assertTrue((job2_dir / "snapshot").is_dir())
        self.manager.start()
        self.finish()
        self.assertEqual(self.manager.list_jobs()[-1]["status"], "completed")
        self.assertFalse((job2_dir / "snapshot").exists())
        self.assertTrue((job2_dir / "mix.wav").exists())

    def test_old_queued_jobs_lacking_immutable_assets_fail_on_restart(self):
        old_job = dict(
            id="legacy_job",
            project_id="example",
            project_name="Example",
            format="wav",
            bitrate=256,
            trim_silence=False,
            status="queued",
            stage="Ready to start",
            created_at=1000.0,
            output_url=None,
            filename=None,
            error=None,
            removed_seconds=0,
            snapshot={"tracks": [{"id": "vocals", "file_path": str(self.source)}]},
            has_snapshot_assets=False,
            ready=False,
        )
        self.manager.jobs = [old_job]
        self.manager._save()
        recovered = StudioExportManager(self.manager.jobs_file, self.manager.projects_dir)
        rec_job = recovered.list_jobs()[0]
        self.assertEqual(rec_job["status"], "failed")
        self.assertIn("reprepare", rec_job["error"].lower())

    def test_snapshot_save_failure_rolls_back_queue_and_new_files(self):
        self.manager.prepare([self.spec()])
        previous = copy.deepcopy(self.manager.jobs)
        directories = list((self.manager.projects_dir / 'example' / 'exports').iterdir())
        with patch.object(self.manager, '_save', side_effect=OSError('disk full')):
            with self.assertRaises(OSError):
                self.manager.prepare([self.spec(), self.spec()])
        self.assertEqual(self.manager.jobs, previous)
        self.assertEqual(list((self.manager.projects_dir / 'example' / 'exports').iterdir()), directories)

    def test_queued_snapshot_survives_restart_and_source_deletion(self):
        self.manager.prepare([self.spec()])
        self.source.unlink()
        recovered = StudioExportManager(self.manager.jobs_file, self.manager.projects_dir)
        self.assertEqual(recovered.jobs[0]['status'], 'queued')
        recovered.start()
        if recovered.worker:
            recovered.worker.join(10)
        self.assertEqual(recovered.jobs[0]['status'], 'completed')

    def test_project_deletion_cancels_export_before_removing_snapshot(self):
        from concurrent.futures import ThreadPoolExecutor
        entered, release, deleting = threading.Event(), threading.Event(), threading.Event()
        def blocked_render(*args, **kwargs):
            entered.set()
            release.wait(5)
            kwargs['check_cancel']()
        self.manager.prepare([self.spec()])
        project_dir = self.manager.projects_dir / 'example'
        with patch.object(audio_project, 'render_project_mixdown', side_effect=blocked_render):
            self.manager.start()
            self.assertTrue(entered.wait(3))
            real_save = self.manager._save
            def notify_deletion():
                real_save()
                if self.manager.deleting_projects:
                    deleting.set()
            with patch.object(self.manager, '_save', side_effect=notify_deletion), ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(self.manager.delete_project_workspace, 'example', project_dir)
                try:
                    self.assertTrue(deleting.wait(3))
                    self.assertTrue(project_dir.exists())
                    with self.assertRaises(HTTPException) as error:
                        self.manager.prepare([self.spec()])
                    self.assertEqual(error.exception.status_code, 409)
                finally:
                    release.set()
                future.result(3)
            self.finish()
        self.assertFalse(project_dir.exists())
        self.assertEqual(self.manager.list_jobs()[0]['status'], 'cancelled')
        self.assertTrue(self.source.exists())


if __name__ == "__main__":
    unittest.main()
