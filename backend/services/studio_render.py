"""Audio Studio "Render": one mixed result as MP4 (video cut to match) and MP3.

Cut-time edits are stored on every track as ``time_cuts``: an ordered list of
``{start, end}`` ranges, each in timeline seconds *at the moment it was cut*
(later cuts see the already-shortened timeline). Replaying them on the source
video gives the parts of the video to keep.
"""
from __future__ import annotations

import os
import re
import subprocess
import threading
import time
import uuid

from core.constants import NOMUSIC_DIR

MP3_BITRATE = "192k"
_jobs: dict[str, dict] = {}
_jobs_lock = threading.Lock()


def project_time_cuts(tracks: list[dict]) -> list[dict]:
    """Every track carries the same list; tracks added later may have none."""
    best: list[dict] = []
    for track in tracks or []:
        cuts = track.get("time_cuts") or []
        if len(cuts) > len(best):
            best = cuts
    return best


def keep_segments(time_cuts: list[dict], total: float) -> list[tuple[float, float]]:
    """Source ranges that survive the cuts, in playback order."""
    segments = [(0.0, float(total))]
    for cut in time_cuts or []:
        a, b = sorted((float(cut["start"]), float(cut["end"])))
        if b - a < 0.001:
            continue
        out, t = [], 0.0
        for s, e in segments:
            length = e - s
            lo, hi = max(a, t), min(b, t + length)
            if hi <= lo:  # cut does not touch this segment
                out.append((s, e))
            else:
                if lo > t:
                    out.append((s, s + (lo - t)))
                if hi < t + length:
                    out.append((s + (hi - t), e))
            t += length
        segments = [(s, e) for s, e in out if e - s > 0.0005]
    return segments


def safe_stem(name: str) -> str:
    stem = os.path.splitext(os.path.basename(name or "studio"))[0]
    return re.sub(r'[<>:"/\\|?*]+', "_", stem).strip() or "studio"


def _probe_duration(path: str) -> float:
    from module_ffmpeg import FFPROBE_EXE
    out = subprocess.run(
        [FFPROBE_EXE, "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", path],
        capture_output=True, text=True, timeout=60,
    )
    return float(out.stdout.strip())


def video_cut_args(segments: list[tuple[float, float]]) -> list[str]:
    """filter_complex that keeps ``segments`` of input 0's video, frame exact."""
    parts = [f"[0:v]trim=start={s:.6f}:end={e:.6f},setpts=PTS-STARTPTS[v{i}]"
             for i, (s, e) in enumerate(segments)]
    joined = "".join(f"[v{i}]" for i in range(len(segments)))
    parts.append(f"{joined}concat=n={len(segments)}:v=1:a=0[vout]")
    return ["-filter_complex", ";".join(parts), "-map", "[vout]"]


def _video_codec_args() -> list[str]:
    from module_ffmpeg import get_nvenc_device_ids, resolve_h264_video_codec
    codec = resolve_h264_video_codec("h264_nvenc")
    if codec == "h264_nvenc" and get_nvenc_device_ids():
        return ["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "19", "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p"]


def _run_ffmpeg(cmd: list[str], total: float, on_progress) -> None:
    proc = subprocess.Popen(cmd + ["-progress", "pipe:1", "-nostats"], stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
    err_tail: list[str] = []
    reader = threading.Thread(target=lambda: err_tail.extend(proc.stderr.readlines()[-15:]), daemon=True)
    reader.start()
    for line in proc.stdout:
        if line.startswith("out_time_us=") and total > 0:
            try:
                on_progress(min(1.0, int(line.split("=", 1)[1]) / 1e6 / total))
            except ValueError:
                pass
    proc.wait()
    reader.join(timeout=5)
    if proc.returncode != 0:
        raise RuntimeError("ffmpeg failed: " + "".join(err_tail)[-600:])


def render_outputs(project_id: str, on_progress=lambda stage, p: None) -> dict:
    from module_ffmpeg import FFMPEG_EXE
    from services.audio_project_service import load_project_json, render_project_mixdown

    data = load_project_json(project_id)
    on_progress("mix", 0.0)
    mix_wav = render_project_mixdown(project_id, project_data=data, encode_aac=False)
    mix_len = _probe_duration(mix_wav)
    base = safe_stem(data.get("source_name") or data.get("name"))
    os.makedirs(NOMUSIC_DIR, exist_ok=True)
    result: dict = {"files": []}

    on_progress("mp3", 0.0)
    mp3 = os.path.abspath(os.path.join(NOMUSIC_DIR, f"{base}_studio.mp3"))
    _run_ffmpeg([FFMPEG_EXE, "-y", "-hide_banner", "-i", mix_wav, "-c:a", "libmp3lame",
                 "-b:a", MP3_BITRATE, mp3], mix_len, lambda p: on_progress("mp3", p))
    result["mp3"] = mp3
    result["files"].append(mp3)

    video = data.get("video_file")
    if video and os.path.exists(video):
        on_progress("video", 0.0)
        cuts = project_time_cuts(data.get("tracks", []))
        out = os.path.abspath(os.path.join(NOMUSIC_DIR, f"{base}_studio.mp4"))
        cmd = [FFMPEG_EXE, "-y", "-hide_banner", "-i", video, "-i", mix_wav]
        if cuts:
            segments = keep_segments(cuts, _probe_duration(video))
            if not segments:
                raise RuntimeError("Every part of the video was cut")
            length = sum(e - s for s, e in segments)
            cmd += video_cut_args(segments) + _video_codec_args()
        else:
            length = min(_probe_duration(video), mix_len)
            cmd += ["-map", "0:v:0", "-c:v", "copy"]
        # Pad or trim the mix so sound and picture end together.
        cmd += ["-map", "1:a:0", "-af", "apad", "-c:a", "aac", "-b:a", "256k",
                "-t", f"{length:.6f}", "-movflags", "+faststart", out]
        _run_ffmpeg(cmd, length, lambda p: on_progress("video", p))
        result["mp4"] = out
        result["files"].append(out)
        result["video_cut"] = bool(cuts)
    on_progress("done", 1.0)
    return result


def start_render(project_id: str) -> str:
    job_id = uuid.uuid4().hex[:12]
    job = {"id": job_id, "project_id": project_id, "status": "running", "stage": "mix",
           "progress": 0.0, "started_at": time.time(), "result": None, "error": None}
    with _jobs_lock:
        _jobs[job_id] = job

    weights = {"mix": (0.0, 0.25), "mp3": (0.25, 0.1), "video": (0.35, 0.65), "done": (1.0, 0.0)}

    def progress(stage: str, p: float) -> None:
        start, span = weights.get(stage, (0.0, 0.0))
        job["stage"] = stage
        job["progress"] = round(start + span * p, 4)

    def run() -> None:
        try:
            job["result"] = render_outputs(project_id, progress)
            job["status"] = "completed"
        except Exception as exc:  # reported to the UI
            job["status"] = "failed"
            job["error"] = getattr(exc, "detail", None) or str(exc)
        job["finished_at"] = time.time()

    threading.Thread(target=run, daemon=True, name=f"studio-render-{job_id}").start()
    return job_id


def get_job(job_id: str) -> dict | None:
    return _jobs.get(job_id)

