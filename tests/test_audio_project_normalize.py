"""Exercise the editor's normalization endpoint using disposable audio only."""
import importlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))


class NormalizeTrackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        # Route initialization must not create files in the real project storage.
        previous = os.getcwd()
        try:
            os.chdir(self.temp.name)
            self.route = importlib.import_module("routes.audio_project")
        finally:
            os.chdir(previous)
        app = FastAPI()
        app.include_router(self.route.router)
        self.client = TestClient(app)

    def test_normalize_refreshes_audio_and_returned_persisted_peaks(self):
        wav = str(Path(self.temp.name) / "stem.wav")
        sf.write(wav, np.sin(np.arange(4096) * .13) * .1, 44100, subtype="FLOAT")
        project = {"tracks": [{"id": "vocals", "name": "Vocals", "file_path": wav, "audio_url": "/audio/vocals", "peaks": {"min": [-.1], "max": [.1]}}]}
        with patch.object(self.route, "load_project_json", return_value=project), patch.object(self.route, "save_project_json") as save:
            response = self.client.post("/api/project/demo/track/vocals/normalize")
        self.assertEqual(response.status_code, 200)
        result = response.json()
        self.assertEqual(result["status"], "normalized")
        track = result["project"]["tracks"][0]
        normalized = track["file_path"]
        self.assertNotEqual(normalized, wav)
        self.assertAlmostEqual(float(np.max(np.abs(sf.read(wav)[0]))), .1, places=3)  # original untouched
        audio, _ = sf.read(normalized)
        self.assertAlmostEqual(float(np.max(np.abs(audio))), 10 ** (-.5 / 20), delta=1 / 32768)
        self.assertEqual(sf.info(normalized).subtype, "FLOAT")
        self.assertGreater(max(result["project"]["tracks"][0]["peaks"]["max"]), .9)
        self.assertEqual(track["audio_url"], "/audio/stem_peak_-0p5.wav")
        self.assertEqual(track["audio_version"], "peak_-0p5")
        save.assert_called_once_with("demo", project)

    def test_normalize_preserves_pcm24_subtype(self):
        wav = str(Path(self.temp.name) / "stem24.wav")
        sf.write(wav, np.sin(np.arange(4096) * .13) * .1, 44100, subtype="PCM_24")
        project = {"tracks": [{"id": "bass", "name": "Bass", "file_path": wav, "audio_url": "/audio/bass"}]}
        with patch.object(self.route, "load_project_json", return_value=project), patch.object(self.route, "save_project_json"):
            response = self.client.post("/api/project/demo/track/bass/normalize")
        self.assertEqual(response.status_code, 200)
        info = sf.info(project["tracks"][0]["file_path"])
        self.assertEqual(info.subtype, "PCM_24")

    def test_missing_track_returns_404(self):
        with patch.object(self.route, "load_project_json", return_value={"tracks": []}):
            response = self.client.post("/api/project/demo/track/missing/normalize")
        self.assertEqual(response.status_code, 404)


if __name__ == "__main__":
    unittest.main()
