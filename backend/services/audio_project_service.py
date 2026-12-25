"""
Audio Project Service - Core processing engine for Audio Studio.
Handles project persistence, separation passes, NumPy Hann-fade mixing, and video remuxing.
"""
import json
import os
from pathlib import Path
import re
import shutil
import time
import uuid
from contextlib import ExitStack
from typing import Any

import numpy as np
import soundfile as sf
from colorama import Fore, Style
from core.constants import NOMUSIC_DIR
from fastapi import HTTPException

PROJECTS_DIR = os.path.abspath("projects")
os.makedirs(PROJECTS_DIR, exist_ok=True)


def get_project_dir(project_id: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", project_id):
        raise HTTPException(status_code=400, detail="Invalid project ID")
    root = Path(PROJECTS_DIR).resolve()
    directory = (root / project_id).resolve()
    if directory.parent != root:
        raise HTTPException(status_code=400, detail="Invalid project directory")
    return str(directory)


def get_project_json_path(project_id: str) -> str:
    return os.path.join(get_project_dir(project_id), "project.json")


def load_project_json(project_id: str) -> dict:
    p_path = get_project_json_path(project_id)
    if not os.path.exists(p_path):
        raise HTTPException(status_code=404, detail="Project not found")
    with open(p_path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_project_json(project_id: str, data: dict):
    p_path = get_project_json_path(project_id)
    tmp_path = f"{p_path}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        os.replace(tmp_path, p_path)  # atomic: a crash never leaves a truncated project.json
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def _peaks_cache_path(file_path: str) -> str | None:
    """Return a per-project peaks_cache.json path when file_path is inside a project dir."""
    abs_path = os.path.abspath(file_path)
    projects_root = os.path.abspath("projects")
    try:
        rel = os.path.relpath(abs_path, projects_root)
    except ValueError:
        return None
    if rel.startswith("..") or os.path.isabs(rel):
        return None
    parts = rel.split(os.sep)
    if not parts or not parts[0]:
        return None
    return os.path.join(projects_root, parts[0], "peaks_cache.json")


def compute_audio_peaks(file_path: str, num_points: int = 1200) -> dict:
    """Computes (and caches per project) downsampled min/max peaks for instant waveform rendering."""
    if not file_path or not os.path.exists(file_path):
        return {"min": [], "max": []}

    abs_path = os.path.abspath(file_path)
    cache_file = _peaks_cache_path(abs_path)
    cache_key = None
    cache_data = {}
    try:
        st = os.stat(abs_path)
        cache_key = f"{abs_path}:{st.st_mtime}:{st.st_size}:{num_points}"
    except OSError:
        cache_key = None

    if cache_file and cache_key and os.path.exists(cache_file):
        try:
            with open(cache_file, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                cache_data = loaded
                cached = cache_data.get(cache_key)
                if isinstance(cached, dict) and cached.get("min") and cached.get("max"):
                    return cached
        except (json.JSONDecodeError, OSError):
            cache_data = {}

    try:
        data, _sr = sf.read(file_path, always_2d=True)
        mono = np.mean(data, axis=1)
        total_samples = len(mono)
        if total_samples == 0:
            return {"min": [], "max": []}

        block_size = max(1, total_samples // num_points)
        usable = (total_samples // block_size) * block_size
        if usable == 0:
            result = {
                "min": [round(float(np.min(mono)), 3)],
                "max": [round(float(np.max(mono)), 3)],
            }
        else:
            reshaped = mono[:usable].reshape(-1, block_size)
            mins = np.min(reshaped, axis=1)
            maxs = np.max(reshaped, axis=1)

            result = {
                "min": [round(float(v), 3) for v in mins[:num_points].tolist()],
                "max": [round(float(v), 3) for v in maxs[:num_points].tolist()],
            }

        if cache_file and cache_key:
            try:
                prefix = f"{abs_path}:"
                for stale in [k for k in cache_data if k.startswith(prefix) and k != cache_key]:
                    cache_data.pop(stale, None)
                cache_data[cache_key] = result
                os.makedirs(os.path.dirname(cache_file), exist_ok=True)
                tmp = cache_file + f".tmp_{uuid.uuid4().hex[:6]}"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(cache_data, f)
                os.replace(tmp, cache_file)
            except OSError:
                pass

        return result
    except Exception as e:
        print(f"Error computing peaks for {file_path}: {e}")
        return {"min": [], "max": []}


def pan_stereo(audio: np.ndarray, pan: float) -> np.ndarray:
    """Same equal-power law as the browser's StereoPannerNode, so exports match the preview.

    Panning folds the far channel into the near one instead of just turning it down.
    """
    pan = max(-1.0, min(1.0, pan))
    if pan == 0.0:
        return audio
    left, right = audio[:, 0], audio[:, 1]
    angle = (pan if pan > 0 else pan + 1.0) * np.pi / 2.0
    cos, sin = np.float32(np.cos(angle)), np.float32(np.sin(angle))
    if pan > 0:
        return np.stack([left * cos, right + left * sin], axis=1)
    return np.stack([left + right * cos, right * sin], axis=1)


def peak_limiter(
    audio_data: np.ndarray, threshold_db: float = -0.5, sample_rate: int = 44100, window_ms: float = 50.0
) -> np.ndarray:
    """Look-ahead sample-peak limiter: ducks smoothly around loud peaks only.

    Both channels share one gain, so the stereo image does not move. Audio further
    than about ``window_ms`` from a peak keeps its original level.
    """
    if audio_data.size == 0:
        return audio_data
    limit = 10.0 ** (threshold_db / 20.0)  # ~0.944 for -0.5 dB
    peaks = np.max(np.abs(audio_data), axis=1)
    if float(np.max(peaks)) <= limit:
        return audio_data
    from scipy.ndimage import minimum_filter1d, uniform_filter1d

    gain = np.minimum(1.0, limit / np.maximum(peaks, 1e-9)).astype(np.float64)
    # Holding the minimum over the combined width of both smoothing passes means
    # smoothing can never raise the gain above what a peak needs.
    half = max(1, int(sample_rate * window_ms / 4000.0))
    width = 2 * half + 1
    gain = minimum_filter1d(gain, 2 * width - 1, mode="nearest")
    gain = uniform_filter1d(uniform_filter1d(gain, width, mode="nearest"), width, mode="nearest")
    limited = audio_data * gain[:, None].astype(np.float32)
    return np.clip(limited, -limit, limit)  # float rounding only


def execute_separation_pass_sync(project_id: str, payload: Any) -> tuple[dict, list]:
    data = load_project_json(project_id)
    p_dir = get_project_dir(project_id)
    stems_dir = os.path.join(p_dir, "stems")
    source_wav = data["source_wav"]

    if not os.path.exists(source_wav):
        raise HTTPException(
            status_code=404, detail="Source audio WAV not found in project"
        )

    pass_id = str(uuid.uuid4())[:6]
    pass_name = payload.pass_name.strip() or f"Pass {len(data.get('passes', [])) + 1}"
    model = payload.model.lower()
    new_tracks = []

    print(
        f"\n{Fore.CYAN}=== Running Separation Pass: '{pass_name}' ({model.upper()}) ==={Style.RESET_ALL}"
    )

    with ExitStack() as cleanup:
        if model == "tiger":
            # Use the same GPU-partitioned wrapper as normal separation, including
            # configured file parts and the hardware panel's per-GPU batch settings.
            from modules.module_tiger import separate_with_tiger

            stems_info = [
                ("dialogue", "🗣️ Dialogue", "#38bdf8"),
                ("sfx", "💥 Sound Effects (Foley)", "#f59e0b"),
                ("music", "🎼 Background Score", "#ec4899"),
            ]
            for stem_type, track_label, color in stems_info:
                temporary = None
                try:
                    stem_path, _, temporary = separate_with_tiger(
                        source_wav, stems_dir, f"{pass_id}_{stem_type}",
                        tiger_target=stem_type, tiger_overlap=payload.tiger_overlap or 50,
                    )
                    stem_filename = f"{pass_id}_{stem_type}.wav"
                    destination = os.path.join(stems_dir, stem_filename)
                    shutil.copy2(stem_path, destination)
                    new_tracks.append({
                        "id": f"tr_{uuid.uuid4().hex[:8]}",
                        "name": track_label, "model": "tiger", "stem_type": stem_type,
                        "file_path": destination,
                        "audio_url": f"/projects/{project_id}/stems/{stem_filename}",
                        "color": color, "volume": 1.0, "muted": stem_type == "music",
                        "solo": False, "cuts": [], "bleed_regions": [],
                    })
                finally:
                    if temporary:
                        shutil.rmtree(temporary, ignore_errors=True)

        elif model == "roformer":
            # Mel-Band Roformer / MSST Separation
            from modules.module_roformer import separate_with_roformer

            roformer_ckpt = (
                payload.roformer_model
                or "mel_band_roformer_crowd_aufr33_viperx_sdr_8.7144.ckpt"
            )
            temp_out = os.path.join(p_dir, f"_temp_roformer_{pass_id}")
            vocal_path, music_path, segments_temp = separate_with_roformer(
                source_wav,
                temp_out,
                f"roformer_{pass_id}",
                model_filename=roformer_ckpt,
                want_instrumental=True,
            )

            if segments_temp:
                cleanup.callback(shutil.rmtree, segments_temp, ignore_errors=True)

            if vocal_path and os.path.exists(vocal_path):
                target_file = os.path.join(stems_dir, f"{pass_id}_roformer_vocals_sfx.wav")
                shutil.move(vocal_path, target_file)
                new_tracks.append({
                    "id": f"tr_{uuid.uuid4().hex[:8]}",
                    "name": "🎬 Clean Voice & Foley",
                    "model": "roformer",
                    "stem_type": "dialogue_sfx",
                    "file_path": target_file,
                    "audio_url": f"/projects/{project_id}/stems/{os.path.basename(target_file)}",
                    "color": "#06b6d4",  # Cyan
                    "volume": 1.0,
                    "muted": False,
                    "solo": False,
                    "cuts": [],
                    "bleed_regions": [],
                })

            if music_path and os.path.exists(music_path):
                target_music = os.path.join(stems_dir, f"{pass_id}_roformer_music.wav")
                shutil.move(music_path, target_music)
                new_tracks.append({
                    "id": f"tr_{uuid.uuid4().hex[:8]}",
                    "name": "🎼 Background Music",
                    "model": "roformer",
                    "stem_type": "music",
                    "file_path": target_music,
                    "audio_url": f"/projects/{project_id}/stems/{os.path.basename(target_music)}",
                    "color": "#a855f7",  # Purple
                    "volume": 1.0,
                    "muted": True,
                    "solo": False,
                    "cuts": [],
                    "bleed_regions": [],
                })
            shutil.rmtree(temp_out, ignore_errors=True)

        elif model == "demucs":
            # Demucs 4-Stem / 2-Stem
            from modules.module_demucs import separate_with_demucs

            temp_out = os.path.join(p_dir, f"_temp_demucs_{pass_id}")
            demucs_stems = payload.demucs_stems or 4
            stem_out, inst_out, segments_temp = separate_with_demucs(
                source_wav, temp_out, f"demucs_{pass_id}", want_instrumental=True
            )

            if segments_temp:
                cleanup.callback(shutil.rmtree, segments_temp, ignore_errors=True)

            if stem_out and os.path.exists(stem_out):
                target_file = os.path.join(stems_dir, f"{pass_id}_demucs_vocals.wav")
                shutil.move(stem_out, target_file)
                new_tracks.append({
                    "id": f"tr_{uuid.uuid4().hex[:8]}",
                    "name": "🎙️ Demucs Vocals",
                    "model": "demucs",
                    "stem_type": "vocals",
                    "file_path": target_file,
                    "audio_url": f"/projects/{project_id}/stems/{os.path.basename(target_file)}",
                    "color": "#8b5cf6",
                    "volume": 1.0,
                    "muted": False,
                    "solo": False,
                    "cuts": [],
                    "bleed_regions": [],
                })
            if inst_out and os.path.exists(inst_out):
                target_inst = os.path.join(stems_dir, f"{pass_id}_demucs_no_vocals.wav")
                shutil.move(inst_out, target_inst)
                new_tracks.append({
                    "id": f"tr_{uuid.uuid4().hex[:8]}",
                    "name": "🥁 Demucs Accompaniment",
                    "model": "demucs",
                    "stem_type": "accompaniment",
                    "file_path": target_inst,
                    "audio_url": f"/projects/{project_id}/stems/{os.path.basename(target_inst)}",
                    "color": "#6366f1",
                    "volume": 1.0,
                    "muted": True,
                    "solo": False,
                    "cuts": [],
                    "bleed_regions": [],
                })
            shutil.rmtree(temp_out, ignore_errors=True)

        else:
            # Spleeter 2-Stem / 4-Stem
            from modules.module_spleeter import separate_with_spleeter

            temp_out = os.path.join(p_dir, f"_temp_spleeter_{pass_id}")
            sp_vocals, sp_inst, segments_temp = separate_with_spleeter(
                source_wav, temp_out, f"spleeter_{pass_id}", want_instrumental=True
            )
            if segments_temp:
                cleanup.callback(shutil.rmtree, segments_temp, ignore_errors=True)

            if sp_vocals and os.path.exists(sp_vocals):
                target_file = os.path.join(stems_dir, f"{pass_id}_spleeter_vocals.wav")
                shutil.move(sp_vocals, target_file)
                new_tracks.append({
                    "id": f"tr_{uuid.uuid4().hex[:8]}",
                    "name": "🗣️ Spleeter Vocals",
                    "model": "spleeter",
                    "stem_type": "vocals",
                    "file_path": target_file,
                    "audio_url": f"/projects/{project_id}/stems/{os.path.basename(target_file)}",
                    "color": "#10b981",  # Emerald
                    "volume": 1.0,
                    "muted": False,
                    "solo": False,
                    "cuts": [],
                    "bleed_regions": [],
                })
            if sp_inst and os.path.exists(sp_inst):
                target_inst = os.path.join(stems_dir, f"{pass_id}_spleeter_inst.wav")
                shutil.move(sp_inst, target_inst)
                new_tracks.append({
                    "id": f"tr_{uuid.uuid4().hex[:8]}",
                    "name": "🎹 Spleeter Accompaniment",
                    "model": "spleeter",
                    "stem_type": "music",
                    "file_path": target_inst,
                    "audio_url": f"/projects/{project_id}/stems/{os.path.basename(target_inst)}",
                    "color": "#14b8a6",
                    "volume": 1.0,
                    "muted": True,
                    "solo": False,
                    "cuts": [],
                    "bleed_regions": [],
                })
            shutil.rmtree(temp_out, ignore_errors=True)

    # Append pass metadata and new tracks to project with precomputed waveform peaks
    for nt in new_tracks:
        if not nt.get("peaks") or not nt["peaks"].get("min"):
            fp = nt.get("file_path")
            if fp and os.path.exists(fp):
                nt["peaks"] = compute_audio_peaks(fp)

    # Re-read the project: the pass can run for minutes, and edits made meanwhile
    # (track deletes, volume, cuts) must not be overwritten by the stale snapshot.
    data = load_project_json(project_id)
    data.setdefault("passes", []).append({
        "id": pass_id,
        "name": pass_name,
        "model": model,
        "timestamp": time.time(),
        "track_ids": [t["id"] for t in new_tracks],
    })
    data.setdefault("tracks", []).extend(new_tracks)
    data["updated_at"] = time.time()
    save_project_json(project_id, data)

    print(
        f"{Fore.GREEN}[Audio Studio] Pass '{pass_name}' finished! Added {len(new_tracks)} tracks with waveform peaks.{Style.RESET_ALL}"
    )
    return data, new_tracks


def render_project_mixdown(
    project_id: str,
    *,
    project_data=None,
    output_dir=None,
    encode_aac=True,
    check_cancel=None,
) -> str:
    """
    Renders active stems into a single master WAV with smooth Hann-window cosine crossfades
    on cut/silenced regions and look-ahead peak limiting.
    """
    check = check_cancel or (lambda: None)
    check()
    data = (
        project_data
        if project_data is not None
        else load_project_json(project_id)
    )
    p_dir = output_dir if output_dir is not None else get_project_dir(project_id)
    os.makedirs(p_dir, exist_ok=True)
    tracks = data.get("tracks", [])

    if not tracks:
        raise HTTPException(status_code=400, detail="No tracks in project to mix")

    # Determine solo state
    has_solo = any(t.get("solo", False) for t in tracks)
    active_tracks = []
    for t in tracks:
        if has_solo:
            if t.get("solo", False):
                active_tracks.append(t)
        else:
            if not t.get("muted", False):
                active_tracks.append(t)

    if not active_tracks:
        raise HTTPException(status_code=400, detail="All tracks are muted")

    # Target sample rate
    TARGET_SR = 44100
    max_len = 0
    loaded_audio = []
    clip_source_cache = {}

    for t in active_tracks:
        check()
        if isinstance(t.get("clips"), list):
            from services.clip_render import render_clips
            audio_np = render_clips(t, tracks, TARGET_SR, check, clip_source_cache)
            sr = TARGET_SR
        else:
            path = t["file_path"]
            if not os.path.exists(path):
                continue
            audio_np, sr = sf.read(path, dtype="float32")
        if sr != TARGET_SR:
            import resampy

            audio_np = resampy.resample(audio_np, sr, TARGET_SR, axis=0)
        check()

        if audio_np.ndim == 1:
            audio_np = np.stack([audio_np, audio_np], axis=1)  # Stereo
        elif audio_np.shape[1] > 2:
            audio_np = audio_np[:, :2]  # Clamp multichannel audio to stereo

        # Apply track volume gain
        gain = float(t.get("volume", 1.0))
        audio_np = audio_np * gain

        # Apply track pan
        audio_np = pan_stereo(audio_np, float(t.get("pan", 0.0)))

        # Apply region cuts with Hann cosine fade-in / fade-out envelopes
        cuts = t.get("cuts", [])
        for c in cuts:
            check()
            c_start = float(c["start"])
            c_end = float(c["end"])
            fade_in_ms = int(c.get("fade_in_ms", 100))
            fade_out_ms = int(c.get("fade_out_ms", 100))

            s_idx = max(0, int(c_start * TARGET_SR))
            e_idx = min(len(audio_np), int(c_end * TARGET_SR))

            if s_idx >= e_idx:
                continue

            cut_samples = e_idx - s_idx
            fade_out_samples = min(
                int((fade_out_ms / 1000.0) * TARGET_SR), int(cut_samples * 0.48)
            )
            fade_in_samples = min(
                int((fade_in_ms / 1000.0) * TARGET_SR), int(cut_samples * 0.48)
            )

            # 1. Smooth Fade-Out from s_idx to s_idx + fade_out_samples (1.0 -> 0.0)
            if fade_out_samples > 0:
                ramp_out = 0.5 * (
                    1.0
                    + np.cos(
                        np.linspace(0, np.pi, fade_out_samples, endpoint=False)
                    )
                )
                for ch in range(audio_np.shape[1]):
                    audio_np[s_idx : s_idx + fade_out_samples, ch] *= ramp_out

            # 2. Pure silence in middle body from s_idx + fade_out_samples to e_idx - fade_in_samples
            silence_end = (
                e_idx - fade_in_samples if fade_in_samples > 0 else e_idx
            )
            if s_idx + fade_out_samples < silence_end:
                audio_np[s_idx + fade_out_samples : silence_end, :] = 0.0

            # 3. Smooth Fade-In from e_idx - fade_in_samples to e_idx (0.0 -> 1.0)
            if fade_in_samples > 0:
                ramp_in = 0.5 * (
                    1.0
                    - np.cos(
                        np.linspace(0, np.pi, fade_in_samples, endpoint=False)
                    )
                )
                for ch in range(audio_np.shape[1]):
                    audio_np[e_idx - fade_in_samples : e_idx, ch] *= ramp_in

        loaded_audio.append(audio_np)
        max_len = max(max_len, len(audio_np))

    if not loaded_audio:
        raise HTTPException(
            status_code=400, detail="Failed to load any track audio"
        )

    # Sum tracks together
    master_mix = np.zeros((max_len, 2), dtype=np.float32)
    for audio_np in loaded_audio:
        check()
        master_mix[: len(audio_np), :] += audio_np

    # Turn down only the peaks that would clip
    check()
    master_mix = peak_limiter(master_mix, threshold_db=-0.5, sample_rate=TARGET_SR)

    # Save output master mixdown WAV
    mixdown_wav = os.path.join(p_dir, "master_mixdown.wav")
    sf.write(mixdown_wav, master_mix, TARGET_SR)
    check()
    if not encode_aac:
        return mixdown_wav

    # Save AAC version with FDK-AAC
    from modules.module_ffmpeg import FFMPEG_EXE, tracked_run

    mixdown_aac = os.path.join(p_dir, "master_mixdown.aac")
    try:
        tracked_run([
            FFMPEG_EXE,
            "-y",
            "-i",
            mixdown_wav,
            "-c:a",
            "libfdk_aac",
            "-b:a",
            "256k",
            mixdown_aac,
        ], check=True)
    except Exception:
        tracked_run([
            FFMPEG_EXE,
            "-y",
            "-i",
            mixdown_wav,
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            mixdown_aac,
        ], check=False)

    return mixdown_wav


def mux_video_sync(project_id: str) -> dict:
    data = load_project_json(project_id)
    p_dir = get_project_dir(project_id)
    video_source = data.get("video_file")

    if not video_source or not os.path.exists(video_source):
        raise HTTPException(
            status_code=400,
            detail="Project does not contain a source video file",
        )

    mix_wav = render_project_mixdown(project_id)

    # Output filename in nomusic/
    from config import sanitize_filename
    os.makedirs(NOMUSIC_DIR, exist_ok=True)
    raw_base = os.path.splitext(os.path.basename(data.get("source_name", "output") or "output"))[0]
    base_name = sanitize_filename(raw_base)
    out_video = os.path.abspath(
        os.path.join(NOMUSIC_DIR, f"remuxed_{base_name}.mp4")
    )

    from modules.processor_export import execute_ffmpeg_video_export

    execute_ffmpeg_video_export(
        input_file=video_source, audio_file=mix_wav, output_file=out_video,
        output_format="mp4", video_codec="h264_nvenc", video_bitrate=None,
        audio_codec="aac", audio_bitrate="256k", skip_video_encoding=True,
        resolution="original", description="Audio Studio video",
    )

    # Also copy to project directory for browser preview
    proj_remux_video = os.path.join(p_dir, f"remuxed_{base_name}.mp4")
    shutil.copy2(out_video, proj_remux_video)

    return {
        "status": "completed",
        "output_video": out_video,
        "video_url": f"/projects/{project_id}/{os.path.basename(proj_remux_video)}",
        "filename": os.path.basename(out_video),
    }


# Backwards compatibility aliases
_execute_separation_pass_sync = execute_separation_pass_sync
_mux_video_sync = mux_video_sync
