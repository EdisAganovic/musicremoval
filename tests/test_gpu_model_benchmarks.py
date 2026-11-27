"""Regression tests for per-model GPU benchmarks, persisted batch sizes, and isolation."""
import asyncio
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace, ModuleType
import threading
import numpy as np
from contextlib import nullcontext
from unittest.mock import MagicMock, patch

from fastapi import HTTPException

# Ensure backend is on PYTHONPATH
ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from modules import module_cuda
from services import gpu_benchmark
from routes import notifications


class GpuModelBenchmarksTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.config_path = Path(self.temp_dir.name) / "nvidia.json"
        
        # Patch NVIDIA_CONFIG_PATH across modules
        patch_cuda = patch.object(module_cuda, "NVIDIA_CONFIG_PATH", str(self.config_path))
        patch_bench = patch.object(gpu_benchmark, "NVIDIA_CONFIG_PATH", str(self.config_path))
        patch_cuda.start()
        patch_bench.start()
        self.addCleanup(patch_cuda.stop)
        self.addCleanup(patch_bench.stop)

        # Default mock properties for 2 GPUs
        self.props = [
            SimpleNamespace(name="RTX 5070 Ti", total_memory=16 * 1024**3, major=12, minor=0),
            SimpleNamespace(name="RTX 3080", total_memory=10 * 1024**3, major=8, minor=6),
        ]
        self.mock_torch = SimpleNamespace(
            cuda=SimpleNamespace(
                is_available=lambda: True,
                device_count=lambda: 2,
                get_device_properties=lambda i: self.props[i],
                synchronize=lambda dev=None: None,
                empty_cache=lambda: None,
                OutOfMemoryError=type("OutOfMemoryError", (RuntimeError,), {})
            ),
            version=SimpleNamespace(cuda="12.8"),
            float16="float16",
            from_numpy=lambda x: MagicMock(),
            inference_mode=lambda: nullcontext(),
            autocast=lambda *args, **kwargs: nullcontext(),
            device=lambda d: SimpleNamespace(type="cuda", index=int(str(d).split(":")[-1]) if ":" in str(d) else 0)
        )
        tiger_stub = ModuleType("modules.module_tiger")
        tiger_stub.get_tiger_model = MagicMock()
        roformer_stub = ModuleType("modules.module_roformer")
        roformer_stub.MODEL_CACHE_DIR = self.temp_dir.name
        roformer_stub._ROFORMER_LOAD_LOCK = threading.Lock()
        separator_stub = ModuleType("audio_separator.separator")
        separator_stub.Separator = MagicMock()
        separator_package = ModuleType("audio_separator")
        separator_package.separator = separator_stub
        patch_torch = patch.dict(sys.modules, {
            "torch": self.mock_torch,
            "modules.module_tiger": tiger_stub,
            "modules.module_roformer": roformer_stub,
            "audio_separator": separator_package,
            "audio_separator.separator": separator_stub,
        })
        patch_torch.start()
        self.addCleanup(patch_torch.stop)

        # Reset benchmark status
        with gpu_benchmark._BENCHMARK_LOCK:
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["running"] = False
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["progress"] = 0
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["current_step"] = ""
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["results"] = None
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["error"] = None

    def test_model_batch_size_isolation_and_legacy_fallback(self):
        """Model-specific batch sizes are isolated and fall back to legacy device settings."""
        module_cuda.detect_and_save_nvidia_info()
        module_cuda.set_gpu_batch_size("cuda:0", 4)
        module_cuda.set_gpu_batch_size("cuda:0", 8, model_id="tiger")
        module_cuda.set_gpu_batch_size("cuda:0", 2, model_id="mel_band_roformer_kim_ft_unwa.ckpt")

        # Config file directly verifies schema
        data = json.loads(self.config_path.read_text(encoding="utf-8"))
        dev0 = data["devices"][0]
        self.assertEqual(dev0["batch_size"], 4)
        self.assertEqual(dev0["model_batch_sizes"]["tiger"], 8)
        self.assertEqual(dev0["model_batch_sizes"]["mel_band_roformer_kim_ft_unwa.ckpt"], 2)

        # get_gpu_batch_size returns model specific when present
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id="tiger"), 8)
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id="mel_band_roformer_kim_ft_unwa.ckpt"), 2)

        # When absent, falls back to legacy batch_size (4)
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id="MDX23C-8KFFT-InstVoc_HQ.ckpt"), 4)

        # Legacy caller with no model_id returns legacy batch_size
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0"), 4)

        # Unknown device falls back to supplied default
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:99", default=6, model_id="tiger"), 6)

    def test_refresh_persistence_preserves_model_batches_and_history(self):
        """Hardware refresh preserves model_batch_sizes across devices and top-level benchmark_history."""
        module_cuda.detect_and_save_nvidia_info()
        module_cuda.set_gpu_batch_size("cuda:0", 8, model_id="tiger")
        module_cuda.set_gpu_batch_size("cuda:1", 2, model_id="model_bs_roformer_ep_317_sdr_12.9755.ckpt")
        
        test_history = {
            "model_id": "tiger",
            "timestamp": 123456.0,
            "device_results": {"cuda:0": {"best_batch_size": 8}},
            "optimal_split": {"cuda:0": 100}
        }
        module_cuda.record_benchmark_result(test_history)

        # Trigger hardware refresh via PyTorch
        refreshed = module_cuda.detect_and_save_nvidia_info()
        dev0 = refreshed["devices"][0]
        dev1 = refreshed["devices"][1]
        self.assertEqual(dev0["model_batch_sizes"].get("tiger"), 8)
        self.assertEqual(dev1["model_batch_sizes"].get("model_bs_roformer_ep_317_sdr_12.9755.ckpt"), 2)
        self.assertIn("tiger", refreshed.get("benchmark_history", {}))
        self.assertEqual(refreshed["benchmark_history"]["tiger"][0]["timestamp"], 123456.0)

        # Trigger hardware refresh via nvidia-smi fallback
        smi_out = SimpleNamespace(stdout="0, RTX 5070 Ti, 16384\n1, RTX 3080, 10240\n")
        with patch.object(self.mock_torch.cuda, "is_available", side_effect=RuntimeError("no torch")), \
             patch.object(module_cuda.subprocess, "run", return_value=smi_out):
            smi_refreshed = module_cuda.detect_and_save_nvidia_info()

        self.assertEqual(smi_refreshed["devices"][0]["model_batch_sizes"].get("tiger"), 8)
        self.assertEqual(smi_refreshed["devices"][1]["model_batch_sizes"].get("model_bs_roformer_ep_317_sdr_12.9755.ckpt"), 2)
        self.assertEqual(smi_refreshed["benchmark_history"]["tiger"][0]["timestamp"], 123456.0)

    def test_benchmark_history_capping_and_status_retrieval(self):
        """Top-level benchmark_history stores results newest first capped at 10 and exposes them after restart."""
        module_cuda.detect_and_save_nvidia_info()

        # Add 12 runs for tiger
        for i in range(12):
            module_cuda.record_benchmark_result({
                "model_id": "tiger",
                "timestamp": float(i),
                "device_results": {"cuda:0": {"best_batch_size": 4}},
                "optimal_split": {"cuda:0": 100}
            })

        # Add 2 runs for Roformer
        rf_id = "MDX23C-8KFFT-InstVoc_HQ.ckpt"
        module_cuda.record_benchmark_result({
            "model_id": rf_id,
            "timestamp": 100.0,
            "device_results": {"cuda:0": {"best_batch_size": 2}},
            "optimal_split": {"cuda:0": 100}
        })

        hist = module_cuda.get_benchmark_history()
        self.assertEqual(len(hist["tiger"]), 10)
        # Newest first: timestamp 11 should be first
        self.assertEqual(hist["tiger"][0]["timestamp"], 11.0)
        self.assertEqual(hist["tiger"][-1]["timestamp"], 2.0)
        self.assertEqual(len(hist[rf_id]), 1)

        # Simulate restart: in-memory results are None
        with gpu_benchmark._BENCHMARK_LOCK:
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["results"] = None
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["running"] = False

        status = gpu_benchmark.get_benchmark_status()
        self.assertIsNone(status["results"])
        self.assertIn("history", status)
        self.assertEqual(len(status["history"]["tiger"]), 10)
        self.assertEqual(status["history"]["tiger"][0]["timestamp"], 11.0)
        self.assertEqual(len(status["history"][rf_id]), 1)

    def test_correct_dispatch_tiger_benchmark(self):
        """Benchmarking tiger accurately dispatches to Tiger and never touches Roformer Separator."""
        module_cuda.detect_and_save_nvidia_info()
        mock_tiger_model = MagicMock()
        mock_audio_data = (MagicMock(), 44100)

        with patch("services.gpu_benchmark.prepare_benchmark_audio", return_value=(str(Path(self.temp_dir.name) / "dummy.wav"), str(Path(self.temp_dir.name) / "audio"))), \
             patch("services.gpu_benchmark.sf.read", return_value=(np.zeros(44100, dtype=np.float32), 44100)), \
             patch("modules.module_tiger.get_tiger_model", return_value=(mock_tiger_model, "cuda:0")) as mock_get_tiger, \
             patch("audio_separator.separator.Separator") as mock_separator:

            results = gpu_benchmark.run_gpu_benchmark(
                model_id="tiger",
                batch_sizes_to_test=(1, 2),
                apply_results=False
            )

            self.assertEqual(results["model_id"], "tiger")
            self.assertTrue(mock_get_tiger.called)
            self.assertFalse(mock_separator.called)
            self.assertIn("device_results", results)

    def test_correct_dispatch_roformer_benchmark_isolated_from_tiger(self):
        """Benchmarking Roformer checkpoint uses audio_separator accurately, not Tiger or multi-GPU wrapper."""
        module_cuda.detect_and_save_nvidia_info()
        mock_sep_instance = MagicMock()
        mock_sep_instance.separate.return_value = ["/tmp/stem1.wav", "/tmp/stem2.wav"]
        rf_model = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"

        with patch("services.gpu_benchmark.prepare_benchmark_audio", return_value=(str(Path(self.temp_dir.name) / "dummy.wav"), str(Path(self.temp_dir.name) / "audio"))), \
             patch("services.gpu_benchmark.sf.read", return_value=(np.zeros(44100, dtype=np.float32), 44100)), \
             patch("modules.module_tiger.get_tiger_model") as mock_get_tiger, \
             patch("audio_separator.separator.Separator", return_value=mock_sep_instance) as mock_sep_cls, \
             patch("modules.module_roformer._ROFORMER_LOAD_LOCK"):

            results = gpu_benchmark.run_gpu_benchmark(
                model_id=rf_model,
                batch_sizes_to_test=(2, 4),
                apply_results=False
            )

            self.assertEqual(results["model_id"], rf_model)
            # Tiger was never invoked
            self.assertFalse(mock_get_tiger.called)
            # Separator was invoked for the checkpoint
            self.assertTrue(mock_sep_cls.called)
            mock_sep_instance.load_model.assert_called_with(model_filename=rf_model)
            self.assertTrue(mock_sep_instance.separate.called)

    def test_roformer_benchmark_oom_does_not_corrupt_persisted_settings(self):
        """Roformer benchmark catches OOM without calling wrapper auto-save into nvidia.json."""
        module_cuda.detect_and_save_nvidia_info()
        module_cuda.set_gpu_batch_size("cuda:0", 8, model_id="model_bs_roformer_ep_317_sdr_12.9755.ckpt")
        rf_model = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"

        # Simulate batch 2 succeeding, batch 4 throwing OOM
        def mock_separate(wav):
            if mock_sep_cls.call_args[1]["mdxc_params"]["batch_size"] == 4:
                raise RuntimeError("CUDA out of memory error during inference")
            return ["/tmp/stem1.wav"]

        mock_sep_instance = MagicMock()
        mock_sep_instance.separate.side_effect = mock_separate

        with patch("services.gpu_benchmark.prepare_benchmark_audio", return_value=(str(Path(self.temp_dir.name) / "dummy.wav"), str(Path(self.temp_dir.name) / "audio"))), \
             patch("services.gpu_benchmark.sf.read", return_value=(np.zeros(44100, dtype=np.float32), 44100)), \
             patch("audio_separator.separator.Separator", return_value=mock_sep_instance) as mock_sep_cls, \
             patch("modules.module_roformer._ROFORMER_LOAD_LOCK"):

            results = gpu_benchmark.run_gpu_benchmark(
                model_id=rf_model,
                batch_sizes_to_test=(2, 4),
                apply_results=False
            )

            # Device 0 batch timings has OOM for batch 4
            benchmarks = results["device_results"]["cuda:0"]["benchmarks"]
            self.assertEqual(benchmarks[4].get("error"), "OOM")
            self.assertEqual(results["device_results"]["cuda:0"]["best_batch_size"], 2)

            # Persisted batch size was NOT touched during the test because apply_results=False
            self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id=rf_model), 8)

    def test_failed_runs_no_invented_results(self):
        """If all batch sizes fail on a device, no fake results (e.g. best_bs=4) are invented."""
        module_cuda.detect_and_save_nvidia_info()
        rf_model = "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt"

        mock_sep_instance = MagicMock()
        mock_sep_instance.separate.side_effect = RuntimeError("CUDA out of memory")

        with patch("services.gpu_benchmark.prepare_benchmark_audio", return_value=(str(Path(self.temp_dir.name) / "dummy.wav"), str(Path(self.temp_dir.name) / "audio"))), \
             patch("services.gpu_benchmark.sf.read", return_value=(np.zeros(44100, dtype=np.float32), 44100)), \
             patch("audio_separator.separator.Separator", return_value=mock_sep_instance), \
             patch("modules.module_roformer._ROFORMER_LOAD_LOCK"):

            with self.assertRaises(RuntimeError) as ctx:
                gpu_benchmark.run_gpu_benchmark(
                    model_id=rf_model,
                    batch_sizes_to_test=(2, 4),
                    apply_results=False
                )
            self.assertIn("All tested batch sizes failed", str(ctx.exception))

            status = gpu_benchmark.get_benchmark_status()
            self.assertFalse(status["running"])
            self.assertEqual(status["current_step"], "Failed")
            self.assertIsNone(status["results"])
            self.assertIsNotNone(status["error"])

    def test_preflight_cuda_failure_leaves_failed_status(self):
        """Preflight check failure when CUDA is missing leaves failed status cleanly."""
        with patch.object(self.mock_torch.cuda, "is_available", return_value=False):
            with self.assertRaises(RuntimeError) as ctx:
                gpu_benchmark.run_gpu_benchmark(model_id="tiger")
            self.assertIn("No CUDA GPUs available", str(ctx.exception))

            status = gpu_benchmark.get_benchmark_status()
            self.assertFalse(status["running"])
            self.assertEqual(status["current_step"], "Failed")
            self.assertIn("No CUDA GPUs available", status["error"])

    def test_atomic_claim_and_stale_clearing(self):
        """Async benchmark claims running atomically under lock and clears stale results."""
        with gpu_benchmark._BENCHMARK_LOCK:
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["error"] = "previous stale error"
            gpu_benchmark._CURRENT_BENCHMARK_STATUS["results"] = {"dummy": True}

        with patch("services.gpu_benchmark.threading.Thread") as mock_thread:
            started = gpu_benchmark.start_async_benchmark(model_id="tiger")
            self.assertTrue(started)
            
            # Concurrently attempting another start must return False
            second_start = gpu_benchmark.start_async_benchmark(model_id="tiger")
            self.assertFalse(second_start)

            status = gpu_benchmark.get_benchmark_status()
            self.assertTrue(status["running"])
            self.assertIsNone(status["error"])
            self.assertIsNone(status["results"])
            mock_thread.return_value.start.assert_called_once()

    def test_apply_benchmark_settings_writes_only_selected_model_batch_size(self):
        """Benchmark apply writes ONLY the selected model's batch size setting."""
        module_cuda.detect_and_save_nvidia_info()
        module_cuda.set_gpu_batch_size("cuda:0", 4)
        module_cuda.set_gpu_batch_size("cuda:0", 2, model_id="tiger")

        target_model = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
        mock_results = {
            "model_id": target_model,
            "device_results": {
                "cuda:0": {"best_batch_size": 8},
                "cuda:1": {"best_batch_size": 4}
            },
            "optimal_split": {"cuda:0": 60, "cuda:1": 40}
        }

        gpu_benchmark.apply_benchmark_settings(mock_results, model_id=target_model)

        # Target model batch size updated
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id=target_model), 8)
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:1", model_id=target_model), 4)

        # Tiger batch size and legacy batch size untouched
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id="tiger"), 2)
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0"), 4)

        # Workload split applied
        cfg = module_cuda.get_nvidia_config()
        self.assertEqual([d["load_percent"] for d in cfg["devices"]], [60, 40])

    def test_failed_restart_clears_previous_result(self):
        gpu_benchmark._set_benchmark_status(results={"model_id": "tiger"}, error="old failure")
        gpu_benchmark._set_benchmark_status(results=None, error=None)
        status = gpu_benchmark.get_benchmark_status()
        self.assertIsNone(status["results"])
        self.assertIsNone(status["error"])

    def test_async_unexpected_failure_reports_error(self):
        with patch("services.gpu_benchmark.threading.Thread") as thread, \
                patch("services.gpu_benchmark.run_gpu_benchmark", side_effect=ImportError("torch unavailable")):
            gpu_benchmark.start_async_benchmark()
            thread.call_args.kwargs["target"]()
        status = gpu_benchmark.get_benchmark_status()
        self.assertFalse(status["running"])
        self.assertEqual(status["error"], "torch unavailable")

    def test_apply_rejects_another_models_results(self):
        with self.assertRaises(ValueError):
            gpu_benchmark.apply_benchmark_settings({"model_id": "tiger"}, model_id="MDX23C-8KFFT-InstVoc_HQ.ckpt")

    def test_api_contract_and_validation(self):
        """FastAPI route validation for model IDs, durations, and apply matching."""
        module_cuda.detect_and_save_nvidia_info()

        # 1. POST /api/gpu-config with invalid model_id raises 400
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(notifications.update_gpu_configuration({
                "device_str": "cuda:0",
                "batch_size": 4,
                "model_id": "invalid_model_id"
            }))
        self.assertEqual(ctx.exception.status_code, 400)

        # Valid model_id updates model_batch_sizes
        res = asyncio.run(notifications.update_gpu_configuration({
            "device_str": "cuda:0",
            "batch_size": 6,
            "model_id": "MDX23C-8KFFT-InstVoc_HQ.ckpt"
        }))
        self.assertEqual(res["status"], "ok")
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id="MDX23C-8KFFT-InstVoc_HQ.ckpt"), 6)

        # 2. POST /api/gpu-benchmark with invalid model_id raises 400
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(notifications.start_gpu_benchmark({"model_id": "unknown_roformer"}))
        self.assertEqual(ctx.exception.status_code, 400)

        # Negative duration raises 400
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(notifications.start_gpu_benchmark({"duration": -10}))
        self.assertEqual(ctx.exception.status_code, 400)

        # 3. POST /api/gpu-benchmark/apply for model without history raises 400
        rf_id = "melband_roformer_instvoc_duality_v1.ckpt"
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(notifications.apply_gpu_benchmark({"model_id": rf_id}))
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("No benchmark results available", ctx.exception.detail)

        # Record history for that model and apply
        module_cuda.record_benchmark_result({
            "model_id": rf_id,
            "timestamp": 200.0,
            "device_results": {"cuda:0": {"best_batch_size": 6}},
            "optimal_split": {"cuda:0": 100}
        })
        apply_res = asyncio.run(notifications.apply_gpu_benchmark({"model_id": rf_id}))
        self.assertEqual(apply_res["status"], "applied")
        self.assertEqual(apply_res["model_id"], rf_id)
        self.assertEqual(module_cuda.get_gpu_batch_size("cuda:0", model_id=rf_id), 6)


if __name__ == "__main__":
    unittest.main()
