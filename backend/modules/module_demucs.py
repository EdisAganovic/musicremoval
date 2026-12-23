"""
MODULE: module_demucs.py - Demucs AI MODEL WRAPPER (MULTI-GPU ACCELERATED)

ROLE: Separates vocals using Facebook's Demucs (htdemucs model)
      Supports multi-GPU segment distribution across available CUDA devices (e.g. cuda:0 & cuda:1).
"""
import os
import subprocess
import sys
import tempfile
import shutil
import threading
from modules.gpu_partitioning import plan_gpu_partitions
try:
    from modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts
except ImportError:
    from backend.modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts

from services.gpu_execution import serialized_gpu_job, retry_part
from services.gpu_workload_stats import GpuWorkloadStats
from colorama import Fore, Style
from tqdm import tqdm
from module_ffmpeg import get_audio_duration, FFMPEG_EXE, split_audio_into_segments
from modules.module_cuda import get_available_cuda_devices

# Use tracked subprocess to prevent zombie processes on app exit
try:
    from services.process_manager import tracked_run
except ImportError:
    tracked_run = subprocess.run


DEMUCS_MODEL_STEMS = {
    "htdemucs": ("drums", "bass", "other", "vocals"),
    "htdemucs_ft": ("drums", "bass", "other", "vocals"),
    "htdemucs_6s": ("drums", "bass", "other", "vocals", "guitar", "piano"),
}
VALID_DEMUCS_MODELS = tuple(DEMUCS_MODEL_STEMS.keys())


def _build_demucs_command(model_name, extra_args, target_device, out_dir, input_wav):
    """Build the Demucs CLI subprocess command with Windows shared FFmpeg DLL support."""
    from modules.module_ffmpeg_shared import _find_shared_bin_dir
    shared_bin = _find_shared_bin_dir()
    device_arg = ["-d", target_device]
    if shared_bin and sys.platform == "win32":
        return [
            sys.executable, "-c",
            f"import os; os.add_dll_directory({shared_bin!r}); from demucs.separate import main; main()",
            "-n", model_name, *extra_args, *device_arg, "-o", out_dir, input_wav
        ]
    return [
        sys.executable, "-m", "demucs.separate",
        "-n", model_name, *extra_args, *device_arg, "-o", out_dir, input_wav
    ]


def _resolve_demucs_target_devices(device, max_workers):
    available_devices = get_available_cuda_devices()
    if device:
        target_devices = [device]
    else:
        gpu_devices = [d for d in available_devices if str(d).startswith("cuda")]
        target_devices = gpu_devices if gpu_devices else available_devices
    device_count = max(1, len(target_devices))
    if max_workers is None or max_workers > device_count:
        max_workers = device_count
    return target_devices, max(1, max_workers)


@serialized_gpu_job('Demucs')
def separate_with_demucs(
    temp_audio_wav_path,
    demucs_base_out_path,
    base_audio_name_no_ext,
    max_workers=None,
    pre_split_segments=None,
    want_instrumental=False,
    device=None,
    model_name="htdemucs",
):
    """
    Separates vocals using Demucs (default htdemucs model).
    If multiple target CUDA GPUs are available, it divides the file into duration
    partitions across available GPUs and processes them concurrently.
    Single GPU/CPU processes the whole file.

    Args:
        temp_audio_wav_path: Path to the source WAV file.
        demucs_base_out_path: Directory to store Demucs output.
        base_audio_name_no_ext: Base name for identifying output segments.
        max_workers: Number of parallel segments to process (capped to number of GPUs).
        pre_split_segments: Optional list of pre-split audio segment paths.
        want_instrumental: If True, also produce a "no_vocals" (instrumental) track.
        device: Explicit device override (e.g. 'cuda:0'). If None, dynamically distributes.
        model_name: Demucs model variant (e.g. 'htdemucs', 'htdemucs_ft', 'htdemucs_6s').

    Returns:
        tuple: (path_to_final_vocal_wav, path_to_final_instrumental_wav_or_None, temp_demucs_segments_dir)
    """
    model_name = model_name or "htdemucs"
    if model_name not in DEMUCS_MODEL_STEMS:
        raise ValueError(f"Unsupported Demucs model '{model_name}'. Valid choices: {', '.join(VALID_DEMUCS_MODELS)}")

    target_devices, max_workers = _resolve_demucs_target_devices(device, max_workers)

    print(f"\n{Fore.CYAN}3. Separating with Demucs ({model_name} model) into: {demucs_base_out_path}...{Style.RESET_ALL}")
    print(f"{Fore.CYAN}Target Devices: {', '.join(target_devices)} | Max Parallel Workers: {max_workers}{Style.RESET_ALL}")

    from concurrent.futures import ThreadPoolExecutor, as_completed

    demucs_vocal_wav_path = None
    demucs_instrumental_wav_path = None
    temp_demucs_segments_dir = None
    try:
        os.makedirs(demucs_base_out_path, exist_ok=True)

        audio_duration = get_audio_duration(temp_audio_wav_path)
        if audio_duration is None:
            print(f"{Fore.RED}Failed to get audio duration, cannot proceed with Demucs separation.{Style.RESET_ALL}")
            return None, None, None

        target_cuda_gpus = [d for d in target_devices if str(d).startswith("cuda")]
        split_audio_paths = None

        # Use pre-split segments or the configured GPU workload percentages.
        if pre_split_segments:
            print(f"{Fore.GREEN}Using {len(pre_split_segments)} pre-split segments for Demucs.{Style.RESET_ALL}")
            split_audio_paths = pre_split_segments
            os.makedirs("_temp", exist_ok=True)
            temp_demucs_segments_dir = tempfile.mkdtemp(dir="_temp")
            stats = GpuWorkloadStats("Demucs", temp_audio_wav_path,
                [(target_devices[i % len(target_devices)], get_audio_duration(path) or 0)
                 for i, path in enumerate(split_audio_paths)])
            device_locks = {d: threading.Lock() for d in target_devices}

            def process_segment_legacy(item):
                i, segment_path = item
                seg_device = device if device else target_devices[i % len(target_devices)]
                segment_base_name = os.path.splitext(os.path.basename(segment_path))[0]
                segment_vocal_path = os.path.join(demucs_base_out_path, model_name, segment_base_name, "vocals.wav")
                segment_no_vocals_path = os.path.join(demucs_base_out_path, model_name, segment_base_name, "no_vocals.wav")

                if os.path.exists(segment_vocal_path) and os.path.getsize(segment_vocal_path) > 0:
                    return i, segment_vocal_path, (segment_no_vocals_path if os.path.exists(segment_no_vocals_path) else None)

                demucs_cmd = _build_demucs_command(
                    model_name, ["--two-stems", "vocals"], seg_device, demucs_base_out_path, segment_path
                )

                dev_lock = device_locks.setdefault(seg_device, threading.Lock())
                with dev_lock:
                    print(f"{Fore.CYAN}[Segment {i+1}/{len(split_audio_paths)}] Running on {seg_device}...{Style.RESET_ALL}")
                    try:
                        tracked_run(demucs_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
                    except subprocess.CalledProcessError as e:
                        err_msg = e.stderr or e.stdout or str(e)
                        raise RuntimeError(f"Demucs failed on segment {i+1} on {seg_device}: {err_msg[:300]}")

                if not (os.path.exists(segment_vocal_path) and os.path.getsize(segment_vocal_path) > 0):
                    raise RuntimeError(f"Demucs produced empty vocals on segment {i+1} ({os.path.basename(segment_path)})")
                no_vocals = segment_no_vocals_path if (want_instrumental and os.path.exists(segment_no_vocals_path) and os.path.getsize(segment_no_vocals_path) > 0) else None
                return i, segment_vocal_path, no_vocals

            results = [None] * len(split_audio_paths)
            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                futures = {executor.submit(stats.run, i, retry_part, process_segment_legacy, (i, path)): (i, path) for i, path in enumerate(split_audio_paths)}
                with tqdm(total=len(split_audio_paths), desc="Demucs Multi-GPU", unit="seg") as pbar:
                    for future in as_completed(futures):
                        i, segment_path = futures[future]
                        idx, vocal_path, no_vocals_path = future.result()
                        results[i] = (vocal_path, no_vocals_path)
                        pbar.update(1)

            demucs_segment_vocal_paths = [r[0] for r in results if r and r[0]]
            if len(demucs_segment_vocal_paths) != len(split_audio_paths):
                raise RuntimeError(f"Only {len(demucs_segment_vocal_paths)}/{len(split_audio_paths)} Demucs vocal segments exist.")
            concat_list_path = os.path.join(temp_demucs_segments_dir, "concat_list.txt")
            with open(concat_list_path, "w", encoding="utf-8") as f:
                for p in demucs_segment_vocal_paths:
                    esc = os.path.abspath(p).replace("\\", "/").replace("'", "'\\''")
                    f.write(f"file '{esc}'\n")
            final_demucs_vocals_temp_path = os.path.join(temp_demucs_segments_dir, "concatenated_demucs_vocals.wav")
            tracked_run([FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat_list_path, "-c", "copy", final_demucs_vocals_temp_path], check=True)
            demucs_vocal_wav_path = final_demucs_vocals_temp_path

            if want_instrumental:
                demucs_segment_no_vocals_paths = [r[1] for r in results if r and r[1]]
                if len(demucs_segment_no_vocals_paths) == len(split_audio_paths):
                    no_vocals_concat_list_path = os.path.join(temp_demucs_segments_dir, "concat_list_no_vocals.txt")
                    with open(no_vocals_concat_list_path, "w", encoding="utf-8") as f:
                        for p in demucs_segment_no_vocals_paths:
                            esc = os.path.abspath(p).replace("\\", "/").replace("'", "'\\''")
                            f.write(f"file '{esc}'\n")
                    final_demucs_no_vocals_temp_path = os.path.join(temp_demucs_segments_dir, "concatenated_demucs_no_vocals.wav")
                    tracked_run([FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", no_vocals_concat_list_path, "-c", "copy", final_demucs_no_vocals_temp_path], check=True)
                    demucs_instrumental_wav_path = final_demucs_no_vocals_temp_path

        elif len(target_cuda_gpus) > 1:
            num_gpus = len(target_devices)
            print(f"\n{Fore.CYAN}Dividing audio across {num_gpus} GPUs using the saved workload split...{Style.RESET_ALL}\n")
            plan = plan_gpu_partitions(audio_duration, target_devices)
            temp_demucs_segments_dir, parts = create_gpu_parts(
                temp_audio_wav_path, plan, temp_dir_parent='_temp', context_seconds=2.0
            )
            print(f"\n{Fore.GREEN}[OK] Audio divided into {len(parts)} GPU parts for Demucs.{Style.RESET_ALL}")

            stats = GpuWorkloadStats("Demucs", temp_audio_wav_path,
                [(part['device'], part['duration']) for part in parts])
            device_locks = {d: threading.Lock() for d in target_devices}

            def process_segment(item):
                i, part = item
                seg_device = part['device']
                segment_path = part['path']
                segment_base_name = os.path.splitext(os.path.basename(segment_path))[0]
                segment_vocal_path = os.path.join(demucs_base_out_path, model_name, segment_base_name, "vocals.wav")
                segment_no_vocals_path = os.path.join(demucs_base_out_path, model_name, segment_base_name, "no_vocals.wav")

                demucs_cmd = _build_demucs_command(
                    model_name, ["--two-stems", "vocals"], seg_device, demucs_base_out_path, segment_path
                )

                dev_lock = device_locks.setdefault(seg_device, threading.Lock())
                with dev_lock:
                    print(f"{Fore.CYAN}[Segment {i+1}/{len(parts)}] Running on {seg_device}...{Style.RESET_ALL}")
                    try:
                        tracked_run(demucs_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
                    except subprocess.CalledProcessError as e:
                        err_msg = e.stderr or e.stdout or str(e)
                        raise RuntimeError(f"Demucs failed on segment {i+1} on {seg_device}: {err_msg[:300]}")

                if not (os.path.exists(segment_vocal_path) and os.path.getsize(segment_vocal_path) > 0):
                    raise RuntimeError(f"Demucs produced empty vocals on segment {i+1} ({os.path.basename(segment_path)})")

                no_vocals = segment_no_vocals_path if (want_instrumental and os.path.exists(segment_no_vocals_path) and os.path.getsize(segment_no_vocals_path) > 0) else None
                if want_instrumental and not no_vocals:
                    raise RuntimeError(f"Demucs produced missing or empty instrumental on segment {i+1}")
                return i, segment_vocal_path, no_vocals

            results = [None] * len(parts)
            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                futures = {executor.submit(stats.run, i, retry_part, process_segment, (i, part)): (i, part) for i, part in enumerate(parts)}
                with tqdm(total=len(parts), desc="Demucs Multi-GPU", unit="seg") as pbar:
                    for future in as_completed(futures):
                        i, part = futures[future]
                        idx, vocal_path, no_vocals_path = future.result()
                        results[i] = (vocal_path, no_vocals_path)
                        pbar.update(1)

            demucs_segment_vocal_paths = [r[0] for r in results if r and r[0]]
            if len(demucs_segment_vocal_paths) != len(parts) or any(not p or not os.path.isfile(p) or os.path.getsize(p) == 0 for p in demucs_segment_vocal_paths):
                raise RuntimeError(f"Demucs produced missing or empty vocal segments.")

            final_demucs_vocals_temp_path = os.path.join(temp_demucs_segments_dir, "concatenated_demucs_vocals.wav")
            join_gpu_parts(demucs_segment_vocal_paths, parts, final_demucs_vocals_temp_path)
            demucs_vocal_wav_path = final_demucs_vocals_temp_path

            if want_instrumental:
                demucs_segment_no_vocals_paths = [r[1] for r in results if r and r[1]]
                if len(demucs_segment_no_vocals_paths) != len(parts) or any(not p or not os.path.isfile(p) or os.path.getsize(p) == 0 for p in demucs_segment_no_vocals_paths):
                    raise RuntimeError("Demucs produced missing or empty instrumental segments.")
                final_demucs_no_vocals_temp_path = os.path.join(temp_demucs_segments_dir, "concatenated_demucs_no_vocals.wav")
                join_gpu_parts(demucs_segment_no_vocals_paths, parts, final_demucs_no_vocals_temp_path)
                demucs_instrumental_wav_path = final_demucs_no_vocals_temp_path
        else:
            # Single chunk/short file execution
            target_device = device if device else (target_devices[0] if target_devices else "cuda")
            demucs_cmd = _build_demucs_command(
                model_name, ["--two-stems", "vocals"], target_device, demucs_base_out_path, temp_audio_wav_path
            )
            print(f"{Fore.MAGENTA}Executing Demucs on {target_device}: {' '.join(demucs_cmd)}\n{Style.RESET_ALL}")
            try:
                tracked_run(demucs_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
                actual_name = os.path.splitext(os.path.basename(temp_audio_wav_path))[0]
                
                ht_dir = os.path.join(demucs_base_out_path, model_name)
                candidate_dirs = [
                    os.path.join(ht_dir, actual_name),
                    os.path.join(ht_dir, base_audio_name_no_ext),
                ]
                if os.path.exists(ht_dir):
                    for sub in os.listdir(ht_dir):
                        p = os.path.join(ht_dir, sub)
                        if os.path.isdir(p) and p not in candidate_dirs:
                            candidate_dirs.append(p)

                found_dir = None
                for c_dir in candidate_dirs:
                    if os.path.exists(os.path.join(c_dir, "vocals.wav")):
                        found_dir = c_dir
                        break

                if found_dir:
                    demucs_vocal_wav_path = os.path.join(found_dir, "vocals.wav")
                    candidate_no_vocals = os.path.join(found_dir, "no_vocals.wav")
                    if want_instrumental and os.path.exists(candidate_no_vocals) and os.path.getsize(candidate_no_vocals) > 0:
                        demucs_instrumental_wav_path = candidate_no_vocals
                else:
                    demucs_vocal_wav_path = os.path.join(ht_dir, base_audio_name_no_ext, "vocals.wav")

            except subprocess.CalledProcessError as e:
                print(f"{Fore.RED}Demucs failed!{Style.RESET_ALL}")
                if e.stderr:
                    print(f"{Fore.RED}Demucs Error Output:\n{e.stderr}{Style.RESET_ALL}")
                demucs_vocal_wav_path = None
                raise

            print(f"\n{Fore.GREEN}[OK] Demucs separation complete on {target_device}.\n{Style.RESET_ALL}")

        if not demucs_vocal_wav_path or not os.path.exists(demucs_vocal_wav_path) or os.path.getsize(demucs_vocal_wav_path) == 0:
            raise RuntimeError(f"Demucs vocals not found or empty at {demucs_vocal_wav_path}")
        if want_instrumental and (not demucs_instrumental_wav_path or not os.path.exists(demucs_instrumental_wav_path) or os.path.getsize(demucs_instrumental_wav_path) == 0):
            raise RuntimeError(f"Demucs instrumental not found or empty at {demucs_instrumental_wav_path}")

    except subprocess.CalledProcessError as e:
        print(f"{Fore.RED}Error with demucs separation: {e}{Style.RESET_ALL}")
        return None, None, temp_demucs_segments_dir
    except Exception as e:
        print(f"{Fore.RED}Unexpected error with demucs separation: {e}{Style.RESET_ALL}")
        return None, None, temp_demucs_segments_dir

    return demucs_vocal_wav_path, demucs_instrumental_wav_path, temp_demucs_segments_dir


def _locate_demucs_stem_dir(demucs_base_out_path, model_name, input_wav_path, base_audio_name_no_ext, expected_stems):
    actual_name = os.path.splitext(os.path.basename(input_wav_path))[0]
    model_dir = os.path.join(demucs_base_out_path, model_name)
    candidate_dirs = [
        os.path.join(model_dir, actual_name),
        os.path.join(model_dir, base_audio_name_no_ext),
    ]
    if os.path.exists(model_dir):
        for sub in os.listdir(model_dir):
            p = os.path.join(model_dir, sub)
            if os.path.isdir(p) and p not in candidate_dirs:
                candidate_dirs.append(p)
    for c_dir in candidate_dirs:
        if all(os.path.isfile(os.path.join(c_dir, f"{stem}.wav")) and os.path.getsize(os.path.join(c_dir, f"{stem}.wav")) > 0 for stem in expected_stems):
            return c_dir
    return None


@serialized_gpu_job('Demucs')
def separate_demucs_stems(
    temp_audio_wav_path,
    demucs_base_out_path,
    base_audio_name_no_ext,
    model_name="htdemucs",
    max_workers=None,
    pre_split_segments=None,
    device=None,
):
    """
    Separates all individual stems for Demucs (4 stems for htdemucs/htdemucs_ft, 6 stems for htdemucs_6s).

    Returns:
        tuple: (dict[stem_name, wav_path] | None, temp_demucs_segments_dir)
    """
    model_name = model_name or "htdemucs"
    if model_name not in DEMUCS_MODEL_STEMS:
        raise ValueError(f"Unsupported Demucs model '{model_name}'. Valid choices: {', '.join(VALID_DEMUCS_MODELS)}")

    expected_stems = DEMUCS_MODEL_STEMS[model_name]
    target_devices, max_workers = _resolve_demucs_target_devices(device, max_workers)

    print(f"\n{Fore.CYAN}Separating all {len(expected_stems)} stems with Demucs ({model_name}) into: {demucs_base_out_path}...{Style.RESET_ALL}")
    print(f"{Fore.CYAN}Target Devices: {', '.join(target_devices)} | Max Parallel Workers: {max_workers}{Style.RESET_ALL}")

    from concurrent.futures import ThreadPoolExecutor, as_completed

    temp_demucs_segments_dir = None
    stem_outputs = {}
    try:
        os.makedirs(demucs_base_out_path, exist_ok=True)
        audio_duration = get_audio_duration(temp_audio_wav_path)
        if audio_duration is None:
            print(f"{Fore.RED}Failed to get audio duration, cannot proceed with Demucs stem separation.{Style.RESET_ALL}")
            return None, None

        target_cuda_gpus = [d for d in target_devices if str(d).startswith("cuda")]

        if pre_split_segments:
            split_audio_paths = pre_split_segments
            os.makedirs("_temp", exist_ok=True)
            temp_demucs_segments_dir = tempfile.mkdtemp(dir="_temp")
            stats = GpuWorkloadStats(f"Demucs ({model_name})", temp_audio_wav_path,
                [(target_devices[i % len(target_devices)], get_audio_duration(path) or 0)
                 for i, path in enumerate(split_audio_paths)])
            device_locks = {d: threading.Lock() for d in target_devices}

            def run_legacy_part(item):
                i, segment_path = item
                seg_device = device if device else target_devices[i % len(target_devices)]
                seg_base = os.path.splitext(os.path.basename(segment_path))[0]
                seg_dir = os.path.join(demucs_base_out_path, model_name, seg_base)
                if not all(os.path.isfile(os.path.join(seg_dir, f"{s}.wav")) and os.path.getsize(os.path.join(seg_dir, f"{s}.wav")) > 0 for s in expected_stems):
                    cmd = _build_demucs_command(model_name, [], seg_device, demucs_base_out_path, segment_path)
                    with device_locks.setdefault(seg_device, threading.Lock()):
                        try:
                            tracked_run(cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
                        except subprocess.CalledProcessError as e:
                            err_msg = e.stderr or e.stdout or str(e)
                            raise RuntimeError(f"Demucs failed on segment {i+1} on {seg_device}: {err_msg[:300]}")
                return {s: os.path.join(seg_dir, f"{s}.wav") for s in expected_stems}

            results = [None] * len(split_audio_paths)
            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                futures = {executor.submit(stats.run, i, retry_part, run_legacy_part, (i, path)): i for i, path in enumerate(split_audio_paths)}
                for future in as_completed(futures):
                    results[futures[future]] = future.result()

            for stem in expected_stems:
                seg_paths = [r[stem] for r in results if r and r.get(stem)]
                if len(seg_paths) != len(split_audio_paths):
                    raise RuntimeError(f"Demucs stem '{stem}' missing segments")
                concat_list = os.path.join(temp_demucs_segments_dir, f"concat_{stem}.txt")
                with open(concat_list, "w", encoding="utf-8") as f:
                    for p in seg_paths:
                        f.write(f"file '{os.path.abspath(p)}'\n")
                out_wav = os.path.join(temp_demucs_segments_dir, f"{base_audio_name_no_ext}_{stem}.wav")
                tracked_run([FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat_list, "-c", "copy", out_wav], check=True)
                stem_outputs[stem] = out_wav

        elif len(target_cuda_gpus) > 1:
            plan = plan_gpu_partitions(audio_duration, target_devices)
            temp_demucs_segments_dir, parts = create_gpu_parts(
                temp_audio_wav_path, plan, temp_dir_parent='_temp', context_seconds=2.0
            )
            stats = GpuWorkloadStats(f"Demucs ({model_name})", temp_audio_wav_path,
                [(part['device'], part['duration']) for part in parts])
            device_locks = {d: threading.Lock() for d in target_devices}

            def run_gpu_part(item):
                i, part = item
                seg_device = part['device']
                segment_path = part['path']
                seg_base = os.path.splitext(os.path.basename(segment_path))[0]
                cmd = _build_demucs_command(model_name, [], seg_device, demucs_base_out_path, segment_path)
                with device_locks.setdefault(seg_device, threading.Lock()):
                    print(f"{Fore.CYAN}[Demucs {model_name} Segment {i+1}/{len(parts)}] Running on {seg_device}...{Style.RESET_ALL}")
                    try:
                        tracked_run(cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
                    except subprocess.CalledProcessError as e:
                        err_msg = e.stderr or e.stdout or str(e)
                        raise RuntimeError(f"Demucs failed on segment {i+1} on {seg_device}: {err_msg[:300]}")
                seg_dir = os.path.join(demucs_base_out_path, model_name, seg_base)
                out_map = {}
                for stem in expected_stems:
                    stem_p = os.path.join(seg_dir, f"{stem}.wav")
                    if not os.path.isfile(stem_p) or os.path.getsize(stem_p) == 0:
                        raise RuntimeError(f"Demucs produced missing/empty stem '{stem}' on segment {i+1}")
                    out_map[stem] = stem_p
                return out_map

            results = [None] * len(parts)
            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                futures = {executor.submit(stats.run, i, retry_part, run_gpu_part, (i, part)): i for i, part in enumerate(parts)}
                with tqdm(total=len(parts), desc=f"Demucs {model_name} Multi-GPU", unit="seg") as pbar:
                    for future in as_completed(futures):
                        results[futures[future]] = future.result()
                        pbar.update(1)

            for stem in expected_stems:
                seg_paths = [r[stem] for r in results if r and r.get(stem)]
                if len(seg_paths) != len(parts):
                    raise RuntimeError(f"Demucs produced missing/empty segments for stem '{stem}'")
                final_stem_path = os.path.join(temp_demucs_segments_dir, f"{base_audio_name_no_ext}_{stem}.wav")
                join_gpu_parts(seg_paths, parts, final_stem_path)
                stem_outputs[stem] = final_stem_path
        else:
            target_device = device if device else (target_devices[0] if target_devices else "cuda")
            cmd = _build_demucs_command(model_name, [], target_device, demucs_base_out_path, temp_audio_wav_path)
            print(f"{Fore.MAGENTA}Executing Demucs stems on {target_device}: {' '.join(cmd)}\n{Style.RESET_ALL}")
            tracked_run(cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
            found_dir = _locate_demucs_stem_dir(demucs_base_out_path, model_name, temp_audio_wav_path, base_audio_name_no_ext, expected_stems)
            if not found_dir:
                raise RuntimeError(f"Demucs did not produce expected stems {expected_stems} in {demucs_base_out_path}/{model_name}")
            for stem in expected_stems:
                stem_outputs[stem] = os.path.join(found_dir, f"{stem}.wav")

        for stem in expected_stems:
            p = stem_outputs.get(stem)
            if not p or not os.path.isfile(p) or os.path.getsize(p) == 0:
                raise RuntimeError(f"Demucs stem '{stem}' missing or empty at {p}")

        return stem_outputs, temp_demucs_segments_dir
    except subprocess.CalledProcessError as e:
        print(f"{Fore.RED}Error with Demucs stem separation: {e}{Style.RESET_ALL}")
        if e.stderr:
            print(f"{Fore.RED}Demucs Error Output:\n{e.stderr}{Style.RESET_ALL}")
        return None, temp_demucs_segments_dir
    except Exception as e:
        print(f"{Fore.RED}Unexpected error with Demucs stem separation: {e}{Style.RESET_ALL}")
        return None, temp_demucs_segments_dir
