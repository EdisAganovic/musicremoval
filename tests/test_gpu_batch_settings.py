"""GPU profiling must preserve persisted settings consumed by TIGER workers."""
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from modules import module_cuda


class GpuBatchSettingsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "nvidia.json"
        config_patch = patch.object(module_cuda, "NVIDIA_CONFIG_PATH", str(self.path))
        config_patch.start()
        self.addCleanup(config_patch.stop)
        props = [
            SimpleNamespace(name="RTX 5070 Ti", total_memory=16 * 1024**3, major=12, minor=0),
            SimpleNamespace(name="RTX 3080", total_memory=10 * 1024**3, major=8, minor=6),
        ]
        self.torch = SimpleNamespace(
            cuda=SimpleNamespace(is_available=lambda: True, device_count=lambda: 2,
                                 get_device_properties=lambda i: props[i]),
            version=SimpleNamespace(cuda="12.8"),
        )
        torch_patch = patch.dict(sys.modules, {"torch": self.torch})
        torch_patch.start()
        self.addCleanup(torch_patch.stop)

    def test_saved_settings_survive_repeated_job_hardware_checks(self):
        module_cuda.detect_and_save_nvidia_info()
        module_cuda.set_gpu_batch_size("cuda:1", 2)
        for _ in range(2):
            self.assertTrue(module_cuda.check_gpu_cuda_support())
            config = module_cuda.get_nvidia_config()
            self.assertEqual([d["batch_size"] for d in config["devices"]], [4, 2])
            self.assertEqual(module_cuda.get_gpu_batch_size("cuda:1"), 2)
        self.assertEqual(json.loads(self.path.read_text())["devices"][1]["batch_size"], 2)

    def test_smi_fallback_preserves_settings_and_refreshes_hardware(self):
        module_cuda.detect_and_save_nvidia_info()
        module_cuda.set_gpu_batch_size("cuda:0", 8)
        module_cuda.set_gpu_batch_size("cuda:1", 2)
        result = SimpleNamespace(stdout="0, RTX 5070 Ti, 16384\n1, RTX 3080, 10240\n")
        with patch.object(self.torch.cuda, "is_available", side_effect=RuntimeError("torch unavailable")), \
                patch.object(module_cuda.subprocess, "run", return_value=result):
            config = module_cuda.detect_and_save_nvidia_info()
        self.assertEqual([d["batch_size"] for d in config["devices"]], [8, 2])
        self.assertEqual(config["batch_size"], 8)
        self.assertEqual(config["devices"][1]["vram_gb"], 10)

    def test_new_devices_default_to_four(self):
        self.path.write_text(json.dumps({"devices": [{"id": 0, "batch_size": 2}]}))
        config = module_cuda.detect_and_save_nvidia_info()
        self.assertEqual([d["batch_size"] for d in config["devices"]], [2, 4])

    def test_invalid_saved_setting_uses_default(self):
        self.path.write_text(json.dumps({"devices": [{"id": 1, "batch_size": "invalid"}]}))
        config = module_cuda.detect_and_save_nvidia_info()
        self.assertEqual(config["devices"][1]["batch_size"], 4)

    def test_save_failure_is_reported_to_caller(self):
        module_cuda.detect_and_save_nvidia_info()
        with patch("builtins.open", side_effect=PermissionError("cannot persist")), \
                patch.object(module_cuda, "get_nvidia_config", return_value={"devices": [{"id": 1, "batch_size": 4}]}):
            with self.assertRaises(PermissionError):
                module_cuda.set_gpu_batch_size("cuda:1", 2)

    def test_default_split_and_custom_split_survive_detection_and_batch_changes(self):
        config = module_cuda.detect_and_save_nvidia_info()
        self.assertEqual([d["load_percent"] for d in config["devices"]], [60, 40])
        module_cuda.set_gpu_load_split({"cuda:0": 70, "cuda:1": 30})
        module_cuda.set_gpu_batch_size("cuda:1", 2)
        config = module_cuda.detect_and_save_nvidia_info()
        self.assertEqual([d["load_percent"] for d in config["devices"]], [70, 30])
        self.assertEqual([d["batch_size"] for d in config["devices"]], [4, 2])

    def test_invalid_splits_do_not_change_persisted_config(self):
        module_cuda.detect_and_save_nvidia_info()
        previous = self.path.read_bytes()
        for split in [{"cuda:0": 60}, {"cuda:0": 60, "cuda:2": 40},
                      {"cuda:0": 0, "cuda:1": 100}, {"cuda:0": 80, "cuda:1": 40},
                      {"cuda:0": float("nan"), "cuda:1": 40}]:
            with self.assertRaises(ValueError):
                module_cuda.set_gpu_load_split(split)
            self.assertEqual(self.path.read_bytes(), previous)

    def test_api_split_contract_saves_and_returns_config(self):
        import ast
        import asyncio
        from fastapi import HTTPException
        source = Path(__file__).resolve().parents[1] / "backend/routes/notifications.py"
        tree = ast.parse(source.read_text(encoding="utf-8"))
        fn = next(n for n in tree.body if isinstance(n, ast.AsyncFunctionDef) and n.name == "update_gpu_configuration")
        fn.decorator_list = []
        namespace = {"HTTPException": HTTPException}
        exec(compile(ast.Module(body=[fn], type_ignores=[]), str(source), "exec"), namespace)
        module_cuda.detect_and_save_nvidia_info()
        response = asyncio.run(namespace[fn.name]({"load_split": {"cuda:0": 65, "cuda:1": 35}}))
        self.assertEqual(response["status"], "ok")
        self.assertEqual([d["load_percent"] for d in response["config"]["devices"]], [65, 35])
        with self.assertRaises(HTTPException) as error:
            asyncio.run(namespace[fn.name]({"load_split": {"cuda:0": 65, "cuda:1": 40}}))
        self.assertEqual(error.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
