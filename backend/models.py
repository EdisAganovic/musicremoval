"""
Pydantic Models for the backend API.
"""
from pydantic import BaseModel
from typing import Any, List, Dict, Optional

from core.constants import (
    DEFAULT_MODEL,
    DEFAULT_ROFORMER_MODEL,
    DEFAULT_TIGER_TARGET,
    DEFAULT_TIGER_OVERLAP,
    DEFAULT_TIGER_BATCH_SIZE,
    DEFAULT_ROFORMER_BATCH_SIZE,
    DEFAULT_DEMUCS_JOBS,
)


class QueueItem(BaseModel):
    queue_id: str
    url: str
    format_type: str
    format_id: str = None
    subtitles: str = None
    auto_separate: bool = False
    status: str = "pending"  # pending, downloading, completed, failed
    task_id: str = None
    added_at: float = None


class TaskStatus(BaseModel):
    task_id: str
    status: str
    progress: float
    current_step: str
    result_files: List[str] = []
    metadata: dict = {}
    download_info: dict = {}
    url: str = ""
    start_time: Optional[float] = None
    end_time: Optional[float] = None
    processing_time: Optional[float] = None


class DownloadRequest(BaseModel):
    url: str
    format: str = "audio"
    format_id: Optional[str] = None
    subtitles: Optional[str] = None
    auto_separate: bool = False
    subfolder: Optional[str] = None
    options: Optional[Dict[str, Any]] = None


class DownloadCancelRequest(BaseModel):
    task_id: str


class QueueAddRequest(BaseModel):
    url: str
    format: str = "audio"
    format_id: Optional[str] = None
    subtitles: Optional[str] = None
    auto_separate: bool = False
    subfolder: Optional[str] = None
    title: Optional[str] = None
    options: Optional[Dict[str, Any]] = None


class QueueBatchRequest(BaseModel):
    videos: List[Dict[str, Any]]
    format: str = "audio"
    format_id: Optional[str] = None
    subtitles: Optional[str] = None
    auto_separate: bool = False
    subfolder: Optional[str] = None
    options: Optional[Dict[str, Any]] = None
    group: Optional[str] = None  # playlist name, so the queue can group its videos
    number_tracks: bool = False  # start file names with the playlist position


class QueueActionRequest(BaseModel):
    queue_id: Optional[str] = None


class FileActionRequest(BaseModel):
    file_path: Optional[str] = None
    path: Optional[str] = None


class SeparateRequest(BaseModel):
    file_path: str
    model: str = DEFAULT_MODEL
    roformer_model: Optional[str] = DEFAULT_ROFORMER_MODEL
    tiger_target: Optional[str] = DEFAULT_TIGER_TARGET
    tiger_overlap: Optional[int] = DEFAULT_TIGER_OVERLAP
    tiger_batch_size: Optional[int] = DEFAULT_TIGER_BATCH_SIZE
    roformer_batch_size: Optional[int] = DEFAULT_ROFORMER_BATCH_SIZE
    demucs_jobs: Optional[int] = DEFAULT_DEMUCS_JOBS
    skip_video_encoding: bool = False
    super_keyframe: bool = False
    resolution: Optional[str] = "1080p"
    duration: Optional[int] = None
    export_instrumental: bool = False
    remove_silence: bool = False
    skip_docker_image: bool = True


class FolderScanRequest(BaseModel):
    folder_path: str


class FileListScanRequest(BaseModel):
    file_paths: List[str]


class FolderQueueUpdateRequest(BaseModel):
    queue_id: str
    file_id: str
    selected: bool


class FolderQueueRemoveRequest(BaseModel):
    queue_id: str
    file_id: str


class FolderQueueProcessRequest(BaseModel):
    queue_id: str
    model: str = DEFAULT_MODEL
    roformer_model: Optional[str] = DEFAULT_ROFORMER_MODEL
    tiger_target: Optional[str] = DEFAULT_TIGER_TARGET
    tiger_overlap: Optional[int] = DEFAULT_TIGER_OVERLAP
    tiger_batch_size: Optional[int] = DEFAULT_TIGER_BATCH_SIZE
    roformer_batch_size: Optional[int] = DEFAULT_ROFORMER_BATCH_SIZE
    demucs_jobs: Optional[int] = DEFAULT_DEMUCS_JOBS
    selected_files: Optional[List[str]] = None
    duration: Optional[int] = None
    skip_video_encoding: bool = False
    super_keyframe: bool = False
    resolution: Optional[str] = "1080p"
    export_instrumental: bool = False
    remove_silence: bool = False
    skip_docker_image: bool = True


class DeleteFileRequest(BaseModel):
    task_id: str
    file_path: Optional[str] = None


class NotificationRequest(BaseModel):
    id: Optional[str] = None


class URLFormatRequest(BaseModel):
    url: str
    check_playlist: bool = False


class LibraryActionRequest(BaseModel):
    task_id: str
    path: Optional[str] = None
    folder: Optional[str] = None
