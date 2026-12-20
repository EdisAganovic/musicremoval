"""Sequential & branching multi-pass separation pipeline spec validator and executor."""
import json
import os
import re
import shutil
import tempfile
import time
import math

from cli.catalog import (
    DEFAULT_DEMUCS_JOBS,
    DEFAULT_DEMUCS_MODEL,
    DEFAULT_RESOLUTION,
    DEFAULT_ROFORMER_MODEL,
    DEFAULT_TIGER_OVERLAP,
    DEFAULT_TIGER_TARGET,
    get_expected_stems,
    resolve_demucs_model,
    resolve_model_family,
    resolve_resolution,
    resolve_roformer_model,
    resolve_tiger_overlap,
    resolve_tiger_target,
)
from cli.gpu import apply_gpu_plan, resolve_gpu_plan
from cli.manifest import VIDEO_EXTENSIONS, allocate_unique_file, sanitize_filename_stem

_PASS_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")

_ALLOWED_TOP_KEYS = {"source", "duration", "audio_track", "passes", "name", "description"}
_ALLOWED_PASS_KEYS = {
    "name",
    "input",
    "mode",
    "model",
    "roformer_model",
    "demucs_model",
    "tiger_target",
    "tiger_overlap",
    "tiger_batch_size",
    "roformer_batch_size",
    "demucs_jobs",
    "duration",
    "audio_track",
    "export_instrumental",
    "remove_silence",
    "skip_video_encoding",
    "super_keyframe",
    "resolution",
    "gpus",
    "device",
    "gpu_split",
    "gpu_batch_sizes",
    "export",
}

_ROFORMER_STEM_ALIASES = {
    "primary": "vocals",
    "dialogue_sfx": "vocals",
    "secondary": "instrumental",
    "music": "instrumental",
}


def _parse_positive_number(value, label: str) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{label} must be a positive number")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a positive number (got {value!r})") from exc
    if not math.isfinite(num) or num <= 0:
        raise ValueError(f"{label} must be > 0 (got {num})")
    return num


def _parse_non_negative_int(value, label: str) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{label} must be a non-negative integer")
    try:
        ival = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a non-negative integer (got {value!r})") from exc
    if ival < 0:
        raise ValueError(f"{label} must be >= 0 (got {ival})")
    return ival


def _parse_positive_int_opt(value, label: str) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{label} must be a positive integer")
    try:
        ival = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a positive integer (got {value!r})") from exc
    if ival < 1:
        raise ValueError(f"{label} must be >= 1 (got {ival})")
    return ival


def _canonicalize_stem_ref(stem_name: str, pass_info: dict) -> str:
    raw = stem_name.strip().lower()
    available = pass_info["available_stems"]
    if raw in available:
        return raw
    if pass_info["model"] == "roformer" and pass_info["mode"] == "stems":
        mapped = _ROFORMER_STEM_ALIASES.get(raw)
        if mapped in available:
            return mapped
    if pass_info["mode"] == "separate" and raw in ("vocals", "output") and "primary" in available:
        return "primary"
    raise ValueError(
        f"Pass '{pass_info['name']}' does not produce stem '{stem_name}'. Available outputs: {', '.join(available)}"
    )


def load_and_validate_pipeline_spec(
    spec_path: str,
    *,
    source_override: str | None = None,
    duration_override: float | None = None,
    audio_track_override: int | None = None,
    keep_temp: bool = False,
) -> dict:
    """Load and strictly validate a pipeline JSON spec before any heavy imports or inference."""
    abs_spec = os.path.abspath(spec_path)
    if not os.path.exists(abs_spec):
        raise FileNotFoundError(f"Pipeline spec file not found: '{abs_spec}'")
    if not os.path.isfile(abs_spec):
        raise ValueError(f"Pipeline spec path is not a file: '{abs_spec}'")

    try:
        with open(abs_spec, "r", encoding="utf-8-sig") as f:
            raw_spec = json.load(f)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Invalid JSON in pipeline spec '{abs_spec}': {exc}") from exc

    if not isinstance(raw_spec, dict):
        raise ValueError("Pipeline spec root must be a JSON object")

    unknown_top = set(raw_spec.keys()) - _ALLOWED_TOP_KEYS
    if unknown_top:
        raise ValueError(f"Unknown top-level pipeline key(s): {', '.join(sorted(unknown_top))}")

    raw_source = source_override if source_override is not None else raw_spec.get("source")
    if not raw_source or not isinstance(raw_source, str):
        raise ValueError("Pipeline requires a 'source' path in the spec or via --file")

    if source_override is None and not os.path.isabs(raw_source):
        spec_dir_candidate = os.path.abspath(os.path.join(os.path.dirname(abs_spec), raw_source))
        cwd_candidate = os.path.abspath(raw_source)
        resolved_source = spec_dir_candidate if os.path.exists(spec_dir_candidate) else cwd_candidate
    else:
        resolved_source = os.path.abspath(raw_source)

    if not os.path.exists(resolved_source):
        raise FileNotFoundError(f"Pipeline source media not found: '{resolved_source}'")
    if not os.path.isfile(resolved_source):
        raise ValueError(f"Pipeline source path is not a file: '{resolved_source}'")

    top_duration = _parse_positive_number(
        duration_override if duration_override is not None else raw_spec.get("duration"),
        "duration",
    )
    top_audio_track = _parse_non_negative_int(
        audio_track_override if audio_track_override is not None else raw_spec.get("audio_track"),
        "audio_track",
    )

    raw_passes = raw_spec.get("passes")
    if not isinstance(raw_passes, list) or not raw_passes:
        raise ValueError("Pipeline spec must include a non-empty 'passes' array")

    validated_passes = []
    prior_by_name: dict[str, dict] = {}

    for idx, raw_pass in enumerate(raw_passes, start=1):
        if not isinstance(raw_pass, dict):
            raise ValueError(f"Pass #{idx} must be a JSON object")

        unknown_keys = set(raw_pass.keys()) - _ALLOWED_PASS_KEYS
        if unknown_keys:
            raise ValueError(f"Pass #{idx} has unknown key(s): {', '.join(sorted(unknown_keys))}")

        name = raw_pass.get("name")
        if not name or not isinstance(name, str) or not _PASS_NAME_RE.match(name.strip()):
            raise ValueError(
                f"Pass #{idx} 'name' must be alphanumeric/underscore/hyphen (got {name!r})"
            )
        name = name.strip()
        if name in prior_by_name:
            raise ValueError(f"Duplicate pipeline pass name '{name}'")

        mode = str(raw_pass.get("mode") or "stems").strip().lower()
        if mode not in ("stems", "separate"):
            raise ValueError(f"Pass '{name}' has unsupported mode '{mode}'. Choose 'stems' or 'separate'")
        for key in ("export_instrumental", "remove_silence", "skip_video_encoding", "super_keyframe"):
            if key in raw_pass and not isinstance(raw_pass[key], bool):
                raise ValueError(f"Pass '{name}'.{key} must be a JSON boolean")
        if mode == "stems":
            inapplicable = set(raw_pass) & {"tiger_target", "export_instrumental", "remove_silence", "skip_video_encoding", "super_keyframe", "resolution"}
            if inapplicable:
                raise ValueError(f"Pass '{name}': options {', '.join(sorted(inapplicable))} require mode 'separate'; mode 'stems' exports all raw WAV stems")

        raw_model = raw_pass.get("model")
        if not raw_model:
            raise ValueError(f"Pass '{name}' must specify 'model'")
        model = resolve_model_family(raw_model)

        roformer_model = resolve_roformer_model(raw_pass.get("roformer_model"))
        demucs_model = resolve_demucs_model(raw_pass.get("demucs_model"))
        tiger_target = resolve_tiger_target(raw_pass.get("tiger_target"))
        tiger_overlap = resolve_tiger_overlap(raw_pass.get("tiger_overlap"))
        tiger_batch_size = _parse_positive_int_opt(raw_pass.get("tiger_batch_size"), f"pass '{name}'.tiger_batch_size")
        roformer_batch_size = _parse_positive_int_opt(raw_pass.get("roformer_batch_size"), f"pass '{name}'.roformer_batch_size")
        demucs_jobs = _parse_positive_int_opt(raw_pass.get("demucs_jobs"), f"pass '{name}'.demucs_jobs")
        if demucs_jobs is None:
            demucs_jobs = DEFAULT_DEMUCS_JOBS

        export_instrumental = bool(raw_pass.get("export_instrumental", False))
        remove_silence = bool(raw_pass.get("remove_silence", False))
        # Omitted = use processing.skip_video_encoding from video.json.
        skip_video_encoding = raw_pass.get("skip_video_encoding")
        super_keyframe = bool(raw_pass.get("super_keyframe", False))
        resolution = resolve_resolution(raw_pass.get("resolution"))

        raw_input = str(raw_pass.get("input") or "source").strip()
        if raw_input.lower() in ("source", "original"):
            input_ref = {"kind": "source", "raw": "source"}
            pass_duration = _parse_positive_number(
                raw_pass.get("duration") if raw_pass.get("duration") is not None else top_duration,
                f"pass '{name}'.duration",
            )
            pass_audio_track = _parse_non_negative_int(
                raw_pass.get("audio_track") if raw_pass.get("audio_track") is not None else top_audio_track,
                f"pass '{name}'.audio_track",
            )
        else:
            if "." not in raw_input:
                raise ValueError(
                    f"Pass '{name}' input '{raw_input}' must be 'source' or '<prior_pass>.<stem>'"
                )
            ref_pass_name, ref_stem_name = raw_input.split(".", 1)
            ref_pass_name = ref_pass_name.strip()
            ref_stem_name = ref_stem_name.strip()
            if ref_pass_name == name:
                raise ValueError(f"Pass '{name}' cannot reference itself as input")
            if ref_pass_name not in prior_by_name:
                raise ValueError(
                    f"Pass '{name}' references unknown or later pass '{ref_pass_name}' in input '{raw_input}'"
                )
            resolved_ref_stem = _canonicalize_stem_ref(ref_stem_name, prior_by_name[ref_pass_name])
            input_ref = {
                "kind": "stem",
                "pass_name": ref_pass_name,
                "stem": resolved_ref_stem,
                "raw": f"{ref_pass_name}.{resolved_ref_stem}",
            }
            pass_duration = _parse_positive_number(raw_pass.get("duration"), f"pass '{name}'.duration")
            pass_audio_track = _parse_non_negative_int(raw_pass.get("audio_track"), f"pass '{name}'.audio_track")

        if mode == "stems":
            available_stems = list(
                get_expected_stems(model, demucs_model=demucs_model)
            )
        else:
            available_stems = ["primary"] + (["instrumental"] if export_instrumental else [])

        raw_export = raw_pass.get("export", True)
        if isinstance(raw_export, bool):
            export_stems = list(available_stems) if raw_export else []
        elif isinstance(raw_export, list):
            if not raw_export or not all(isinstance(s, str) and s.strip() for s in raw_export):
                raise ValueError(f"Pass '{name}' export list must contain non-empty stem names")
            temp_info = {"name": name, "model": model, "mode": mode, "available_stems": available_stems}
            export_stems = []
            for s in raw_export:
                canon = _canonicalize_stem_ref(s, temp_info)
                if canon not in export_stems:
                    export_stems.append(canon)
        else:
            raise ValueError(f"Pass '{name}' 'export' must be a boolean or list of stem names")

        # Validate GPU settings for this pass
        model_id_for_batch = None
        explicit_bs = None
        if model == "tiger":
            model_id_for_batch = "tiger"
            explicit_bs = tiger_batch_size
        elif model == "roformer":
            model_id_for_batch = roformer_model
            explicit_bs = roformer_batch_size

        gpu_plan = resolve_gpu_plan(
            gpus=raw_pass.get("gpus"),
            device=raw_pass.get("device"),
            gpu_split=raw_pass.get("gpu_split"),
            gpu_batch_sizes=raw_pass.get("gpu_batch_sizes"),
            model_id_for_batch=model_id_for_batch,
            explicit_model_batch_size=explicit_bs,
        )

        pass_cfg = {
            "index": idx,
            "name": name,
            "mode": mode,
            "input": input_ref,
            "model": model,
            "roformer_model": roformer_model,
            "demucs_model": demucs_model,
            "tiger_target": tiger_target,
            "tiger_overlap": tiger_overlap,
            "tiger_batch_size": tiger_batch_size,
            "roformer_batch_size": roformer_batch_size,
            "demucs_jobs": demucs_jobs,
            "duration": pass_duration,
            "audio_track": pass_audio_track,
            "export_instrumental": export_instrumental,
            "remove_silence": remove_silence,
            "skip_video_encoding": skip_video_encoding,
            "super_keyframe": super_keyframe,
            "resolution": resolution,
            "gpu_plan": gpu_plan,
            "available_stems": available_stems,
            "export_stems": export_stems,
            "keep_temp": keep_temp,
        }
        validated_passes.append(pass_cfg)
        prior_by_name[name] = pass_cfg

    return {
        "spec_path": abs_spec,
        "name": raw_spec.get("name") or os.path.splitext(os.path.basename(abs_spec))[0],
        "source": resolved_source,
        "duration": top_duration,
        "audio_track": top_audio_track,
        "passes": validated_passes,
    }


def extract_source_audio_to_wav(
    input_file: str,
    dest_wav: str,
    *,
    duration: float | None = None,
    audio_track: int | None = None,
) -> dict:
    """Extract selected audio stream from media file to stereo WAV using FFmpeg."""
    from module_ffmpeg import FFMPEG_EXE, get_audio_tracks, get_file_metadata
    from services.process_manager import tracked_run

    meta = get_file_metadata(input_file)
    tracks = get_audio_tracks(input_file)
    if not tracks:
        raise RuntimeError(f"No audio tracks found in '{input_file}'")

    if audio_track is not None:
        selected = next((t for t in tracks if t.get("index") == audio_track), None)
        if selected is None:
            avail = ", ".join(f"{t.get('index')} ({t.get('language', 'unknown')})" for t in tracks)
            raise ValueError(f"Audio track index {audio_track} not found in '{input_file}'. Available: {avail}")
    elif meta.get("is_video"):
        selected = next((t for t in tracks if t.get("default")), tracks[0])
    else:
        selected = tracks[0]

    os.makedirs(os.path.dirname(os.path.abspath(dest_wav)), exist_ok=True)
    cmd = [FFMPEG_EXE, "-y", "-loglevel", "error", "-i", input_file]
    if duration is not None:
        cmd.extend(["-t", str(duration)])
    cmd.extend(["-map", f"0:{selected['index']}", "-ac", "2", dest_wav])
    tracked_run(cmd, check=True, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if not os.path.isfile(dest_wav) or os.path.getsize(dest_wav) == 0:
        raise RuntimeError(f"Failed to extract audio WAV from '{input_file}'")
    return {"track_index": selected["index"], "language": selected.get("language", "unknown")}


def run_stems_engine(
    input_wav: str,
    out_dir: str,
    base_name: str,
    *,
    model: str,
    roformer_model: str = DEFAULT_ROFORMER_MODEL,
    demucs_model: str = DEFAULT_DEMUCS_MODEL,
    tiger_overlap: int = DEFAULT_TIGER_OVERLAP,
    tiger_batch_size: int | None = None,
    roformer_batch_size: int | None = None,
    demucs_jobs: int = DEFAULT_DEMUCS_JOBS,
    keep_temp: bool = False,
) -> dict[str, str]:
    """
    Execute individual stem separation and materialize persistent WAV files in `out_dir`.
    Cleans temporary workspaces after copying outputs so no exported path is ephemeral.
    """
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs("_temp", exist_ok=True)
    work_dir = tempfile.mkdtemp(prefix="cli_stems_", dir="_temp")
    temp_dirs = [work_dir]
    exported: dict[str, str] = {}

    try:
        if model == "tiger":
            from modules.module_tiger import separate_tiger_stems
            stems_map, tmp_tiger = separate_tiger_stems(
                input_wav,
                work_dir,
                base_name,
                tiger_overlap=tiger_overlap,
                tiger_batch_size=tiger_batch_size or 8,
            )
            if tmp_tiger:
                temp_dirs.append(tmp_tiger)
            if not stems_map:
                raise RuntimeError("TIGER-DnR stem separation returned no outputs")
            raw_stems = stems_map

        elif model == "roformer":
            from modules.module_roformer import separate_with_roformer
            vocals_p, inst_p, tmp_rf = separate_with_roformer(
                input_wav,
                work_dir,
                base_name,
                model_filename=roformer_model,
                want_instrumental=True,
                roformer_batch_size=roformer_batch_size or 4,
            )
            if tmp_rf:
                temp_dirs.append(tmp_rf)
            if not vocals_p or not inst_p:
                raise RuntimeError("Roformer stem separation did not produce both stems")
            raw_stems = {"vocals": vocals_p, "instrumental": inst_p}

        elif model == "demucs":
            from modules.module_demucs import separate_demucs_stems
            stems_map, tmp_dm = separate_demucs_stems(
                input_wav,
                work_dir,
                base_name,
                model_name=demucs_model,
                max_workers=demucs_jobs,
            )
            if tmp_dm:
                temp_dirs.append(tmp_dm)
            if not stems_map:
                raise RuntimeError(f"Demucs ({demucs_model}) stem separation returned no outputs")
            raw_stems = stems_map
        else:
            raise ValueError(f"Unsupported stems model '{model}'")

        for stem_name, src_path in raw_stems.items():
            if not src_path or not os.path.isfile(src_path) or os.path.getsize(src_path) == 0:
                raise RuntimeError(f"Produced stem '{stem_name}' is missing or empty: {src_path}")
            dest_path = os.path.join(out_dir, f"{base_name}_{stem_name}.wav")
            shutil.copy2(src_path, dest_path)
            exported[stem_name] = os.path.abspath(dest_path)

        return exported
    finally:
        if not keep_temp:
            for d in reversed(temp_dirs):
                if d and os.path.exists(d):
                    shutil.rmtree(d, ignore_errors=True)


def _predict_separate_output_ext(input_ext: str) -> str:
    """Mirror process_file's output naming: video -> .mp4, audio keeps flac/wav/m4a, else .mp3."""
    ext = (input_ext or "").lower()
    if ext in VIDEO_EXTENSIONS:
        return ".mp4"
    if ext in (".flac", ".wav", ".m4a"):
        return ext
    return ".mp3"


def execute_pipeline(plan: dict, output_dir: str, *, dry_run: bool = False) -> dict:
    """Execute (or dry-run) a validated pipeline plan into `output_dir`."""
    abs_out = os.path.abspath(output_dir)
    intermediates_root = os.path.join(abs_out, "intermediates")
    exports_root = os.path.join(abs_out, "exports")
    source_stem = sanitize_filename_stem(plan["source"])

    if dry_run:
        dry_passes = []
        planned_ext_by_pass: dict[str, str] = {}
        for p in plan["passes"]:
            pass_inter_dir = os.path.join(intermediates_root, f"{p['index']:02d}_{p['name']}")
            if p["mode"] == "stems":
                pass_ext = ".wav"
            else:
                if p["input"]["kind"] == "source":
                    input_ext = os.path.splitext(plan["source"])[1]
                else:
                    input_ext = planned_ext_by_pass.get(p["input"]["pass_name"], ".wav")
                pass_ext = _predict_separate_output_ext(input_ext)
            planned_ext_by_pass[p["name"]] = pass_ext
            planned_exports = [
                os.path.join(exports_root, f"{source_stem}__{p['name']}_{stem}{pass_ext}")
                for stem in p["export_stems"]
            ]
            dry_passes.append({
                "index": p["index"],
                "name": p["name"],
                "mode": p["mode"],
                "input": p["input"]["raw"],
                "model": p["model"],
                "intermediate_dir": pass_inter_dir,
                "expected_stems": p["available_stems"],
                "planned_exports": planned_exports,
                "devices": p["gpu_plan"]["devices"],
                "gpu_split": p["gpu_plan"]["load_split"],
                "effective_batches": p["gpu_plan"]["effective_batches"],
            })
        return {
            "status": "dry_run",
            "command": "pipeline",
            "source": plan["source"],
            "output_dir": abs_out,
            "intermediates_dir": intermediates_root,
            "exports_dir": exports_root,
            "passes": dry_passes,
        }

    from module_ffmpeg import download_ffmpeg
    if not download_ffmpeg():
        raise RuntimeError("FFmpeg is unavailable and could not be downloaded")

    os.makedirs(intermediates_root, exist_ok=True)
    intermediates_root = tempfile.mkdtemp(prefix="run_", dir=intermediates_root)
    os.makedirs(exports_root, exist_ok=True)

    extracted_source_cache: dict[tuple, str] = {}
    pass_outputs: dict[str, dict[str, str]] = {}
    pass_results = []
    all_exported_files: list[str] = []
    overall_start = time.time()

    for p in plan["passes"]:
        pass_start = time.time()
        pass_dir = os.path.join(intermediates_root, f"{p['index']:02d}_{p['name']}")
        os.makedirs(pass_dir, exist_ok=True)

        if p["input"]["kind"] == "source":
            input_for_separate = plan["source"]
            if p["mode"] == "stems":
                cache_key = (p["duration"], p["audio_track"])
                if cache_key not in extracted_source_cache:
                    wav_name = f"{source_stem}_source_{len(extracted_source_cache)}_t{p['audio_track'] if p['audio_track'] is not None else 'auto'}.wav"
                    extracted_wav = os.path.join(intermediates_root, wav_name)
                    extract_source_audio_to_wav(
                        plan["source"],
                        extracted_wav,
                        duration=p["duration"],
                        audio_track=p["audio_track"],
                    )
                    extracted_source_cache[cache_key] = os.path.abspath(extracted_wav)
                input_wav = extracted_source_cache[cache_key]
        else:
            ref_pass = p["input"]["pass_name"]
            ref_stem = p["input"]["stem"]
            input_for_separate = pass_outputs[ref_pass][ref_stem]
            input_wav = input_for_separate
            if p["mode"] == "stems" and (p["duration"] is not None or p["audio_track"] is not None or not input_wav.lower().endswith(".wav")):
                input_wav = os.path.join(pass_dir, "input.wav")
                extract_source_audio_to_wav(input_for_separate, input_wav,
                                            duration=p["duration"], audio_track=p["audio_track"])

        with apply_gpu_plan(p["gpu_plan"]):
            if p["mode"] == "stems":
                stems_map = run_stems_engine(
                    input_wav,
                    pass_dir,
                    f"{p['index']:02d}_{p['name']}",
                    model=p["model"],
                    roformer_model=p["roformer_model"],
                    demucs_model=p["demucs_model"],
                    tiger_overlap=p["tiger_overlap"],
                    tiger_batch_size=p["tiger_batch_size"],
                    roformer_batch_size=p["roformer_batch_size"],
                    demucs_jobs=p["demucs_jobs"],
                    keep_temp=p["keep_temp"],
                )
            else:
                from modules.module_processor import process_file
                primary_out, _, inst_out = process_file(
                    input_for_separate,
                    keep_temp=p["keep_temp"],
                    duration=p["duration"],
                    model=p["model"],
                    roformer_model=p["roformer_model"],
                    tiger_target=p["tiger_target"],
                    tiger_overlap=p["tiger_overlap"],
                    tiger_batch_size=p["tiger_batch_size"] or 8,
                    roformer_batch_size=p["roformer_batch_size"] or 4,
                    demucs_jobs=p["demucs_jobs"],
                    skip_video_encoding=p["skip_video_encoding"],
                    export_instrumental=p["export_instrumental"],
                    remove_silence=p["remove_silence"],
                    super_keyframe=p["super_keyframe"],
                    resolution=p["resolution"],
                    output_dir=pass_dir,
                    audio_track=p["audio_track"],
                    demucs_model=p["demucs_model"],
                )
                if not primary_out or not os.path.isfile(primary_out) or os.path.getsize(primary_out) == 0:
                    raise RuntimeError(f"Pipeline pass '{p['name']}' failed during separation")
                if p["export_instrumental"] and (not inst_out or not os.path.isfile(inst_out) or os.path.getsize(inst_out) == 0):
                    raise RuntimeError(f"Pipeline pass '{p['name']}' did not produce the requested instrumental")
                stems_map = {"primary": os.path.abspath(primary_out)}
                if inst_out:
                    stems_map["instrumental"] = os.path.abspath(inst_out)

        pass_outputs[p["name"]] = stems_map

        exported_for_pass = {}
        for stem_name in p["export_stems"]:
            src_stem_file = stems_map[stem_name]
            ext = os.path.splitext(src_stem_file)[1] or ".wav"
            dest_export = allocate_unique_file(exports_root, f"{source_stem}__{p['name']}_{stem_name}", ext)
            shutil.copy2(src_stem_file, dest_export)
            abs_export = os.path.abspath(dest_export)
            exported_for_pass[stem_name] = abs_export
            all_exported_files.append(abs_export)

        pass_results.append({
            "index": p["index"],
            "name": p["name"],
            "mode": p["mode"],
            "model": p["model"],
            "input": p["input"]["raw"],
            "input_path": os.path.abspath(input_wav if p["mode"] == "stems" else input_for_separate),
            "intermediate_dir": os.path.abspath(pass_dir),
            "intermediates": stems_map,
            "exports": exported_for_pass,
            "devices": p["gpu_plan"]["devices"],
            "elapsed_seconds": round(time.time() - pass_start, 3),
        })

    return {
        "status": "completed",
        "command": "pipeline",
        "source": plan["source"],
        "output_dir": abs_out,
        "intermediates_dir": os.path.abspath(intermediates_root),
        "exports_dir": os.path.abspath(exports_root),
        "exported_files": all_exported_files,
        "passes": pass_results,
        "elapsed_seconds": round(time.time() - overall_start, 3),
    }
