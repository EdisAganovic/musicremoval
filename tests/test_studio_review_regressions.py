"""HTTP contracts from the Studio review, using disposable project assets."""
from contextlib import ExitStack, chdir
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from core import constants
from routes import audio_project
from services import audio_project_service as service


class StudioReviewRegressionTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.stack.enter_context(chdir(self.root))
        self.projects = self.root / "projects"
        self.project_dir = self.projects / "demo"
        (self.project_dir / "stems").mkdir(parents=True)
        self.stack.enter_context(patch.object(service, "PROJECTS_DIR", str(self.projects)))
        self.stack.enter_context(patch.object(audio_project, "PROJECTS_DIR", str(self.projects)))
        self.stack.enter_context(patch.object(constants, "DOWNLOAD_DIR", str(self.root / "download")))
        self.stack.enter_context(patch.object(constants, "NOMUSIC_DIR", str(self.root / "nomusic")))
        self.asset = self.project_dir / "stems" / "voice.wav"
        sf.write(self.asset, np.full((4410, 2), .2, dtype=np.float32), 44100, subtype="FLOAT")
        self.track = {
            "id": "voice", "name": "Voice", "file_path": str(self.asset),
            "audio_url": "/projects/demo/stems/voice.wav", "model": "external",
            "stem_type": "voiceover", "color": "#ffffff", "volume": 1,
            "pan": 0, "muted": False, "solo": False, "cuts": [],
            "peaks": {"min": [.2], "max": [.2]}, "bleed_regions": [],
        }
        self.project = {"id": "demo", "name": "Demo", "tracks": [self.track],
                        "source_wav": str(self.project_dir / "source.wav")}
        service.save_project_json("demo", self.project)
        app = FastAPI()
        app.include_router(audio_project.router)
        self.client = self.stack.enter_context(TestClient(app))

    def save(self, tracks):
        return self.client.post("/api/project/demo/save-state", json={"tracks": tracks})

    def test_save_keeps_server_asset_fields_and_delete_never_touches_injected_path(self):
        sentinel = self.root / "private.txt"
        sentinel.write_text("must survive", encoding="utf-8")
        overlay = {**self.track, "file_path": str(sentinel), "audio_url": "/private.txt",
                   "model": "forged", "stem_type": "forged", "peaks": {"max": [99]},
                   "bleed_regions": [{"start": 999}], "volume": .4}
        response = self.save([overlay])
        self.assertEqual(response.status_code, 200, response.text)
        saved = service.load_project_json("demo")["tracks"][0]
        for key in ("file_path", "audio_url", "model", "stem_type", "peaks", "bleed_regions"):
            self.assertEqual(saved[key], self.track[key])
        self.assertEqual(saved["volume"], .4)
        self.assertEqual(self.client.delete("/api/project/demo/track/voice").status_code, 200)
        self.assertFalse(self.asset.exists())
        self.assertEqual(sentinel.read_text(encoding="utf-8"), "must survive")

    def test_delete_rejects_legacy_external_track_and_other_project_asset(self):
        for sentinel in (self.root / "external.wav", self.projects / "other" / "voice.wav"):
            sentinel.parent.mkdir(parents=True, exist_ok=True)
            sentinel.write_bytes(b"must survive")
            self.project["tracks"][0]["file_path"] = str(sentinel)
            service.save_project_json("demo", self.project)
            response = self.client.delete("/api/project/demo/track/voice")
            self.assertEqual(response.status_code, 403, response.text)
            self.assertEqual(sentinel.read_bytes(), b"must survive")
            self.assertEqual(len(service.load_project_json("demo")["tracks"]), 1)

    def test_unknown_and_duplicate_track_ids_are_rejected_without_writing(self):
        original = (self.project_dir / "project.json").read_bytes()
        for tracks in ([{"id": "foreign", "volume": .1}], [self.track, self.track]):
            self.assertEqual(self.save(tracks).status_code, 400)
            self.assertEqual((self.project_dir / "project.json").read_bytes(), original)

    def test_save_roundtrip_and_mixdown_use_current_edits(self):
        cut = {"id": "cut", "start": 0, "end": .02, "fade_in_ms": 0,
               "fade_out_ms": 0, "cut_type": "delete", "deleted": True}
        response = self.save([{**self.track, "volume": .5, "cuts": [cut]}])
        self.assertEqual(response.status_code, 200, response.text)
        loaded = self.client.get("/api/project/demo").json()["project"]["tracks"][0]
        self.assertEqual(loaded["volume"], .5)
        self.assertEqual(loaded["cuts"][0]["cut_type"], "delete")
        self.assertTrue(loaded["cuts"][0]["deleted"])
        with patch.object(audio_project, "render_project_mixdown", side_effect=lambda pid: service.render_project_mixdown(pid, encode_aac=False)):
            result = self.client.post("/api/project/demo/render-mix")
        self.assertEqual(result.status_code, 200, result.text)
        mix, _ = sf.read(self.project_dir / "master_mixdown.wav")
        self.assertTrue(np.all(mix[:882] == 0))
        self.assertAlmostEqual(float(mix[-1, 0]), .1, delta=1 / 32768)

    def test_save_retains_tracks_added_by_a_background_pass(self):
        new_track = {**self.track, "id": "new"}
        self.project["tracks"].append(new_track)
        service.save_project_json("demo", self.project)
        self.assertEqual(self.save([{"id": "voice", "volume": .3}]).status_code, 200)
        saved = service.load_project_json("demo")["tracks"]
        self.assertEqual([track["id"] for track in saved], ["voice", "new"])
        self.assertEqual(saved[0]["volume"], .3)

    def test_normalization_preserves_edits_made_during_audio_processing(self):
        def update_while_computing_peaks(_path):
            current = service.load_project_json("demo")
            current["tracks"][0]["volume"] = .3
            service.save_project_json("demo", current)
            return {"min": [-.9], "max": [.9]}

        with patch.object(audio_project, "compute_audio_peaks", side_effect=update_while_computing_peaks):
            response = self.client.post("/api/project/demo/track/voice/normalize")
        self.assertEqual(response.status_code, 200, response.text)
        saved = service.load_project_json("demo")["tracks"][0]
        self.assertEqual(saved["volume"], .3)
        self.assertEqual(saved["peaks"]["max"], [.9])

    def test_normalize_can_be_undone_redone_and_is_cleaned_up_with_the_track(self):
        original = self.asset.read_bytes()
        for _ in range(2):  # repeating reuses the same file
            response = self.client.post("/api/project/demo/track/voice/normalize")
            self.assertEqual(response.status_code, 200, response.text)
        normalized = response.json()["project"]["tracks"][0]
        self.assertEqual(len(normalized["audio_versions"]), 2)
        self.assertEqual(self.asset.read_bytes(), original)

        def current():
            return service.load_project_json("demo")["tracks"][0]
        self.assertEqual(self.save([{"id": "voice", "volume": .4}]).status_code, 200)
        self.assertEqual(current()["file_path"], normalized["file_path"], "older clients leave the version alone")
        self.assertEqual(self.save([{"id": "voice", "audio_version": None}]).status_code, 200)
        self.assertEqual(Path(current()["file_path"]), self.asset)
        self.assertNotIn("audio_version", current())
        self.assertEqual(self.save([{"id": "voice", "audio_version": normalized["audio_version"]}]).status_code, 200)
        self.assertEqual(current()["file_path"], normalized["file_path"])
        self.assertEqual(self.save([{"id": "voice", "audio_version": "../../x"}]).status_code, 400)

        self.assertEqual(self.client.delete("/api/project/demo/track/voice").status_code, 200)
        self.assertFalse(self.asset.exists())
        self.assertFalse(Path(normalized["file_path"]).exists())

    def test_import_preserves_edits_made_while_loading_audio(self):
        def update_while_computing_peaks(_path):
            current = service.load_project_json("demo")
            current["tracks"][0]["muted"] = True
            service.save_project_json("demo", current)
            return {"min": [], "max": []}

        with patch.object(audio_project, "compute_audio_peaks", side_effect=update_while_computing_peaks):
            response = self.client.post("/api/project/demo/import-track", files={
                "file": ("dub.wav", self.asset.read_bytes(), "audio/wav"),
            })
        self.assertEqual(response.status_code, 200, response.text)
        saved = service.load_project_json("demo")["tracks"]
        self.assertTrue(saved[0]["muted"])
        self.assertEqual(len(saved), 2)

    def test_media_stream_denies_workspace_non_media_and_prefix_siblings(self):
        forbidden = [self.root / "private.txt", self.project_dir / "project.json",
                     self.root / "projects_backup" / "leak.wav"]
        for path in forbidden:
            path.parent.mkdir(parents=True, exist_ok=True)
            if not path.exists():
                path.write_text("private", encoding="utf-8")
            for route in ("stream-audio", "stream-video"):
                response = self.client.get(f"/api/project/{route}", params={"file": str(path)})
                self.assertEqual(response.status_code, 403, (path, response.text))

    def test_media_stream_preserves_range_requests_and_file_uris(self):
        for target in (str(self.asset), self.asset.as_uri()):
            response = self.client.get("/api/project/stream-audio", params={"path": target}, headers={"Range": "bytes=0-9"})
            self.assertEqual(response.status_code, 206, response.text)
            self.assertEqual(response.content, self.asset.read_bytes()[:10])

    def test_media_stream_rejects_symlink_escape(self):
        outside = self.root / "outside.wav"
        outside.write_bytes(b"private")
        link = self.project_dir / "escape.wav"
        try:
            link.symlink_to(outside)
        except OSError as error:
            self.skipTest(f"Symlink creation unavailable: {error}")
        response = self.client.get("/api/project/stream-audio", params={"file": str(link)})
        self.assertEqual(response.status_code, 403)

    def test_project_ids_cannot_escape_project_root(self):
        for project_id in ("..", "..\\outside", "../outside", str(self.root)):
            with self.assertRaises(HTTPException):
                service.get_project_dir(project_id)

    def test_video_remux_endpoint_calls_exporter(self):
        with patch.object(audio_project, "_mux_video_sync", return_value={"status": "completed", "video_url": "/projects/demo/mix.mp4"}) as mux:
            response = self.client.post("/api/project/demo/mux-video")
        self.assertEqual(response.status_code, 200, response.text)
        mux.assert_called_once_with("demo")


if __name__ == "__main__":
    unittest.main()
