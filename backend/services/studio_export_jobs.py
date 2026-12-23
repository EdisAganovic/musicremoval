"""Persisted, sequential audio export jobs with isolated mix snapshots."""
import copy
import json
import os
from pathlib import Path
import shutil
import subprocess
import threading
import time
import uuid
from functools import lru_cache
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from services.audio_asset_lock import audio_asset_lock
from services.audio_clip_schema import AudioClip


class CutOverlay(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    id: str = ""
    start: float = Field(ge=0)
    end: float = Field(ge=0)
    fade_in_ms: int = Field(default=100, ge=0)
    fade_out_ms: int = Field(default=100, ge=0)
    cut_type: Literal["silence", "delete"] = "silence"
    deleted: bool = False
    label: str = "Silenced Region"

    @model_validator(mode="after")
    def ordered(self):
        if self.end < self.start:
            raise ValueError("Cut end must follow its start")
        return self


class TrackOverlay(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    id: str
    name: str | None = None
    volume: float = Field(default=1, ge=0, le=1.5)
    pan: float = Field(default=0, ge=-1, le=1)
    muted: bool = False
    solo: bool = False
    cuts: list[CutOverlay] | None = None
    clips: list[AudioClip] | None = None
    timeline_duration: float | None = Field(default=None, ge=0)


class ExportJobCreate(BaseModel):
    project_id: str = Field(pattern=r"^[A-Za-z0-9_-]+$", max_length=128)
    format: Literal["mp3", "aac", "wav"]
    bitrate: Literal[128, 192, 256, 320] = 256
    trim_silence: bool = False
    tracks: list[TrackOverlay] | None = None


class JobCancelled(Exception):
    pass


TERMINAL = {"completed", "cancelled", "failed"}


class StudioExportManager:
    def __init__(self, jobs_file=None, projects_dir=None):
        self.jobs_file = Path(jobs_file or "data/studio_export_jobs.json").resolve()
        self.projects_dir = Path(projects_dir or "projects").resolve()
        self.lock = threading.RLock()
        self.condition = threading.Condition(self.lock)
        self.deleting_projects = set()
        self.worker = None
        self.events = {}
        self.jobs = []
        if self.jobs_file.exists():
            try:
                data = json.loads(self.jobs_file.read_text(encoding="utf-8"))
                self.jobs = data.get("jobs", []) if isinstance(data, dict) else []
            except (json.JSONDecodeError, OSError, KeyError, TypeError) as exc:
                print(f"[StudioExportManager] Warning: failed to load {self.jobs_file}: {exc}")
                self.jobs = []
            for job in self.jobs:
                job["ready"] = False
                if job["status"] in {"running", "cancelling"}:
                    job.update(status="cancelled", stage="Interrupted by server restart", snapshot=None)
                    self._cleanup_copies(job, retain_export=False)
                elif job["status"] == "queued":
                    if not self._has_immutable_snapshot(job):
                        job.update(
                            status="failed",
                            stage="Failed: missing immutable snapshot assets",
                            error="Missing immutable snapshot assets; please reprepare export",
                            snapshot=None,
                        )
                        self._cleanup_copies(job, retain_export=False)
            self._save()

    def _cleanup_copies(self, job, retain_export=False):
        project_id = job.get("project_id")
        job_id = job.get("id")
        if not project_id or not job_id:
            return
        directory = (self.projects_dir / project_id / "exports" / job_id).resolve()
        if not directory.is_relative_to(self.projects_dir) or directory.name != job_id:
            return
        if not directory.exists():
            return
        snapshot_dir = (directory / "snapshot").resolve()
        if not snapshot_dir.is_relative_to(directory):
            return
        if snapshot_dir.is_dir():
            shutil.rmtree(snapshot_dir, ignore_errors=True)
        if not retain_export:
            if directory.is_relative_to(self.projects_dir) and directory.name == job_id:
                shutil.rmtree(directory, ignore_errors=True)

    def _has_immutable_snapshot(self, job):
        if not job.get("has_snapshot_assets"):
            return False
        snapshot = job.get("snapshot")
        if not snapshot or not isinstance(snapshot, dict):
            return False
        tracks = snapshot.get("tracks", [])
        if not tracks:
            return False
        job_dir = (self.projects_dir / job["project_id"] / "exports" / job["id"]).resolve()
        snapshot_dir = job_dir / "snapshot"
        if not snapshot_dir.is_dir():
            return False
        for track in tracks:
            fp = track.get("file_path")
            if not fp:
                return False
            path = Path(fp).resolve()
            try:
                if not (path.is_file() and path.is_relative_to(snapshot_dir)):
                    return False
            except ValueError:
                return False
        return True

    def _save(self):
        self.jobs_file.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.jobs_file.with_suffix(".tmp")
        temporary.write_text(json.dumps({"jobs": self.jobs}, allow_nan=False), encoding="utf-8")
        os.replace(temporary, self.jobs_file)

    @staticmethod
    def _public(job):
        hidden = {"snapshot", "ready", "has_snapshot_assets"}
        return copy.deepcopy({key: value for key, value in job.items() if key not in hidden and not str(key).startswith("_")})

    def list_jobs(self):
        with self.lock:
            return [self._public(job) for job in self.jobs]

    def prepare(self, specs):
        from routes.audio_project import load_project_json
        with self.lock:
            prepared_specs = []
            for spec in specs:
                if spec.project_id in self.deleting_projects:
                    raise HTTPException(409, "Project deletion is in progress")
                project = copy.deepcopy(load_project_json(spec.project_id))
                if spec.tracks is not None:
                    known = {track["id"]: track for track in project.get("tracks", [])}
                    if len({track.id for track in spec.tracks}) != len(spec.tracks):
                        raise HTTPException(400, "Duplicate track IDs in an export")
                    selected = []
                    for overlay in spec.tracks:
                        if overlay.id not in known:
                            raise HTTPException(400, "A prepared track no longer exists; add the export again")
                        track = known[overlay.id]
                        settings = overlay.model_dump(exclude_none=True)
                        track.update({key: value for key, value in settings.items() if key != "id"})
                        if 'clips' in overlay.model_fields_set and overlay.clips is None:
                            track.pop('clips', None)
                            track.pop('timeline_duration', None)
                        selected.append(track)
                    source_ids = {c['source_track_id'] for track in selected for c in track.get('clips') or []}
                    if not source_ids.issubset(known):
                        raise HTTPException(400, "A clip audio source no longer exists")
                    selected_ids = {track['id'] for track in selected}
                    selected.extend({**known[source_id], 'muted': True, 'solo': False, 'clips': [], 'cuts': []}
                                    for source_id in sorted(source_ids - selected_ids))
                    project["tracks"] = selected
                tracks = project.get("tracks", [])
                solo = any(track.get("solo") for track in tracks)
                if not any(track.get("solo") if solo else not track.get("muted") for track in tracks):
                    raise HTTPException(400, "The export needs at least one audible track")
                for track in tracks:
                    track.pop("peaks", None)
                    fp = track.get("file_path")
                    if not fp or not os.path.exists(fp):
                        raise HTTPException(400, f"Track audio file not found on disk: {track.get('name', track.get('id', 'track'))}")
                job_id = uuid.uuid4().hex
                prepared_specs.append((spec, project, job_id))

            retained = list(self.jobs)
            evicted = []
            while len(retained) + len(prepared_specs) > 100:
                terminal = next((job for job in retained if job["status"] in TERMINAL), None)
                if terminal is None:
                    raise HTTPException(409, "Queue is full. Finish or cancel pending exports first")
                retained.remove(terminal)
                evicted.append(terminal)

            new_job_dirs = []
            prepared = []
            try:
                with audio_asset_lock:
                    for spec, project, job_id in prepared_specs:
                        job_dir = (self.projects_dir / spec.project_id / "exports" / job_id).resolve()
                        snapshot_dir = job_dir / "snapshot"
                        snapshot_dir.mkdir(parents=True, exist_ok=True)
                        new_job_dirs.append(job_dir)

                        for idx, track in enumerate(project.get("tracks", [])):
                            orig_fp = track.get("file_path")
                            dest_name = f"track_{idx}{Path(orig_fp).suffix}"
                            dest_fp = (snapshot_dir / dest_name).resolve()
                            shutil.copyfile(orig_fp, str(dest_fp))
                            track["file_path"] = str(dest_fp)

                        prepared.append(dict(
                            id=job_id,
                            project_id=spec.project_id,
                            project_name=project.get("name", spec.project_id),
                            format=spec.format,
                            bitrate=spec.bitrate,
                            trim_silence=spec.trim_silence,
                            status="queued",
                            stage="Ready to start",
                            created_at=time.time(),
                            output_url=None,
                            filename=None,
                            error=None,
                            removed_seconds=0,
                            snapshot=project,
                            has_snapshot_assets=True,
                            ready=False,
                        ))

                previous = self.jobs
                self.jobs = retained + prepared
                try:
                    self._save()
                except Exception:
                    self.jobs = previous
                    raise
            except Exception:
                for d in new_job_dirs:
                    shutil.rmtree(d, ignore_errors=True)
                raise

            for terminal in evicted:
                self._cleanup_copies(terminal, retain_export=(terminal.get("status") == "completed"))

            return self.list_jobs()

    def start(self):
        with self.lock:
            for job in self.jobs:
                if job["status"] == "queued": job["ready"] = True
            self._save()
            if self.worker is None or not self.worker.is_alive():
                self.worker = threading.Thread(target=self._run, daemon=True, name="studio-exports")
                self.worker.start()
            return self.list_jobs()

    def cancel(self, job_id=None):
        with self.lock:
            matching = [job for job in self.jobs if job_id is None or job["id"] == job_id]
            if job_id and not matching: raise HTTPException(404, "Export job not found")
            for job in matching:
                if job["status"] == "queued":
                    job.update(status="cancelled", stage="Cancelled", snapshot=None, ready=False)
                    self._cleanup_copies(job, retain_export=False)
                elif job["status"] == "running":
                    job.update(status="cancelling", stage="Cancellation requested")
                    self.events[job["id"]].set()
            self._save()
            return self._public(matching[0]) if job_id else self.list_jobs()

    def _run(self):
        try:
            while True:
                with self.lock:
                    job = next((job for job in self.jobs if job["status"] == "queued" and job["ready"]), None)
                    if job is None:
                        return
                    event = threading.Event()
                    self.events[job["id"]] = event
                    job.update(status="running", stage="Rendering mix")
                    self._save()
                self._process(job, event)
        finally:
            with self.lock:
                self.worker = None

    def delete_project_workspace(self, project_id, directory):
        """Cancel and drain this project's exports before removing their assets."""
        target = Path(directory).resolve()
        root = self.projects_dir.resolve()
        if target.parent != root or target.name != project_id:
            raise ValueError("Project directory is outside the projects root")
        with self.condition:
            self.deleting_projects.add(project_id)
            try:
                matching = [job for job in self.jobs if job["project_id"] == project_id]
                for job in matching:
                    if job["status"] == "queued":
                        job.update(status="cancelled", stage="Project deleted", snapshot=None, ready=False)
                    elif job["status"] in {"running", "cancelling"}:
                        job.update(status="cancelling", stage="Project deletion requested")
                        event = self.events.get(job["id"])
                        if event:
                            event.set()
                self._save()
                while any(job["id"] in self.events for job in matching):
                    self.condition.wait(.2)
                with audio_asset_lock:
                    # Resolve again immediately before deletion, rejecting redirected paths.
                    if target.resolve().parent != root:
                        raise ValueError("Project directory changed during deletion")
                    shutil.rmtree(target)
            finally:
                self.deleting_projects.discard(project_id)

    def _stage(self, job, stage, event):
        with self.lock:
            if event.is_set(): raise JobCancelled()
            job["stage"] = stage
            self._save()

    @staticmethod
    def _encode(source, destination, codec, bitrate, check):
        from modules.module_ffmpeg import FFMPEG_EXE
        cmd = [FFMPEG_EXE, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source), "-vn", "-c:a", codec, "-b:a", f"{bitrate}k", str(destination)]
        check()
        process = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        try:
            while True:
                check()
                try:
                    _, stderr = process.communicate(timeout=.2)
                    break
                except subprocess.TimeoutExpired: pass
            check()
            if process.returncode:
                raise RuntimeError(stderr.decode("utf-8", errors="replace")[-2000:] or "Encoding failed")
        finally:
            if process.poll() is None:
                process.terminate()
                try: process.communicate(timeout=2)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.communicate()

    def _process(self, job, event):
        from routes.audio_project import render_project_mixdown
        directory = (self.projects_dir / job["project_id"] / "exports" / job["id"]).resolve()
        def check():
            if event.is_set(): raise JobCancelled()
        try:
            check()
            if not self._has_immutable_snapshot(job):
                raise RuntimeError("Missing immutable snapshot assets; please reprepare export")
            wav = render_project_mixdown(job["project_id"], project_data=job["snapshot"], output_dir=str(directory), encode_aac=False, check_cancel=check)
            removed = 0
            if job["trim_silence"]:
                self._stage(job, "Trimming silence", event)
                from modules.module_audio import remove_audio_silence
                trimmed = directory / "trimmed.wav"
                _, _, _, removed = remove_audio_silence(wav, str(trimmed))
                if trimmed.is_file(): wav = str(trimmed)
                check()
            suffix = "m4a" if job["format"] == "aac" else job["format"]
            filename = f"mix.{suffix}"
            output = directory / filename
            self._stage(job, f"Encoding {job['format'].upper()}", event)
            if job["format"] == "wav": shutil.copy2(wav, output)
            else: self._encode(wav, output, "aac" if job["format"] == "aac" else "libmp3lame", job["bitrate"], check)
            check()
            if not output.is_file() or output.stat().st_size == 0:
                raise RuntimeError("Export produced no audio file")
            with self.lock:
                check()  # Cancellation and publication share the same lock.
                job.update(status="completed", stage="Finished", filename=filename,
                    output_url=f"/projects/{job['project_id']}/exports/{job['id']}/{filename}",
                    removed_seconds=removed, snapshot=None)
                self._save()
            self._cleanup_copies(job, retain_export=True)
            for intermediate in directory.glob("*.wav"):
                if intermediate != output:
                    try:
                        intermediate.unlink(missing_ok=True)
                    except OSError:
                        pass  # A temporary file must not invalidate a completed export.
        except Exception as error:
            with self.lock:
                cancelled = event.is_set() or isinstance(error, JobCancelled)
                job.update(status="cancelled" if cancelled else "failed", stage="Cancelled" if cancelled else "Export failed",
                    error=None if cancelled else str(error), snapshot=None)
                self._save()
            self._cleanup_copies(job, retain_export=False)
        finally:
            with self.condition:
                self.events.pop(job["id"], None)
                self.condition.notify_all()


@lru_cache(maxsize=1)
def get_manager():
    return StudioExportManager()
