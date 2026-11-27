import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from routes import audio_project


class StudioMixSnapshotTests(unittest.TestCase):
    def test_export_uses_snapshot_and_job_directory_without_aac_or_source_changes(self):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "source.wav"
            sf.write(source, np.full((4410, 2), .2, dtype=np.float32), 44100, subtype="FLOAT")
            original = source.read_bytes()
            snapshot = {"tracks": [{"file_path": str(source), "volume": .5, "pan": 0, "cuts": []}]}
            output = Path(temp) / "export"
            with patch.object(audio_project, "load_project_json", side_effect=AssertionError("Snapshot must be used")):
                wav = audio_project.render_project_mixdown("test", project_data=snapshot, output_dir=str(output), encode_aac=False)
            data, rate = sf.read(wav)
            self.assertEqual(rate, 44100)
            self.assertAlmostEqual(float(np.max(data)), .1, delta=1 / 32768)
            self.assertEqual(source.read_bytes(), original)
            self.assertEqual(Path(wav).parent, output)
            self.assertFalse((output / "master_mixdown.aac").exists())

    def test_cancellation_prevents_render_work(self):
        class Cancelled(Exception): pass
        def cancel(): raise Cancelled()
        with patch.object(audio_project, "load_project_json", side_effect=AssertionError("Must stop before loading")):
            with self.assertRaises(Cancelled):
                audio_project.render_project_mixdown("test", check_cancel=cancel)


if __name__ == "__main__":
    unittest.main()
