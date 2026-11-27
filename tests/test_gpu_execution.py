from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from services import gpu_execution as execution
from services import gpu_workload_stats as stats


class GpuExecutionTests(unittest.TestCase):
    def test_studio_and_regular_jobs_cannot_overlap_and_cache_switch_releases(self):
        entered, release, second_entered = threading.Event(), threading.Event(), threading.Event()
        cleared = []
        @execution.serialized_gpu_job('first')
        def first():
            entered.set()
            release.wait(3)
        @execution.serialized_gpu_job('second')
        def second():
            second_entered.set()
        with patch.dict(execution._caches, {'first': lambda: cleared.append('first')}, clear=True), \
                patch.object(execution, '_engine', None), patch('torch.cuda.is_available', return_value=False):
            with ThreadPoolExecutor(max_workers=2) as pool:
                first_future = pool.submit(first)
                self.assertTrue(entered.wait(3))
                second_future = pool.submit(second)
                self.assertFalse(second_entered.wait(.05))
                release.set()
                first_future.result(3)
                second_future.result(3)
        self.assertEqual(cleared, ['first'])

    def test_retry_only_failed_part_and_retry_stats(self):
        calls = [0, 0]
        tracker = stats.GpuWorkloadStats('Test', 'source.wav', [('cuda:0', 60), ('cuda:1', 40)])
        def part(index):
            calls[index] += 1
            if index == 1 and calls[index] == 1:
                raise RuntimeError('temporary GPU error')
            return index
        self.assertEqual(tracker.run(0, execution.retry_part, part, 0), 0)
        self.assertEqual(tracker.run(1, execution.retry_part, part, 1), 1)
        self.assertEqual(calls, [1, 2])
        job = next(job for job in stats.get_gpu_workload_stats()['jobs'] if job['id'] == tracker.id)
        self.assertEqual([part['retries'] for part in job['parts']], [0, 1])
        self.assertEqual([part['status'] for part in job['parts']], ['finished', 'finished'])

    def test_recommendation_uses_measured_speed_and_does_not_change_settings(self):
        with patch.dict(stats._jobs, {}, clear=True), patch.object(stats.time, 'monotonic', side_effect=[0, 10, 10, 30, 40]):
            tracker = stats.GpuWorkloadStats('TIGER', 'hour.wav', [('cuda:0', 2160), ('cuda:1', 1440)])
            tracker.run(0, lambda: None)
            tracker.run(1, lambda: None)
            devices = [{'device_str': 'cuda:0', 'load_percent': 60}, {'device_str': 'cuda:1', 'load_percent': 40}]
            self.assertEqual(stats.recommend_gpu_split(devices), [{'model': 'TIGER', 'load_split': {'cuda:0': 75, 'cuda:1': 25}}])
            self.assertEqual([device['load_percent'] for device in devices], [60, 40])

    def test_retry_releases_failed_stack_allocations(self):
        import weakref
        allocations, attempts = [], []
        class Allocation:
            pass
        def infer():
            attempts.append(1)
            if len(attempts) == 1:
                allocation = Allocation()
                allocations.append(weakref.ref(allocation))
                raise RuntimeError('out of memory')
            self.assertIsNone(allocations[0]())
            return 'recovered'
        with patch('torch.cuda.is_available', return_value=False):
            self.assertEqual(execution.retry_part(infer), 'recovered')

    def test_failed_job_removes_only_owned_part_directory(self):
        import tempfile
        from modules.gpu_audio_parts import create_gpu_parts
        import soundfile as sf
        import numpy as np
        with tempfile.TemporaryDirectory() as directory, patch('torch.cuda.is_available', return_value=False):
            root = Path(directory)
            source = root / 'source.wav'
            sf.write(source, np.zeros(8000), 8000)
            created = []
            @execution.serialized_gpu_job('CleanupTest')
            def fail():
                path, _ = create_gpu_parts(str(source), [('cuda:0', 0, .6), ('cuda:1', .6, .4)], directory)
                created.append(Path(path))
                raise RuntimeError('both attempts failed')
            with self.assertRaises(RuntimeError):
                fail()
            self.assertFalse(created[0].exists())
            self.assertTrue(source.exists())
