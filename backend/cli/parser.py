"""Argparse parser, human-readable formatters, and dispatch for the standalone CLI."""
import argparse
import os
import sys

from cli.catalog import (
    DEFAULT_DEMUCS_JOBS,
    DEFAULT_DEMUCS_MODEL,
    DEFAULT_MODEL,
    DEFAULT_RESOLUTION,
    DEFAULT_ROFORMER_MODEL,
    DEFAULT_TIGER_OVERLAP,
    DEFAULT_TIGER_TARGET,
    TIGER_OVERLAPS,
    TIGER_TARGETS,
    VALID_RESOLUTIONS,
)
from cli.manifest import stdout_to_stderr_if_json, validate_manifest_path, write_json_output
from cli.runner import (
    handle_benchmark,
    handle_devices,
    handle_models,
    handle_pipeline,
    handle_separate,
    handle_stems,
)


def _add_json_options(parser: argparse.ArgumentParser, *, prefix: str = "") -> None:
    parser.add_argument(
        "--json",
        dest=f"{prefix}json",
        action="store_true",
        default=False,
        help="Emit a JSON result manifest to stdout and redirect logs to stderr.",
    )
    parser.add_argument(
        "--manifest",
        dest=f"{prefix}manifest",
        default=None,
        help="Optional file path to also write the JSON result manifest.",
    )


def _add_temp_option(parser: argparse.ArgumentParser, *, prefix: str = "") -> None:
    parser.add_argument(
        "--keep-temp",
        "--temp",
        dest=f"{prefix}keep_temp",
        action="store_true",
        default=False,
        help="Preserve temporary extraction and segment directories after completion.",
    )


def _add_gpu_options(parser: argparse.ArgumentParser) -> None:
    dev_group = parser.add_mutually_exclusive_group()
    dev_group.add_argument(
        "--gpus",
        help="Comma-separated CUDA GPU indices or device strings (e.g. '0' or '0,1' or 'cuda:0,cuda:1').",
    )
    dev_group.add_argument(
        "--device",
        help="Explicit single compute device ('cpu', 'cuda:0', 'cuda:1').",
    )
    parser.add_argument(
        "--gpu-split",
        help="Invocation-only workload percentages across selected GPUs (e.g. '60,40').",
    )
    parser.add_argument(
        "--gpu-batch-sizes",
        help="Invocation-only per-GPU batch sizes (e.g. '8,4' or 'cuda:0=8,cuda:1=4').",
    )


def _add_common_processing_options(parser: argparse.ArgumentParser, *, require_model: bool) -> None:
    parser.add_argument(
        "--output-dir",
        "--output",
        "-o",
        dest="output_dir",
        required=True,
        help="Required output directory for processed files and resume manifest.",
    )
    inp_group = parser.add_mutually_exclusive_group(required=True)
    inp_group.add_argument(
        "--file",
        action="append",
        help="Input video or audio file path (may be repeated).",
    )
    inp_group.add_argument(
        "--folder",
        help="Input folder containing media files for batch processing.",
    )
    parser.add_argument(
        "--recursive",
        "-r",
        action="store_true",
        help="Recursively scan subfolders when --folder is used.",
    )

    if require_model:
        parser.add_argument(
            "--model",
            required=True,
            help="Separation model family: tiger, roformer, or demucs.",
        )
    else:
        parser.add_argument(
            "--model",
            default=DEFAULT_MODEL,
            help=f"Separation model family: tiger, roformer, demucs (default: {DEFAULT_MODEL}).",
        )

    parser.add_argument(
        "--roformer-model",
        default=DEFAULT_ROFORMER_MODEL,
        help=f"Roformer alias (crowd, kim, viperx, bs, duality, mdx, karaoke, dereverb, denoise, bleed) or .ckpt filename (default: {DEFAULT_ROFORMER_MODEL}).",
    )
    parser.add_argument(
        "--demucs-model",
        default=DEFAULT_DEMUCS_MODEL,
        help=f"Demucs model variant: htdemucs, htdemucs_ft, htdemucs_6s (default: {DEFAULT_DEMUCS_MODEL}).",
    )
    parser.add_argument(
        "--tiger-overlap",
        type=int,
        default=DEFAULT_TIGER_OVERLAP,
        choices=TIGER_OVERLAPS,
        help=f"TIGER-DnR overlap window percent: 50 (fast) or 75 (ultra HQ) (default: {DEFAULT_TIGER_OVERLAP}).",
    )
    parser.add_argument(
        "--tiger-batch-size",
        type=int,
        default=None,
        help="Override TIGER-DnR sliding-window batch size for this invocation (default: saved per-GPU/model setting).",
    )
    parser.add_argument(
        "--roformer-batch-size",
        type=int,
        default=None,
        help="Override Roformer batch size for this invocation (default: saved per-GPU/model setting).",
    )
    parser.add_argument(
        "--demucs-jobs",
        type=int,
        default=DEFAULT_DEMUCS_JOBS,
        help=f"Maximum parallel Demucs segment workers (default: {DEFAULT_DEMUCS_JOBS}).",
    )
    parser.add_argument(
        "--duration",
        type=float,
        default=None,
        help="Limit processing to the first N seconds.",
    )
    parser.add_argument(
        "--audio-track",
        type=int,
        default=None,
        help="Explicit FFmpeg audio stream index to extract (e.g. 0, 1, 2).",
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="Skip files already completed in --output-dir with matching settings identity.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate inputs, devices, and settings and print the resolved execution plan without running models.",
    )
    _add_gpu_options(parser)
    _add_temp_option(parser)
    _add_json_options(parser)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="demucspleeter",
        description="Standalone Windows audio/video source separation CLI (TIGER-DnR, Roformer, Demucs).",
    )
    _add_json_options(parser, prefix="root_")
    _add_temp_option(parser, prefix="root_")

    subparsers = parser.add_subparsers(dest="command", metavar="COMMAND")

    # 1. separate
    sep_parser = subparsers.add_parser(
        "separate",
        help="Run vocal/dialogue/BGM separation and export final audio or muxed MP4 video.",
    )
    _add_common_processing_options(sep_parser, require_model=False)
    sep_parser.add_argument(
        "--tiger-target",
        default=DEFAULT_TIGER_TARGET,
        choices=TIGER_TARGETS,
        help=f"TIGER-DnR target stem mode: {', '.join(TIGER_TARGETS)} (default: {DEFAULT_TIGER_TARGET}).",
    )
    sep_parser.add_argument(
        "--export-instrumental",
        action="store_true",
        help="Also export the accompanying instrumental/music track.",
    )
    sep_parser.add_argument(
        "--remove-silence",
        action="store_true",
        help="Trim long silent gaps from separated vocals (keeps 1.0s lead-in/out).",
    )
    sep_parser.add_argument(
        "--skip-video-encoding",
        action="store_true",
        help="Stream-copy H.264 video when muxing MP4 output (falls back to H.264 encode for non-H.264 sources).",
    )
    sep_parser.add_argument(
        "--super-keyframe",
        action="store_true",
        help="Use multi-chunk parallel NVENC video encoding when CUDA is active.",
    )
    sep_parser.add_argument(
        "--resolution",
        default=DEFAULT_RESOLUTION,
        choices=VALID_RESOLUTIONS,
        help=f"Target video resolution when re-encoding video (default: {DEFAULT_RESOLUTION}).",
    )
    sep_parser.set_defaults(handler=handle_separate)

    # 2. stems
    stems_parser = subparsers.add_parser(
        "stems",
        help="Export all individual WAV stems for a single model family (TIGER 3, Roformer 2, Demucs 4/6).",
    )
    _add_common_processing_options(stems_parser, require_model=True)
    stems_parser.set_defaults(handler=handle_stems)

    # 3. pipeline
    pipe_parser = subparsers.add_parser(
        "pipeline",
        help="Execute a sequential/branching multi-pass separation pipeline from a JSON spec.",
    )
    pipe_parser.add_argument(
        "--spec",
        required=True,
        help="Path to the pipeline JSON specification file.",
    )
    pipe_parser.add_argument(
        "--output-dir",
        "--output",
        "-o",
        dest="output_dir",
        required=True,
        help="Required output directory where pass intermediates and exports are stored.",
    )
    pipe_parser.add_argument(
        "--file",
        default=None,
        help="Optional source media path overriding 'source' in the pipeline spec.",
    )
    pipe_parser.add_argument(
        "--duration",
        type=float,
        default=None,
        help="Optional duration limit (seconds) overriding top-level spec duration.",
    )
    pipe_parser.add_argument(
        "--audio-track",
        type=int,
        default=None,
        help="Optional FFmpeg audio stream index overriding top-level spec audio_track.",
    )
    pipe_parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate pipeline spec, input references, and GPUs without running models.",
    )
    _add_temp_option(pipe_parser)
    _add_json_options(pipe_parser)
    pipe_parser.set_defaults(handler=handle_pipeline)

    # 4. models
    models_parser = subparsers.add_parser(
        "models",
        help="List all supported model families, Roformer checkpoints/aliases, Demucs/TIGER variants.",
    )
    _add_json_options(models_parser)
    models_parser.set_defaults(handler=handle_models)

    # 5. devices
    devices_parser = subparsers.add_parser(
        "devices",
        help="Inspect detected CUDA GPUs, VRAM, NVENC engines, saved batch sizes, and load split.",
    )
    devices_parser.add_argument(
        "--refresh",
        action="store_true",
        help="Re-probe CUDA/NVENC hardware and refresh data/nvidia.json.",
    )
    _add_json_options(devices_parser)
    devices_parser.set_defaults(handler=handle_devices)

    # 6. benchmark
    bench_parser = subparsers.add_parser(
        "benchmark",
        help="Benchmark GPU batch sizes for TIGER or a Roformer checkpoint; saving optimal settings is opt-in.",
    )
    bench_parser.add_argument(
        "--model",
        "--model-id",
        dest="model",
        default="tiger",
        help="Model to benchmark: 'tiger' or any Roformer alias/checkpoint (default: tiger).",
    )
    bench_parser.add_argument(
        "--source",
        "--file",
        dest="source",
        default=None,
        help="Optional audio/video file to extract a test clip from (defaults to benchmark media or synthetic tone).",
    )
    bench_parser.add_argument(
        "--duration",
        type=float,
        default=20.0,
        help="Clip duration in seconds, or 0 for full source file (default: 20.0).",
    )
    bench_parser.add_argument(
        "--batch-sizes",
        default="1,2,4,8",
        help="Comma-separated batch size candidates to test (default: 1,2,4,8).",
    )
    bench_parser.add_argument(
        "--save",
        "--apply",
        dest="save",
        action="store_true",
        help="Opt-in: persist winning per-GPU batch sizes and optimal split to data/nvidia.json.",
    )
    bench_parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate benchmark arguments and print resolved configuration without running inference.",
    )
    _add_json_options(bench_parser)
    _add_gpu_options(bench_parser)
    bench_parser.set_defaults(handler=handle_benchmark)

    return parser


def _print_human_result(payload: dict) -> None:
    cmd = payload.get("command")
    if cmd == "models":
        print(f"Default model: {payload['default_model']}")
        families = payload["families"]
        print("\nModel families:")
        for name, info in families.items():
            print(f"  - {name} ({info['hardware']}): aliases={', '.join(info['aliases'])}, stems_cmd={info['supports_stems_command']}")
        tiger = families["tiger"]
        print(f"\nTIGER-DnR ({tiger['checkpoint']}):")
        print(f"  targets: {', '.join(tiger['targets'])} (default: {tiger['default_target']})")
        print(f"  overlaps: {', '.join(str(x) for x in tiger['overlaps'])} (default: {tiger['default_overlap']})")
        print(f"  stems: {', '.join(tiger['stems'])}")
        print("\nRoformer checkpoints (10):")
        for m in families["roformer"]["models"]:
            print(f"  {m['key']:10s} -> {m['id']} [{m['badge']}]")
        print("\nDemucs variants:")
        for v_name, v_info in families["demucs"]["variants"].items():
            print(f"  {v_name:12s} -> stems: {', '.join(v_info['stems'])}")
        return

    if cmd == "devices":
        print(f"CUDA available: {payload['cuda_available']} | CUDA version: {payload.get('cuda_version') or 'N/A'} | Devices: {payload['device_count']}")
        for d in payload.get("devices", []):
            dev = d.get("device_str", f"cuda:{d.get('id')}")
            print(
                f"  {dev}: {d.get('gpu_name')} | VRAM={d.get('vram_gb')} GB | "
                f"NVENC={d.get('nvenc_engines')}x | split={d.get('load_percent')}% | "
                f"batch={d.get('batch_size')} | model_batches={d.get('model_batch_sizes', {})}"
            )
        return

    if cmd == "benchmark":
        if payload.get("status") == "dry_run":
            print(f"[DRY RUN] Benchmark plan: {payload['effective_settings']}")
            return
        bench = payload.get("benchmark", {})
        print(f"Benchmark completed for {bench.get('model_id')} (saved={payload['effective_settings'].get('save')})")
        for dev, info in bench.get("device_results", {}).items():
            print(f"  {dev} ({info.get('gpu_name')}): best_batch_size={info.get('best_batch_size')} ({info.get('best_speed_x')}x)")
        if bench.get("optimal_split"):
            print(f"  Recommended split: {bench['optimal_split']}")
        return

    if payload.get("status") == "dry_run":
        print(f"[DRY RUN] Command: {cmd} | Output dir: {payload.get('output_dir')}")
        if cmd == "pipeline":
            print(f"Source: {payload.get('source')}")
            for p in payload.get("passes", []):
                print(f"  Pass {p['index']} [{p['name']}] ({p['mode']}, {p['model']}): input={p['input']} -> devices={p['devices']}, exports={len(p['planned_exports'])}")
        else:
            print(f"Settings: {payload.get('effective_settings')}")
            for item in payload.get("items", []):
                print(f"  {item['input']} -> {item['action']}")
        return

    if cmd in ("separate", "stems"):
        print(f"[{payload['status'].upper()}] {cmd} finished in {payload.get('elapsed_seconds')}s -> {payload.get('output_dir')}")
        for r in payload.get("results", []):
            if r["status"] == "failed":
                print(f"  FAILED: {r['input']} ({r.get('error')})")
            elif r["status"] == "skipped":
                print(f"  SKIPPED (resume): {r['input']} -> {r['outputs']}")
            else:
                print(f"  OK ({r.get('elapsed_seconds')}s): {r['input']} -> {r['outputs']}")
        return

    if cmd == "pipeline":
        print(f"[{payload['status'].upper()}] Pipeline finished in {payload.get('elapsed_seconds')}s")
        print(f"  Intermediates: {payload.get('intermediates_dir')}")
        print(f"  Exports:       {payload.get('exports_dir')}")
        for p in payload.get("passes", []):
            print(f"  Pass {p['index']} [{p['name']}] ({p['elapsed_seconds']}s): {len(p['exports'])} export(s)")


def run_cli(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if not getattr(args, "command", None):
        parser.print_help()
        return 0

    if getattr(args, "root_keep_temp", False):
        args.keep_temp = True
    use_json = bool(getattr(args, "json", False) or getattr(args, "root_json", False))
    if args.manifest is None:
        args.manifest = args.root_manifest
    manifest_path = None

    try:
        files = getattr(args, "file", None) or []
        if isinstance(files, str):
            files = [files]
        validate_manifest_path(args.manifest, *files, getattr(args, "spec", None), getattr(args, "source", None))
        # Until the handler resolves all inputs (including pipeline sources),
        # only a new path is safe for an error report.
        if args.manifest and not os.path.lexists(args.manifest):
            manifest_path = args.manifest
        with stdout_to_stderr_if_json(use_json):
            exit_code, payload = args.handler(args)
        manifest_path = args.manifest
    except KeyboardInterrupt:
        exit_code = 130
        payload = {"command": args.command, "status": "cancelled", "exit_code": 130, "error": "Interrupted by user"}
        if not use_json:
            print("\nInterrupted by user.", file=sys.stderr)
    except Exception as exc:
        exit_code = 1
        payload = {"command": args.command, "status": "failed", "exit_code": 1, "error": str(exc)}
        if not use_json:
            print(f"Error: {exc}", file=sys.stderr)
    else:
        if not use_json:
            _print_human_result(payload)

    if manifest_path:
        try:
            write_json_output(None, payload, manifest_path=manifest_path)
        except OSError as exc:
            exit_code = 130 if exit_code == 130 else 1
            message = f"Cannot write --manifest '{manifest_path}': {exc}"
            payload.update(exit_code=exit_code, manifest_error=message)
            if exit_code != 130:
                payload.update(status="failed", error=payload.get("error") or message)
            if not use_json:
                print(message, file=sys.stderr)
    if use_json:
        write_json_output(sys.stdout, payload)
    return int(exit_code)
