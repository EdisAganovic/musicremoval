"""
MODULE: module_spleeter.py - Spleeter AI MODEL WRAPPER

ROLE: Separates vocals using Deezer's Spleeter (2stems model)

RESPONSIBILITIES:
  - Runs Spleeter source separation on audio files
  - Divides audio into one configured workload per selected GPU
  - Handles long audio files that would cause memory issues

KEY FUNCTIONS:
  separate_with_spleeter(temp_audio_wav_path, spleeter_out_path, 
                         base_audio_name_no_ext) -> tuple
    - Returns: (path_to_vocal_wav, path_to_final_instrumental_wav_or_None, temp_segments_dir)
    - Returns (None, None, None) on failure

SEGMENTATION STRATEGY:
  - One GPU or CPU: Process the whole file
  - Multiple GPUs: Split into equal parts, process concurrently, concatenate

OUTPUT:
  - Saves to spleeter_out/<basename>/vocals.wav
  - Temp segments stored in _temp/ (caller responsible for cleanup)

DEPENDENCIES:
  - module_ffmpeg: get_audio_duration(), FFMPEG_EXE for splitting/concatenation

MODEL:
  - Uses spleeter:2stems (vocals + accompaniment)
  - Command: python -m spleeter separate -p spleeter:2stems -o <output> <input>
"""
import os
import subprocess
import sys
import tempfile
import threading
import concurrent.futures
from colorama import Fore, Style
from tqdm import tqdm
from module_ffmpeg import get_audio_duration, FFMPEG_EXE, split_audio_into_segments
from modules.gpu_partitioning import plan_gpu_partitions
try:
    from modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts
except ImportError:
    from backend.modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts

from services.gpu_execution import serialized_gpu_job, retry_part
from services.gpu_workload_stats import GpuWorkloadStats
from modules.module_cuda import get_available_cuda_devices

# Use tracked subprocess to prevent zombie processes on app exit
try:
    from services.process_manager import tracked_run
except ImportError:
    tracked_run = subprocess.run

def get_spleeter_workers():
    """Reads the number of Spleeter workers from data/video.json."""
    config_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "data", "video.json"))
    default_workers = 4
    if os.path.exists(config_path):
        try:
            import json
            with open(config_path, "r") as f:
                data = json.load(f)
                return data.get("processing", {}).get("spleeter_workers", default_workers)
        except Exception as e:
            print(f"{Fore.YELLOW}Warning: Could not read Spleeter workers from video.json ({e}). Using default: {default_workers}{Style.RESET_ALL}")
    return default_workers

SPLEETER_IMAGE = "deezer/spleeter:3.6-2stems"
SPLEETER_STEM_MAP = {
    2: ("vocals", "accompaniment"),
    4: ("vocals", "drums", "bass", "other"),
    5: ("vocals", "drums", "bass", "piano", "other"),
}
MAX_WORKERS = get_spleeter_workers()
# Path on host for pretrained models
MODEL_DIRECTORY_HOST = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "pretrained_models"))


def _validate_spleeter_stems(stems: int) -> int:
    try:
        stems_int = int(stems)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid Spleeter stems count '{stems}'. Must be 2, 4, or 5.") from exc
    if stems_int not in SPLEETER_STEM_MAP:
        raise ValueError(f"Unsupported Spleeter stems count '{stems_int}'. Must be 2, 4, or 5.")
    return stems_int


def _build_spleeter_command(stems, out_path, input_wav, duration_val, use_docker):
    preset = f"spleeter:{stems}stems"
    if use_docker:
        input_dir = os.path.dirname(os.path.abspath(input_wav))
        input_file = os.path.basename(input_wav)
        output_dir_abs = os.path.abspath(out_path)
        image = spleeter_image_for_stems(stems)
        cmd = [
            "docker", "run", "--rm",
            "-v", f"{input_dir}:/input",
            "-v", f"{output_dir_abs}:/output",
            "-v", f"{MODEL_DIRECTORY_HOST}:/model",
            "-e", "MODEL_PATH=/model",
            image,
            "separate", "-p", preset, "-o", "/output", f"/input/{input_file}"
        ]
    else:
        cmd = [sys.executable, "-m", "spleeter", "separate", "-p", preset, "-o", out_path, input_wav]
    cmd.extend(["--duration", str(duration_val)])
    # Python 3.11 formats Codec.WAV as 'Codec.WAV'; keep filenames predictable.
    cmd.extend(["--filename_format", "{filename}/{instrument}.wav"])
    return cmd


def _mix_wav_files(stem_paths, output_wav):
    """Mix non-vocal Spleeter stems into a single accompaniment WAV."""
    import numpy as np
    import soundfile as sf

    mixed = None
    sample_rate = None
    for path in stem_paths:
        data, sr = sf.read(path, dtype="float32")
        if sample_rate is None:
            sample_rate = sr
            mixed = data.copy()
        else:
            min_len = min(len(mixed), len(data))
            if len(data) > len(mixed):
                pad_shape = ((0, len(data) - len(mixed)),) + (() if mixed.ndim == 1 else ((0, 0),))
                mixed = np.pad(mixed, pad_shape)
            elif len(data) < len(mixed):
                pad_shape = ((0, len(mixed) - len(data)),) + (() if data.ndim == 1 else ((0, 0),))
                data = np.pad(data, pad_shape)
            mixed = mixed + data
    if mixed is None or sample_rate is None:
        return None
    peak = float(np.max(np.abs(mixed))) if mixed.size else 0.0
    if peak > 1.0:
        mixed = mixed / peak
    sf.write(output_wav, mixed, sample_rate)
    return output_wav

def spleeter_image_for_stems(stems: int = 2) -> str:
    """Docker image tag used for a given Spleeter stem count."""
    return f"deezer/spleeter:3.6-{int(stems)}stems"


def is_docker_available(stems: int = 2):
    """Checks if Docker is running and the Spleeter image for `stems` is present locally."""
    try:
        # Check if docker is running
        subprocess.run(["docker", "info"], check=True, capture_output=True)
        # Check if the image for the requested stem count exists (never trigger a pull)
        result = subprocess.run(["docker", "images", "-q", spleeter_image_for_stems(stems)], check=True, capture_output=True, text=True)
        if result.stdout.strip():
            return True
        return False
    except (subprocess.CalledProcessError, FileNotFoundError):
        return False


def _locate_spleeter_stem_dir(spleeter_out_path, input_wav_path, base_audio_name_no_ext):
    actual_name = os.path.splitext(os.path.basename(input_wav_path))[0]
    candidate_dirs = [
        os.path.join(spleeter_out_path, actual_name),
        os.path.join(spleeter_out_path, base_audio_name_no_ext),
    ]
    if os.path.exists(spleeter_out_path):
        for sub in os.listdir(spleeter_out_path):
            p = os.path.join(spleeter_out_path, sub)
            if os.path.isdir(p) and p not in candidate_dirs:
                candidate_dirs.append(p)
    for c_dir in candidate_dirs:
        if os.path.exists(os.path.join(c_dir, "vocals.wav")):
            return c_dir
    return None


def _run_spleeter_core(temp_audio_wav_path, spleeter_out_path, base_audio_name_no_ext, stems=2, pre_split_segments=None, skip_docker_image=True):
    """
    Execute Spleeter (2/4/5 stems) strictly on CPU and return (stem_paths_dict, temp_spleeter_segments_dir).
    """
    stems = _validate_spleeter_stems(stems)
    expected_stems = SPLEETER_STEM_MAP[stems]
    os.makedirs(spleeter_out_path, exist_ok=True)

    audio_duration = get_audio_duration(temp_audio_wav_path)
    if audio_duration is None:
        print(f"{Fore.RED}Failed to get audio duration, cannot proceed with Spleeter separation.{Style.RESET_ALL}")
        return None, None

    workers = get_spleeter_workers()
    use_docker = False if skip_docker_image else is_docker_available(stems)
    temp_spleeter_segments_dir = None
    stem_paths = {}

    if pre_split_segments:
        print(f"{Fore.GREEN}Using {len(pre_split_segments)} pre-split segments for Spleeter ({stems}stems) on CPU.{Style.RESET_ALL}")
        split_audio_paths = pre_split_segments
        os.makedirs("_temp", exist_ok=True)
        temp_spleeter_segments_dir = tempfile.mkdtemp(dir="_temp")
        stats = GpuWorkloadStats(f"Spleeter ({stems}stems)", temp_audio_wav_path,
            [("cpu", get_audio_duration(path) or 0) for path in split_audio_paths])

        def process_segment_legacy(i, segment_path):
            segment_base_name = os.path.splitext(os.path.basename(segment_path))[0]
            seg_dur = get_audio_duration(segment_path) or audio_duration
            spleeter_cmd = _build_spleeter_command(stems, spleeter_out_path, segment_path, seg_dur, use_docker)
            env = os.environ.copy()
            env["MODEL_PATH"] = MODEL_DIRECTORY_HOST
            env["CUDA_VISIBLE_DEVICES"] = ""
            env["TF_USE_LEGACY_KERAS"] = "1"

            try:
                tracked_run(spleeter_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)
            except subprocess.CalledProcessError as e:
                err_msg = e.stderr or e.stdout or str(e)
                raise RuntimeError(f"Spleeter failed on segment {i+1}: {err_msg[:300]}")

            seg_dir = os.path.join(spleeter_out_path, segment_base_name)
            seg_map = {}
            for stem in expected_stems:
                p = os.path.join(seg_dir, f"{stem}.wav")
                if not (os.path.exists(p) and os.path.getsize(p) > 0):
                    raise RuntimeError(f"Spleeter produced missing or empty {stem}.wav on segment {i+1} ({os.path.basename(segment_path)})")
                seg_map[stem] = p
            return seg_map

        results = [None] * len(split_audio_paths)
        pool_workers = min(workers, len(split_audio_paths))
        with concurrent.futures.ThreadPoolExecutor(max_workers=pool_workers) as executor:
            futures = {executor.submit(stats.run, i, retry_part, process_segment_legacy, i, path): i for i, path in enumerate(split_audio_paths)}
            for future in tqdm(concurrent.futures.as_completed(futures), total=len(split_audio_paths), desc="Spleeter segments", unit="seg"):
                results[futures[future]] = future.result()

        for stem in expected_stems:
            seg_stem_paths = [r[stem] for r in results if r and r.get(stem)]
            if len(seg_stem_paths) != len(split_audio_paths):
                raise RuntimeError(f"Only {len(seg_stem_paths)}/{len(split_audio_paths)} Spleeter {stem} segments exist.")
            concat_list_path = os.path.join(temp_spleeter_segments_dir, f"concat_list_{stem}.txt")
            with open(concat_list_path, "w", encoding="utf-8") as f:
                for p in seg_stem_paths:
                    f.write(f"file '{os.path.abspath(p)}'\n")
            out_wav = os.path.join(temp_spleeter_segments_dir, f"concatenated_spleeter_{stem}.wav")
            tracked_run([FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat_list_path, "-c", "copy", out_wav], check=True)
            stem_paths[stem] = out_wav
    else:
        if use_docker:
            print(f"{Fore.GREEN}Docker detected. Using deezer/spleeter:3.6-{stems}stems on CPU for single file.{Style.RESET_ALL}")
        spleeter_cmd = _build_spleeter_command(stems, spleeter_out_path, temp_audio_wav_path, audio_duration, use_docker)
        print(f"{Fore.MAGENTA}Executing: {' '.join(spleeter_cmd)}{Style.RESET_ALL}\n")

        env = os.environ.copy()
        env["MODEL_PATH"] = MODEL_DIRECTORY_HOST
        env["CUDA_VISIBLE_DEVICES"] = ""
        env["TF_USE_LEGACY_KERAS"] = "1"

        tracked_run(spleeter_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)
        found_dir = _locate_spleeter_stem_dir(spleeter_out_path, temp_audio_wav_path, base_audio_name_no_ext)
        base_dir = found_dir or os.path.join(spleeter_out_path, base_audio_name_no_ext)
        for stem in expected_stems:
            candidate = os.path.join(base_dir, f"{stem}.wav")
            if os.path.exists(candidate) and os.path.getsize(candidate) > 0:
                stem_paths[stem] = candidate
        print(f"{Fore.GREEN}Spleeter separation complete.{Style.RESET_ALL}")

    return stem_paths, temp_spleeter_segments_dir


def separate_with_spleeter(temp_audio_wav_path, spleeter_out_path, base_audio_name_no_ext, pre_split_segments=None, want_instrumental=False, skip_docker_image=True, stems=2):
    """
    Separates vocals using Spleeter (2/4/5 stems) via subprocess on CPU.

    Returns:
        tuple: (path_to_final_vocal_wav, path_to_final_instrumental_wav_or_None, temp_segments_dir)
    """
    stems = _validate_spleeter_stems(stems)
    print(f"{Fore.CYAN}2. Separating with Spleeter (spleeter:{stems}stems, CPU Only)...{Style.RESET_ALL}")
    spleeter_vocal_wav_path = None
    spleeter_instrumental_wav_path = None
    temp_spleeter_segments_dir = None
    try:
        stem_paths, temp_spleeter_segments_dir = _run_spleeter_core(
            temp_audio_wav_path,
            spleeter_out_path,
            base_audio_name_no_ext,
            stems=stems,
            pre_split_segments=pre_split_segments,
            skip_docker_image=skip_docker_image,
        )
        if not stem_paths:
            return None, None, temp_spleeter_segments_dir

        spleeter_vocal_wav_path = stem_paths.get("vocals")
        if want_instrumental:
            if "accompaniment" in stem_paths:
                spleeter_instrumental_wav_path = stem_paths["accompaniment"]
            else:
                non_vocal = [stem_paths[s] for s in SPLEETER_STEM_MAP[stems] if s != "vocals" and s in stem_paths]
                if non_vocal:
                    acc_dest = os.path.join(temp_spleeter_segments_dir or spleeter_out_path, f"{base_audio_name_no_ext}_accompaniment.wav")
                    spleeter_instrumental_wav_path = _mix_wav_files(non_vocal, acc_dest)

        if spleeter_vocal_wav_path and not (os.path.exists(spleeter_vocal_wav_path) and os.path.getsize(spleeter_vocal_wav_path) > 0):
            print(f"{Fore.YELLOW}Warning: Final Spleeter vocals not found or empty at {spleeter_vocal_wav_path}. This might be expected if Spleeter failed.{Style.RESET_ALL}")
            spleeter_vocal_wav_path = None

    except subprocess.CalledProcessError as e:
        print(f"{Fore.RED}Error with spleeter separation: {e}{Style.RESET_ALL}")
        if e.stderr:
            print(f"{Fore.RED}Spleeter Error Output: {e.stderr}{Style.RESET_ALL}")
        spleeter_vocal_wav_path = None
        spleeter_instrumental_wav_path = None
    except Exception as e:
        print(f"{Fore.RED}An unexpected error occurred during Spleeter processing: {e}{Style.RESET_ALL}")
        spleeter_vocal_wav_path = None
        spleeter_instrumental_wav_path = None

    return spleeter_vocal_wav_path, spleeter_instrumental_wav_path, temp_spleeter_segments_dir


def separate_spleeter_stems(temp_audio_wav_path, spleeter_out_path, base_audio_name_no_ext, stems=2, pre_split_segments=None, skip_docker_image=True):
    """
    Separates all individual stems using Spleeter (2, 4, or 5 stems) strictly on CPU.

    Returns:
        tuple: (dict[stem_name, wav_path] | None, temp_segments_dir)
    """
    stems = _validate_spleeter_stems(stems)
    expected_stems = SPLEETER_STEM_MAP[stems]
    print(f"{Fore.CYAN}Separating all {stems} stems with Spleeter (CPU Only)...{Style.RESET_ALL}")
    temp_spleeter_segments_dir = None
    try:
        stem_paths, temp_spleeter_segments_dir = _run_spleeter_core(
            temp_audio_wav_path,
            spleeter_out_path,
            base_audio_name_no_ext,
            stems=stems,
            pre_split_segments=pre_split_segments,
            skip_docker_image=skip_docker_image,
        )
        if not stem_paths or any(s not in stem_paths or not os.path.isfile(stem_paths[s]) or os.path.getsize(stem_paths[s]) == 0 for s in expected_stems):
            raise RuntimeError(f"Spleeter did not produce all expected stems {expected_stems}")
        return stem_paths, temp_spleeter_segments_dir
    except subprocess.CalledProcessError as e:
        print(f"{Fore.RED}Error with spleeter stem separation: {e}{Style.RESET_ALL}")
        if e.stderr:
            print(f"{Fore.RED}Spleeter Error Output: {e.stderr}{Style.RESET_ALL}")
        return None, temp_spleeter_segments_dir
    except Exception as e:
        print(f"{Fore.RED}An unexpected error occurred during Spleeter stem processing: {e}{Style.RESET_ALL}")
        return None, temp_spleeter_segments_dir
