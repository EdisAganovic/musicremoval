"""Verify separated videos use MP4/H.264/AAC, including real WebM conversion."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend/modules")]
from modules import processor_export as export
from modules import processor_config
from services import audio_project_service


class VideoExportContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def test_webm_is_really_converted_for_all_separation_models(self):
        """All three models share this exporter; inspect actual output streams."""
        source = self.root / "source.webm"
        audio = self.root / "separated.wav"
        subprocess.run([
            export.FFMPEG_EXE, "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "testsrc2=size=128x72:rate=12",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
            "-t", "0.5", "-c:v", "libvpx-vp9", "-c:a", "libopus", str(source),
        ], check=True)
        subprocess.run([
            export.FFMPEG_EXE, "-y", "-loglevel", "error", "-i", str(source),
            "-vn", "-c:a", "pcm_s16le", str(audio),
        ], check=True)
        for model in ["Roformer", "Demucs", "TIGER"]:
            with self.subTest(model=model), patch.object(export, "resolve_h264_video_codec", return_value="libx264"):
                output = self.root / f"{model}.mp4"
                export.execute_ffmpeg_video_export(
                    str(source), str(audio), str(output), "webm", "copy", None,
                    "libopus", "128k", skip_video_encoding=True,
                    resolution="original", description=model,
                )
                info = json.loads(subprocess.check_output([
                    str(ROOT / "backend/modules/ffprobe.exe"), "-v", "error",
                    "-show_entries", "format=format_name:stream=codec_type,codec_name,pix_fmt",
                    "-of", "json", str(output),
                ], text=True))
                self.assertIn("mp4", info["format"]["format_name"])
                codecs = {stream["codec_type"]: stream["codec_name"] for stream in info["streams"]}
                self.assertEqual(codecs, {"video": "h264", "audio": "aac"})
                video = next(stream for stream in info["streams"] if stream["codec_type"] == "video")
                self.assertEqual(video["pix_fmt"], "yuv420p")

    def test_encoder_failure_never_falls_back_to_source_codec(self):
        commands = []
        def fail(command, **kwargs):
            commands.append(command)
            raise subprocess.CalledProcessError(1, command)
        with patch.object(export, "resolve_h264_video_codec", return_value="h264_nvenc"), \
                patch.object(export, "tracked_run", side_effect=fail):
            with self.assertRaises(subprocess.CalledProcessError):
                export.execute_ffmpeg_video_export(
                    "source.webm", "audio.wav", str(self.root / "out.mp4"),
                    "mp4", "h264_nvenc", None, "aac", "192k",
                )
        self.assertEqual([cmd[cmd.index("-c:v") + 1] for cmd in commands], ["h264_nvenc", "libx264"])
        self.assertTrue(all(cmd[cmd.index("-c:a") + 1] == "aac" for cmd in commands))

    def test_h264_source_can_be_copied_with_aac_audio(self):
        commands = []
        def write_output(command, **kwargs):
            commands.append(command)
            Path(command[-1]).write_bytes(b"test-output")
        with patch.object(export, "get_video_codec", return_value="h264"), \
                patch.object(export, "tracked_run", side_effect=write_output):
            export.execute_ffmpeg_video_export(
                "source.mp4", "audio.wav", str(self.root / "out.mp4"),
                "mp4", "copy", None, "libopus", "192k", skip_video_encoding=True,
            )
        command = commands[0]
        self.assertEqual(command[command.index("-c:v") + 1], "copy")
        self.assertEqual(command[command.index("-c:a") + 1], "aac")

    def test_instrumental_output_has_mp4_extension_even_with_old_webm_setting(self):
        settings = {"output": {"format": "webm"}, "video": {"codec": "copy"}}
        with patch.object(export, "TEMP_DIR", str(self.root)), \
                patch.object(export, "convert_audio_with_ffmpeg", return_value=True), \
                patch.object(export, "execute_ffmpeg_video_export", return_value=True) as encode:
            output = export.encode_instrumental_output(
                "instrumental.wav", False, "source.webm", str(self.root),
                "movie", settings, True, 1,
            )
        self.assertEqual(Path(output).suffix, ".mp4")
        self.assertEqual(encode.call_args.kwargs["output_format"], "mp4")

    def test_studio_remux_uses_same_codec_contract(self):
        project_dir = self.root / "project"
        project_dir.mkdir()
        source, mix = self.root / "source.webm", self.root / "mix.wav"
        source.write_bytes(b"source")
        mix.write_bytes(b"audio")
        def encode(**kwargs):
            Path(kwargs["output_file"]).write_bytes(b"output")
            return True
        with patch.object(audio_project_service, "load_project_json", return_value={"video_file": str(source), "source_name": "source.webm"}), \
                patch.object(audio_project_service, "get_project_dir", return_value=str(project_dir)), \
                patch.object(audio_project_service, "render_project_mixdown", return_value=str(mix)), \
                patch.object(audio_project_service, "NOMUSIC_DIR", str(self.root)), \
                patch.object(export, "execute_ffmpeg_video_export", side_effect=encode) as converter:
            result = audio_project_service.mux_video_sync("test")
        self.assertEqual(Path(result["output_video"]).suffix, ".mp4")
        self.assertEqual(converter.call_args.kwargs["video_codec"], "h264_nvenc")
        self.assertEqual(converter.call_args.kwargs["audio_codec"], "aac")

    def test_config_load_does_not_mutate_export_defaults(self):
        config = self.root / "video.json"
        config.write_text(json.dumps({"video": {"codec": "copy"}, "output": {"format": "webm"}}))
        processor_config.load_config(str(config))
        defaults = processor_config.load_config(str(self.root / "missing.json"))
        self.assertEqual(defaults["video"]["codec"], "h264_nvenc")
        self.assertEqual(defaults["output"]["format"], "mp4")


if __name__ == "__main__":
    unittest.main()
