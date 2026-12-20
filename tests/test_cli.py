"""Focused pytest suite for the standalone separation CLI (fakes only, no GPU/model downloads)."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import pytest
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend"))
if str(ROOT / "backend" / "modules") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend" / "modules"))

import main as cli_main
from modules import gpu_partitioning, module_cuda, module_demucs


def _seed_nvidia_json(path: Path) -> None:
    payload = {
        "cuda_available": True,
        "gpu_name": "RTX 5070 Ti",
        "vram_gb": 16.0,
        "cuda_version": "12.8",
        "device_count": 2,
        "nvenc_engines": 2,
        "optimal_chunks": 4,
        "supports_av1_nvenc": True,
        "supports_hevc_nvenc": True,
        "supports_h264_nvenc": True,
        "batch_size": 4,
        "devices": [
            {
                "id": 0,
                "device_str": "cuda:0",
                "gpu_name": "RTX 5070 Ti",
                "vram_gb": 16.0,
                "nvenc_engines": 2,
                "optimal_chunks": 4,
                "supports_av1_nvenc": True,
                "supports_hevc_nvenc": True,
                "supports_h264_nvenc": True,
                "load_percent": 60,
                "batch_size": 4,
                "model_batch_sizes": {"tiger": 10},
            },
            {
                "id": 1,
                "device_str": "cuda:1",
                "gpu_name": "RTX 3080",
                "vram_gb": 10.0,
                "nvenc_engines": 1,
                "optimal_chunks": 2,
                "supports_av1_nvenc": False,
                "supports_hevc_nvenc": True,
                "supports_h264_nvenc": True,
                "load_percent": 40,
                "batch_size": 4,
                "model_batch_sizes": {"tiger": 6},
            },
        ],
        "benchmark_history": {},
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


@pytest.fixture
def isolated_nvidia_cfg(tmp_path, monkeypatch):
    cfg_path = tmp_path / "nvidia.json"
    _seed_nvidia_json(cfg_path)
    monkeypatch.setattr(module_cuda, "NVIDIA_CONFIG_PATH", str(cfg_path))
    return cfg_path


@pytest.mark.parametrize("name", ["source.wav", "source.bin", "output.wav", ".demucspleeter_manifest.json"])
def test_manifest_cannot_replace_media_input_or_ledger(tmp_path, isolated_nvidia_cfg, capsys, name):
    src = tmp_path / ("source.bin" if name == "source.bin" else "source.wav")
    src.write_bytes(b"input")
    target = tmp_path / name
    if target != src:
        target.write_bytes(b"existing")
    before = target.read_bytes()
    code = cli_main.main(["--manifest", str(target), "separate", "--file", str(src),
                          "--output", str(tmp_path), "--dry-run", "--json"])
    assert code == 1
    assert "--manifest" in json.loads(capsys.readouterr().out)["error"]
    assert target.read_bytes() == before


@pytest.mark.parametrize("name", ["pipeline.json", "audio.bin"])
def test_manifest_protects_pipeline_and_relative_source(tmp_path, isolated_nvidia_cfg, capsys, name):
    spec = tmp_path / "pipeline.json"
    (tmp_path / "audio.bin").write_bytes(b"original")
    spec.write_text(json.dumps({"source": "audio.bin", "passes": [{"name": "first", "model": "tiger"}]}))
    target = tmp_path / name
    before = target.read_bytes()
    code = cli_main.main(["pipeline", "--spec", str(spec), "--output", str(tmp_path),
                          "--manifest", str(target), "--dry-run", "--json"])
    assert code == 1
    assert "--manifest" in json.loads(capsys.readouterr().out)["error"]
    assert target.read_bytes() == before


def test_manifest_failure_still_emits_one_json_result(tmp_path, capsys):
    target = tmp_path / "report.json"
    target.write_bytes(b"previous")
    with patch("cli.manifest.os.replace", side_effect=PermissionError("locked")) as replace:
        code = cli_main.main(["models", "--json", "--manifest", str(target)])
    replace.assert_called_once()
    payload = json.loads(capsys.readouterr().out)
    assert code == payload["exit_code"] == 1
    assert "locked" in payload["error"]
    assert target.read_bytes() == b"previous"
    assert list(tmp_path.iterdir()) == [target]
    assert cli_main.main(["models", "--json", "--manifest", str(tmp_path)]) == 1
    assert json.loads(capsys.readouterr().out)["status"] == "failed"


@pytest.mark.parametrize("command", ["separate", "stems"])
def test_recursive_batch_prunes_outputs(tmp_path, isolated_nvidia_cfg, capsys, command):
    media = tmp_path / "media"
    out = media / "nested" / "processed"
    out.mkdir(parents=True)
    (out / "previous.wav").write_bytes(b"output")
    src = out.parent / "original.wav"
    src.write_bytes(b"input")
    args = [command, "--model", "tiger", "--folder", str(media), "--recursive",
            "--json", "--resume", "--dry-run", "--output"]
    assert cli_main.main([*args, str(out)]) == 0
    assert [item["input"] for item in json.loads(capsys.readouterr().out)["items"]] == [str(src)]
    assert cli_main.main([*args, str(media)]) == 1
    assert "--output-dir" in json.loads(capsys.readouterr().out)["error"]


def test_help_and_models_no_heavy_imports_and_no_downloader(capsys):
    probe = subprocess.run([
        sys.executable, "-c",
        "import main,sys; main.main(['models','--json']); "
        "assert not any(m in sys.modules for m in "
        "('torch','demucs','spleeter','audio_separator','module_ytdlp'))",
    ], cwd=ROOT, capture_output=True, text=True)
    assert probe.returncode == 0, probe.stderr

    with pytest.raises(SystemExit) as help_exc:
        cli_main.main(["--help"])
    assert help_exc.value.code == 0

    with pytest.raises(SystemExit) as dl_exc:
        cli_main.main(["download", "https://example.com"])
    assert dl_exc.value.code == 2
    capsys.readouterr()

    code = cli_main.main(["--json", "models"])
    assert code == 0
    out = capsys.readouterr().out
    data = json.loads(out)
    assert data["command"] == "models"
    assert data["default_model"] == "tiger"
    assert set(data["families"].keys()) == {"tiger", "roformer", "demucs"}
    assert len(data["families"]["roformer"]["models"]) == 10
    assert set(data["families"]["tiger"]["targets"]) == {"dialogue_sfx", "dialogue", "sfx", "music"}
    assert data["families"]["tiger"]["overlaps"] == [50, 75]
    assert {"htdemucs", "htdemucs_ft", "htdemucs_6s"} <= set(data["families"]["demucs"]["variants"].keys())


def test_argument_validation_errors_before_inference(tmp_path, isolated_nvidia_cfg, capsys):
    sample = tmp_path / "clip.wav"
    sample.write_bytes(b"RIFFdemo")
    out_dir = tmp_path / "out"

    with pytest.raises(SystemExit) as exc:
        cli_main.main(["separate", "--file", str(sample)])
    assert exc.value.code == 2

    # Missing file returns non-zero exit code without invoking processor
    with patch("modules.module_processor.process_file") as proc:
        code = cli_main.main(["separate", "--file", str(tmp_path / "missing.mp4"), "--output-dir", str(out_dir), "--json"])
        assert code == 1
        proc.assert_not_called()
    err_json = json.loads(capsys.readouterr().out)
    assert err_json["status"] == "failed"

    bad_invocations = [
        ["separate", "--file", str(sample), "--output", str(out_dir), "--model", "invalid_model"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--model", "roformer", "--roformer-model", "bogus"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--model", "demucs", "--demucs-model", "htdemucs_99s"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--duration", "0"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--audio-track", "-1"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--gpus", "9"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--gpus", "0,1", "--gpu-split", "60,30"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--gpus", "0,1", "--gpu-batch-sizes", "0,4"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--device", "cpu", "--gpu-split", "100"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--model", "both"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--model", "spleeter"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--spleeter-stems", "4"],
        ["separate", "--file", str(sample), "--output", str(out_dir), "--use-docker"],
        ["stems", "--file", str(sample), "--output", str(out_dir), "--model", "both"],
        ["stems", "--file", str(sample), "--output", str(out_dir), "--model", "spleeter"],
    ]
    for argv in bad_invocations:
        try:
            rc = cli_main.main(argv)
            assert rc != 0, f"Expected non-zero exit for {argv}"
        except SystemExit as sysex:
            assert sysex.code != 0

    for removed_model in ("spleeter", "both"):
        assert cli_main.main(["separate", "--file", str(sample), "--output", str(out_dir), "--model", removed_model, "--json"]) == 1
        err_payload = json.loads(capsys.readouterr().out)
        assert "tiger, roformer, demucs" in err_payload["error"]
        assert cli_main.main(["stems", "--file", str(sample), "--output", str(out_dir), "--model", removed_model, "--json"]) == 1
        err_payload = json.loads(capsys.readouterr().out)
        assert "tiger, roformer, demucs" in err_payload["error"]


def test_separate_option_propagation_json_isolation_and_output_dir(tmp_path, isolated_nvidia_cfg, capsys):
    f1 = tmp_path / "a.mp4"
    f2 = tmp_path / "b.wav"
    f1.write_bytes(b"video")
    f2.write_bytes(b"audio")
    out_dir = tmp_path / "custom_out"
    manifest_file = tmp_path / "run_manifest.json"
    captured_calls = []

    def fake_process(input_file, **kwargs):
        print("NOISY STDOUT LOG THAT MUST NOT CORRUPT JSON")
        captured_calls.append((input_file, kwargs))
        Path(kwargs["output_dir"]).mkdir(parents=True, exist_ok=True)
        prim = Path(kwargs["output_dir"]) / f"{Path(input_file).stem}_vocals.wav"
        inst = Path(kwargs["output_dir"]) / f"{Path(input_file).stem}_inst.wav"
        prim.write_bytes(b"vocals")
        inst.write_bytes(b"inst")
        return str(prim), {"extract": 0.2, "roformer": 1.1}, str(inst)

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("modules.module_processor.process_file", side_effect=fake_process):
        code = cli_main.main([
            "separate",
            "--file", str(f1),
            "--file", str(f2),
            "--output-dir", str(out_dir),
            "--model", "roformer",
            "--roformer-model", "bs",
            "--demucs-model", "htdemucs_6s",
            "--tiger-target", "dialogue",
            "--tiger-overlap", "75",
            "--roformer-batch-size", "2",
            "--demucs-jobs", "1",
            "--duration", "15",
            "--audio-track", "2",
            "--export-instrumental",
            "--remove-silence",
            "--skip-video-encoding",
            "--super-keyframe",
            "--resolution", "720p",
            "--keep-temp",
            "--json",
            "--manifest", str(manifest_file),
        ])

    assert code == 0
    captured = capsys.readouterr()
    assert "NOISY STDOUT LOG" in captured.err
    payload = json.loads(captured.out)
    assert payload["exit_code"] == 0
    assert payload["status"] == "completed"
    assert payload["output_dir"] == str(out_dir.resolve())
    assert len(payload["results"]) == 2
    assert all(Path(p).is_absolute() for p in payload["outputs"])
    assert manifest_file.is_file()

    assert len(captured_calls) == 2
    _, kw = captured_calls[0]
    assert kw["model"] == "roformer"
    assert kw["roformer_model"] == "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
    assert kw["demucs_model"] == "htdemucs_6s"
    assert "spleeter_stems" not in kw
    assert "skip_docker_image" not in kw
    assert kw["tiger_target"] == "dialogue"
    assert kw["tiger_overlap"] == 75
    assert kw["roformer_batch_size"] == 2
    assert kw["demucs_jobs"] == 1
    assert kw["duration"] == 15.0
    assert kw["audio_track"] == 2
    assert kw["export_instrumental"] is True
    assert kw["remove_silence"] is True
    assert kw["skip_video_encoding"] is True
    assert kw["super_keyframe"] is True
    assert kw["resolution"] == "720p"
    assert kw["keep_temp"] is True
    assert kw["output_dir"] == str(out_dir.resolve())


def test_separate_tuple_failure_and_batch_error_exit(tmp_path, isolated_nvidia_cfg, capsys):
    sub = tmp_path / "media" / "nested"
    sub.mkdir(parents=True)
    f1 = tmp_path / "media" / "01.wav"
    f2 = sub / "02.mp4"
    f1.write_bytes(b"ok")
    f2.write_bytes(b"bad")
    out_dir = tmp_path / "out"

    def fake_process(input_file, **kwargs):
        if Path(input_file).name == "01.wav":
            out = Path(kwargs["output_dir"]) / "01_out.wav"
            Path(kwargs["output_dir"]).mkdir(parents=True, exist_ok=True)
            out.write_bytes(b"data")
            return str(out), {"extract": 0.1}, None
        return False, {"extract": 0.1}, None

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("modules.module_processor.process_file", side_effect=fake_process):
        code = cli_main.main([
            "separate",
            "--folder", str(tmp_path / "media"),
            "--recursive",
            "--output-dir", str(out_dir),
            "--model", "tiger",
            "--json",
        ])

    assert code == 1
    payload = json.loads(capsys.readouterr().out)
    assert payload["exit_code"] == 1
    assert payload["status"] == "partial_failure"
    assert [r["status"] for r in payload["results"]] == ["completed", "failed"]


def test_resume_uses_settings_identity_and_output_presence(tmp_path, isolated_nvidia_cfg, capsys):
    src = tmp_path / "movie.mp4"
    src.write_bytes(b"movie")
    out_dir = tmp_path / "out"
    calls = []

    def fake_process(input_file, **kwargs):
        calls.append(kwargs["model"])
        Path(kwargs["output_dir"]).mkdir(parents=True, exist_ok=True)
        out = Path(kwargs["output_dir"]) / f"out_{kwargs['model']}_{len(calls)}.mp4"
        out.write_bytes(b"video")
        return str(out), {}, None

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("modules.module_processor.process_file", side_effect=fake_process):
        assert cli_main.main(["separate", "--file", str(src), "--output", str(out_dir), "--model", "demucs", "--json"]) == 0
        capsys.readouterr()
        # Same model + settings with --resume -> skipped
        assert cli_main.main(["separate", "--file", str(src), "--output", str(out_dir), "--model", "demucs", "--resume", "--json"]) == 0
        res_skip = json.loads(capsys.readouterr().out)
        assert res_skip["results"][0]["status"] == "skipped"
        assert len(calls) == 1

        # Different model with --resume -> NOT skipped
        assert cli_main.main(["separate", "--file", str(src), "--output", str(out_dir), "--model", "tiger", "--resume", "--json"]) == 0
        res_tiger = json.loads(capsys.readouterr().out)
        assert res_tiger["results"][0]["status"] == "completed"
        assert calls == ["demucs", "tiger"]

        # Remove demucs output -> --resume re-runs demucs
        for p in res_skip["results"][0]["outputs"]:
            Path(p).unlink()
        assert cli_main.main(["separate", "--file", str(src), "--output", str(out_dir), "--model", "demucs", "--resume", "--json"]) == 0
        capsys.readouterr()
        assert calls == ["demucs", "tiger", "demucs"]


def test_gpu_overrides_isolated_from_disk_and_restored(tmp_path, isolated_nvidia_cfg):
    before_bytes = isolated_nvidia_cfg.read_bytes()
    src = tmp_path / "track.wav"
    src.write_bytes(b"audio")
    out_dir = tmp_path / "out"
    observed = {}

    def fake_process_gpu1(input_file, **kwargs):
        observed["devs"] = module_cuda.get_available_cuda_devices()
        observed["bs1"] = module_cuda.get_gpu_batch_size("cuda:1", model_id="tiger")
        # Simulate OOM auto-tune while invocation override is active; disk must stay intact
        module_cuda.set_gpu_batch_size("cuda:1", 1, model_id="tiger")
        observed["bs1_after_oom"] = module_cuda.get_gpu_batch_size("cuda:1", model_id="tiger")
        Path(kwargs["output_dir"]).mkdir(parents=True, exist_ok=True)
        out = Path(kwargs["output_dir"]) / "res1.wav"
        out.write_bytes(b"ok")
        return str(out), {}, None

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("modules.module_processor.process_file", side_effect=fake_process_gpu1):
        code = cli_main.main([
            "separate", "--file", str(src), "--output", str(out_dir),
            "--model", "tiger", "--gpus", "1", "--gpu-batch-sizes", "2",
        ])

    assert code == 0
    assert observed == {"devs": ["cuda:1"], "bs1": 2, "bs1_after_oom": 1}
    assert isolated_nvidia_cfg.read_bytes() == before_bytes
    assert module_cuda.get_available_cuda_devices() == ["cuda:0", "cuda:1"]
    assert module_cuda.get_gpu_batch_size("cuda:1", model_id="tiger") == 6

    # Dual GPU custom split + saved model batch size respected when not overridden
    observed_split = {}

    def fake_process_dual(input_file, **kwargs):
        observed_split["plan"] = gpu_partitioning.plan_gpu_partitions(100.0, module_cuda.get_available_cuda_devices())
        observed_split["bs0"] = module_cuda.get_gpu_batch_size("cuda:0", model_id="tiger")
        observed_split["bs1"] = module_cuda.get_gpu_batch_size("cuda:1", model_id="tiger")
        out = Path(kwargs["output_dir"]) / "res2.wav"
        out.write_bytes(b"ok")
        return str(out), {}, None

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("modules.module_processor.process_file", side_effect=fake_process_dual):
        code = cli_main.main([
            "separate", "--file", str(src), "--output", str(out_dir),
            "--model", "tiger", "--gpus", "0,1", "--gpu-split", "70,30",
        ])
    assert code == 0
    assert observed_split["plan"] == [("cuda:0", 0.0, 70.0), ("cuda:1", 70.0, 30.0)]
    assert observed_split["bs0"] == 10
    assert observed_split["bs1"] == 6
    assert gpu_partitioning.plan_gpu_partitions(100.0, ["cuda:0", "cuda:1"]) == [("cuda:0", 0.0, 60.0), ("cuda:1", 60.0, 40.0)]

    # CPU mode override
    observed_cpu = {}

    def fake_process_cpu(input_file, **kwargs):
        observed_cpu["devs"] = module_cuda.get_available_cuda_devices()
        observed_cpu["cfg"] = module_cuda.get_nvidia_config()
        out = Path(kwargs["output_dir"]) / "res3.wav"
        out.write_bytes(b"ok")
        return str(out), {}, None

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("modules.module_processor.process_file", side_effect=fake_process_cpu):
        code = cli_main.main([
            "separate", "--file", str(src), "--output", str(out_dir),
            "--model", "demucs", "--device", "cpu",
        ])
    assert code == 0
    assert observed_cpu["devs"] == ["cpu"]
    assert observed_cpu["cfg"]["cuda_available"] is False
    assert module_cuda.get_available_cuda_devices() == ["cuda:0", "cuda:1"]


def test_stems_exports_individual_wavs_for_demucs_6s(tmp_path, isolated_nvidia_cfg, capsys):
    src = tmp_path / "song.wav"
    sf.write(src, np.sin(np.arange(8000) * 0.05).astype("float32") * 0.1, 8000)
    out_dir = tmp_path / "stems_out"

    def fake_extract(input_file, dest_wav, **kwargs):
        shutil.copy2(src, dest_wav)
        return {"track_index": 0, "language": "und"}

    def fake_demucs_run(cmd, **kwargs):
        in_wav = Path(cmd[-1])
        out_idx = cmd.index("-o") + 1
        model_idx = cmd.index("-n") + 1
        model_name = cmd[model_idx]
        stem_dir = Path(cmd[out_idx]) / model_name / in_wav.stem
        stem_dir.mkdir(parents=True, exist_ok=True)
        for s in ("drums", "bass", "other", "vocals", "guitar", "piano"):
            shutil.copy2(in_wav, stem_dir / f"{s}.wav")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("cli.pipeline.extract_source_audio_to_wav", side_effect=fake_extract), \
            patch.object(module_demucs, "tracked_run", side_effect=fake_demucs_run), \
            patch("modules.module_ffmpeg_shared._find_shared_bin_dir", return_value=None):
        code = cli_main.main([
            "stems", "--file", str(src), "--output", str(out_dir),
            "--model", "demucs", "--demucs-model", "htdemucs_6s", "--gpus", "0,1", "--json",
        ])
    assert code == 0
    dm_payload = json.loads(capsys.readouterr().out)
    dm_stems = dm_payload["results"][0]["stems"]
    assert set(dm_stems.keys()) == {"drums", "bass", "other", "vocals", "guitar", "piano"}
    assert all(Path(p).is_file() and Path(p).parent == out_dir.resolve() for p in dm_stems.values())


def test_pipeline_validation_and_sequential_branching_execution(tmp_path, isolated_nvidia_cfg, capsys):
    src = tmp_path / "movie.mp4"
    src.write_bytes(b"video")
    out_dir = tmp_path / "pipe_out"

    # Invalid references must fail before execution
    bad_specs = [
        {"source": str(src), "passes": [{"name": "../bad", "model": "tiger"}]},
        {"source": str(src), "passes": [{"name": "p1", "input": "p2.dialogue", "model": "roformer"}, {"name": "p2", "model": "tiger"}]},
        {"source": str(src), "passes": [{"name": "p1", "model": "tiger"}, {"name": "p2", "input": "p1.guitar", "model": "roformer"}]},
        {"source": str(src), "passes": [{"name": "p1", "mode": "separate", "model": "tiger", "export_instrumental": False}, {"name": "p2", "input": "p1.instrumental", "model": "roformer"}]},
        {"source": str(src), "passes": [{"name": "p1", "model": "tiger", "unknown_field": 1}]},
        {"source": str(src), "passes": [{"name": "p1", "model": "spleeter"}]},
        {"source": str(src), "passes": [{"name": "p1", "mode": "separate", "model": "both"}]},
        {"source": str(src), "passes": [{"name": "p1", "model": "tiger", "spleeter_stems": 4}]},
        {"source": str(src), "passes": [{"name": "p1", "model": "tiger", "skip_docker_image": True}]},
    ]
    for idx, spec_obj in enumerate(bad_specs):
        spec_p = tmp_path / f"bad_{idx}.json"
        spec_p.write_text(json.dumps(spec_obj), encoding="utf-8")
        assert cli_main.main(["pipeline", "--spec", str(spec_p), "--output", str(out_dir)]) == 1
        capsys.readouterr()

    good_spec = {
        "source": str(src),
        "passes": [
            {
                "name": "pass1_tiger",
                "input": "source",
                "mode": "stems",
                "model": "tiger",
                "tiger_overlap": 75,
                "gpus": [0, 1],
                "gpu_split": [60, 40],
                "export": ["dialogue"],
            },
            {
                "name": "pass2_dereverb",
                "input": "pass1_tiger.dialogue",
                "mode": "stems",
                "model": "roformer",
                "roformer_model": "dereverb",
                "gpus": [0],
                "export": ["vocals"],
            },
            {
                "name": "pass3_demucs",
                "input": "source",
                "mode": "stems",
                "model": "demucs",
                "demucs_model": "htdemucs_6s",
                "export": False,
            },
        ],
    }
    spec_path = tmp_path / "pipeline.json"
    spec_path.write_text(json.dumps(good_spec), encoding="utf-8")

    # Dry-run
    assert cli_main.main(["pipeline", "--spec", str(spec_path), "--output", str(out_dir), "--dry-run", "--json"]) == 0
    dry = json.loads(capsys.readouterr().out)
    assert dry["status"] == "dry_run"
    assert len(dry["passes"]) == 3
    assert dry["passes"][1]["input"] == "pass1_tiger.dialogue"

    engine_calls = []

    def fake_extract(input_file, dest_wav, **kwargs):
        Path(dest_wav).write_bytes(b"SOURCE_WAV")
        return {"track_index": 0, "language": "eng"}

    def fake_stems_engine(input_wav, p_out_dir, base_name, **kwargs):
        engine_calls.append((base_name, input_wav, kwargs["model"], module_cuda.get_available_cuda_devices()))
        Path(p_out_dir).mkdir(parents=True, exist_ok=True)
        stems = (
            ("dialogue", "sfx", "music")
            if kwargs["model"] == "tiger"
            else ("vocals", "instrumental")
            if kwargs["model"] == "roformer"
            else ("drums", "bass", "other", "vocals", "guitar", "piano")
        )
        res = {}
        for s in stems:
            fp = Path(p_out_dir) / f"{base_name}_{s}.wav"
            fp.write_bytes(f"{base_name}:{s}".encode("utf-8"))
            res[s] = str(fp.resolve())
        return res

    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("cli.pipeline.extract_source_audio_to_wav", side_effect=fake_extract), \
            patch("cli.pipeline.run_stems_engine", side_effect=fake_stems_engine):
        code = cli_main.main(["pipeline", "--spec", str(spec_path), "--output", str(out_dir), "--json"])

    assert code == 0
    pipe_res = json.loads(capsys.readouterr().out)
    assert pipe_res["status"] == "completed"
    # Pass 1 used both GPUs, Pass 2 used only cuda:0 and read Pass 1's dialogue intermediate, Pass 3 used source WAV
    assert engine_calls[0][3] == ["cuda:0", "cuda:1"]
    assert engine_calls[1][3] == ["cuda:0"]
    assert engine_calls[1][1] == pipe_res["passes"][0]["intermediates"]["dialogue"]
    assert Path(engine_calls[2][1]).name.startswith("movie_source_")
    assert len(pipe_res["exported_files"]) == 2
    assert all(Path(p).is_file() for p in pipe_res["exported_files"])
    assert len(pipe_res["passes"][2]["intermediates"]) == 6
    assert pipe_res["passes"][2]["exports"] == {}


def test_benchmark_opt_in_save_and_ctrl_c_cleanup(tmp_path, isolated_nvidia_cfg, capsys):
    with patch("services.gpu_benchmark.run_gpu_benchmark", return_value={"model_id": "mel_band_roformer_kim_ft_unwa.ckpt", "device_results": {}}) as bench:
        code = cli_main.main(["benchmark", "--model", "kim", "--duration", "10", "--batch-sizes", "1,2", "--json"])
        assert code == 0
        bench.assert_called_once_with(
            source_file=None,
            test_duration=10.0,
            batch_sizes_to_test=(1, 2),
            apply_results=False,
            persist_results=False,
            model_id="mel_band_roformer_kim_ft_unwa.ckpt",
        )
        capsys.readouterr()

        bench.return_value = {"model_id": "tiger", "device_results": {}}
        code2 = cli_main.main(["benchmark", "--model", "tiger", "--save", "--json"])
        assert code2 == 0
        assert bench.call_args.kwargs["persist_results"] is True
        capsys.readouterr()

    # Ctrl+C cleanup triggers cleanup_all_children when process_manager was loaded
    src = tmp_path / "x.wav"
    src.write_bytes(b"wav")
    import services.process_manager as pm
    with patch("module_ffmpeg.download_ffmpeg", return_value=True), \
            patch("modules.module_processor.process_file", side_effect=KeyboardInterrupt), \
            patch.object(pm, "cleanup_all_children") as cleanup:
        rc = cli_main.main(["separate", "--file", str(src), "--output", str(tmp_path / "out")])
        assert rc == 130
        cleanup.assert_called_once()

@pytest.mark.parametrize('kind', ['empty_primary', 'missing_instrumental'])
def test_requested_outputs_must_exist_and_be_nonempty(tmp_path, isolated_nvidia_cfg, capsys, kind):
    source = tmp_path / 'source.wav'
    source.write_bytes(b'source')
    output = tmp_path / 'out'
    def fake_process(input_file, **kwargs):
        output.mkdir(exist_ok=True)
        primary = output / 'primary.wav'
        primary.write_bytes(b'' if kind == 'empty_primary' else b'valid')
        return str(primary), {}, None
    with patch('module_ffmpeg.download_ffmpeg', return_value=True), patch('modules.module_processor.process_file', side_effect=fake_process):
        args = ['separate', '--file', str(source), '--output', str(output), '--model', 'tiger', '--json']
        if kind == 'missing_instrumental':
            args.append('--export-instrumental')
        assert cli_main.main(args) == 1
    result = json.loads(capsys.readouterr().out)
    assert result['status'] == 'failed'
    assert not (output / '.demucspleeter_manifest.json').exists()


def test_default_gpu_selection_cannot_persist_oom_settings(tmp_path, isolated_nvidia_cfg, capsys):
    source = tmp_path / 'source.wav'
    source.write_bytes(b'source')
    before = isolated_nvidia_cfg.read_bytes()
    def fake_process(input_file, **kwargs):
        module_cuda.set_gpu_batch_size('cuda:0', 1, model_id='tiger')
        assert module_cuda.get_gpu_batch_size('cuda:0', model_id='tiger') == 1
        out = Path(kwargs['output_dir']) / 'primary.wav'
        out.parent.mkdir(exist_ok=True)
        out.write_bytes(b'output')
        return str(out), {}, None
    with patch('module_ffmpeg.download_ffmpeg', return_value=True), patch('modules.module_processor.process_file', side_effect=fake_process):
        assert cli_main.main(['separate', '--file', str(source), '--output', str(tmp_path / 'out'), '--model', 'tiger', '--json']) == 0
    capsys.readouterr()
    assert isolated_nvidia_cfg.read_bytes() == before
    assert module_cuda.get_gpu_batch_size('cuda:0', model_id='tiger') == 10


def test_pipeline_preserves_runs_and_distinct_duration_extractions(tmp_path, isolated_nvidia_cfg, capsys):
    source = tmp_path / 'source.wav'
    source.write_bytes(b'source')
    spec = tmp_path / 'pipeline.json'
    spec.write_text(json.dumps({'source': str(source), 'passes': [
        {'name': 'short', 'model': 'tiger', 'duration': 1},
        {'name': 'long', 'model': 'tiger', 'duration': 2},
        {'name': 'short_again', 'model': 'tiger', 'duration': 1},
        {'name': 'trim_prior', 'model': 'tiger', 'input': 'long.dialogue', 'duration': 0.5},
    ]}), encoding='utf-8')
    seen = []
    def extract(input_file, dest_wav, **kwargs):
        Path(dest_wav).write_bytes(str(kwargs['duration']).encode())
        return {'track_index': 0}
    def stems(input_wav, out_dir, base_name, **kwargs):
        content = Path(input_wav).read_bytes()
        seen.append(content)
        result = {}
        for stem in ('dialogue', 'sfx', 'music'):
            target = Path(out_dir) / f'{base_name}_{stem}.wav'
            target.write_bytes(content)
            result[stem] = str(target)
        return result
    args = ['pipeline', '--spec', str(spec), '--output', str(tmp_path / 'out'), '--json']
    with patch('module_ffmpeg.download_ffmpeg', return_value=True), patch('cli.pipeline.extract_source_audio_to_wav', side_effect=extract), patch('cli.pipeline.run_stems_engine', side_effect=stems):
        assert cli_main.main(args) == 0
        first = json.loads(capsys.readouterr().out)
        first_paths = [p for item in first['passes'] for p in item['intermediates'].values()]
        before = {p: Path(p).read_bytes() for p in first_paths}
        assert cli_main.main(args) == 0
        second = json.loads(capsys.readouterr().out)
    assert seen[:4] == [b'1.0', b'2.0', b'1.0', b'0.5']
    assert first['intermediates_dir'] != second['intermediates_dir']
    assert all(Path(p).read_bytes() == content for p, content in before.items())


@pytest.mark.parametrize('option,value', [('remove_silence', True), ('resolution', '720p')])
def test_pipeline_rejects_ignored_stem_options(tmp_path, isolated_nvidia_cfg, capsys, option, value):
    source = tmp_path / 'source.wav'
    source.write_bytes(b'source')
    spec = tmp_path / 'pipeline.json'
    spec.write_text(json.dumps({'source': str(source), 'passes': [{'name': 'p', 'model': 'tiger', option: value}]}), encoding='utf-8')
    assert cli_main.main(['pipeline', '--spec', str(spec), '--output', str(tmp_path / 'out'), '--dry-run', '--json']) == 1
    assert "require mode 'separate'" in json.loads(capsys.readouterr().out)['error']


def test_benchmark_scopes_gpu_and_saving_is_explicit(tmp_path, isolated_nvidia_cfg, capsys):
    original = isolated_nvidia_cfg.read_bytes()
    observed = []
    def benchmark(**kwargs):
        observed.append((module_cuda.get_available_cuda_devices(), kwargs))
        return {'model_id': 'tiger', 'device_results': {'cuda:1': {'best_batch_size': 3}}, 'optimal_split': {'cuda:1': 100}}
    with patch('services.gpu_benchmark.run_gpu_benchmark', side_effect=benchmark):
        args = ['benchmark', '--model', 'tiger', '--gpus', '1', '--json']
        assert cli_main.main(args) == 0
        capsys.readouterr()
        assert isolated_nvidia_cfg.read_bytes() == original
        assert observed[0][0] == ['cuda:1']
        assert observed[0][1]['persist_results'] is False
        assert cli_main.main(args + ['--save']) == 0
        capsys.readouterr()
    saved = json.loads(isolated_nvidia_cfg.read_text())
    assert saved['devices'][0]['model_batch_sizes']['tiger'] == 10
    assert saved['devices'][1]['model_batch_sizes']['tiger'] == 3
    assert module_cuda.get_available_cuda_devices() == ['cuda:0', 'cuda:1']


@pytest.mark.parametrize('clean,removed', [('No Reverb', 'Reverb'), ('No Noise', 'Noise'), ('No Bleed', 'Bleed')])
def test_roformer_selects_clean_stem_when_library_returns_removed_stem_first(tmp_path, clean, removed):
    from modules import module_roformer
    import torch
    source = tmp_path / 'source.wav'
    sf.write(source, np.zeros((8000, 2), dtype=np.float32), 8000)
    class Separator:
        def __init__(self, **kwargs):
            self.output_dir = Path(kwargs['output_dir'])
        def load_model(self, **kwargs):
            pass
        def separate(self, input_file):
            names = [f'source_({removed}).wav', f'source_({clean}).wav']
            for name in names:
                sf.write(self.output_dir / name, np.zeros((8000, 2), dtype=np.float32), 8000)
            return names
    with patch.dict(sys.modules, {'audio_separator.separator': SimpleNamespace(Separator=Separator)}), \
            patch.object(module_roformer, 'get_available_cuda_devices', return_value=['cpu']), \
            patch.object(module_roformer, 'get_gpu_batch_size', return_value=1), \
            patch.object(torch.cuda, 'is_available', return_value=False):
        primary, secondary, _ = module_roformer.separate_with_roformer(str(source), str(tmp_path / 'out'), 'source', want_instrumental=True)
    assert f'({clean})' in primary
    assert f'({removed})' in secondary
