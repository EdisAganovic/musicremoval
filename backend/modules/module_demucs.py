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


@serialized_gpu_job('Demucs')
def separate_with_demucs(
    temp_audio_wav_path,
    demucs_base_out_path,
    base_audio_name_no_ext,
    max_workers=None,
    pre_split_segments=None,
    want_instrumental=False,
    device=None
):
    """
    Separates vocals using Demucs (htdemucs model).
    If multiple target CUDA GPUs are available, it divides the file into equal duration
    partitions across available GPUs (one partition per GPU) and processes them concurrently.
    Single GPU/CPU processes the whole file.

    Args:
        temp_audio_wav_path: Path to the source WAV file.
        demucs_base_out_path: Directory to store Demucs output.
        base_audio_name_no_ext: Base name for identifying output segments.
        max_workers: Number of parallel segments to process (capped to number of GPUs).
        pre_split_segments: Optional list of pre-split audio segment paths.
        want_instrumental: If True, also produce a "no_vocals" (instrumental) track.
        device: Explicit device override (e.g. 'cuda:0'). If None, dynamically distributes.

    Returns:
        tuple: (path_to_final_vocal_wav, path_to_final_instrumental_wav_or_None, temp_demucs_segments_dir)
    """
    available_devices = get_available_cuda_devices()
    if device:
        gpu_devices = [device] if str(device).startswith("cuda") else []
        target_devices = [device]
    else:
        gpu_devices = [d for d in available_devices if str(d).startswith("cuda")]
        target_devices = gpu_devices if gpu_devices else available_devices

    device_count = max(1, len(target_devices))
    if max_workers is None or max_workers > device_count:
        max_workers = device_count
    max_workers = max(1, max_workers)

    print(f"\n{Fore.CYAN}3. Separating with Demucs (htdemucs model) into: {demucs_base_out_path}...{Style.RESET_ALL}")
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
            temp_demucs_segments_dir = tempfile.mkdtemp(dir="_temp")
            stats = GpuWorkloadStats("Demucs", temp_audio_wav_path,
                [(target_devices[i % len(target_devices)], get_audio_duration(path) or 0)
                 for i, path in enumerate(split_audio_paths)])
            device_locks = {d: threading.Lock() for d in target_devices}

            def process_segment_legacy(item):
                i, segment_path = item
                seg_device = device if device else target_devices[i % len(target_devices)]
                segment_base_name = os.path.splitext(os.path.basename(segment_path))[0]
                segment_vocal_path = os.path.join(demucs_base_out_path, "htdemucs", segment_base_name, "vocals.wav")
                segment_no_vocals_path = os.path.join(demucs_base_out_path, "htdemucs", segment_base_name, "no_vocals.wav")

                if os.path.exists(segment_vocal_path) and os.path.getsize(segment_vocal_path) > 0:
                    return i, segment_vocal_path, (segment_no_vocals_path if os.path.exists(segment_no_vocals_path) else None)

                from modules.module_ffmpeg_shared import _find_shared_bin_dir
                shared_bin = _find_shared_bin_dir()
                two_stems_args = ["--two-stems", "vocals"]
                device_arg = ["-d", seg_device]

                if shared_bin and sys.platform == "win32":
                    demucs_cmd = [
                        sys.executable, "-c",
                        f"import os; os.add_dll_directory(r'{shared_bin}'); from demucs.separate import main; main()",
                        "-n", "htdemucs", *two_stems_args, *device_arg, "-o", demucs_base_out_path, segment_path
                    ]
                else:
                    demucs_cmd = [sys.executable, "-m", "demucs.separate", "-n", "htdemucs", *two_stems_args, *device_arg, "-o", demucs_base_out_path, segment_path]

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
            with open(concat_list_path, "w") as f:
                for p in demucs_segment_vocal_paths:
                    f.write(f"file '{os.path.abspath(p)}'\n")
            final_demucs_vocals_temp_path = os.path.join(temp_demucs_segments_dir, "concatenated_demucs_vocals.wav")
            tracked_run([FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat_list_path, "-c", "copy", final_demucs_vocals_temp_path], check=True)
            demucs_vocal_wav_path = final_demucs_vocals_temp_path

            if want_instrumental:
                demucs_segment_no_vocals_paths = [r[1] for r in results if r and r[1]]
                if len(demucs_segment_no_vocals_paths) == len(split_audio_paths):
                    no_vocals_concat_list_path = os.path.join(temp_demucs_segments_dir, "concat_list_no_vocals.txt")
                    with open(no_vocals_concat_list_path, "w") as f:
                        for p in demucs_segment_no_vocals_paths:
                            f.write(f"file '{os.path.abspath(p)}'\n")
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
                segment_vocal_path = os.path.join(demucs_base_out_path, "htdemucs", segment_base_name, "vocals.wav")
                segment_no_vocals_path = os.path.join(demucs_base_out_path, "htdemucs", segment_base_name, "no_vocals.wav")

                from modules.module_ffmpeg_shared import _find_shared_bin_dir
                shared_bin = _find_shared_bin_dir()
                two_stems_args = ["--two-stems", "vocals"]
                device_arg = ["-d", seg_device]

                if shared_bin and sys.platform == "win32":
                    demucs_cmd = [
                        sys.executable, "-c",
                        f"import os; os.add_dll_directory(r'{shared_bin}'); from demucs.separate import main; main()",
                        "-n", "htdemucs", *two_stems_args, *device_arg, "-o", demucs_base_out_path, segment_path
                    ]
                else:
                    demucs_cmd = [sys.executable, "-m", "demucs.separate", "-n", "htdemucs", *two_stems_args, *device_arg, "-o", demucs_base_out_path, segment_path]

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
            from modules.module_ffmpeg_shared import _find_shared_bin_dir
            shared_bin = _find_shared_bin_dir()
            two_stems_args = ["--two-stems", "vocals"]
            device_arg = ["-d", target_device]

            if shared_bin and sys.platform == "win32":
                demucs_cmd = [
                    sys.executable, "-c",
                    f"import os; os.add_dll_directory(r'{shared_bin}'); from demucs.separate import main; main()",
                    "-n", "htdemucs", *two_stems_args, *device_arg, "-o", demucs_base_out_path, temp_audio_wav_path
                ]
            else:
                demucs_cmd = [
                    sys.executable, "-m", "demucs.separate",
                    "-n", "htdemucs", *two_stems_args, *device_arg,
                    "-o", demucs_base_out_path,
                    temp_audio_wav_path
                ]
            print(f"{Fore.MAGENTA}Executing Demucs on {target_device}: {' '.join(demucs_cmd)}\n{Style.RESET_ALL}")
            try:
                tracked_run(demucs_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
                actual_name = os.path.splitext(os.path.basename(temp_audio_wav_path))[0]
                
                ht_dir = os.path.join(demucs_base_out_path, "htdemucs")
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
