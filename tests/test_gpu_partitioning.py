"""Exercise equal GPU file allocation and audio assembly without model inference."""
import ast
from contextlib import chdir
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend" / "modules")]
from modules import gpu_partitioning as planning
from modules import module_roformer
from modules import module_spleeter
from modules import module_demucs
from modules import module_ffmpeg_shared
from services import audio_project_service

def setUpModule():
    # Integration cases all exercise the persisted 60/40 workload split.
    config_patch = patch.object(planning, "get_nvidia_config", return_value={"devices": [
        {"device_str": "cuda:0", "load_percent": 60},
        {"device_str": "cuda:1", "load_percent": 40},
    ]})
    config_patch.start()
    unittest.addModuleCleanup(config_patch.stop)


class GpuPartitionPlanningTests(unittest.TestCase):
    def test_one_hour_uses_saved_sixty_forty_split(self):
        self.assertEqual(planning.plan_gpu_partitions(3600, ["cuda:0", "cuda:1"]),
                         [("cuda:0", 0, 2160), ("cuda:1", 2160, 1440)])

    def test_single_gpu_and_cpu_process_the_whole_file(self):
        self.assertEqual(planning.plan_gpu_partitions(7200, ["cpu"]), [])
        self.assertEqual(planning.plan_gpu_partitions(7200, ["cuda:0"]), [])

    def test_short_files_are_also_shared_without_a_ten_minute_threshold(self):
        plan = planning.plan_gpu_partitions(101, ["cuda:0", "cuda:1"])
        self.assertEqual(plan[0], ("cuda:0", 0, 60.6))
        self.assertAlmostEqual(plan[1][1], 60.6)
        self.assertAlmostEqual(plan[1][2], 40.4)

    def test_selected_devices_renormalize_saved_percentages(self):
        plan = planning.plan_gpu_partitions(100, ["cuda:1", "cuda:0"])
        self.assertEqual(plan, [("cuda:1", 0, 40), ("cuda:0", 40, 60)])


class TigerChunkIntegrationTests(unittest.TestCase):
    def test_equal_gpu_parts_join_odd_sample_count_in_order(self):
        # Extract the orchestration function so this test needs no model weights.
        source = ROOT / "backend" / "modules" / "module_tiger.py"
        tree = ast.parse(source.read_text(encoding="utf-8"))
        fn = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "separate_with_tiger")
        fn.decorator_list = []
        calls = []
        frames = {}
        def separate(**kwargs):
            calls.append((kwargs["device_str"], kwargs["tiger_batch_size"]))
            frames[kwargs["device_str"]] = sf.info(kwargs["wav_path"]).frames
            target = str(Path(kwargs["out_dir"]) / "target.wav")
            music = str(Path(kwargs["out_dir"]) / "music.wav")
            shutil.copy2(kwargs["wav_path"], target)
            shutil.copy2(kwargs["wav_path"], music)
            return target, music
        with tempfile.TemporaryDirectory() as directory, chdir(directory):
            audio = np.sin(np.arange(7 * 8000 + 1) * .02).astype("float32") * .1
            source_wav = str(Path(directory) / "source.wav")
            sf.write(source_wav, audio, 8000)
            namespace = dict(os=os, sf=sf, tempfile=tempfile, torch=torch,
                Fore=SimpleNamespace(CYAN="", GREEN=""), Style=SimpleNamespace(RESET_ALL=""),
                DEFAULT_TIGER_TARGET="dialogue", DEFAULT_TIGER_OVERLAP=50, DEFAULT_TIGER_BATCH_SIZE=4,
                get_available_cuda_devices=lambda: ["cuda:0", "cuda:1"],
                get_gpu_batch_size=lambda device, default, model_id=None: 4 if device == "cuda:0" else 2,
                _TIGER_MODEL_INSTANCES={},
                plan_gpu_partitions=planning.plan_gpu_partitions, _separate_single_tiger_pass=separate)
            exec(compile(ast.Module(body=[fn], type_ignores=[]), str(source), "exec"), namespace)
            target, music, _ = namespace[fn.name](source_wav, str(Path(directory) / "out"), "sample", want_instrumental=True)
            expected, _ = sf.read(source_wav)
            for output in [target, music]:
                actual, _ = sf.read(output)
                np.testing.assert_array_equal(actual, expected)
            self.assertEqual(calls.count(("cuda:0", 4)), 1)
            self.assertEqual(calls.count(("cuda:1", 2)), 1)
            self.assertEqual(frames, {"cuda:0": 39201, "cuda:1": 28000})

    def test_streaming_output_buffer_exists_and_preserves_shape(self):
        source = ROOT / "backend" / "look2hear" / "models" / "tiger_dnr.py"
        tree = ast.parse(source.read_text(encoding="utf-8"))
        fn = next(node for node in ast.walk(tree) if isinstance(node, ast.FunctionDef) and node.name == "wav_chunk_inference")
        namespace = {"torch": torch}
        exec(compile(ast.Module(body=[fn], type_ignores=[]), str(source), "exec"), namespace)
        audio = torch.ones(1, 1, 160)
        output = namespace[fn.name](SimpleNamespace(sr=8), lambda batch: batch.repeat(1, 3, 1), audio, hop_length=6, batch_size=2)
        self.assertEqual(tuple(output.shape), (3, 1, 160))
        torch.testing.assert_close(output, torch.ones_like(output))


class RoformerChunkIntegrationTests(unittest.TestCase):
    def test_chunks_and_both_stems_are_rejoined_without_sample_loss(self):
        loaded = []
        attempts = []
        frames = {}
        task_progress = []
        simultaneous = threading.Barrier(2)
        class FakeSeparator:
            def __init__(self, **kwargs):
                self.output_dir = kwargs["output_dir"]
                self.batch_size = kwargs["mdxc_params"]["batch_size"]
            def load_model(self, model_filename):
                loaded.append(str(self.torch_device))
            def separate(self, source):
                attempts.append((str(self.torch_device), self.batch_size))
                if str(self.torch_device) == "cuda:1" and self.batch_size == 2:
                    raise RuntimeError("CUDA out of memory")
                frames[str(self.torch_device)] = sf.info(source).frames
                simultaneous.wait(timeout=5)
                with module_roformer.tqdm(total=10, mininterval=999, leave=False) as bar:
                    bar.update(5)
                names = ["part_(vocals)_.wav", "part_(instrumental)_.wav"]
                for name in names:
                    shutil.copy2(source, Path(self.output_dir) / name)
                return names
        with tempfile.TemporaryDirectory() as directory, chdir(directory):
            source = Path(directory) / "source.wav"
            audio = np.sin(np.arange(7 * 8000 + 1) * .02).astype("float32") * .1
            sf.write(source, audio, 8000)
            fake_package = SimpleNamespace(Separator=FakeSeparator)
            with patch.dict(sys.modules, {"audio_separator.separator": fake_package}), \
                    patch.object(module_roformer, "get_available_cuda_devices", return_value=["cuda:0", "cuda:1"]), \
                    patch.object(module_roformer, "get_gpu_batch_size", side_effect=lambda gpu, default, model_id: {"cuda:0": 4, "cuda:1": 2}[gpu]) as get_batch, \
                    patch.object(module_roformer, "set_gpu_batch_size") as save_batch, \
                    patch.object(torch.cuda, "empty_cache"), \
                    patch.object(torch.cuda, "is_available", return_value=True):
                target, music, _ = module_roformer.separate_with_roformer(
                    str(source), str(Path(directory) / "out"), "sample",
                    want_instrumental=True, roformer_batch_size=2,
                    progress_callback=lambda step, percent: task_progress.append(percent),
                )
            self.assertEqual(sorted(loaded), ["cuda:0", "cuda:1", "cuda:1"])
            self.assertEqual(sorted(attempts), [("cuda:0", 4), ("cuda:1", 1), ("cuda:1", 2)])
            self.assertTrue(all(call.kwargs["model_id"] == module_roformer.DEFAULT_BGM_MODEL for call in get_batch.call_args_list))
            save_batch.assert_called_once_with("cuda:1", 1, model_id=module_roformer.DEFAULT_BGM_MODEL)
            self.assertEqual(frames, {"cuda:0": 39201, "cuda:1": 28000})
            self.assertEqual(task_progress[-1], 85)
            self.assertTrue(any(20 < percent < 85 for percent in task_progress))
            self.assertEqual(task_progress, sorted(task_progress))
            expected, _ = sf.read(source)
            for output in [target, music]:
                actual, _ = sf.read(output)
                np.testing.assert_array_equal(actual, expected)


class SpleeterDurationTests(unittest.TestCase):
    def test_two_parts_run_concurrently_on_cpu_and_join_in_order(self):
        simultaneous = threading.Barrier(2)
        devices = []
        frames = {}
        with tempfile.TemporaryDirectory() as directory, chdir(directory):
            root = Path(directory)
            Path("_temp").mkdir()
            part1 = root / "part_000.wav"
            part2 = root / "part_001.wav"
            p1_audio = np.sin(np.arange(39201) * .02) * .1
            p2_audio = np.sin(np.arange(28000) * .03) * .1
            source = root / "source.wav"
            sf.write(part1, p1_audio, 8000)
            sf.write(part2, p2_audio, 8000)
            sf.write(source, np.concatenate([p1_audio, p2_audio]), 8000)
            def run(command, **kwargs):
                if "spleeter" not in command:
                    return subprocess.run(command, **kwargs)
                output_index = command.index("-o")
                part = Path(command[output_index + 2])
                output = Path(command[output_index + 1]) / part.stem
                output.mkdir(parents=True)
                devices.append(kwargs["env"]["CUDA_VISIBLE_DEVICES"])
                frames[part.name] = sf.info(part).frames
                simultaneous.wait(timeout=5)
                for stem in ["vocals.wav", "accompaniment.wav"]:
                    shutil.copy2(part, output / stem)
                return SimpleNamespace(returncode=0)
            with patch.object(module_spleeter, "tracked_run", side_effect=run):
                target, music, _ = module_spleeter.separate_with_spleeter(
                    str(source),
                    str(root / "out"),
                    "sample",
                    pre_split_segments=[str(part1), str(part2)],
                    want_instrumental=True,
                )
            self.assertEqual(devices, ["", ""])
            self.assertEqual(frames, {"part_000.wav": 39201, "part_001.wav": 28000})
            expected, _ = sf.read(source)
            for output in [target, music]:
                actual, _ = sf.read(output)
                np.testing.assert_array_equal(actual, expected)

    def test_single_gpu_whole_file_overrides_the_cli_ten_minute_default(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "out"
            source = Path(directory) / "source.wav"
            source.write_bytes(b"source")
            commands = []
            def run(command, **kwargs):
                commands.append(command)
                stem_dir = out / "source"
                stem_dir.mkdir(parents=True)
                (stem_dir / "vocals.wav").write_bytes(b"rendered" * 1024)
                return SimpleNamespace(returncode=0)
            with patch.object(module_spleeter, "get_audio_duration", return_value=1000), \
                    patch.object(module_spleeter, "get_available_cuda_devices", return_value=["cuda:0"]), \
                    patch.object(module_spleeter, "tracked_run", side_effect=run):
                target, _, _ = module_spleeter.separate_with_spleeter(str(source), str(out), "source")
            self.assertTrue(Path(target).is_file())
            command = commands[0]
            self.assertEqual(command[command.index("--duration") + 1], "1000")


class StudioChunkCleanupTests(unittest.TestCase):
    def test_roformer_studio_pass_keeps_stems_and_removes_chunk_workspace(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "stems").mkdir()
            source = root / "source.wav"
            sf.write(source, np.ones(1000) * .1, 44100)
            chunks = root / "chunks"
            chunks.mkdir()
            target, music = chunks / "target.wav", chunks / "music.wav"
            shutil.copy2(source, target)
            shutil.copy2(source, music)
            project = {"id": "demo", "source_wav": str(source), "tracks": [], "passes": []}
            payload = SimpleNamespace(pass_name="Roformer", model="roformer", roformer_model="example.ckpt")
            with patch.object(audio_project_service, "load_project_json", return_value=project), \
                    patch.object(audio_project_service, "get_project_dir", return_value=str(root)), \
                    patch.object(audio_project_service, "save_project_json"), \
                    patch.object(module_roformer, "separate_with_roformer", return_value=(str(target), str(music), str(chunks))) as separate:
                _, tracks = audio_project_service.execute_separation_pass_sync("demo", payload)
            self.assertFalse(chunks.exists())
            self.assertEqual(len(tracks), 2)
            self.assertTrue(all(Path(track["file_path"]).is_file() for track in tracks))
            self.assertEqual(separate.call_args.kwargs["model_filename"], "example.ckpt")


class DemucsChunkIntegrationTests(unittest.TestCase):
    def test_equal_gpu_parts_and_stem_assembly(self):
        with tempfile.TemporaryDirectory() as directory, chdir(directory):
            root = Path(directory)
            source = root / "source.wav"
            sf.write(source, np.sin(np.arange(7 * 8000 + 1) * .02) * .1, 8000)
            calls = []
            frames = {}
            def run(command, **kwargs):
                if "demucs.separate" not in command:
                    return subprocess.run(command, **kwargs)
                input_path = Path(command[-1])
                frames[command[command.index("-d") + 1]] = sf.info(input_path).frames
                out = Path(command[command.index("-o") + 1]) / "htdemucs" / input_path.stem
                out.mkdir(parents=True)
                for stem in ["vocals.wav", "no_vocals.wav"]:
                    shutil.copy2(input_path, out / stem)
                calls.append(command[command.index("-d") + 1])
                return SimpleNamespace(returncode=0)
            with patch.object(module_demucs, "get_available_cuda_devices", return_value=["cuda:0", "cuda:1"]), \
                    patch.object(module_demucs, "tracked_run", side_effect=run), \
                    patch.object(module_ffmpeg_shared, "_find_shared_bin_dir", return_value=None):
                target, music, _ = module_demucs.separate_with_demucs(str(source), str(root / "out"), "sample", max_workers=8, want_instrumental=True)
            self.assertEqual(calls.count("cuda:0"), 1)
            self.assertEqual(calls.count("cuda:1"), 1)
            self.assertEqual(frames, {"cuda:0": 39201, "cuda:1": 28000})
            expected, _ = sf.read(source)
            for output in [target, music]:
                actual, _ = sf.read(output)
                np.testing.assert_array_equal(actual, expected)


if __name__ == "__main__":
    unittest.main()
