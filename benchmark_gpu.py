#!/usr/bin/env python3
"""
GPU BENCHMARK & AUTO-TUNING UTILITY
Tests throughput across CUDA GPUs and finds fastest batch sizes and workload split.

Usage:
    python benchmark_gpu.py
    python benchmark_gpu.py --duration 30 --apply
    python benchmark_gpu.py --file my_file.wav
"""
import os
import sys
import argparse

# Add backend to sys.path
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.join(BASE_DIR, "backend")
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# Auto re-exec in .venv if running under global python
if sys.prefix == sys.base_prefix:
    venv_py = os.path.join(BASE_DIR, ".venv", "Scripts", "python.exe")
    if os.path.exists(venv_py) and os.path.abspath(sys.executable) != os.path.abspath(venv_py):
        import subprocess
        res = subprocess.run([venv_py] + sys.argv)
        sys.exit(res.returncode)

try:
    from services.gpu_benchmark import run_gpu_benchmark, apply_benchmark_settings
except ImportError:
    from backend.services.gpu_benchmark import run_gpu_benchmark, apply_benchmark_settings


def main():
    parser = argparse.ArgumentParser(description="Multi-GPU Performance Benchmark & Auto-Tuner")
    parser.add_argument("--file", "-f", default=None, help="Path to audio/video file (default: benchmark.mp4 / benchmark.webm in root)")
    parser.add_argument("--duration", "-d", type=float, default=0.0, help="Test clip duration in seconds (0 = full file, e.g. all 20+ min; or specify seconds like 60, 300)")
    parser.add_argument("--batch-sizes", "-b", nargs="+", type=int, default=[1, 2, 4, 8], help="Batch sizes to test (default: 1 2 4 8)")
    parser.add_argument("--model", default="tiger", help="Model ID: tiger or an exact Roformer/MDX23C checkpoint filename")
    parser.add_argument("--apply", "-a", action="store_true", default=True, help="Automatically save optimal settings to data/nvidia.json")
    parser.add_argument("--no-apply", dest="apply", action="store_false", help="Do not save settings, only print results")
    args = parser.parse_args()

    dur_str = "FULL FILE (Real-world duration)" if args.duration <= 0 else f"{args.duration}s"
    print("=" * 60)
    print("      MULTI-GPU SEPARATION BENCHMARK & AUTO-TUNER")
    print("=" * 60)
    print(f"Test Duration: {dur_str} | Batch Sizes: {args.batch_sizes} | Auto-Apply: {args.apply}")
    
    results = run_gpu_benchmark(
        source_file=args.file,
        test_duration=args.duration,
        batch_sizes_to_test=args.batch_sizes,
        model_id=args.model,
        apply_results=args.apply
    )

    print("\n" + "=" * 60)
    print("                  BENCHMARK SUMMARY")
    print("=" * 60)
    dev_results = results.get("device_results", {})
    for dev, d_info in dev_results.items():
        print(f"\nDevice: {dev} - {d_info['gpu_name']} ({d_info['vram_gb']} GB)")
        print(f"  Fastest Batch Size: {d_info['best_batch_size']} ({d_info['best_speed_x']}x real-time speed)")
        print("  Detailed throughput:")
        for bs, b_info in sorted(d_info.get("benchmarks", {}).items(), key=lambda x: int(x[0])):
            if b_info.get("error"):
                print(f"    - Batch Size {bs:2d}: Out of Memory")
            else:
                print(f"    - Batch Size {bs:2d}: {b_info['elapsed_seconds']:5.2f}s  ->  {b_info['speed_x']:5.1f}x real-time")

    optimal_split = results.get("optimal_split")
    if optimal_split:
        print("\nOptimal Workload Split (Synchronous GPU Finish):")
        for dev, pct in optimal_split.items():
            print(f"  {dev}: {pct}%")

    if args.apply:
        print("\n[OK] Optimal settings successfully saved to data/nvidia.json!")
    else:
        print("\nRun with --apply to persist these settings.")


if __name__ == "__main__":
    main()
