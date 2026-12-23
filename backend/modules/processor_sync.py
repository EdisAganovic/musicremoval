"""
MODULE: processor_sync.py - AUDIO TRACK SYNCHRONIZATION AND ALIGNMENT

ROLE: Calculates start latency, adjusts offsets with FFmpeg adelay/atrim, and synchronizes
      processed vocals with the original audio source.
"""
import os
import tempfile
import time

from colorama import Fore, Style

try:
    from services.process_manager import tracked_run
except ImportError:
    import subprocess
    tracked_run = subprocess.run

from module_audio import calculate_audio_lag
from module_ffmpeg import FFMPEG_EXE, get_audio_duration

TEMP_DIR = "_temp"


def synchronize_processed_audio(
    temp_audio_wav_path: str,
    vocal_mixture_wav_path: str,
    original_audio_duration: float
) -> float:
    """
    Detects lag between original and processed mixture using sample cross-correlation
    and applies FFmpeg sync filters (adelay, apad, atrim) to ensure exact sync.
    Returns elapsed time taken for synchronization.
    """
    processed_audio_duration = get_audio_duration(vocal_mixture_wav_path)
    if not (original_audio_duration and processed_audio_duration):
        print(f"{Fore.YELLOW}Could not verify audio durations for final sync.{Style.RESET_ALL}")
        return 0.0

    import soundfile as sf

    print(f"{Fore.CYAN}4. Final synchronization check...{Style.RESET_ALL}")
    sync_start = time.time()
    adj_temp_path = None
    try:
        ref_info = sf.info(temp_audio_wav_path)
        ref_sr = ref_info.samplerate
        proc_info = sf.info(vocal_mixture_wav_path)
        proc_sr = proc_info.samplerate

        # Read only up to 120 seconds of frames for fast lag detection
        max_frames_ref = int(ref_sr * 120)
        max_frames_proc = int(proc_sr * 120)

        ref_audio_segment, _ = sf.read(temp_audio_wav_path, frames=max_frames_ref)
        proc_audio_segment, _ = sf.read(vocal_mixture_wav_path, frames=max_frames_proc)

        _, lag_ms = calculate_audio_lag(proc_audio_segment, proc_sr, ref_audio_segment, ref_sr)
        print(f"{Fore.BLUE}Detected start lag: {lag_ms:.2f} ms{Style.RESET_ALL}")

        if abs(lag_ms) > 1000:
            print(f"{Fore.YELLOW}Warning: Detected lag is suspiciously large. Limiting to 0.{Style.RESET_ALL}")
            lag_ms = 0

        os.makedirs(TEMP_DIR, exist_ok=True)
        adj_temp_file = tempfile.NamedTemporaryFile(suffix=".wav", delete=False, dir=TEMP_DIR)
        adj_temp_path = adj_temp_file.name
        adj_temp_file.close()

        filter_parts = []
        # calculate_audio_lag(proc, ref): positive lag_ms means proc is LATE relative to ref.
        if lag_ms > 0:
            trim_start_s = lag_ms / 1000.0
            filter_parts.append(f"atrim=start={trim_start_s:.4f},asetpts=PTS-STARTPTS")
        elif lag_ms < 0:
            delay_ms = round(abs(lag_ms))
            if delay_ms > 0:
                filter_parts.append(f"adelay={delay_ms}:all=1")

        filter_parts.append(f"apad=whole_dur={original_audio_duration}")
        filter_parts.append(f"atrim=0:{original_audio_duration}")

        adjust_cmd = [
            FFMPEG_EXE, "-loglevel", "error", "-y",
            "-i", vocal_mixture_wav_path,
            "-af", ",".join(filter_parts),
            adj_temp_path
        ]

        print(f"{Fore.MAGENTA}Applying sync filters: {','.join(filter_parts)}{Style.RESET_ALL}")
        tracked_run(adjust_cmd, check=True)

        os.replace(adj_temp_path, vocal_mixture_wav_path)  # atomic; never loses the mixture
        print(f"{Fore.GREEN}[OK] Final synchronization complete.{Style.RESET_ALL}")
        sync_dur = time.time() - sync_start
        print(f"{Fore.GREEN}Synchronization check took {sync_dur:.2f}s{Style.RESET_ALL}")
        return sync_dur

    except Exception as e:
        print(f"{Fore.RED}Error during final sync: {e}. Keeping original mixture.{Style.RESET_ALL}")
        if adj_temp_path and os.path.exists(adj_temp_path):
            try:
                os.remove(adj_temp_path)
            except OSError:
                pass
        return 0.0
