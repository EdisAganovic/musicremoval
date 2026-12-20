"""
GPU Hardware Benchmark & Auto-Tuning Engine
Tests PyTorch separation throughput across different batch sizes on each CUDA device
and determines the fastest settings and optimal workload split.
"""
import os
import sys
import time
import json
import shutil
import tempfile
import threading
import subprocess
import soundfile as sf
import numpy as np

# Ensure root and backend are on PYTHONPATH
CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(CURRENT_DIR, "..", ".."))
BACKEND_DIR = os.path.abspath(os.path.join(CURRENT_DIR, ".."))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from colorama import Fore, Style, init
init(autoreset=True)

from modules.module_cuda import get_nvidia_config, set_gpu_batch_size, set_gpu_load_split, NVIDIA_CONFIG_PATH
from modules.module_ffmpeg import FFMPEG_EXE

_BENCHMARK_LOCK = threading.Lock()
_UNSET = object()
_CURRENT_BENCHMARK_STATUS = {
    "running": False,
    "progress": 0,
    "current_step": "",
    "results": None,
    "error": None
}

VALID_BENCHMARK_MODELS = (
    "tiger",
    "mel_band_roformer_crowd_aufr33_viperx_sdr_8.7144.ckpt",
    "mel_band_roformer_kim_ft_unwa.ckpt",
    "model_mel_band_roformer_ep_3005_sdr_11.4360.ckpt",
    "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
    "melband_roformer_instvoc_duality_v1.ckpt",
    "MDX23C-8KFFT-InstVoc_HQ.ckpt",
    "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt",
    "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt",
    "denoise_mel_band_roformer_aufr33_sdr_27.9959.ckpt",
    "mel_band_roformer_bleed_suppressor_v1.ckpt"
)


def get_benchmark_status():
    with _BENCHMARK_LOCK:
        status = dict(_CURRENT_BENCHMARK_STATUS)
    try:
        from modules.module_cuda import get_nvidia_config
        cfg = get_nvidia_config()
        status["history"] = cfg.get("benchmark_history", {})
    except Exception:
        status["history"] = {}
    return status


def _set_benchmark_status(running=None, progress=None, current_step=None, results=_UNSET, error=_UNSET):
    with _BENCHMARK_LOCK:
        if running is not None:
            _CURRENT_BENCHMARK_STATUS["running"] = running
        if progress is not None:
            _CURRENT_BENCHMARK_STATUS["progress"] = progress
        if current_step is not None:
            _CURRENT_BENCHMARK_STATUS["current_step"] = current_step
        if results is not _UNSET:
            _CURRENT_BENCHMARK_STATUS["results"] = results
        if error is not _UNSET:
            _CURRENT_BENCHMARK_STATUS["error"] = error


def prepare_benchmark_audio(source_file=None, target_duration=30.0, output_dir=None):
    """Extracts a target_duration slice of audio from benchmark file or generates a fallback."""
    if output_dir is None:
        output_dir = tempfile.mkdtemp(prefix="benchmark_audio_")
    
    out_wav = os.path.join(output_dir, "benchmark_clip.wav")

    # Candidate source files
    candidates = []
    if source_file and os.path.exists(source_file):
        candidates.append(source_file)
    candidates.append(os.path.join(PROJECT_ROOT, "benchmark.mp4"))
    candidates.append(os.path.join(PROJECT_ROOT, "benchmark.webm"))
    
    # Check download folder
    dl_dir = os.path.join(PROJECT_ROOT, "download")
    if os.path.isdir(dl_dir):
        for f in os.listdir(dl_dir):
            if f.lower().endswith((".mp4", ".webm", ".wav", ".mp3", ".mkv")):
                candidates.append(os.path.join(dl_dir, f))

    found_source = None
    for c in candidates:
        if os.path.exists(c) and os.path.getsize(c) > 1024:
            found_source = c
            break

    if found_source:
        if target_duration and target_duration > 0:
            print(f"Extracting {target_duration}s test clip from: {found_source}")
            cmd = [
                FFMPEG_EXE, "-y", "-ss", "10", "-i", found_source,
                "-t", str(target_duration),
                "-vn", "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "2",
                out_wav
            ]
        else:
            print(f"Extracting FULL audio for real-world benchmark from: {found_source}")
            cmd = [
                FFMPEG_EXE, "-y", "-i", found_source,
                "-vn", "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "2",
                out_wav
            ]
        subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    else:
        # Generate 44.1kHz stereo audio with rich frequencies
        gen_duration = target_duration if target_duration and target_duration > 0 else 60.0
        print(f"Generating {gen_duration}s synthetic audio clip for benchmarking...")
        sr = 44100
        t = np.linspace(0, gen_duration, int(sr * gen_duration), endpoint=False)
        sig = 0.5 * np.sin(2 * np.pi * 440 * t) + 0.3 * np.sin(2 * np.pi * 880 * t) + 0.1 * np.random.randn(len(t))
        stereo = np.column_stack([sig, sig])
        sf.write(out_wav, stereo.astype(np.float32), sr)

    return out_wav, output_dir


def run_gpu_benchmark(source_file=None, test_duration=0, batch_sizes_to_test=(1, 2, 4, 8), apply_results=False, status_callback=None, model_id="tiger", persist_results=True):
    # Use the same GPU job lock and model-cache lifecycle as separation workers,
    # so a benchmark waits for active processing before measuring throughput.
    from services.gpu_execution import serialized_gpu_job
    engine = "TIGER" if model_id == "tiger" else "Roformer"
    return serialized_gpu_job(engine)(_run_gpu_benchmark)(
        source_file=source_file, test_duration=test_duration,
        batch_sizes_to_test=batch_sizes_to_test, apply_results=apply_results,
        status_callback=status_callback, model_id=model_id,
        persist_results=persist_results,
    )


def _run_gpu_benchmark(source_file=None, test_duration=0, batch_sizes_to_test=(1, 2, 4, 8), apply_results=False, status_callback=None, model_id="tiger", persist_results=True):
    """
    Executes benchmark across all available GPUs and batch sizes for the selected model.
    Supports tiger and all exact Roformer / MDX23C checkpoint IDs.
    test_duration=0 or None runs the full file duration.
    """
    model_id = str(model_id or "tiger")
    if model_id not in VALID_BENCHMARK_MODELS:
        err = f"Unsupported benchmark model_id: {model_id}"
        _set_benchmark_status(running=False, error=err, current_step="Failed", results=None)
        raise ValueError(err)

    import torch
    if not torch.cuda.is_available() or torch.cuda.device_count() == 0:
        err = "No CUDA GPUs available for benchmarking."
        _set_benchmark_status(running=False, error=err, current_step="Failed", results=None)
        raise RuntimeError(err)

    # CLI overrides keep physical indices and can select GPU 1 alone.
    from modules.module_cuda import get_available_cuda_devices
    device_strings = [device for device in get_available_cuda_devices()
                      if str(device).startswith("cuda:")]
    if not device_strings:
        raise RuntimeError("No CUDA GPUs selected for benchmarking.")

    _set_benchmark_status(running=True, progress=5, current_step=f"Preparing test audio clip for {model_id}...", results=None, error=None)
    if status_callback:
        status_callback(f"Preparing test audio clip for {model_id}...", 5)

    temp_dir = None
    try:
        wav_path, temp_dir = prepare_benchmark_audio(source_file, target_duration=test_duration)
        data, sr = sf.read(wav_path, dtype='float32')
        actual_duration = len(data) / sr

        total_runs = len(device_strings) * len(batch_sizes_to_test)
        run_count = 0
        device_results = {}

        for dev_str in device_strings:
            dev_idx = int(dev_str.split(":")[-1])
            props = torch.cuda.get_device_properties(dev_idx)
            gpu_name = props.name
            vram_gb = round(props.total_memory / (1024**3), 1)

            print(f"\n{Fore.CYAN}=== Benchmarking {dev_str}: {gpu_name} ({vram_gb} GB VRAM) on {actual_duration:.1f}s Audio [{model_id}] ==={Style.RESET_ALL}")
            if status_callback:
                status_callback(f"Loading {model_id} on {dev_str} ({gpu_name})...", int(5 + (run_count / total_runs) * 80))

            batch_timings = {}

            if model_id == "tiger":
                from modules.module_tiger import get_tiger_model
                model, device = get_tiger_model(dev_str)
                if data.ndim > 1:
                    mono = np.mean(data, axis=1)
                else:
                    mono = data
                wav_tensor = torch.from_numpy(mono).float().unsqueeze(0).unsqueeze(0).to(device)

                for bs in batch_sizes_to_test:
                    run_count += 1
                    pct = int(10 + (run_count / total_runs) * 75)
                    step_msg = f"{dev_str} ({gpu_name}): Testing Tiger Batch Size {bs}..."
                    print(f"  {step_msg}")
                    _set_benchmark_status(progress=pct, current_step=step_msg)
                    if status_callback:
                        status_callback(step_msg, pct)

                    # Pre-warm cuDNN algorithms for this specific batch size
                    try:
                        with torch.inference_mode():
                            with torch.autocast('cuda', dtype=torch.float16):
                                warm_slice = wav_tensor[:, :, :min(wav_tensor.shape[-1], int(sr * 12.0 * bs))]
                                _ = model(warm_slice, target_length=12.0, hop_length=6.0, batch_size=bs, target_stem="dialogue")
                        torch.cuda.synchronize(device)
                        del _
                    except Exception:
                        pass

                    torch.cuda.empty_cache()
                    start_t = time.perf_counter()
                    try:
                        with torch.inference_mode():
                            with torch.autocast('cuda', dtype=torch.float16):
                                _ = model(
                                    wav_tensor,
                                    target_length=12.0,
                                    hop_length=6.0,
                                    batch_size=bs,
                                    target_stem="dialogue"
                                )
                        torch.cuda.synchronize(device)
                        del _
                        elapsed = time.perf_counter() - start_t
                        speed_x = round(actual_duration / max(0.001, elapsed), 2)
                        batch_timings[bs] = {
                            "batch_size": bs,
                            "elapsed_seconds": round(elapsed, 2),
                            "speed_x": speed_x,
                            "audio_seconds_per_sec": speed_x
                        }
                        print(f"    -> Batch Size {bs}: {elapsed:.2f}s ({speed_x}x real-time speed)")
                    except Exception as e:
                        err_msg = str(e).lower()
                        if isinstance(e, torch.cuda.OutOfMemoryError) or "out of memory" in err_msg or "oom" in err_msg:
                            print(f"    -> Batch Size {bs}: Out of Memory")
                            batch_timings[bs] = {
                                "batch_size": bs,
                                "elapsed_seconds": 999.0,
                                "speed_x": 0.0,
                                "error": "OOM"
                            }
                            torch.cuda.empty_cache()
                        else:
                            raise
            else:
                # Benchmark actual Roformer / MDX23C checkpoint using audio_separator accurately
                from audio_separator.separator import Separator
                from modules.module_roformer import MODEL_CACHE_DIR, _ROFORMER_LOAD_LOCK

                use_native_fp16 = False
                try:
                    use_native_fp16 = torch.cuda.is_available()
                    torch_lib = os.path.join(os.path.dirname(torch.__file__), "lib")
                    if os.path.exists(torch_lib):
                        if hasattr(os, "add_dll_directory"):
                            os.add_dll_directory(torch_lib)
                        if torch_lib not in os.environ.get("PATH", ""):
                            os.environ["PATH"] = torch_lib + os.pathsep + os.environ.get("PATH", "")
                except Exception:
                    pass

                for bs in batch_sizes_to_test:
                    run_count += 1
                    pct = int(10 + (run_count / total_runs) * 75)
                    step_msg = f"{dev_str} ({gpu_name}): Testing Roformer [{model_id}] Batch Size {bs}..."
                    print(f"  {step_msg}")
                    _set_benchmark_status(progress=pct, current_step=step_msg)
                    if status_callback:
                        status_callback(step_msg, pct)

                    bs_out_dir = os.path.join(temp_dir, f"rf_out_{dev_idx}_bs_{bs}")
                    os.makedirs(bs_out_dir, exist_ok=True)
                    try:
                        separator = Separator(
                            output_dir=bs_out_dir,
                            output_format="WAV",
                            model_file_dir=MODEL_CACHE_DIR,
                            use_native_fp16=use_native_fp16,
                            mdx_params={
                                'hop_length': 1024,
                                'segment_size': 256,
                                'overlap': 0.25,
                                'batch_size': bs,
                                'enable_denoise': False
                            },
                            mdxc_params={
                                'batch_size': bs,
                                'overlap': 8
                            },
                        )
                        separator.torch_device = torch.device(dev_str)
                        if str(dev_str).startswith("cuda"):
                            separator.onnx_execution_provider = [("CUDAExecutionProvider", {"device_id": dev_idx}), "CPUExecutionProvider"]
                        else:
                            separator.onnx_execution_provider = ["CPUExecutionProvider"]

                        with _ROFORMER_LOAD_LOCK:
                            separator.load_model(model_filename=model_id)

                        start_t = time.perf_counter()
                        _ = separator.separate(wav_path)
                        if torch.cuda.is_available():
                            torch.cuda.synchronize(dev_idx)
                        elapsed = time.perf_counter() - start_t
                        speed_x = round(actual_duration / max(0.001, elapsed), 2)
                        batch_timings[bs] = {
                            "batch_size": bs,
                            "elapsed_seconds": round(elapsed, 2),
                            "speed_x": speed_x,
                            "audio_seconds_per_sec": speed_x
                        }
                        print(f"    -> Batch Size {bs}: {elapsed:.2f}s ({speed_x}x real-time speed)")
                    except Exception as e:
                        err_msg = str(e).lower()
                        if isinstance(e, torch.cuda.OutOfMemoryError) or "out of memory" in err_msg or "oom" in err_msg:
                            print(f"    -> Batch Size {bs}: Out of Memory")
                            batch_timings[bs] = {
                                "batch_size": bs,
                                "elapsed_seconds": 999.0,
                                "speed_x": 0.0,
                                "error": "OOM"
                            }
                        else:
                            raise
                    finally:
                        try:
                            del separator
                        except Exception:
                            pass
                        import gc
                        gc.collect()
                        if torch.cuda.is_available():
                            torch.cuda.empty_cache()
                        if os.path.exists(bs_out_dir):
                            shutil.rmtree(bs_out_dir, ignore_errors=True)

            # Find fastest batch size for this device - never invent results if all fail
            valid_runs = [b for b in batch_timings.values() if b.get("speed_x", 0) > 0]
            if not valid_runs:
                raise RuntimeError(f"All tested batch sizes failed for model {model_id} on {dev_str}")

            fastest_bs_entry = max(valid_runs, key=lambda x: x["speed_x"])
            best_bs = fastest_bs_entry["batch_size"]
            best_speed = fastest_bs_entry["speed_x"]

            device_results[dev_str] = {
                "device_str": dev_str,
                "gpu_name": gpu_name,
                "vram_gb": vram_gb,
                "best_batch_size": best_bs,
                "best_speed_x": best_speed,
                "benchmarks": batch_timings
            }

        # Calculate optimal workload balance
        optimal_split = {}
        if len(device_strings) == 2:
            s0 = device_results[device_strings[0]]["best_speed_x"]
            s1 = device_results[device_strings[1]]["best_speed_x"]
            total_speed = s0 + s1
            if total_speed > 0:
                raw_pct0 = (s0 / total_speed) * 100
                pct0 = min(95, max(5, int(round(raw_pct0 / 5.0) * 5)))
                pct1 = 100 - pct0
            else:
                pct0, pct1 = 50, 50
            optimal_split = {
                device_strings[0]: pct0,
                device_strings[1]: pct1
            }
        elif len(device_strings) == 1:
            optimal_split = {device_strings[0]: 100}

        results = {
            "model_id": model_id,
            "test_duration_seconds": round(actual_duration, 1),
            "device_results": device_results,
            "optimal_split": optimal_split,
            "timestamp": time.time()
        }

        print(f"\n{Fore.GREEN}=== Benchmark Complete [{model_id}]! ==={Style.RESET_ALL}")
        for dev_str, d_res in device_results.items():
            print(f"  {dev_str} ({d_res['gpu_name']}): Best Batch Size = {d_res['best_batch_size']} ({d_res['best_speed_x']}x real-time)")
        if optimal_split:
            print(f"  Recommended Synchronous Workload Split: {optimal_split}")

        from modules.module_cuda import record_benchmark_result
        if persist_results:
            record_benchmark_result(results)

        if apply_results:
            apply_benchmark_settings(results, model_id=model_id)

        _set_benchmark_status(running=False, progress=100, current_step="Benchmark completed successfully!", results=results, error=None)
        if status_callback:
            status_callback("Benchmark complete!", 100)
        return results

    except Exception as e:
        import traceback
        err_str = f"Benchmark failed: {str(e)}\n{traceback.format_exc()}"
        print(f"{Fore.RED}{err_str}{Style.RESET_ALL}")
        _set_benchmark_status(running=False, error=str(e), current_step="Failed", results=None)
        raise
    finally:
        if temp_dir and os.path.exists(temp_dir):
            shutil.rmtree(temp_dir, ignore_errors=True)


def apply_benchmark_settings(benchmark_results, model_id=None):
    """
    Persists the best batch size for each GPU and the optimal workload split.
    Writes ONLY to the selected model's batch size setting when model_id is specified.
    """
    if not benchmark_results:
        return
    target_model_id = model_id or benchmark_results.get("model_id") or "tiger"
    if target_model_id not in VALID_BENCHMARK_MODELS:
        raise ValueError(f"Invalid model_id: {target_model_id}")
    if benchmark_results.get("model_id", target_model_id) != target_model_id:
        raise ValueError("Benchmark result belongs to a different model")
    device_results = benchmark_results.get("device_results", {})
    for dev_str, info in device_results.items():
        best_bs = info.get("best_batch_size")
        if best_bs:
            set_gpu_batch_size(dev_str, best_bs, model_id=target_model_id)
            print(f"Applied {dev_str} Batch Size: {best_bs} for {target_model_id}")

    optimal_split = benchmark_results.get("optimal_split")
    if optimal_split and len(optimal_split) == 2:
        try:
            set_gpu_load_split(optimal_split)
            print(f"Applied GPU Workload Split: {optimal_split}")
        except Exception as e:
            print(f"Warning: Could not set workload split: {e}")


def start_async_benchmark(source_file=None, test_duration=30.0, apply_results=True, model_id="tiger", batch_sizes_to_test=(1, 2, 4, 8)):
    """Starts the benchmark in a background thread with atomic lock and clean initial state."""
    model_id = str(model_id or "tiger")
    if model_id not in VALID_BENCHMARK_MODELS:
        raise ValueError(f"Invalid model_id: {model_id}")

    with _BENCHMARK_LOCK:
        if _CURRENT_BENCHMARK_STATUS["running"]:
            return False
        _CURRENT_BENCHMARK_STATUS["running"] = True
        _CURRENT_BENCHMARK_STATUS["progress"] = 0
        _CURRENT_BENCHMARK_STATUS["current_step"] = f"Initializing benchmark for {model_id}..."
        _CURRENT_BENCHMARK_STATUS["results"] = None
        _CURRENT_BENCHMARK_STATUS["error"] = None
        _CURRENT_BENCHMARK_STATUS["model_id"] = model_id

    def runner():
        try:
            run_gpu_benchmark(
                source_file=source_file,
                test_duration=test_duration,
                batch_sizes_to_test=batch_sizes_to_test,
                apply_results=apply_results,
                model_id=model_id
            )
        except Exception as exc:
            _set_benchmark_status(running=False, current_step="Failed", results=None, error=str(exc))

    thread = threading.Thread(target=runner, daemon=True)
    try:
        thread.start()
    except Exception as exc:
        _set_benchmark_status(running=False, current_step="Failed", results=None, error=str(exc))
        raise
    return True
