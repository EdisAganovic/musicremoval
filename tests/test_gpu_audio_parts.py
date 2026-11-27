from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts


class ContextStitchTests(unittest.TestCase):
    def test_context_and_identity_preserve_odd_sample_count_and_float_precision(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            audio = (np.sin(np.arange(60001)[:, None] * .025) * np.array([[.1, .2]])).astype('float32')
            source = root / 'source.wav'
            sf.write(source, audio, 8000, subtype='FLOAT')
            duration = len(audio) / 8000
            _, parts = create_gpu_parts(str(source), [('cuda:0', 0, duration * .6), ('cuda:1', duration * .6, duration * .4)], directory)
            self.assertGreater(parts[0]['end'], parts[0]['core_end'])
            self.assertLess(parts[1]['start'], parts[1]['core_start'])
            destination = str(root / 'joined.wav')
            join_gpu_parts([part['path'] for part in parts], parts, destination)
            actual, rate = sf.read(destination, dtype='float32', always_2d=True)
            self.assertEqual(rate, 8000)
            np.testing.assert_array_equal(actual, audio)
            self.assertEqual(sf.info(parts[0]['path']).subtype, 'FLOAT')

    def test_context_crossfade_smooths_different_predictions_without_shortening(self):
        with tempfile.TemporaryDirectory() as directory:
            source = str(Path(directory) / 'source.wav')
            sf.write(source, np.zeros(80000), 8000, subtype='FLOAT')
            _, parts = create_gpu_parts(source, [('cuda:0', 0, 6), ('cuda:1', 6, 4)], directory)
            paths = []
            for index, part in enumerate(parts):
                path = str(Path(directory) / f'prediction{index}.wav')
                sf.write(path, np.full(part['end'] - part['start'], index * .5), 8000, subtype='FLOAT')
                paths.append(path)
            destination = str(Path(directory) / 'joined.wav')
            join_gpu_parts(paths, parts, destination)
            audio, _ = sf.read(destination)
            self.assertEqual(len(audio), 80000)
            self.assertEqual(audio[0], 0)
            self.assertEqual(audio[-1], .5)
            self.assertLess(np.max(np.abs(np.diff(audio))), .001)

    def test_missing_or_short_output_preserves_existing_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            source = str(Path(directory) / 'source.wav')
            sf.write(source, np.zeros(80000), 8000)
            _, parts = create_gpu_parts(source, [('cuda:0', 0, 6), ('cuda:1', 6, 4)], directory)
            sf.write(parts[1]['path'], np.zeros(10), 8000)
            destination = str(Path(directory) / 'joined.wav')
            Path(destination).write_bytes(b'previous export')
            with self.assertRaises(RuntimeError):
                join_gpu_parts([part['path'] for part in parts], parts, destination)
            self.assertEqual(Path(destination).read_bytes(), b'previous export')
            self.assertFalse(Path(destination + '.joining.wav').exists())
