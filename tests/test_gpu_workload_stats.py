import ast
import asyncio
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "backend"),
               str(Path(__file__).resolve().parents[1] / "backend/modules")]
from services import gpu_workload_stats as stats
from modules.module_roformer import TqdmProgressHook
from tqdm import tqdm


class GpuWorkloadStatsTests(unittest.TestCase):
    def setUp(self):
        p = patch.dict(stats._jobs, {}, clear=True)
        p.start()
        self.addCleanup(p.stop)

    def test_independent_progress_elapsed_and_finished_time(self):
        tracker = stats.GpuWorkloadStats("TIGER", "hour.wav", [("cuda:0", 2160), ("cuda:1", 1440)])
        entered = threading.Event()
        release = threading.Event()
        def slow():
            tracker.update(1, 25)
            entered.set()
            release.wait(timeout=3)
        with ThreadPoolExecutor(max_workers=2) as pool:
            future = pool.submit(tracker.run, 1, slow)
            self.assertTrue(entered.wait(timeout=3))
            tracker.run(0, lambda: tracker.update(0, 90))
            parts = stats.get_gpu_workload_stats()["jobs"][0]["parts"]
            self.assertEqual([p["status"] for p in parts], ["finished", "running"])
            self.assertEqual([p["progress"] for p in parts], [100, 25])
            self.assertEqual([p["assigned_seconds"] for p in parts], [2160, 1440])
            self.assertEqual(tracker.overall_progress(), 70)
            elapsed = parts[0]["elapsed_seconds"]
            self.assertEqual(stats.get_gpu_workload_stats()["jobs"][0]["parts"][0]["elapsed_seconds"], elapsed)
            release.set()
            future.result(timeout=3)

    def test_failed_work_never_appears_finished_and_propagates(self):
        tracker = stats.GpuWorkloadStats("Demucs", "source.wav", [("cuda:0", 60)])
        def fail():
            raise RuntimeError("inference failed")
        with self.assertRaises(RuntimeError):
            tracker.run(0, fail)
        part = stats.get_gpu_workload_stats()["jobs"][0]["parts"][0]
        self.assertEqual(part["status"], "failed")
        self.assertIsNone(part["progress"])

    def test_parallel_tqdm_hooks_stay_on_their_gpu_and_restore(self):
        original = tqdm.update
        barrier = threading.Barrier(2)
        received = {"cuda:0": [], "cuda:1": []}
        def run(item):
            device, advances = item
            with TqdmProgressHook(lambda _, p: received[device].append(p), start_pct=0, end_pct=100):
                barrier.wait(timeout=3)
                # Huge refresh interval suppresses console noise but updates n.
                with tqdm(total=10, mininterval=999, leave=False) as bar:
                    bar.update(advances)
                barrier.wait(timeout=3)
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(run, [("cuda:0", 6), ("cuda:1", 2)]))
        self.assertEqual(received, {"cuda:0": [60], "cuda:1": [20]})
        self.assertIs(tqdm.update, original)

    def test_stats_endpoint_contract(self):
        source = Path(__file__).resolve().parents[1] / "backend/routes/notifications.py"
        fn = next(n for n in ast.parse(source.read_text(encoding="utf-8")).body
                  if isinstance(n, ast.AsyncFunctionDef) and n.name == "gpu_workload_stats")
        fn.decorator_list = []
        namespace = {}
        exec(compile(ast.Module(body=[fn], type_ignores=[]), str(source), "exec"), namespace)
        stats.GpuWorkloadStats("Roformer", "hour.wav", [("cuda:0", 2160), ("cuda:1", 1440)])
        data = asyncio.run(namespace[fn.name]())
        self.assertEqual(data["jobs"][0]["file"], "hour.wav")
        self.assertEqual(len(data["jobs"][0]["parts"]), 2)
