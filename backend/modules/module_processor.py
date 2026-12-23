"""
MODULE: module_processor.py - MAIN ORCHESTRATOR for vocal separation

ROLE: Central coordinator that manages the entire vocal extraction pipeline

RESPONSIBILITIES:
  - Validates input file (video/audio) and selects audio track
  - Downloads FFmpeg if not present
  - Extracts source audio to high-quality WAV
  - Routes to Demucs and/or Spleeter for AI separation
  - Lets each model divide the file equally among selected GPUs
  - Calls module_audio for alignment and mixing
  - Applies final normalization (loudnorm) and encoding

KEY FUNCTIONS:
  process_file(input_path, keep_temp, duration, progress_callback) → bool
    - Main entry point, returns True on success
  load_config(config_path) → dict
    - Loads video.json settings, falls back to defaults
  is_audio_file() / is_video_file() → bool
    - Extension-based file type detection

RETURNS:
  True if successful, False on error

SIDE EFFECTS:
  - Writes output to ./nomusic/ folder
  - Updates video.json library database
  - Creates temp files in _temp/ (cleaned unless keep_temp=True)
  - Creates spleeter_out/ and demucs_out/ directories

DEPENDENCIES:
  - module_cuda: GPU detection
  - module_ffmpeg: Audio extraction, duration, conversion
  - module_spleeter: AI separation (2stems model)
  - module_demucs: AI separation (htdemucs model)
  - module_audio: Alignment via cross-correlation, mixing
"""
import os
import shutil
import subprocess
import sys
import tempfile
import time

from colorama import Back, Fore, Style

# Ensure UTF-8 output on Windows
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

try:
    from services.process_manager import tracked_run
except ImportError:
    tracked_run = subprocess.run

from core.constants import (
    DEFAULT_DEMUCS_JOBS,
    DEFAULT_MODEL,
    DEFAULT_ROFORMER_BATCH_SIZE,
    DEFAULT_ROFORMER_MODEL,
    DEFAULT_TIGER_BATCH_SIZE,
    DEFAULT_TIGER_OVERLAP,
    DEFAULT_TIGER_TARGET,
)
from module_audio import align_audio_tracks, mix_audio_tracks
from modules.module_cuda import check_gpu_cuda_support
from modules.module_demucs import separate_with_demucs
from module_ffmpeg import (
    FFMPEG_EXE,
    check_fdk_aac_codec,
    convert_audio_with_ffmpeg,
    get_audio_duration,
    get_audio_tracks,
    get_file_metadata,
)
from modules.module_spleeter import separate_with_spleeter

from modules.processor_config import (
    is_audio_file,
    is_file_processed,
    load_config,
)
from modules.processor_export import (
    encode_instrumental_output,
    execute_ffmpeg_video_export,
)
from modules.processor_sync import synchronize_processed_audio
from services.gpu_workload_stats import update_active_pipeline_step

# Local temp directory
TEMP_DIR = "_temp"
_encode_instrumental_output = encode_instrumental_output


def process_file(input_file, keep_temp=False, duration=None, progress_callback=None, model=DEFAULT_MODEL, roformer_model=DEFAULT_ROFORMER_MODEL, tiger_target=DEFAULT_TIGER_TARGET, tiger_overlap=DEFAULT_TIGER_OVERLAP, tiger_batch_size=DEFAULT_TIGER_BATCH_SIZE, roformer_batch_size=DEFAULT_ROFORMER_BATCH_SIZE, demucs_jobs=DEFAULT_DEMUCS_JOBS, skip_video_encoding=None, export_instrumental=False, remove_silence=False, super_keyframe=False, resolution="1080p", skip_docker_image=True, output_dir=None, audio_track=None, demucs_model="htdemucs", spleeter_stems=2):
    """
    Process a video or audio file to separate vocals.
    Handles both video files (creates new video with vocals) and audio files (creates vocals-only audio).

    Returns:
        tuple: (primary_output_path_or_False, timings, instrumental_output_path_or_None)
    """
    total_start = time.time()
    timings = {}
    def update_progress(step, progress):
        if progress_callback:
            progress_callback(step, progress)

    if not os.path.exists(input_file):
        print(f"{Fore.RED}Error: Input file '{input_file}' not found.{Style.RESET_ALL}")
        return False, timings, None

    is_audio_only = is_audio_file(input_file)
    
    # Check via ffprobe if it REALLY has video, regardless of extension
    file_metadata = get_file_metadata(input_file)
    has_video_stream = file_metadata.get("is_video", False)
    
    # If it's a video extension but has no video stream, treat as audio-only
    if not has_video_stream and not is_audio_only:
        print(f"{Fore.YELLOW}Warning: File has video extension but no video stream detected. Treating as audio-only.{Style.RESET_ALL}")
        is_audio_only = True

    # Ensure local temp directory exists
    os.makedirs(TEMP_DIR, exist_ok=True)

    original_duration = get_audio_duration(input_file)
    if original_duration is None:
        print(f"{Fore.YELLOW}Warning: Could not determine audio duration for the original video.{Style.RESET_ALL}")

    print(f"\n{Back.MAGENTA}{Fore.WHITE}# SISTEMSKA PROVJERA {Style.RESET_ALL}")

    cuda_is_available = check_gpu_cuda_support()

    if not cuda_is_available:
        print(f"{Fore.RED}GPU akceleracija nije podržana.{Style.RESET_ALL}")
    else:
        print(f"{Fore.GREEN}GPU akceleracija podržana.{Style.RESET_ALL}")

    # FIX: Create ALL temp file paths upfront and track them for guaranteed cleanup
    temp_files_to_cleanup = []
    
    temp_audio_wav_file = tempfile.NamedTemporaryFile(suffix=".wav", delete=False, dir=TEMP_DIR)
    temp_audio_wav_path = temp_audio_wav_file.name
    temp_audio_wav_file.close()
    temp_files_to_cleanup.append(temp_audio_wav_path)

    base_audio_name_no_ext = os.path.splitext(os.path.basename(temp_audio_wav_path))[0]

    # Create a unique workspace for this specific process call to avoid collisions in batch mode
    task_id_name = os.path.basename(temp_audio_wav_path).split('.')[0]
    task_workspace = os.path.join(TEMP_DIR, task_id_name)
    os.makedirs(task_workspace, exist_ok=True)

    spleeter_out_path = os.path.join(task_workspace, "spleeter_out")
    demucs_base_out_path = os.path.join(task_workspace, "demucs_out")

    temp_vocal_mixture_wav_file = tempfile.NamedTemporaryFile(suffix=".wav", delete=False, dir=TEMP_DIR)
    vocal_mixture_wav_path = temp_vocal_mixture_wav_file.name
    temp_vocal_mixture_wav_file.close()
    temp_files_to_cleanup.append(vocal_mixture_wav_path)

    temp_aligned_spleeter_vocals = tempfile.NamedTemporaryFile(suffix="_aligned_spleeter.wav", delete=False, dir=TEMP_DIR)
    aligned_spleeter_vocals_path = temp_aligned_spleeter_vocals.name
    temp_aligned_spleeter_vocals.close()
    temp_files_to_cleanup.append(aligned_spleeter_vocals_path)

    temp_aligned_demucs_vocals = tempfile.NamedTemporaryFile(suffix="_aligned_demucs.wav", delete=False, dir=TEMP_DIR)
    aligned_demucs_vocals_path = temp_aligned_demucs_vocals.name
    temp_aligned_demucs_vocals.close()
    temp_files_to_cleanup.append(aligned_demucs_vocals_path)

    temp_spleeter_segments_dir = None
    spleeter_vocal_wav_path = None
    spleeter_instrumental_wav_path = None
    temp_demucs_segments_dir = None
    demucs_vocal_wav_path = None
    demucs_instrumental_wav_path = None
    combined_vocals_aac_path = None
    instrumental_output_path = None
    
    # Track directories for cleanup
    temp_dirs_to_cleanup = []
    shared_segments = None
    shared_segments_dir = None

    try:
        file_type = "audio" if is_audio_only else "video"
        print(f"\n{Back.YELLOW}{Fore.BLACK}# MUSIC REMOVAL STARTED FOR {input_file} ({file_type} file) ---")
        print(f"Model selection: {model}")
        print(f"{Style.RESET_ALL}")

        # Step 0: Audio Track Selection
        selected_track_index = None
        update_progress("Scanning audio tracks", 5)
        audio_tracks = get_audio_tracks(input_file)

        if not audio_tracks:
            update_progress("Error: No audio tracks found", 0)
            print(f"{Fore.RED}Error: No audio tracks found in '{input_file}'. Aborting.{Style.RESET_ALL}")
            return False, timings, None

        if audio_track is not None:
            selected_track = next((t for t in audio_tracks if t.get('index') == audio_track), None)
            if selected_track is None:
                avail = ", ".join(f"{t.get('index')} ({t.get('language', 'unknown')})" for t in audio_tracks)
                update_progress(f"Error: Audio track {audio_track} not found", 0)
                print(f"{Fore.RED}Error: Audio track stream index {audio_track} not found in '{input_file}'. Available: {avail}{Style.RESET_ALL}")
                return False, timings, None
            selected_track_index = selected_track['index']
            print(f"{Fore.GREEN}Selected audio track (explicit): Language: {selected_track['language']}, Stream Index: {selected_track_index}{Style.RESET_ALL}\n")
        elif not is_audio_only:
            # Use the container's default audio track, otherwise the first one
            selected_track = next(
                (t for t in audio_tracks if t.get('default')),
                audio_tracks[0]
            )
            
            selected_track_index = selected_track['index']
            print(f"{Fore.GREEN}Selected audio track: Language: {selected_track['language']}, Stream Index: {selected_track['index']}{Style.RESET_ALL}\n")
        else:
            # For audio-only files, we use the first available audio track (usually only one)
            selected_track_index = audio_tracks[0]['index']
            print(f"{Fore.GREEN}Processing audio file with track index: {selected_track_index}{Style.RESET_ALL}\n")

        # Step 1: Export Source to High-Quality WAV for processing
        print(f"{Fore.CYAN}1. Extracting audio to temporary WAV: {temp_audio_wav_path}...{Style.RESET_ALL}")
        extract_start = time.time()
        update_progress("Extracting audio", 10)
        ffmpeg_cmd = [FFMPEG_EXE, "-y", "-i", input_file]
        if duration:
            ffmpeg_cmd.extend(["-t", str(duration)])
            print(f"{Fore.YELLOW}Limiting processing to first {duration} seconds.{Style.RESET_ALL}")

        if selected_track_index is not None:
            ffmpeg_cmd.extend(["-map", f"0:{selected_track_index}"])

        # Downmix to stereo (Demucs/Spleeter prefer 2 channels)
        ffmpeg_cmd.extend(["-ac", "2"])
        ffmpeg_cmd.append(temp_audio_wav_path)

        print(f"{Fore.MAGENTA}Executing: {' '.join(ffmpeg_cmd)}\n")
        try:
            # FIX: Capture stderr to show meaningful error messages, use UTF-8 to handle emojis
            result = tracked_run(ffmpeg_cmd, check=True, capture_output=True, text=True, encoding='utf-8', errors='replace')
            print(f"{Fore.GREEN}Audio extraction complete.\n{Style.RESET_ALL}")
        except subprocess.CalledProcessError as e:
            # FIX: Display FFmpeg error output for debugging
            print(f"{Fore.RED}Error extracting audio: {e}{Style.RESET_ALL}")
            if e.stderr:
                print(f"{Fore.RED}FFmpeg error output: {e.stderr[:500]}{Style.RESET_ALL}")
            return False, timings, None
        
        extract_end = time.time()
        timings['extract'] = extract_end - extract_start
        print(f"{Fore.GREEN}Audio extraction took {timings['extract']:.2f}s{Style.RESET_ALL}")

        # Each model divides its input using the saved GPU workload percentages.

        # Step 2 & 3: Run AI Source Separation Models
        from core.constants import DATA_DIR
        config_path = 'data/video.json'
        if not os.path.exists(config_path):
            fallback_cfg = os.path.join(DATA_DIR, 'video.json')
            if os.path.exists(fallback_cfg):
                config_path = fallback_cfg
        settings = load_config(config_path)
        if skip_video_encoding is None:
            skip_video_encoding = bool(settings.get('processing', {}).get('skip_video_encoding', False))
        demucs_workers = demucs_jobs if demucs_jobs is not None else settings.get('processing', {}).get('demucs_workers', 4)

        if model in ["roformer", "bgm", "mel_band_roformer"]:
            from modules.module_roformer import separate_with_roformer
            print(f"{Fore.CYAN}Starting Mel-Band Roformer BGM separation (Cartoon / Movie Mode)...{Style.RESET_ALL}")
            r_start = time.time()
            update_progress("Running Mel-Band Roformer BGM", 40)
            roformer_out_path = os.path.join(task_workspace, "roformer_out")
            dialogue_sfx_path, roformer_music_path, temp_roformer_dir = separate_with_roformer(
                temp_audio_wav_path, roformer_out_path, base_audio_name_no_ext,
                model_filename=roformer_model,
                want_instrumental=export_instrumental,
                progress_callback=update_progress,
                roformer_batch_size=roformer_batch_size
            )
            r_end = time.time()
            timings['roformer'] = r_end - r_start
            print(f"{Fore.GREEN}Roformer BGM separation took {timings['roformer']:.2f}s{Style.RESET_ALL}")

            if temp_roformer_dir:
                temp_dirs_to_cleanup.append(temp_roformer_dir)

            if not (dialogue_sfx_path and os.path.exists(dialogue_sfx_path) and os.path.getsize(dialogue_sfx_path) > 0):
                print(f"{Fore.RED}Error: Roformer separation produced empty or missing dialogue/SFX track.{Style.RESET_ALL}")
                return False, timings, None

            shutil.copy2(dialogue_sfx_path, vocal_mixture_wav_path)
            print(f"{Fore.GREEN}[OK] Dialogue & Sound Effects track ready for export.{Style.RESET_ALL}")
            if export_instrumental and roformer_music_path:
                demucs_instrumental_wav_path = roformer_music_path

        elif model in ["tiger", "tiger_dnr", "tiger-dnr"]:
            from modules.module_tiger import separate_with_tiger
            print(f"{Fore.CYAN}Starting TIGER-DnR separation (Cinematic 3-Stem Model)...{Style.RESET_ALL}")
            t_start = time.time()
            update_progress("Running TIGER-DnR", 40)
            tiger_out_path = os.path.join(task_workspace, "tiger_out")
            dialogue_sfx_path, tiger_music_path, temp_tiger_dir = separate_with_tiger(
                temp_audio_wav_path, tiger_out_path, base_audio_name_no_ext,
                tiger_target=tiger_target,
                tiger_overlap=tiger_overlap,
                tiger_batch_size=tiger_batch_size,
                progress_callback=update_progress,
                want_instrumental=export_instrumental
            )
            t_end = time.time()
            timings['tiger'] = t_end - t_start
            print(f"{Fore.GREEN}TIGER-DnR separation took {timings['tiger']:.2f}s{Style.RESET_ALL}")

            if temp_tiger_dir:
                temp_dirs_to_cleanup.append(temp_tiger_dir)

            if not (dialogue_sfx_path and os.path.exists(dialogue_sfx_path) and os.path.getsize(dialogue_sfx_path) > 0):
                print(f"{Fore.RED}Error: TIGER-DnR produced empty or missing dialogue/SFX track.{Style.RESET_ALL}")
                return False, timings, None

            shutil.copy2(dialogue_sfx_path, vocal_mixture_wav_path)
            print(f"{Fore.GREEN}[OK] TIGER-DnR Dialogue & Sound Effects track ready for export.{Style.RESET_ALL}")
            if export_instrumental and tiger_music_path:
                demucs_instrumental_wav_path = tiger_music_path

        else:
            print(f"{Fore.CYAN}Using {demucs_workers} Demucs parallel segment worker(s).{Style.RESET_ALL}")

            # Both models return (path_to_vocal_wav, path_to_instrumental_wav_or_None, temp_segments_dir)
            use_spleeter = model in ["spleeter", "both"] or str(model).startswith("spleeter")
            use_demucs = model in ["demucs", "both"] or "demucs" in str(model)

            # These engines can both target GPU 0. Run combined mode in order
            # so the combined run does not put two models on the same GPU at once.
            if use_spleeter:
                print(f"{Fore.CYAN}Starting Spleeter separation...{Style.RESET_ALL}")
                s_start = time.time()
                update_progress("Running Spleeter", 15)
                spleeter_vocal_wav_path, spleeter_instrumental_wav_path, temp_spleeter_segments_dir = separate_with_spleeter(
                    temp_audio_wav_path, spleeter_out_path, base_audio_name_no_ext,
                    pre_split_segments=shared_segments, want_instrumental=export_instrumental,
                    skip_docker_image=skip_docker_image, stems=spleeter_stems
                )
                s_end = time.time()
                timings['spleeter'] = s_end - s_start
                print(f"{Fore.GREEN}Spleeter took {timings['spleeter']:.2f}s{Style.RESET_ALL}")
            else:
                print(f"{Fore.YELLOW}Skipping Spleeter based on model selection.{Style.RESET_ALL}")

            if use_demucs:
                print(f"{Fore.CYAN}Starting Demucs separation...{Style.RESET_ALL}")
                d_start = time.time()
                update_progress("Running Demucs", 15)
                demucs_vocal_wav_path, demucs_instrumental_wav_path, temp_demucs_segments_dir = separate_with_demucs(
                    temp_audio_wav_path, demucs_base_out_path, base_audio_name_no_ext,
                    max_workers=demucs_workers, pre_split_segments=shared_segments, want_instrumental=export_instrumental,
                    model_name=demucs_model
                )
                d_end = time.time()
                timings['demucs'] = d_end - d_start
                print(f"{Fore.GREEN}Demucs took {timings['demucs']:.2f}s{Style.RESET_ALL}")
            else:
                print(f"{Fore.YELLOW}Skipping Demucs based on model selection.{Style.RESET_ALL}")

            # Step 4: Logic for Aligning and Mixing the results
            print(f"{Fore.CYAN}4. Aligning and combining Spleeter (WAV) and Demucs (WAV) vocals...{Style.RESET_ALL}\n")

            spleeter_input_exists = spleeter_vocal_wav_path and os.path.exists(spleeter_vocal_wav_path) and os.path.getsize(spleeter_vocal_wav_path) > 0
            demucs_input_exists = demucs_vocal_wav_path and os.path.exists(demucs_vocal_wav_path) and os.path.getsize(demucs_vocal_wav_path) > 0

            if not spleeter_input_exists and not demucs_input_exists:
                print(f"{Fore.RED}Error: Neither Spleeter nor Demucs vocal files were successfully generated.{Style.RESET_ALL}")
                return False, timings, None

            # ALLOW single-model runs: only Spleeter or only Demucs is perfectly valid,
            # so initialize the alignment flag up-front to avoid a NameError when only
            # one model produced a track (this was crashing the demucs-only / spleeter-only
            # flows even when separation itself succeeded).
            aligned_spleeter, aligned_demucs = None, None
            both_ran = spleeter_input_exists and demucs_input_exists

            if both_ran:
                # When both exist, perform cross-correlation alignment to fix any millisecond offsets
                print(f"{Fore.CYAN}Starting alignment and mixing...{Style.RESET_ALL}")
                mix_start = time.time()
                update_progress("Aligning audio tracks", 80)
                aligned_spleeter, aligned_demucs = align_audio_tracks(spleeter_vocal_wav_path, demucs_vocal_wav_path, aligned_spleeter_vocals_path, aligned_demucs_vocals_path)
            elif spleeter_input_exists:
                # Only Spleeter ran - copy its vocals directly (no alignment/mixing needed)
                print(f"{Fore.YELLOW}Only Spleeter vocals found. Using Spleeter vocals directly.{Style.RESET_ALL}")
                try:
                    shutil.copy2(spleeter_vocal_wav_path, vocal_mixture_wav_path)
                    print(f"{Fore.GREEN}[OK] Spleeter vocals ready for output.{Style.RESET_ALL}")
                except Exception as e:
                    print(f"{Fore.RED}Error copying Spleeter vocals: {e}{Style.RESET_ALL}")
                    return False, timings, None
            else:
                # Only Demucs ran - copy its vocals directly (no alignment/mixing needed)
                print(f"{Fore.YELLOW}Only Demucs vocals found. Using Demucs vocals directly.{Style.RESET_ALL}")
                try:
                    shutil.copy2(demucs_vocal_wav_path, vocal_mixture_wav_path)
                    print(f"{Fore.GREEN}[OK] Demucs vocals ready for output.{Style.RESET_ALL}")
                except Exception as e:
                    print(f"{Fore.RED}Error copying Demucs vocals: {e}{Style.RESET_ALL}")
                    return False, timings, None

            if both_ran:
                if aligned_spleeter and aligned_demucs:
                    # Mix both aligned tracks into a temporary file
                    temp_mixed_wav_path = tempfile.NamedTemporaryFile(suffix="_mixed.wav", delete=False, dir=TEMP_DIR)
                    temp_mixed_wav_path.close()
                    temp_files_to_cleanup.append(temp_mixed_wav_path.name)

                    try:
                        # Equal weight mix (0.5 each)
                        update_progress("Mixing vocals", 90)
                        mixed_result = mix_audio_tracks(aligned_spleeter, aligned_demucs, vocal_mixture_wav_path, volume1=0.5, volume2=0.5)

                        if mixed_result:
                            print(f"\n{Fore.GREEN}[OK] Vocals combined successfully.{Style.RESET_ALL}")
                        else:
                            print(f"{Fore.RED}Error: Mixing of aligned vocal tracks failed.{Style.RESET_ALL}")
                            return False, timings, None
                    except subprocess.CalledProcessError as e:
                        print(f"{Fore.RED}Error with mixed audio conversion: {e}{Style.RESET_ALL}")
                        return False, timings, None
                    finally:
                        if os.path.exists(temp_mixed_wav_path.name):
                            try:
                                os.remove(temp_mixed_wav_path.name)
                            except OSError:
                                pass

                    mix_end = time.time()
                    timings['mixing'] = mix_end - mix_start
                    print(f"{Fore.GREEN}Alignment and mixing took {timings['mixing']:.2f}s{Style.RESET_ALL}")
                else:
                    print(f"{Fore.RED}Error: Alignment failed. Cannot combine vocal tracks.{Style.RESET_ALL}")
                    return False, timings, None

        # Pick the instrumental/karaoke source, if requested. Unlike vocals (which
        # get cross-correlation-aligned and blended when both models ran), we don't
        # blend two instrumental tracks - we just prefer Demucs's (4-stem separation
        # is generally cleaner) and fall back to Spleeter's accompaniment.wav if
        # Demucs didn't run or didn't produce one.
        instrumental_source_wav_path = None
        if export_instrumental:
            if demucs_instrumental_wav_path and os.path.exists(demucs_instrumental_wav_path) and os.path.getsize(demucs_instrumental_wav_path) > 0:
                instrumental_source_wav_path = demucs_instrumental_wav_path
            elif spleeter_instrumental_wav_path and os.path.exists(spleeter_instrumental_wav_path) and os.path.getsize(spleeter_instrumental_wav_path) > 0:
                instrumental_source_wav_path = spleeter_instrumental_wav_path
            else:
                print(f"{Fore.YELLOW}Warning: Instrumental output requested but no instrumental track was produced.{Style.RESET_ALL}")

        # Smarter synchronization: Only pad the start based on detected lag, then pad the end.
        original_audio_duration = get_audio_duration(temp_audio_wav_path)
        update_active_pipeline_step("Syncing audio alignment")
        update_progress("Syncing audio alignment", 91)
        sync_dur = synchronize_processed_audio(temp_audio_wav_path, vocal_mixture_wav_path, original_audio_duration)
        if sync_dur > 0:
            timings['sync'] = sync_dur

        # Optional silence removal for audio-only vocals (skipping on video prevents A/V desync)
        if remove_silence and is_audio_only:
            print(f"\n{Fore.CYAN}Applying silence removal (1.0s padding before & after vocal segments)...{Style.RESET_ALL}")
            update_active_pipeline_step("Removing silence")
            update_progress("Removing silence", 93)
            try:
                from modules.module_audio import remove_audio_silence
                _, orig_dur, trim_dur, rem_dur = remove_audio_silence(
                    vocal_mixture_wav_path, vocal_mixture_wav_path,
                    pad_seconds=1.0, min_silence_len=2.0
                )
                print(f"{Fore.GREEN}[OK] Silence removed: {rem_dur:.2f}s trimmed (Original: {orig_dur:.2f}s -> Trimmed: {trim_dur:.2f}s){Style.RESET_ALL}")
            except Exception as e:
                print(f"{Fore.YELLOW}Warning: Silence removal encountered an error: {e}. Continuing with original audio.{Style.RESET_ALL}")

        # Step 5: Convert final mixture to ultimate output format
        # For audio-only, we skip the AAC intermediate and go WAV→final directly (single pass)
        # For video, we still need AAC for muxing
        combined_vocals_aac_path = None
        if not is_audio_only:
            temp_combined_vocals_aac_file = tempfile.NamedTemporaryFile(suffix=".aac", delete=False, dir=TEMP_DIR)
            final_mixture_aac_path = temp_combined_vocals_aac_file.name
            temp_combined_vocals_aac_file.close()
            temp_files_to_cleanup.append(final_mixture_aac_path)

            update_active_pipeline_step("Applying audio normalization (loudnorm)")
            update_progress("Normalizing audio (loudnorm)", 95)
            success = convert_audio_with_ffmpeg(vocal_mixture_wav_path, final_mixture_aac_path, normalize_audio=True)
            if not success:
                print(f"{Fore.RED}Error finalizing output audio format.{Style.RESET_ALL}")
                return False, timings, None
                
            combined_vocals_aac_path = final_mixture_aac_path

        from core.constants import NOMUSIC_DIR
        output_folder = os.path.abspath(output_dir) if output_dir else NOMUSIC_DIR
        os.makedirs(output_folder, exist_ok=True)

        if not cuda_is_available:
            from copy import deepcopy
            settings = deepcopy(settings)
            if settings.get('video', {}).get('codec', 'h264_nvenc') == 'h264_nvenc':
                settings.setdefault('video', {})['codec'] = 'libx264'

        video_settings = settings.get('video', {})
        audio_settings = settings.get('audio', {})

        audio_codec = audio_settings.get('codec', 'aac')
        audio_bitrate = audio_settings.get('bitrate')
        
        # Strip UUID from input filename if present (36 chars uuid + 1 char underscore)
        raw_name = os.path.basename(input_file)
        if "_" in raw_name and len(raw_name.split("_")[0]) == 36:
            clean_name = "_".join(raw_name.split("_")[1:])
        else:
            clean_name = raw_name

        raw_base = f"nomusic_{os.path.splitext(clean_name)[0]}"
        from utils.helpers import get_unique_basename
        base_filename = get_unique_basename(output_folder, raw_base, suffixes_to_check=["_vocals", "_instrumental", "_novocals", ""])
        
        output_start = time.time()
        try:
            if is_audio_only:
                # For audio-only files, just output the processed audio
                print(f"\n{Fore.CYAN}5. Creating final audio file...{Style.RESET_ALL}")
                update_active_pipeline_step("Encoding final audio file")
                
                # Determine output format based on input or config
                audio_output_format = "mp3"  # Default for audio-only
                if input_file.lower().endswith('.flac'):
                    audio_output_format = "flac"
                elif input_file.lower().endswith('.wav'):
                    audio_output_format = "wav"
                elif input_file.lower().endswith('.m4a'):
                    audio_output_format = "m4a"
                
                output_audio = os.path.join(output_folder, f"{base_filename}_vocals.{audio_output_format}")
                print(f"{Fore.CYAN}Output audio file: {output_audio}{Style.RESET_ALL}")
                
                # Go directly from WAV to final format with loudnorm in a single pass
                # (no intermediate AAC — avoids wasteful lossy→lossy transcode)
                final_ffmpeg_cmd = [
                    FFMPEG_EXE,
                    "-loglevel", "error",
                    "-y",
                    "-i", vocal_mixture_wav_path,
                    "-af", "loudnorm=I=-23:TP=-2:LRA=7",
                ]
                
                if audio_output_format == "flac":
                    final_ffmpeg_cmd.extend(["-c:a", "flac"])
                elif audio_output_format == "wav":
                    final_ffmpeg_cmd.extend(["-c:a", "pcm_s16le"])
                elif audio_output_format == "mp3":
                    final_ffmpeg_cmd.extend(["-c:a", "libmp3lame"])
                    if audio_bitrate:
                        final_ffmpeg_cmd.extend(["-b:a", audio_bitrate])
                    else:
                        final_ffmpeg_cmd.extend(["-b:a", "192k"])
                elif audio_output_format == "m4a":
                    # Use libfdk_aac if available for best quality
                    if check_fdk_aac_codec():
                        final_ffmpeg_cmd.extend(["-c:a", "libfdk_aac"])
                    else:
                        final_ffmpeg_cmd.extend(["-c:a", "aac"])
                    if audio_bitrate:
                        final_ffmpeg_cmd.extend(["-b:a", audio_bitrate])
                    else:
                        final_ffmpeg_cmd.extend(["-b:a", "192k"])
                else:
                    final_ffmpeg_cmd.extend(["-c:a", audio_codec])
                    if audio_bitrate:
                        final_ffmpeg_cmd.extend(["-b:a", audio_bitrate])
                
                final_ffmpeg_cmd.append(output_audio)
                
                print(f"\n{Fore.MAGENTA}Executing: {' '.join(final_ffmpeg_cmd)}")
                update_progress("Finalizing output", 95)
                tracked_run(final_ffmpeg_cmd, check=True)
                update_active_pipeline_step(None)
                update_progress("Completed", 100)
                print(f"\n{Fore.GREEN}[OK] Successfully created {output_audio}{Style.RESET_ALL}")
                
                # Get final audio duration and compare
                final_duration = get_audio_duration(output_audio)
                if final_duration is not None and original_duration is not None:
                    duration_diff = abs(original_duration - final_duration)
                    print(f"{Fore.BLUE}Final audio duration: {final_duration:.2f} seconds{Style.RESET_ALL}")
                    if duration_diff > 1:
                        print(f"{Fore.YELLOW}Warning: Duration difference of {duration_diff:.2f} seconds between original and final audio.{Style.RESET_ALL}")
                    else:
                        print(f"{Fore.GREEN}Audio duration is consistent.{Style.RESET_ALL}")
                
                output_end = time.time()
                timings['output'] = output_end - output_start

                if instrumental_source_wav_path:
                    update_active_pipeline_step("Rendering instrumental track")
                    update_progress("Finalizing instrumental output", 98)
                    instrumental_output_path = _encode_instrumental_output(
                        instrumental_source_wav_path, is_audio_only, input_file, output_folder,
                        base_filename, settings, skip_video_encoding, original_duration
                    )
                    update_active_pipeline_step(None)

                return output_audio, timings, instrumental_output_path
            else:
                # For video files, create new video with vocals
                print(f"\n{Fore.CYAN}5. Creating final video...{Style.RESET_ALL}")
                update_active_pipeline_step("Joining vocals with video")
                update_progress("Joining with video", 96)
                
                video_codec = video_settings.get('codec', 'h264_nvenc')
                video_bitrate = video_settings.get('bitrate')
                output_format = "mp4"

                output_video = os.path.join(output_folder, f"{base_filename}.{output_format}")
                print(f"{Fore.CYAN}Output video file: {output_video}{Style.RESET_ALL}")

                audio_codec = "aac"

                execute_ffmpeg_video_export(
                    input_file=input_file,
                    audio_file=combined_vocals_aac_path,
                    output_file=output_video,
                    output_format=output_format,
                    video_codec=video_codec,
                    video_bitrate=video_bitrate,
                    audio_codec=audio_codec,
                    audio_bitrate=audio_bitrate,
                    skip_video_encoding=skip_video_encoding,
                    super_keyframe=(super_keyframe and cuda_is_available),
                    resolution=resolution,
                    description="vocal",
                    update_progress_cb=update_progress
                )
                update_active_pipeline_step(None)
                update_progress("Completed", 100)

                # Get final audio duration and compare
                final_duration = get_audio_duration(output_video)
                if final_duration is not None and original_duration is not None:
                    duration_diff = abs(original_duration - final_duration)
                    print(f"{Fore.BLUE}Final video audio duration: {final_duration:.2f} seconds{Style.RESET_ALL}")
                    if duration_diff > 1:
                        print(f"{Fore.YELLOW}Warning: Duration difference of {duration_diff:.2f} seconds between original and final video.{Style.RESET_ALL}")
                    else:
                        print(f"{Fore.GREEN}Audio duration is consistent.{Style.RESET_ALL}")

                output_end = time.time()
                timings['output'] = output_end - output_start

                if instrumental_source_wav_path:
                    update_progress("Finalizing instrumental output", 98)
                    instrumental_output_path = _encode_instrumental_output(
                        instrumental_source_wav_path, is_audio_only, input_file, output_folder,
                        base_filename, settings, skip_video_encoding, original_duration
                    )

                return output_video, timings, instrumental_output_path
        except subprocess.CalledProcessError as e:
            print(f"{Fore.RED}✖Error creating final output: {e}{Style.RESET_ALL}")
            return False, timings, None

    finally:
        # FIX: Use tracked list for guaranteed cleanup of all temp files
        if not keep_temp:
            print(f"\n{Fore.CYAN}--- Cleanup of temporary files ---")
            for f_path in temp_files_to_cleanup:
                if f_path and os.path.exists(f_path):
                    try:
                        os.remove(f_path)
                        print(f"{Fore.BLUE}Removed temporary file: {f_path}{Style.RESET_ALL}")
                    except OSError as e:
                        print(f"{Fore.RED}Error removing temporary file {f_path}: {e}{Style.RESET_ALL}")

            if temp_spleeter_segments_dir and os.path.exists(temp_spleeter_segments_dir):
                try:
                    shutil.rmtree(temp_spleeter_segments_dir)
                    print(f"{Fore.BLUE}Removed temporary directory: {temp_spleeter_segments_dir}{Style.RESET_ALL}")
                except OSError as e:
                    print(f"{Fore.RED}Error removing temporary directory {temp_spleeter_segments_dir}: {e}{Style.RESET_ALL}")

            if temp_demucs_segments_dir and os.path.exists(temp_demucs_segments_dir):
                try:
                    shutil.rmtree(temp_demucs_segments_dir)
                    print(f"{Fore.BLUE}Removed temporary directory: {temp_demucs_segments_dir}{Style.RESET_ALL}")
                except OSError as e:
                    print(f"{Fore.RED}Error removing temporary directory {temp_demucs_segments_dir}: {e}{Style.RESET_ALL}")

            # Cleanup all tracked directories
            for d_path in temp_dirs_to_cleanup:
                if d_path and os.path.exists(d_path):
                    try:
                        shutil.rmtree(d_path)
                        print(f"{Fore.BLUE}Removed temporary directory: {d_path}{Style.RESET_ALL}")
                    except OSError as e:
                        print(f"{Fore.RED}Error removing temporary directory {d_path}: {e}{Style.RESET_ALL}")

            # Cleanup the task-specific workspace
            if os.path.exists(task_workspace):
                try:
                    shutil.rmtree(task_workspace)
                    print(f"{Fore.BLUE}Removed task workspace: {task_workspace}{Style.RESET_ALL}")
                except OSError as e:
                    print(f"{Fore.RED}Error removing task workspace {task_workspace}: {e}{Style.RESET_ALL}")
        else:
            print(f"\n{Fore.YELLOW}--- Skipping cleanup of temporary files ---")
            print(f"Temporary audio WAV file: {temp_audio_wav_path}")
            if combined_vocals_aac_path:
                print(f"Combined vocals AAC file: {combined_vocals_aac_path}")
            print(f"Aligned Spleeter vocals: {aligned_spleeter_vocals_path}")
            print(f"Aligned Demucs vocals: {aligned_demucs_vocals_path}")
            if temp_spleeter_segments_dir:
                print(f"Spleeter segments directory: {temp_spleeter_segments_dir}")
            if temp_demucs_segments_dir:
                print(f"Demucs segments directory: {temp_demucs_segments_dir}")
            print(f"Spleeter output path: {spleeter_out_path}")
            print(f"Demucs output path: {demucs_base_out_path}")
        
        total_end = time.time()
        total_duration = total_end - total_start
        print(f"\n{Back.GREEN}{Fore.BLACK}# PROCESSING COMPLETED IN {total_duration:.2f}s {Style.RESET_ALL}")
        if timings and total_duration > 0:
            for m, t in timings.items():
                print(f"{Fore.CYAN}- {m.capitalize()}: {t:.2f}s ({(t / total_duration) * 100:.1f}%){Style.RESET_ALL}")
        
        print(f"{Fore.CYAN}--- Final shutdown ---")
