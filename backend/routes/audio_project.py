"""
ROUTE: audio_project.py - MULTI-TRACK AUDIO PROJECT & DUBBING STUDIO

ROLE: Complete API backend for Audio Projects:
      - Project workspace management & state persistence
      - Multi-Model separation pass stacking (TIGER, Roformer, Demucs, Spleeter)
      - External voiceover/dubbing track import
      - AI Music Bleed Heatmap Scanner
      - NumPy Hann-fade mixer with look-ahead peak limiting
      - Direct video remuxing
      - Preset templates
"""
import asyncio
import json
import os
from pathlib import Path
import shutil
import sys
import time
import urllib.parse
import uuid
from typing import Any

import numpy as np
import soundfile as sf
from colorama import Fore, Style
from core.constants import (
    DEFAULT_ROFORMER_MODEL,
    DEFAULT_TIGER_OVERLAP,
    DEFAULT_TIGER_TARGET,
)
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

# Project directory
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "modules")))

from services.audio_asset_lock import audio_asset_lock
from services.audio_clip_schema import AudioClip, RegionCut

PROJECTS_DIR = os.path.abspath("projects")
PRESETS_FILE = os.path.abspath("data/project_presets.json")
os.makedirs(PROJECTS_DIR, exist_ok=True)
os.makedirs("data", exist_ok=True)

from services.audio_project_service import (
    _execute_separation_pass_sync,
    _mux_video_sync,
    compute_audio_peaks,
    get_project_dir,
    load_project_json,
    render_project_mixdown,
    save_project_json,
)

router = APIRouter(prefix="/api/project", tags=["audio_project"])


# -------------------------------------------------------------
# PYDANTIC SCHEMAS
# -------------------------------------------------------------

class TimeCut(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    start: float = Field(ge=0)
    end: float = Field(ge=0)


class TrackState(BaseModel):
    # Asset locations and generated metadata belong to the server. Ignore those
    # fields in legacy full-track payloads rather than persisting client paths.
    model_config = ConfigDict(allow_inf_nan=False)
    id: str
    name: str | None = None
    color: str | None = None
    volume: float = Field(default=1.0, ge=0, le=1.5)
    pan: float = Field(default=0.0, ge=-1, le=1)
    muted: bool = False
    solo: bool = False
    cuts: list[RegionCut] = []
    clips: list[AudioClip] | None = None
    timeline_duration: float | None = Field(default=None, ge=0)
    # Cut-time edits (remove time from every stem and the video), in edit order.
    time_cuts: list[TimeCut] | None = None
    # Which registered audio file the track plays; null means the original.
    audio_version: str | None = None


class ProjectSaveRequest(BaseModel):
    project_name: str | None = None
    tracks: list[TrackState]


class RunPassRequest(BaseModel):
    pass_name: str
    model: str  # "tiger", "roformer", "demucs", "spleeter"
    roformer_model: str | None = DEFAULT_ROFORMER_MODEL
    tiger_target: str | None = DEFAULT_TIGER_TARGET
    tiger_overlap: int | None = DEFAULT_TIGER_OVERLAP
    demucs_stems: int | None = 4  # 2 or 4
    spleeter_stems: int | None = 2  # 2, 4, or 5


class ScanBleedRequest(BaseModel):
    track_id: str
    min_confidence: float | None = 0.5


class SavePresetRequest(BaseModel):
    name: str
    description: str | None = ""
    settings: dict[str, Any]


# -------------------------------------------------------------
# PROJECT CRUD & MANAGEMENT
# -------------------------------------------------------------

@router.get("/stream-video")
@router.get("/stream-audio")
async def stream_project_media(file: str | None = None, path: str | None = None):
    """Streams reference video/audio with HTTP byte-range support."""
    target = file or path
    if not target:
        raise HTTPException(status_code=400, detail="Missing file parameter")

    raw_path = target.strip().strip('"').strip("'")
    if raw_path.startswith("file:///"):
        raw_path = raw_path[8:]
    elif raw_path.startswith("file://"):
        raw_path = raw_path[7:]

    candidates = [raw_path]
    try:
        unquoted = urllib.parse.unquote(raw_path)
        if unquoted != raw_path:
            candidates.append(unquoted)
    except Exception:
        pass

    clean_path = None
    project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

    for cand in candidates:
        cand_abs = os.path.abspath(os.path.normpath(cand))
        if os.path.isfile(cand_abs):
            clean_path = cand_abs
            break
        rel_cand = os.path.abspath(os.path.join(project_root, cand))
        if os.path.isfile(rel_cand):
            clean_path = rel_cand
            break

    if not clean_path:
        raise HTTPException(status_code=404, detail=f"Media file not found: {raw_path}")

    # SECURITY: only serve files from allowed project directories
    from core.constants import DOWNLOAD_DIR, NOMUSIC_DIR
    _allowed = [
        NOMUSIC_DIR,
        DOWNLOAD_DIR,
        os.path.abspath("uploads"),
        os.path.abspath("projects"),
    ]
    resolved = Path(clean_path).resolve()
    if not any(resolved.is_relative_to(Path(root).resolve()) for root in _allowed):
        raise HTTPException(status_code=403, detail="Access to this path is not allowed")

    ext = os.path.splitext(clean_path)[1].lower()
    media_types = {
        '.mp4': 'video/mp4',
        '.mkv': 'video/x-matroska',
        '.webm': 'video/webm',
        '.mov': 'video/quicktime',
        '.avi': 'video/x-msvideo',
        '.wav': 'audio/wav',
        '.mp3': 'audio/mpeg',
        '.aac': 'audio/aac',
        '.flac': 'audio/flac',
        '.ogg': 'audio/ogg'
    }
    media_types.update({
        '.m4a': 'audio/mp4', '.wma': 'audio/x-ms-wma',
        '.opus': 'audio/ogg', '.aif': 'audio/aiff', '.aiff': 'audio/aiff',
        '.m4v': 'video/mp4', '.mpeg': 'video/mpeg', '.mpg': 'video/mpeg',
        '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv', '.ts': 'video/mp2t',
    })
    if ext not in media_types:
        raise HTTPException(status_code=403, detail="Only media files can be streamed")
    media_type = media_types[ext]
    filename = os.path.basename(clean_path)
    encoded_filename = urllib.parse.quote(filename)

    return FileResponse(
        path=clean_path,
        media_type=media_type,
        headers={
            "Accept-Ranges": "bytes",
            "Content-Disposition": f"inline; filename*=UTF-8''{encoded_filename}",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "*",
            "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length, Content-Type",
        }
    )


@router.get("")
@router.get("/")
@router.get("s")
async def list_projects():
    """List all audio projects."""
    projects = []
    for pid in os.listdir(PROJECTS_DIR):
        p_dir = os.path.join(PROJECTS_DIR, pid)
        if os.path.isdir(p_dir):
            p_json = os.path.join(p_dir, "project.json")
            if os.path.exists(p_json):
                try:
                    with open(p_json, "r", encoding="utf-8") as f:
                        data = json.load(f)
                        projects.append({
                            "id": data.get("id", pid),
                            "name": data.get("name", "Untitled Project"),
                            "created_at": data.get("created_at", 0),
                            "updated_at": data.get("updated_at", 0),
                            "source_name": data.get("source_name", ""),
                            "duration": data.get("duration", 0),
                            "track_count": len(data.get("tracks", [])),
                            "has_video": bool(data.get("video_file"))
                        })
                except Exception:
                    pass
    projects.sort(key=lambda x: x.get("updated_at", 0), reverse=True)
    return {"projects": projects}


@router.delete("/{project_id}")
@router.post("/{project_id}/delete")
async def delete_project(project_id: str):
    """Deletes an entire audio project workspace."""
    p_dir = os.path.join(PROJECTS_DIR, project_id)
    if Path(p_dir).resolve().parent != Path(PROJECTS_DIR).resolve() or Path(p_dir).name != project_id:
        raise HTTPException(status_code=400, detail="Invalid project ID")
    if os.path.exists(p_dir):
        try:
            from services.studio_export_jobs import get_manager
            await asyncio.to_thread(get_manager().delete_project_workspace, project_id, p_dir)
            return {"success": True, "message": f"Project {project_id} deleted successfully"}
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to delete project directory: {e!s}")
    else:
        raise HTTPException(status_code=404, detail="Project not found")


@router.post("/create")
async def create_project(
    project_name: str = Form("New Audio Project"),
    file: UploadFile | None = File(None),
    library_path: str | None = Form(None),
    duration: float | None = Form(None)
):
    """Creates a new Audio Studio Project workspace."""
    from modules.module_ffmpeg import FFMPEG_EXE, get_file_metadata, tracked_run

    project_id = str(uuid.uuid4())[:12]
    p_dir = get_project_dir(project_id)
    stems_dir = os.path.join(p_dir, "stems")
    os.makedirs(stems_dir, exist_ok=True)

    source_path = None
    original_filename = ""
    is_video = False

    if file and hasattr(file, 'filename') and file.filename:
        original_filename = file.filename
        ext = os.path.splitext(file.filename)[1]
        raw_source = os.path.join(p_dir, f"source_raw{ext}")
        with open(raw_source, "wb") as buffer:
            buffer.write(await file.read())
        source_path = raw_source
    elif library_path and os.path.exists(library_path):
        original_filename = os.path.basename(library_path)
        ext = os.path.splitext(library_path)[1]
        raw_source = os.path.join(p_dir, f"source_raw{ext}")
        shutil.copy2(library_path, raw_source)
        source_path = raw_source
    else:
        raise HTTPException(status_code=400, detail="No valid file or library path provided")

    metadata = get_file_metadata(source_path)
    is_video = metadata.get("is_video", False)
    total_duration = metadata.get("duration", 0)
    if total_duration == "N/A" or not total_duration:
        total_duration = 30.0
    else:
        try:
            total_duration = float(total_duration)
        except Exception:
            total_duration = 30.0

    if duration and float(duration) > 0:
        total_duration = min(total_duration, float(duration))

    # Extract clean source 44.1kHz stereo WAV
    source_wav = os.path.join(p_dir, "source.wav")
    extract_cmd = [FFMPEG_EXE, "-y", "-i", source_path]
    if duration and float(duration) > 0:
        extract_cmd.extend(["-t", str(duration)])
    extract_cmd.extend(["-vn", "-ac", "2", "-ar", "44100", source_wav])
    tracked_run(extract_cmd, check=True)

    video_rel_path = None
    if is_video:
        video_rel_path = f"/projects/{project_id}/{os.path.basename(source_path)}"

    # Initial original source track
    initial_tracks = [
        {
            "id": f"tr_source_{uuid.uuid4().hex[:6]}",
            "name": f"📼 [Original] {original_filename or 'Source Audio'}",
            "model": "source",
            "stem_type": "original",
            "file_path": source_wav,
            "audio_url": f"/projects/{project_id}/source.wav",
            "color": "#38bdf8",
            "volume": 1.0,
            "muted": False,
            "solo": False,
            "cuts": [],
            "bleed_regions": [],
            "peaks": compute_audio_peaks(source_wav)
        }
    ]

    # Initial project state
    project_data = {
        "id": project_id,
        "name": project_name,
        "source_name": original_filename,
        "source_raw": source_path,
        "source_wav": source_wav,
        "video_file": source_path if is_video else None,
        "video_url": video_rel_path,
        "is_video": is_video,
        "duration": total_duration,
        "created_at": time.time(),
        "updated_at": time.time(),
        "passes": [],
        "tracks": initial_tracks
    }

    save_project_json(project_id, project_data)
    print(f"{Fore.GREEN}[Audio Studio] Created Project '{project_name}' (ID: {project_id}) with initial Source track & precomputed peaks.{Style.RESET_ALL}")

    return {"project": project_data}


@router.get("/{project_id}")
async def get_project(project_id: str):
    """Retrieve full project details with precomputed waveform peaks."""
    data = load_project_json(project_id)
    changed = False

    # Ensure source track is always present as reference
    has_orig = any(t.get("stem_type") == "original" for t in data.get("tracks", []))
    if not has_orig and data.get("source_wav") and os.path.exists(data.get("source_wav")):
        orig_track = {
            "id": f"tr_source_{project_id[:6]}",
            "name": f"📼 [Original] {data.get('source_name') or 'Source Audio'}",
            "model": "source",
            "stem_type": "original",
            "file_path": data.get("source_wav"),
            "audio_url": f"/projects/{project_id}/source.wav",
            "color": "#38bdf8",
            "volume": 1.0,
            "muted": False,
            "solo": False,
            "cuts": [],
            "bleed_regions": [],
            "peaks": compute_audio_peaks(data.get("source_wav"))
        }
        data.setdefault("tracks", []).insert(0, orig_track)
        changed = True

    # Precompute / backfill missing peaks for all tracks
    for t in data.get("tracks", []):
        if not t.get("peaks") or not t["peaks"].get("min") or len(t["peaks"]["min"]) == 0:
            fp = t.get("file_path")
            if fp and os.path.exists(fp):
                t["peaks"] = compute_audio_peaks(fp)
                changed = True

    if changed:
        save_project_json(project_id, data)

    return {"project": data}


@router.post("/{project_id}/expand-full-duration")
async def expand_full_duration(project_id: str):
    """Re-extracts source audio to the 100% full duration of the raw media file."""
    from modules.module_ffmpeg import FFMPEG_EXE, get_audio_duration, tracked_run

    p_dir = get_project_dir(project_id)
    data = load_project_json(project_id)
    source_raw = data.get("source_raw")

    if not source_raw or not os.path.exists(source_raw):
        raise HTTPException(status_code=400, detail="Raw media file not found on disk")

    full_dur = get_audio_duration(source_raw)
    if not full_dur or full_dur <= 0:
        raise HTTPException(status_code=400, detail="Could not determine media duration")

    source_wav = os.path.join(p_dir, "source.wav")
    extract_cmd = [FFMPEG_EXE, "-y", "-i", source_raw, "-vn", "-ac", "2", "-ar", "44100", source_wav]
    tracked_run(extract_cmd, check=True)

    data["duration"] = float(full_dur)
    save_project_json(project_id, data)
    print(f"{Fore.GREEN}[Audio Studio] Expanded Project '{data.get('name')}' to full duration: {full_dur:.2f}s{Style.RESET_ALL}")
    return {"project": data, "duration": full_dur}


@router.delete("/{project_id}/track/{track_id}")
async def delete_project_track(project_id: str, track_id: str):
    """Deletes a track from the project and removes its stem file from disk."""
    data = load_project_json(project_id)
    tracks = data.get("tracks", [])
    target = next((t for t in tracks if t["id"] == track_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Track not found in project")

    if any(c.get('source_track_id') == track_id for t in tracks if t['id'] != track_id for c in t.get('clips') or []):
        raise HTTPException(status_code=409, detail="This track supplies audio to clips on another track. Remove those clips first.")

    # Delete generated or imported stems and their normalized versions, but never source_wav
    source_wav = os.path.abspath(data.get("source_wav") or "")
    project_root = Path(get_project_dir(project_id)).resolve()
    paths = {p for p in [target.get("file_path"), *(v.get("file_path") for v in (target.get("audio_versions") or {}).values())] if p}
    if any(not Path(p).resolve().is_relative_to(project_root) for p in paths):
        raise HTTPException(status_code=403, detail="Track audio is outside this project")
    with audio_asset_lock:
        for path in paths:
            if os.path.abspath(path) == source_wav or not os.path.exists(path):
                continue
            try:
                os.remove(path)
                print(f"[Audio Studio] Removed stem file from disk: {path}")
            except Exception as e:
                print(f"Warning: Could not remove stem file {path}: {e}")

    data["tracks"] = [t for t in tracks if t["id"] != track_id]
    data["updated_at"] = time.time()
    save_project_json(project_id, data)
    return {"status": "deleted", "track_id": track_id, "project": data}


ORIGINAL_AUDIO = "original"


def _use_audio_version(track: dict, version_id: str) -> None:
    """Point a track at one of its server-registered audio files."""
    version = track["audio_versions"][version_id]
    track["file_path"] = version["file_path"]
    track["audio_url"] = version["audio_url"]
    track["peaks"] = version.get("peaks") or compute_audio_peaks(version["file_path"])
    if version_id == ORIGINAL_AUDIO:
        track.pop("audio_version", None)
    else:
        track["audio_version"] = version_id


@router.post("/{project_id}/track/{track_id}/normalize")
async def normalize_track(
    project_id: str,
    track_id: str,
    target_peak_db: float = -0.5,
    mode: str = "peak",
    target_lufs: float = -14.0,
):
    """Normalizes track audio by sample peak (-0.5 dB) or integrated loudness (LUFS).

    The original file is never changed: the result is a separate audio version of the
    track, so undo can switch back to it (see ``audio_version`` in save-state).
    """
    data = load_project_json(project_id)
    track = next((t for t in data.get("tracks", []) if t["id"] == track_id), None)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")

    versions = track.get("audio_versions") or {}
    original = versions.get(ORIGINAL_AUDIO) or {
        "file_path": track.get("file_path"), "audio_url": track.get("audio_url"), "peaks": track.get("peaks"),
    }
    file_path = original["file_path"]
    if not file_path or not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="Track audio file not found on disk")

    if mode not in ("peak", "lufs"):
        raise HTTPException(status_code=400, detail="mode must be 'peak' or 'lufs'")

    # Always made from the original, so repeating it reuses the file instead of piling up copies.
    target = target_lufs if mode == "lufs" else target_peak_db
    version_id = f"{mode}_{target:g}".replace(".", "p")
    source = Path(file_path)
    output = source.with_name(f"{source.stem}_{version_id}{source.suffix}")
    label = f"{target_lufs} LUFS" if mode == "lufs" else f"Peak: {target_peak_db} dBFS"

    def _do_normalize():
        with audio_asset_lock:
            info = sf.info(file_path)
            audio_np, sr = sf.read(file_path, dtype='float32')
            if not audio_np.size or np.max(np.abs(audio_np)) < 1e-6:
                return None  # silence has nothing to normalize
            temp_path = source.with_name(f".norm_{uuid.uuid4().hex}{source.suffix}")
            try:
                if mode == "lufs":
                    from modules.module_ffmpeg import FFMPEG_EXE, tracked_run
                    orig_rms = float(np.sqrt(np.mean(np.square(audio_np))))
                    tracked_run([
                        FFMPEG_EXE, "-y", "-loglevel", "error",
                        "-i", file_path,
                        "-af", f"loudnorm=I={target_lufs}:TP=-1.0:LRA=11",
                        "-ar", str(info.samplerate),
                        str(temp_path),
                    ], check=True)
                    new_audio, _ = sf.read(str(temp_path), dtype='float32')
                    new_rms = float(np.sqrt(np.mean(np.square(new_audio)))) if new_audio.size else 0.0
                    gain = new_rms / orig_rms
                else:
                    gain = 10.0 ** (target_peak_db / 20.0) / float(np.max(np.abs(audio_np)))
                    sf.write(str(temp_path), audio_np * gain, sr, subtype=info.subtype, format=info.format)
                os.replace(str(temp_path), str(output))
                return float(gain)
            finally:
                temp_path.unlink(missing_ok=True)

    version = versions.get(version_id)
    fresh = version and os.path.exists(version["file_path"]) and os.path.getmtime(version["file_path"]) >= os.path.getmtime(file_path)
    if not fresh:
        gain_factor = await asyncio.to_thread(_do_normalize)
        if gain_factor is None:
            return {"status": "normalized", "mode": mode, "gain_factor": 1.0, "project": data}
        version = {
            "file_path": str(output),
            "audio_url": f"{(original['audio_url'] or '').rpartition('/')[0]}/{urllib.parse.quote(output.name)}",
            "peaks": await asyncio.to_thread(compute_audio_peaks, str(output)),
            "gain": gain_factor,
        }
    # Audio processing yields to other edits; update only the audio version in
    # the latest project instead of writing the pre-normalization snapshot back.
    data = load_project_json(project_id)
    track = next((t for t in data.get("tracks", []) if t["id"] == track_id), None)
    if not track:
        raise HTTPException(status_code=404, detail="Track was deleted during normalization")
    track["audio_versions"] = {ORIGINAL_AUDIO: original, **(track.get("audio_versions") or {}), version_id: version}
    _use_audio_version(track, version_id)
    data["updated_at"] = time.time()
    save_project_json(project_id, data)
    print(f"[Audio Studio] Normalized track '{track.get('name')}' ({label} -> Gain: {version['gain']:.2f}x)")
    return {"status": "normalized", "mode": mode, "gain_factor": version["gain"], "project": data}


@router.get("/{project_id}/loudness")
async def measure_project_loudness(project_id: str):
    """Integrated loudness (LUFS) and true peak of every track, measured with ffmpeg's EBU R128 filter."""
    import re
    data = load_project_json(project_id)
    tracks = data.get("tracks", [])

    def _measure_all():
        from modules.module_ffmpeg import FFMPEG_EXE
        from services.process_manager import tracked_run
        results = []
        for track in tracks:
            path = track.get("file_path")
            entry = {"track_id": track.get("id"), "name": track.get("name"), "lufs": None, "peak_db": None}
            if path and os.path.exists(path):
                try:
                    proc = tracked_run(
                        [FFMPEG_EXE, "-nostats", "-hide_banner", "-i", path,
                         "-af", "ebur128=peak=true", "-f", "null", "-"],
                        capture_output=True, text=True, encoding="utf-8", errors="replace",
                    )
                    summary = (proc.stderr or "").split("Summary:")[-1]
                    loud = re.search(r"I:\s+(-?[\d.]+|-inf)\s+LUFS", summary)
                    peak = re.search(r"Peak:\s+(-?[\d.]+|-inf)\s+dBFS", summary)
                    if loud and loud.group(1) != "-inf":
                        entry["lufs"] = float(loud.group(1))
                    if peak and peak.group(1) != "-inf":
                        entry["peak_db"] = float(peak.group(1))
                except Exception as exc:  # a failing track should not hide the others
                    entry["error"] = str(exc)
            results.append(entry)
        return results

    return {"tracks": await asyncio.to_thread(_measure_all)}


# -------------------------------------------------------------
# MULTI-MODEL SEPARATION PASS STACKING
# -------------------------------------------------------------

@router.post("/{project_id}/run-pass")
async def run_separation_pass(project_id: str, payload: RunPassRequest):
    """
    Executes a separation model pass on a worker thread and stacks the extracted stems as project tracks.
    """
    updated_data, new_tracks = await asyncio.to_thread(_execute_separation_pass_sync, project_id, payload)
    return {"project": updated_data, "new_tracks": new_tracks}


# -------------------------------------------------------------
# EXTERNAL DUBBING & VOICEOVER IMPORT
# -------------------------------------------------------------

@router.post("/{project_id}/import-track")
async def import_external_track(
    project_id: str,
    file: UploadFile = File(...),
    track_name: str = Form("🎙️ External Dub / Voiceover")
):
    """Import an external audio file (e.g. translated dubbing) as a synchronized stem track."""
    data = load_project_json(project_id)
    p_dir = get_project_dir(project_id)
    stems_dir = os.path.join(p_dir, "stems")

    track_id = f"tr_{uuid.uuid4().hex[:8]}"
    ext = os.path.splitext(file.filename)[1] or ".wav"
    dest_filename = f"import_{track_id}{ext}"
    dest_path = os.path.join(stems_dir, dest_filename)

    with open(dest_path, "wb") as buffer:
        buffer.write(await file.read())

    # Convert to standard 44.1kHz WAV if not WAV
    final_wav_path = dest_path
    if not dest_path.lower().endswith(".wav"):
        final_wav_path = os.path.join(stems_dir, f"import_{track_id}.wav")
        from modules.module_ffmpeg import FFMPEG_EXE, tracked_run
        await asyncio.to_thread(tracked_run, [FFMPEG_EXE, "-y", "-i", dest_path, "-ar", "44100", "-ac", "2", final_wav_path], check=True)

    peaks = await asyncio.to_thread(compute_audio_peaks, final_wav_path)

    new_track = {
        "id": track_id,
        "name": track_name,
        "model": "external",
        "stem_type": "voiceover",
        "file_path": final_wav_path,
        "audio_url": f"/projects/{project_id}/stems/{os.path.basename(final_wav_path)}",
        "color": "#10b981", # Emerald
        "volume": 1.0,
        "muted": False,
        "solo": False,
        "cuts": [],
        "bleed_regions": [],
        "peaks": peaks
    }

    data = load_project_json(project_id)
    data.setdefault("tracks", []).append(new_track)
    data["updated_at"] = time.time()
    save_project_json(project_id, data)

    return {"project": data, "track": new_track}


# -------------------------------------------------------------
# AI MUSIC BLEED SCANNER
# -------------------------------------------------------------

@router.post("/{project_id}/scan-bleed")
async def scan_track_bleed(project_id: str, payload: ScanBleedRequest):
    """Scans a stem track for residual background music bleed."""
    from modules.module_bleed_detector import detect_music_bleed
    data = load_project_json(project_id)

    track = next((t for t in data.get("tracks", []) if t["id"] == payload.track_id), None)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")

    audio_path = track["file_path"]
    if not os.path.exists(audio_path):
        raise HTTPException(status_code=404, detail="Track audio file missing")

    regions = await asyncio.to_thread(detect_music_bleed, audio_path, min_confidence=payload.min_confidence or 0.5)
    data = load_project_json(project_id)
    track = next((t for t in data.get("tracks", []) if t["id"] == payload.track_id), None)
    if not track:
        raise HTTPException(status_code=404, detail="Track was deleted during scanning")
    track["bleed_regions"] = regions
    save_project_json(project_id, data)

    return {"track_id": payload.track_id, "bleed_regions": regions}


# -------------------------------------------------------------
# SAVE PROJECT STATE (VOLUMES, MUTES, CUTS)
# -------------------------------------------------------------

@router.post("/{project_id}/save-state")
async def save_project_state(project_id: str, payload: ProjectSaveRequest):
    """Persists track volumes, mute/solo states, and cut regions."""
    data = load_project_json(project_id)
    if payload.project_name:
        data["name"] = payload.project_name

    # Update tracks list
    updated_tracks_dict = {t.id: t.model_dump(exclude_unset=True, exclude_none=True) for t in payload.tracks}
    known_ids = {tr["id"] for tr in data.get("tracks", [])}
    if len(updated_tracks_dict) != len(payload.tracks) or not set(updated_tracks_dict).issubset(known_ids):
        raise HTTPException(status_code=400, detail="Unknown or duplicate track IDs")
    for track in payload.tracks:
        if track.clips is not None:
            if len({c.id for c in track.clips}) != len(track.clips):
                raise HTTPException(status_code=400, detail="Duplicate clip IDs")
            for clip in track.clips:
                if clip.source_track_id not in known_ids or clip.source_start + clip.duration > clip.source_duration + .001:
                    raise HTTPException(status_code=400, detail="Invalid clip source or trim bounds")
    for tr in data.get("tracks", []):
        if tr["id"] in updated_tracks_dict:
            overlay = updated_tracks_dict[tr["id"]]
            overlay.pop("audio_version", None)
            tr.update(overlay)
            state = next(t for t in payload.tracks if t.id == tr['id'])
            if 'audio_version' in state.model_fields_set:
                wanted = state.audio_version or ORIGINAL_AUDIO
                if wanted != (tr.get("audio_version") or ORIGINAL_AUDIO):
                    if wanted not in (tr.get("audio_versions") or {}):
                        raise HTTPException(status_code=400, detail="Unknown audio version")
                    _use_audio_version(tr, wanted)
            if 'clips' in state.model_fields_set and state.clips is None:
                tr.pop('clips', None)  # Undo can return to legacy full-source playback.
                tr.pop('timeline_duration', None)

    data["updated_at"] = time.time()
    save_project_json(project_id, data)
    return {"status": "saved", "project": data}


# -------------------------------------------------------------
# NUMPY HANN-FADE MIXER & PEAK LIMITER
# -------------------------------------------------------------

@router.post("/{project_id}/render-mix")
async def render_mix(project_id: str):
    """Renders the master audio mixdown from all active tracks."""
    mix_wav = await asyncio.to_thread(render_project_mixdown, project_id)
    return {
        "status": "ready",
        "mixdown_wav": f"/projects/{project_id}/master_mixdown.wav",
        "mixdown_aac": f"/projects/{project_id}/master_mixdown.aac",
        "filename": "master_mixdown.wav"
    }


@router.post("/{project_id}/render")
async def render_project(project_id: str):
    """Start rendering the mix as MP3 (and MP4 with the video cut to match)."""
    load_project_json(project_id)  # 404 for unknown projects
    from services.studio_render import start_render
    return {"job_id": start_render(project_id)}


@router.get("/render/{job_id}")
async def render_status(job_id: str):
    from services.studio_render import get_job
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Unknown render job")
    return job


# -------------------------------------------------------------
# VIDEO REMUXING
# -------------------------------------------------------------

@router.post("/{project_id}/mux-video")
async def mux_video(project_id: str):
    """Remuxes the master mixdown audio back with the original video without re-encoding."""
    res = await asyncio.to_thread(_mux_video_sync, project_id)
    return res


# -------------------------------------------------------------
# PRESET TEMPLATES
# -------------------------------------------------------------

@router.get("/presets/list")
async def list_presets():
    """List saved mixing templates."""
    if not os.path.exists(PRESETS_FILE):
        return {"presets": [
            {
                "id": "cartoon_dub_master",
                "name": "🎬 Cartoon Dubbing Master",
                "description": "TIGER Sound Effects + External Voiceover + 150ms Hann Fades (Music Muted)",
                "models": ["tiger", "external"]
            },
            {
                "id": "film_sfx_focus",
                "name": "🎥 MSST Film SFX & Dialogue",
                "description": "MSST 14.84 SDR + TIGER Foley (Clean Action Track)",
                "models": ["roformer", "tiger"]
            }
        ]}
    with open(PRESETS_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


@router.post("/presets/save")
async def save_preset(payload: SavePresetRequest):
    """Save a project configuration as a reusable template."""
    presets = []
    if os.path.exists(PRESETS_FILE):
        try:
            with open(PRESETS_FILE, "r", encoding="utf-8") as f:
                presets = json.load(f).get("presets", [])
        except Exception:
            pass

    preset_id = str(uuid.uuid4())[:8]
    presets.append({
        "id": preset_id,
        "name": payload.name,
        "description": payload.description,
        "settings": payload.settings
    })

    with open(PRESETS_FILE, "w", encoding="utf-8") as f:
        json.dump({"presets": presets}, f, indent=2)

    return {"status": "saved", "preset_id": preset_id}
