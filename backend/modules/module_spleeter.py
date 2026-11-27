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
MAX_WORKERS = get_spleeter_workers()
# Path on host for pretrained models
MODEL_DIRECTORY_HOST = os.path.abspath("pretrained_models")

def is_docker_available():
    """Checks if Docker is running and the required Spleeter image is present."""
    try:
        # Check if docker is running
        subprocess.run(["docker", "info"], check=True, capture_output=True)
        # Check if the image exists
        result = subprocess.run(["docker", "images", "-q", SPLEETER_IMAGE], check=True, capture_output=True, text=True)
        if result.stdout.strip():
            return True
        return False
    except (subprocess.CalledProcessError, FileNotFoundError):
        return False


def separate_with_spleeter(temp_audio_wav_path, spleeter_out_path, base_audio_name_no_ext, pre_split_segments=None, want_instrumental=False, skip_docker_image=True):
    """
    Separates vocals using Spleeter (2stems model) via subprocess.
    If multiple CUDA GPUs are available, divides the audio into equal duration
    partitions across available GPUs (one partition per GPU) and processes concurrently.
    Single GPU or CPU processes the whole file directly.

    Spleeter's 2stems mode always produces an accompaniment.wav alongside
    vocals.wav (no extra flag/compute needed) - want_instrumental just controls
    whether we bother tracking/concatenating it into a usable instrumental track.

    Returns:
        tuple: (path_to_final_vocal_wav, path_to_final_instrumental_wav_or_None, temp_segments_dir)
    """
    print(f"{Fore.CYAN}2. Separating with Spleeter (CPU Only)...{Style.RESET_ALL}")
    spleeter_vocal_wav_path = None
    spleeter_instrumental_wav_path = None
    temp_spleeter_segments_dir = None
    try:
        os.makedirs(spleeter_out_path, exist_ok=True)

        audio_duration = get_audio_duration(temp_audio_wav_path)
        if audio_duration is None:
            print(f"{Fore.RED}Failed to get audio duration, cannot proceed with Spleeter separation.{Style.RESET_ALL}")
            return None, None, None

        workers = get_spleeter_workers()
        split_audio_paths = None

        # Spleeter strictly runs on CPU as per system rules.
        if pre_split_segments:
            print(f"{Fore.GREEN}Using {len(pre_split_segments)} pre-split segments for Spleeter on CPU.{Style.RESET_ALL}")
            split_audio_paths = pre_split_segments
            temp_spleeter_segments_dir = tempfile.mkdtemp(dir="_temp")
            stats = GpuWorkloadStats("Spleeter", temp_audio_wav_path,
                [("cpu", get_audio_duration(path) or 0) for path in split_audio_paths])
            use_docker = False if skip_docker_image else is_docker_available()

            def process_segment_legacy(i, segment_path):
                segment_base_name = os.path.splitext(os.path.basename(segment_path))[0]
                if use_docker:
                    input_dir = os.path.dirname(os.path.abspath(segment_path))
                    input_file = os.path.basename(segment_path)
                    output_dir_abs = os.path.abspath(spleeter_out_path)
                    spleeter_cmd = [
                        "docker", "run", "--rm",
                        "-v", f"{input_dir}:/input",
                        "-v", f"{output_dir_abs}:/output",
                        "-v", f"{MODEL_DIRECTORY_HOST}:/model",
                        "-e", "MODEL_PATH=/model",
                        SPLEETER_IMAGE,
                        "separate", "-p", "spleeter:2stems", "-o", "/output", f"/input/{input_file}"
                    ]
                else:
                    spleeter_cmd = [sys.executable, "-m", "spleeter", "separate", "-p", "spleeter:2stems", "-o", spleeter_out_path, segment_path]
                spleeter_cmd.extend(["--duration", str(get_audio_duration(segment_path) or audio_duration)])
                env = os.environ.copy()
                env["MODEL_PATH"] = MODEL_DIRECTORY_HOST
                # Force CPU mode by masking GPUs from Spleeter subprocess
                env["CUDA_VISIBLE_DEVICES"] = ""

                def run_tracked():
                    return tracked_run(spleeter_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)

                try:
                    res = run_tracked()
                except subprocess.CalledProcessError as e:
                    err_msg = e.stderr or e.stdout or str(e)
                    raise RuntimeError(f"Spleeter failed on segment {i+1}: {err_msg[:300]}")

                segment_vocal_path = os.path.join(spleeter_out_path, segment_base_name, "vocals.wav")
                segment_no_vocals_path = os.path.join(spleeter_out_path, segment_base_name, "accompaniment.wav")

                if not (os.path.exists(segment_vocal_path) and os.path.getsize(segment_vocal_path) > 0):
                    raise RuntimeError(f"Spleeter produced empty vocals on segment {i+1} ({os.path.basename(segment_path)})")
                return segment_vocal_path, segment_no_vocals_path

            results = [None] * len(split_audio_paths)
            pool_workers = min(workers, len(split_audio_paths))
            with concurrent.futures.ThreadPoolExecutor(max_workers=pool_workers) as executor:
                futures = {executor.submit(stats.run, i, retry_part, process_segment_legacy, i, path): (i, path) for i, path in enumerate(split_audio_paths)}
                for future in tqdm(concurrent.futures.as_completed(futures), total=len(split_audio_paths), desc="Spleeter segments", unit="seg"):
                    i, segment_path = futures[future]
                    segment_vocal_path, segment_no_vocals_path = future.result()
                    results[i] = (segment_vocal_path, segment_no_vocals_path)

            spleeter_segment_vocal_paths = [r[0] for r in results if r and r[0]]
            if len(spleeter_segment_vocal_paths) != len(split_audio_paths):
                raise RuntimeError(f"Only {len(spleeter_segment_vocal_paths)}/{len(split_audio_paths)} Spleeter vocal segments exist.")
            concat_list_path = os.path.join(temp_spleeter_segments_dir, "concat_list.txt")
            with open(concat_list_path, "w") as f:
                for p in spleeter_segment_vocal_paths:
                    f.write(f"file '{os.path.abspath(p)}'\n")
            final_spleeter_vocals_temp_path = os.path.join(temp_spleeter_segments_dir, "concatenated_spleeter_vocals.wav")
            tracked_run([FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat_list_path, "-c", "copy", final_spleeter_vocals_temp_path], check=True)
            spleeter_vocal_wav_path = final_spleeter_vocals_temp_path

            if want_instrumental:
                spleeter_segment_no_vocals_paths = [r[1] for r in results if r and r[1]]
                if len(spleeter_segment_no_vocals_paths) == len(split_audio_paths):
                    no_vocals_concat_list_path = os.path.join(temp_spleeter_segments_dir, "concat_list_accompaniment.txt")
                    with open(no_vocals_concat_list_path, "w") as f:
                        for p in spleeter_segment_no_vocals_paths:
                            f.write(f"file '{os.path.abspath(p)}'\n")
                    final_spleeter_no_vocals_temp_path = os.path.join(temp_spleeter_segments_dir, "concatenated_spleeter_accompaniment.wav")
                    tracked_run([FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", no_vocals_concat_list_path, "-c", "copy", final_spleeter_no_vocals_temp_path], check=True)
                    spleeter_instrumental_wav_path = final_spleeter_no_vocals_temp_path

        else:
            use_docker = False if skip_docker_image else is_docker_available()

            if use_docker:
                print(f"{Fore.GREEN}Docker detected. Using {SPLEETER_IMAGE} on CPU for single file.{Style.RESET_ALL}")
                input_dir = os.path.dirname(os.path.abspath(temp_audio_wav_path))
                input_file = os.path.basename(temp_audio_wav_path)
                output_dir_abs = os.path.abspath(spleeter_out_path)
                spleeter_cmd = [
                    "docker", "run", "--rm",
                    "-v", f"{input_dir}:/input",
                    "-v", f"{output_dir_abs}:/output",
                    "-v", f"{MODEL_DIRECTORY_HOST}:/model",
                    "-e", "MODEL_PATH=/model",
                    SPLEETER_IMAGE,
                    "separate", "-p", "spleeter:2stems", "-o", "/output", f"/input/{input_file}"
                ]
            else:
                spleeter_cmd = [sys.executable, "-m", "spleeter", "separate", "-p", "spleeter:2stems", "-o", spleeter_out_path, temp_audio_wav_path]
            spleeter_cmd.extend(["--duration", str(audio_duration)])
            
            print(f"{Fore.MAGENTA}Executing: {' '.join(spleeter_cmd)}{Style.RESET_ALL}\n")
            
            # Set up environment for local spleeter to run strictly on CPU
            env = os.environ.copy()
            env["MODEL_PATH"] = MODEL_DIRECTORY_HOST
            env["CUDA_VISIBLE_DEVICES"] = ""
            
            tracked_run(spleeter_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)
            actual_name = os.path.splitext(os.path.basename(temp_audio_wav_path))[0]
            candidate_dirs = [
                os.path.join(spleeter_out_path, actual_name),
                os.path.join(spleeter_out_path, base_audio_name_no_ext)
            ]
            if os.path.exists(spleeter_out_path):
                for sub in os.listdir(spleeter_out_path):
                    p = os.path.join(spleeter_out_path, sub)
                    if os.path.isdir(p) and p not in candidate_dirs:
                        candidate_dirs.append(p)

            found_dir = None
            for c_dir in candidate_dirs:
                if os.path.exists(os.path.join(c_dir, "vocals.wav")):
                    found_dir = c_dir
                    break

            if found_dir:
                spleeter_vocal_wav_path = os.path.join(found_dir, "vocals.wav")
                candidate_accompaniment = os.path.join(found_dir, "accompaniment.wav")
                if want_instrumental and os.path.exists(candidate_accompaniment) and os.path.getsize(candidate_accompaniment) > 0:
                    spleeter_instrumental_wav_path = candidate_accompaniment
            else:
                spleeter_vocal_wav_path = os.path.join(spleeter_out_path, base_audio_name_no_ext, "vocals.wav")
            print(f"{Fore.GREEN}Spleeter separation complete.{Style.RESET_ALL}")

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
