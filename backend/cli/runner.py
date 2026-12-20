"""Command execution handlers for standalone CLI."""
import os
import shutil
import tempfile
import time
import math

from cli.catalog import (
    DEFAULT_DEMUCS_JOBS,
    DEFAULT_ROFORMER_BATCH_SIZE,
    DEFAULT_TIGER_BATCH_SIZE,
    get_expected_stems,
    get_models_catalog,
    resolve_benchmark_model,
    resolve_demucs_model,
    resolve_model_family,
    resolve_resolution,
    resolve_roformer_model,
    resolve_tiger_overlap,
    resolve_tiger_target,
)
from cli.gpu import apply_gpu_plan, resolve_gpu_plan
from cli.manifest import (
    allocate_unique_stem_prefix,
    collect_input_files,
    compute_settings_identity,
    find_resumable_entry,
    sanitize_filename_stem,
    save_resume_entry,
    validate_manifest_path,
    validate_output_dir,
)
from cli.pipeline import (
    execute_pipeline,
    extract_source_audio_to_wav,
    load_and_validate_pipeline_spec,
    run_stems_engine,
)


def _validate_positive_float(value, name: str) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{name} must be a positive number")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be a positive number (got {value!r})") from exc
    if not math.isfinite(num) or num <= 0:
        raise ValueError(f"{name} must be > 0 (got {num})")
    return num


def _validate_non_negative_float(value, name: str) -> float:
    if isinstance(value, bool):
        raise ValueError(f"{name} must be a non-negative number")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be a non-negative number (got {value!r})") from exc
    if not math.isfinite(num) or num < 0:
        raise ValueError(f"{name} must be >= 0 (got {num})")
    return num


def _validate_positive_int(value, name: str) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{name} must be a positive integer")
    try:
        ival = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be a positive integer (got {value!r})") from exc
    if ival < 1:
        raise ValueError(f"{name} must be >= 1 (got {ival})")
    return ival


def _validate_non_negative_int(value, name: str) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{name} must be a non-negative integer")
    try:
        ival = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be a non-negative integer (got {value!r})") from exc
    if ival < 0:
        raise ValueError(f"{name} must be >= 0 (got {ival})")
    return ival


def _parse_batch_candidates(raw_value: str | list[int] | None) -> tuple[int, ...]:
    if raw_value is None:
        return (1, 2, 4, 8)
    if isinstance(raw_value, (list, tuple)):
        parts = list(raw_value)
    else:
        parts = [p.strip() for p in str(raw_value).split(",") if p.strip()]
    if not parts:
        raise ValueError("--batch-sizes cannot be empty")
    parsed = []
    for p in parts:
        val = _validate_positive_int(p, "--batch-sizes")
        if val not in parsed:
            parsed.append(val)
    return tuple(parsed)


def handle_models(args) -> tuple[int, dict]:
    catalog = get_models_catalog()
    payload = {
        "command": "models",
        "status": "ok",
        "exit_code": 0,
        **catalog,
    }
    return 0, payload


def handle_devices(args) -> tuple[int, dict]:
    from modules.module_cuda import detect_and_save_nvidia_info, get_real_nvidia_config

    cfg = detect_and_save_nvidia_info() if getattr(args, "refresh", False) else get_real_nvidia_config()
    payload = {
        "command": "devices",
        "status": "ok",
        "exit_code": 0,
        "cuda_available": bool(cfg.get("cuda_available", False)),
        "cuda_version": cfg.get("cuda_version"),
        "device_count": int(cfg.get("device_count", 0)),
        "devices": cfg.get("devices", []),
    }
    return 0, payload


def handle_benchmark(args) -> tuple[int, dict]:
    model_id = resolve_benchmark_model(args.model)
    duration = _validate_non_negative_float(args.duration, "--duration")
    batch_candidates = _parse_batch_candidates(args.batch_sizes)

    source_file = None
    if args.source:
        abs_src = os.path.abspath(args.source)
        if not os.path.isfile(abs_src):
            raise FileNotFoundError(f"Benchmark source file not found: '{abs_src}'")
        source_file = abs_src

    save_results = bool(args.save)
    gpu_plan = resolve_gpu_plan(
        gpus=getattr(args, "gpus", None), device=getattr(args, "device", None),
        gpu_split=getattr(args, "gpu_split", None),
        gpu_batch_sizes=getattr(args, "gpu_batch_sizes", None),
        model_id_for_batch=model_id,
    )
    if not gpu_plan["cuda_devices"]:
        raise ValueError("Benchmarking requires at least one selected CUDA GPU")
    effective_settings = {
        "model_id": model_id,
        "source": source_file,
        "duration": duration,
        "batch_sizes": list(batch_candidates),
        "save": save_results,
        "gpu_plan": gpu_plan,
    }

    if getattr(args, "dry_run", False):
        return 0, {
            "command": "benchmark",
            "status": "dry_run",
            "exit_code": 0,
            "effective_settings": effective_settings,
        }

    from services.gpu_benchmark import run_gpu_benchmark, apply_benchmark_settings
    with apply_gpu_plan(gpu_plan):
        results = run_gpu_benchmark(
            source_file=source_file,
            test_duration=duration,
            batch_sizes_to_test=batch_candidates,
            apply_results=False,
            persist_results=save_results,
            model_id=model_id,
        )
    if save_results:
        apply_benchmark_settings(results, model_id=model_id)
    return 0, {
        "command": "benchmark",
        "status": "completed",
        "exit_code": 0,
        "effective_settings": effective_settings,
        "benchmark": results,
    }


def _resolve_processing_common(args) -> dict:
    output_dir = validate_output_dir(args.output_dir)
    input_files = collect_input_files(
        files=getattr(args, "file", None),
        folder=getattr(args, "folder", None),
        recursive=bool(getattr(args, "recursive", False)),
        output_dir=output_dir,
    )
    if not input_files:
        raise ValueError("No supported video or audio files found to process")

    model = resolve_model_family(args.model)
    roformer_model = resolve_roformer_model(getattr(args, "roformer_model", None))
    demucs_model = resolve_demucs_model(getattr(args, "demucs_model", None))
    tiger_target = resolve_tiger_target(getattr(args, "tiger_target", None))
    tiger_overlap = resolve_tiger_overlap(getattr(args, "tiger_overlap", None))
    tiger_batch_size = _validate_positive_int(getattr(args, "tiger_batch_size", None), "--tiger-batch-size")
    roformer_batch_size = _validate_positive_int(getattr(args, "roformer_batch_size", None), "--roformer-batch-size")
    demucs_jobs = _validate_positive_int(getattr(args, "demucs_jobs", None), "--demucs-jobs")
    if demucs_jobs is None:
        demucs_jobs = DEFAULT_DEMUCS_JOBS

    duration = _validate_positive_float(getattr(args, "duration", None), "--duration")
    audio_track = _validate_non_negative_int(getattr(args, "audio_track", None), "--audio-track")
    resolution = resolve_resolution(getattr(args, "resolution", None))

    model_id_for_batch = None
    explicit_bs = None
    if model == "tiger":
        model_id_for_batch = "tiger"
        explicit_bs = tiger_batch_size
    elif model == "roformer":
        model_id_for_batch = roformer_model
        explicit_bs = roformer_batch_size

    gpu_plan = resolve_gpu_plan(
        gpus=getattr(args, "gpus", None),
        device=getattr(args, "device", None),
        gpu_split=getattr(args, "gpu_split", None),
        gpu_batch_sizes=getattr(args, "gpu_batch_sizes", None),
        model_id_for_batch=model_id_for_batch,
        explicit_model_batch_size=explicit_bs,
    )

    return {
        "output_dir": output_dir,
        "input_files": input_files,
        "model": model,
        "roformer_model": roformer_model,
        "demucs_model": demucs_model,
        "tiger_target": tiger_target,
        "tiger_overlap": tiger_overlap,
        "tiger_batch_size": tiger_batch_size,
        "roformer_batch_size": roformer_batch_size,
        "demucs_jobs": demucs_jobs,
        "duration": duration,
        "audio_track": audio_track,
        "resolution": resolution,
        "keep_temp": bool(getattr(args, "keep_temp", False)),
        "resume": bool(getattr(args, "resume", False)),
        "dry_run": bool(getattr(args, "dry_run", False)),
        "export_instrumental": bool(getattr(args, "export_instrumental", False)),
        "remove_silence": bool(getattr(args, "remove_silence", False)),
        # None = use processing.skip_video_encoding from video.json; the flag can only turn it on.
        "skip_video_encoding": True if getattr(args, "skip_video_encoding", False) else None,
        "super_keyframe": bool(getattr(args, "super_keyframe", False)),
        "gpu_plan": gpu_plan,
    }


def handle_separate(args) -> tuple[int, dict]:
    cfg = _resolve_processing_common(args)
    gpu_plan = cfg["gpu_plan"]

    identity_settings = {
        "model": cfg["model"],
        "roformer_model": cfg["roformer_model"] if cfg["model"] == "roformer" else None,
        "demucs_model": cfg["demucs_model"] if cfg["model"] == "demucs" else None,
        "tiger_target": cfg["tiger_target"] if cfg["model"] == "tiger" else None,
        "tiger_overlap": cfg["tiger_overlap"] if cfg["model"] == "tiger" else None,
        "duration": cfg["duration"],
        "audio_track": cfg["audio_track"],
        "export_instrumental": cfg["export_instrumental"],
        "remove_silence": cfg["remove_silence"],
        "skip_video_encoding": cfg["skip_video_encoding"],
        "super_keyframe": cfg["super_keyframe"],
        "resolution": cfg["resolution"],
    }

    effective_settings = {
        **identity_settings,
        "tiger_batch_size": cfg["tiger_batch_size"],
        "roformer_batch_size": cfg["roformer_batch_size"],
        "demucs_jobs": cfg["demucs_jobs"],
        "keep_temp": cfg["keep_temp"],
        "resume": cfg["resume"],
        "devices": gpu_plan["devices"],
        "gpu_split": gpu_plan["load_split"],
        "effective_batches": gpu_plan["effective_batches"],
    }

    if cfg["dry_run"]:
        planned_items = []
        for src in cfg["input_files"]:
            ident = compute_settings_identity("separate", src, identity_settings)
            resumable = find_resumable_entry(cfg["output_dir"], ident) if cfg["resume"] else None
            planned_items.append({
                "input": src,
                "settings_identity": ident,
                "action": "skip_resumed" if resumable else "process",
                "existing_outputs": resumable.get("outputs", []) if resumable else [],
            })
        return 0, {
            "command": "separate",
            "status": "dry_run",
            "exit_code": 0,
            "output_dir": cfg["output_dir"],
            "effective_settings": effective_settings,
            "items": planned_items,
            "outputs": [],
        }

    from module_ffmpeg import download_ffmpeg
    if not download_ffmpeg():
        return 1, {
            "command": "separate",
            "status": "failed",
            "exit_code": 1,
            "error": "FFmpeg download failed",
            "output_dir": cfg["output_dir"],
            "effective_settings": effective_settings,
            "results": [],
            "outputs": [],
        }

    from modules.module_processor import process_file

    os.makedirs(cfg["output_dir"], exist_ok=True)
    batch_start = time.time()
    results = []
    all_outputs = []
    any_failed = False

    with apply_gpu_plan(gpu_plan):
        for src in cfg["input_files"]:
            ident = compute_settings_identity("separate", src, identity_settings)
            if cfg["resume"]:
                existing = find_resumable_entry(cfg["output_dir"], ident)
                if existing:
                    resumed_outputs = [os.path.abspath(p) for p in existing.get("outputs", [])]
                    all_outputs.extend(resumed_outputs)
                    results.append({
                        "input": src,
                        "status": "skipped",
                        "resumed": True,
                        "settings_identity": ident,
                        "primary_output": existing.get("primary_output"),
                        "instrumental_output": existing.get("instrumental_output"),
                        "outputs": resumed_outputs,
                        "timings": {},
                        "elapsed_seconds": 0.0,
                    })
                    continue

            item_start = time.time()
            try:
                primary_out, timings, inst_out = process_file(
                    src,
                    keep_temp=cfg["keep_temp"],
                    duration=cfg["duration"],
                    model=cfg["model"],
                    roformer_model=cfg["roformer_model"],
                    tiger_target=cfg["tiger_target"],
                    tiger_overlap=cfg["tiger_overlap"],
                    tiger_batch_size=cfg["tiger_batch_size"] or DEFAULT_TIGER_BATCH_SIZE,
                    roformer_batch_size=cfg["roformer_batch_size"] or DEFAULT_ROFORMER_BATCH_SIZE,
                    demucs_jobs=cfg["demucs_jobs"],
                    skip_video_encoding=cfg["skip_video_encoding"],
                    export_instrumental=cfg["export_instrumental"],
                    remove_silence=cfg["remove_silence"],
                    super_keyframe=cfg["super_keyframe"],
                    resolution=cfg["resolution"],
                    output_dir=cfg["output_dir"],
                    audio_track=cfg["audio_track"],
                    demucs_model=cfg["demucs_model"],
                )
            except Exception as exc:
                any_failed = True
                results.append({
                    "input": src,
                    "status": "failed",
                    "resumed": False,
                    "settings_identity": ident,
                    "primary_output": None,
                    "instrumental_output": None,
                    "outputs": [],
                    "timings": {},
                    "elapsed_seconds": round(time.time() - item_start, 3),
                    "error": str(exc),
                })
                continue

            primary_valid = bool(primary_out and os.path.isfile(str(primary_out)) and os.path.getsize(str(primary_out)) > 0)
            instrumental_valid = bool(inst_out and os.path.isfile(str(inst_out)) and os.path.getsize(str(inst_out)) > 0)
            if not primary_valid or (cfg["export_instrumental"] and not instrumental_valid):
                any_failed = True
                results.append({
                    "input": src,
                    "status": "failed",
                    "resumed": False,
                    "settings_identity": ident,
                    "primary_output": None,
                    "instrumental_output": None,
                    "outputs": [],
                    "timings": timings or {},
                    "elapsed_seconds": round(time.time() - item_start, 3),
                    "error": "Separation did not produce a nonempty primary output" if not primary_valid else "Separation did not produce the requested instrumental output",
                })
                continue

            abs_primary = os.path.abspath(str(primary_out))
            abs_inst = os.path.abspath(str(inst_out)) if inst_out and os.path.isfile(str(inst_out)) else None
            item_outputs = [abs_primary] + ([abs_inst] if abs_inst else [])
            all_outputs.extend(item_outputs)

            save_resume_entry(
                cfg["output_dir"],
                ident,
                {
                    "command": "separate",
                    "input": src,
                    "primary_output": abs_primary,
                    "instrumental_output": abs_inst,
                    "outputs": item_outputs,
                    "settings": identity_settings,
                    "timestamp": time.time(),
                },
            )

            results.append({
                "input": src,
                "status": "completed",
                "resumed": False,
                "settings_identity": ident,
                "primary_output": abs_primary,
                "instrumental_output": abs_inst,
                "outputs": item_outputs,
                "timings": timings or {},
                "elapsed_seconds": round(time.time() - item_start, 3),
            })

    exit_code = 1 if any_failed else 0
    if not any_failed:
        status = "completed"
    elif any(r["status"] in ("completed", "skipped") for r in results):
        status = "partial_failure"
    else:
        status = "failed"

    return exit_code, {
        "command": "separate",
        "status": status,
        "exit_code": exit_code,
        "output_dir": cfg["output_dir"],
        "effective_settings": effective_settings,
        "results": results,
        "outputs": all_outputs,
        "elapsed_seconds": round(time.time() - batch_start, 3),
    }


def handle_stems(args) -> tuple[int, dict]:
    cfg = _resolve_processing_common(args)
    gpu_plan = cfg["gpu_plan"]
    expected_stems = list(
        get_expected_stems(cfg["model"], demucs_model=cfg["demucs_model"])
    )

    identity_settings = {
        "model": cfg["model"],
        "roformer_model": cfg["roformer_model"] if cfg["model"] == "roformer" else None,
        "demucs_model": cfg["demucs_model"] if cfg["model"] == "demucs" else None,
        "tiger_overlap": cfg["tiger_overlap"] if cfg["model"] == "tiger" else None,
        "duration": cfg["duration"],
        "audio_track": cfg["audio_track"],
        "expected_stems": expected_stems,
    }

    effective_settings = {
        **identity_settings,
        "tiger_batch_size": cfg["tiger_batch_size"],
        "roformer_batch_size": cfg["roformer_batch_size"],
        "demucs_jobs": cfg["demucs_jobs"],
        "keep_temp": cfg["keep_temp"],
        "resume": cfg["resume"],
        "devices": gpu_plan["devices"],
        "gpu_split": gpu_plan["load_split"],
        "effective_batches": gpu_plan["effective_batches"],
    }

    if cfg["dry_run"]:
        planned_items = []
        for src in cfg["input_files"]:
            ident = compute_settings_identity("stems", src, identity_settings)
            resumable = find_resumable_entry(cfg["output_dir"], ident) if cfg["resume"] else None
            src_stem = sanitize_filename_stem(src)
            prefix = allocate_unique_stem_prefix(cfg["output_dir"], f"{src_stem}_{cfg['model']}", expected_stems)
            planned_stems = {
                s: os.path.join(cfg["output_dir"], f"{prefix}_{s}.wav") for s in expected_stems
            }
            planned_items.append({
                "input": src,
                "settings_identity": ident,
                "action": "skip_resumed" if resumable else "extract_stems",
                "planned_stems": planned_stems,
                "existing_outputs": resumable.get("outputs", []) if resumable else [],
            })
        return 0, {
            "command": "stems",
            "status": "dry_run",
            "exit_code": 0,
            "output_dir": cfg["output_dir"],
            "effective_settings": effective_settings,
            "items": planned_items,
            "outputs": [],
        }

    from module_ffmpeg import download_ffmpeg
    if not download_ffmpeg():
        return 1, {
            "command": "stems",
            "status": "failed",
            "exit_code": 1,
            "error": "FFmpeg download failed",
            "output_dir": cfg["output_dir"],
            "effective_settings": effective_settings,
            "results": [],
            "outputs": [],
        }

    os.makedirs(cfg["output_dir"], exist_ok=True)
    os.makedirs("_temp", exist_ok=True)
    batch_start = time.time()
    results = []
    all_outputs = []
    any_failed = False

    with apply_gpu_plan(gpu_plan):
        for src in cfg["input_files"]:
            ident = compute_settings_identity("stems", src, identity_settings)
            if cfg["resume"]:
                existing = find_resumable_entry(cfg["output_dir"], ident)
                if existing:
                    resumed_outputs = [os.path.abspath(p) for p in existing.get("outputs", [])]
                    all_outputs.extend(resumed_outputs)
                    results.append({
                        "input": src,
                        "status": "skipped",
                        "resumed": True,
                        "settings_identity": ident,
                        "stems": existing.get("stems", {}),
                        "outputs": resumed_outputs,
                        "elapsed_seconds": 0.0,
                    })
                    continue

            item_start = time.time()
            extract_dir = tempfile.mkdtemp(prefix="cli_extract_", dir="_temp")
            try:
                src_stem = sanitize_filename_stem(src)
                extracted_wav = os.path.join(extract_dir, f"{src_stem}.wav")
                track_info = extract_source_audio_to_wav(
                    src,
                    extracted_wav,
                    duration=cfg["duration"],
                    audio_track=cfg["audio_track"],
                )
                prefix = allocate_unique_stem_prefix(cfg["output_dir"], f"{src_stem}_{cfg['model']}", expected_stems)
                stems_map = run_stems_engine(
                    extracted_wav,
                    cfg["output_dir"],
                    prefix,
                    model=cfg["model"],
                    roformer_model=cfg["roformer_model"],
                    demucs_model=cfg["demucs_model"],
                    tiger_overlap=cfg["tiger_overlap"],
                    tiger_batch_size=cfg["tiger_batch_size"],
                    roformer_batch_size=cfg["roformer_batch_size"],
                    demucs_jobs=cfg["demucs_jobs"],
                    keep_temp=cfg["keep_temp"],
                )
                stem_paths = list(stems_map.values())
                all_outputs.extend(stem_paths)

                save_resume_entry(
                    cfg["output_dir"],
                    ident,
                    {
                        "command": "stems",
                        "input": src,
                        "stems": stems_map,
                        "outputs": stem_paths,
                        "settings": identity_settings,
                        "timestamp": time.time(),
                    },
                )
                results.append({
                    "input": src,
                    "status": "completed",
                    "resumed": False,
                    "settings_identity": ident,
                    "audio_track": track_info["track_index"],
                    "stems": stems_map,
                    "outputs": stem_paths,
                    "elapsed_seconds": round(time.time() - item_start, 3),
                })
            except Exception as exc:
                any_failed = True
                results.append({
                    "input": src,
                    "status": "failed",
                    "resumed": False,
                    "settings_identity": ident,
                    "stems": {},
                    "outputs": [],
                    "elapsed_seconds": round(time.time() - item_start, 3),
                    "error": str(exc),
                })
            finally:
                if not cfg["keep_temp"] and os.path.exists(extract_dir):
                    shutil.rmtree(extract_dir, ignore_errors=True)

    exit_code = 1 if any_failed else 0
    if not any_failed:
        status = "completed"
    elif any(r["status"] in ("completed", "skipped") for r in results):
        status = "partial_failure"
    else:
        status = "failed"

    return exit_code, {
        "command": "stems",
        "status": status,
        "exit_code": exit_code,
        "output_dir": cfg["output_dir"],
        "effective_settings": effective_settings,
        "results": results,
        "outputs": all_outputs,
        "elapsed_seconds": round(time.time() - batch_start, 3),
    }


def handle_pipeline(args) -> tuple[int, dict]:
    output_dir = validate_output_dir(args.output_dir)
    duration_ov = _validate_positive_float(getattr(args, "duration", None), "--duration")
    audio_track_ov = _validate_non_negative_int(getattr(args, "audio_track", None), "--audio-track")

    plan = load_and_validate_pipeline_spec(
        args.spec,
        source_override=getattr(args, "file", None),
        duration_override=duration_ov,
        audio_track_override=audio_track_ov,
        keep_temp=bool(getattr(args, "keep_temp", False)),
    )
    validate_manifest_path(getattr(args, "manifest", None), plan["source"])
    result = execute_pipeline(plan, output_dir, dry_run=bool(getattr(args, "dry_run", False)))
    result["exit_code"] = 0
    return 0, result
