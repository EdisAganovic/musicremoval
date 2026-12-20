"""Video export must honor selected physical GPUs, including GPU 1 alone."""
from pathlib import Path
from contextlib import chdir
import sys
import tempfile
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend/modules")]
from modules import module_ffmpeg as ffmpeg
from modules import processor_export as export


def test_nvenc_probe_uses_selected_physical_device():
    calls = []

    def run(command, **kwargs):
        calls.append(command)
        return SimpleNamespace(stdout="h264_nvenc", returncode=0)

    with patch.object(ffmpeg, "get_nvenc_device_ids", return_value=["1"]), \
            patch.object(ffmpeg, "_NVENC_H264_AVAILABLE", None), \
            patch.object(ffmpeg, "tracked_run", side_effect=run):
        assert ffmpeg.check_nvenc_h264_support()
    assert calls[-1][calls[-1].index("-gpu") + 1] == "1"


def test_cpu_selection_does_not_reuse_cached_gpu_probe():
    with patch.object(ffmpeg, "get_nvenc_device_ids", return_value=[]), \
            patch.object(ffmpeg, "_NVENC_H264_AVAILABLE", True), \
            patch.object(ffmpeg, "tracked_run") as run:
        assert not ffmpeg.check_nvenc_h264_support()
        run.assert_not_called()


def test_standard_export_binds_decode_and_encode_to_gpu_one():
    commands = []

    def run(command, **kwargs):
        commands.append(command)
        Path(command[-1]).write_bytes(b"output")

    with tempfile.TemporaryDirectory() as directory, \
            patch.object(export, "get_nvenc_device_ids", return_value=["1"]), \
            patch.object(export, "resolve_h264_video_codec", return_value="h264_nvenc"), \
            patch.object(export, "tracked_run", side_effect=run):
        export.execute_ffmpeg_video_export(
            "source.mp4", "mix.wav", str(Path(directory) / "result.mp4"),
            "mp4", "h264_nvenc", None, "aac", "192k",
        )
    assert commands[0][commands[0].index("-hwaccel_device") + 1] == "1"
    assert commands[0][commands[0].index("-gpu") + 1] == "1"


def test_parallel_export_keeps_nonzero_gpu_index():
    commands = []

    def run(command, **kwargs):
        commands.append(command)
        Path(command[-1]).write_bytes(b"output")

    with tempfile.TemporaryDirectory() as directory, chdir(directory), \
            patch.object(ffmpeg, "get_nvenc_device_ids", return_value=["1"]), \
            patch.object(ffmpeg, "get_audio_duration", return_value=60), \
            patch.object(ffmpeg, "tracked_run", side_effect=run):
        Path("_temp").mkdir()
        assert ffmpeg.execute_super_keyframe_nvenc_export(
            "source.mp4", "mix.wav", str(Path(directory) / "result.mp4"),
            "mp4", None, "aac", "192k", num_chunks=2,
        )
    encodes = [command for command in commands if "-gpu" in command]
    assert len(encodes) == 2
    assert all(command[command.index("-gpu") + 1] == "1" for command in encodes)
