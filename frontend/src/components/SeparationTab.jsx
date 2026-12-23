/**
 * SEPARATIONTAB.JSX - Vocal Separation Interface
 * 
 * ROLE: Main UI for uploading files and processing vocal separation
 * 
 * MODES:
 *   - single: Upload/drag-drop single file for processing
 *   - folder: Batch process entire folder of media files
 * 
 * FEATURES:
 *   - Drag & drop file upload with animation
 *   - Model selection (Spleeter, Demucs, Both)
 *   - Folder path input with batch processing
 *   - File selection/deselection for batch
 *   - Real-time progress polling (1s interval)
 *   - Batch progress polling (2s interval)
 *   - Metadata display (duration, resolution, codec)
 *   - Result file preview with open/play actions
 * 
 * STATE:
 *   - file: Selected file object
 *   - libraryFilePath: Pre-loaded file from Library tab
 *   - folderPath: Folder path for batch processing
 *   - queueId/batchId: Backend queue/batch identifiers
 *   - batchFiles: Array of files in batch with status
 *   - taskId: Current processing task ID
 *   - status: 'idle' | 'uploading' | 'processing' | 'completed' | 'error'
 *   - progress: 0-100 progress percentage
 *   - currentStep: Current processing step description
 *   - model: 'spleeter' | 'demucs' | 'both'
 *   - processingMode: 'single' | 'folder'
 * 
 * API ENDPOINTS:
 *   - POST /api/separate - Upload file for separation
 *   - POST /api/separate-file - Process library file
 *   - POST /api/folder/scan - Scan folder for media files
 *   - POST /api/folder-queue/process - Start batch processing
 *   - POST /api/folder-queue/remove - Remove file from queue
 *   - GET /api/status/:taskId - Poll task progress
 *   - GET /api/batch-status/:batchId - Poll batch progress
 * 
 * PROPS:
 *   - libraryFile: Pre-selected file path from Library tab
 *   - onFileCleared: Callback when file is reset
 * 
 * DEPENDENCIES:
 *   - axios: HTTP client
 *   - framer-motion: Animations
 *   - lucide-react: Icons
 */
import { useState, useRef, useEffect, memo } from "react";
import axios from "axios";
import { BACKEND_URL } from '../config';
import { useAudioPlayer } from '../contexts/AudioPlayerContext';
import { useLiveEvents } from '../contexts/LiveEventsContext';
import {
  UploadCloud,
  CheckCircle,
  AlertCircle,
  PlayCircle,
  FolderOpen,
  Loader2,
  Copy,
  RefreshCw,
  FolderInput,
  FileAudio,
  Files,
  Trash2,
  Video,
  AudioLines,
  Scissors,
  Zap,
  Monitor,
  Play,
  Music,
  ExternalLink
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from 'react-hot-toast';

import { TIGER_TARGETS, ROFORMER_MODELS } from "./separation/separationConstants";
import { ModelSettingsPanel } from "./separation/ModelSettingsPanel";
import { SeparationProgressBar } from "./separation/SeparationProgressBar";
import { SeparationDropZone } from "./separation/SeparationDropZone";
import { SeparationResultsView } from "./separation/SeparationResultsView";
import { VideoProcessingOptions } from "./separation/VideoProcessingOptions";
import { FolderBatchPanel } from "./separation/FolderBatchPanel";
import { SeparationV2View } from "./separation/SeparationV2View";
import { FileMetadataCard } from "./separation/FileMetadataCard";
import { SeparationActionButtons } from "./separation/SeparationActionButtons";
import { useLanguage } from '../i18n/LanguageContext';

const SeparationTab = ({ isActive = true, libraryFile, initialFilePath, onFileCleared, onClearInitialFile, externalBatchId, initialBatchId, onExternalBatchConsumed, onClearBatchId, onSendToStudio }) => {
  const { t } = useLanguage();
  const { connected: wsConnected, tasks: wsTasks } = useLiveEvents();
  const activeLibraryFile = libraryFile || initialFilePath;
  const activeBatchId = externalBatchId || initialBatchId;
  const [file, setFile] = useState(null);
  const [libraryFilePath, setLibraryFilePath] = useState(null);
  const [folderPath, setFolderPath] = useState(null);
  const [queueId, setQueueId] = useState(null);
  const [batchFiles, setBatchFiles] = useState([]);
  const [batchId, setBatchId] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [taskId, setTaskId] = useState(null);
  const [status, setStatus] = useState(null);
  const [progress, setProgress] = useState(0);
  const [currentStep, setCurrentStep] = useState("");
  const [error, setError] = useState(null);
  const [resultFiles, setResultFiles] = useState([]);
  const [model, setModel] = useState("both");
  const [roformerModel, setRoformerModel] = useState("mel_band_roformer_crowd_aufr33_viperx_sdr_8.7144.ckpt");
  const [tigerTarget, setTigerTarget] = useState("dialogue_sfx");
  const [tigerOverlap, setTigerOverlap] = useState(50);
  const [tigerBatchSize, setTigerBatchSize] = useState(8);
  const [roformerBatchSize, setRoformerBatchSize] = useState(4);
  const [demucsJobs, setDemucsJobs] = useState(2);
  const [metadata, setMetadata] = useState(null);
  const [processingMode, setProcessingMode] = useState("single");
  const [isScanning, setIsScanning] = useState(false);
  const [processingTime, setProcessingTime] = useState(null);
  const [detailedTimings, setDetailedTimings] = useState(null);
  const [skipVideoEncoding, setSkipVideoEncoding] = useState(false);
  const [superKeyframe, setSuperKeyframe] = useState(false);
  const [resolution, setResolution] = useState("1080p");
  const [previewMode, setPreviewMode] = useState(false);
  const [previewSeconds, setPreviewSeconds] = useState(30);
  const [instrumentalFile, setInstrumentalFile] = useState(null);
  const [exportInstrumental, setExportInstrumental] = useState(false);
  const [removeSilence, setRemoveSilence] = useState(false);
  const [skipDockerImage, setSkipDockerImage] = useState(true);
  const interfaceVersion = "v2";

  // In-browser Audio Player
  const { playTrack, currentTrack, isPlaying, closePlayer } = useAudioPlayer();

  const isVideoOutput = Boolean(
    metadata?.is_video ||
    (resultFiles && resultFiles[0] && /\.(mp4|mkv|webm|mov|avi|ts|flv)$/i.test(resultFiles[0]))
  );
  const inputName = file?.name || libraryFilePath || "";
  const isAudioOnlyInput = Boolean(inputName) && (
    file?.type?.startsWith("audio/") || /\.(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff|alac)$/i.test(inputName)
  );

  // Video-only options should never carry over to an audio-only source.
  useEffect(() => {
    if (isAudioOnlyInput) {
      if (skipVideoEncoding) setSkipVideoEncoding(false);
      if (superKeyframe) setSuperKeyframe(false);
    }
  }, [isAudioOnlyInput, skipVideoEncoding, superKeyframe]);

  const handlePlayVocalsInBrowser = () => {
    if (!resultFiles || !resultFiles[0]) return;
    const filePath = resultFiles[0];
    const fileName = filePath.split(/[\\/]/).pop();
    const isVideo = isVideoOutput;
    playTrack({
      url: `${BACKEND_URL}/api/media/stream?path=${encodeURIComponent(filePath)}`,
      title: fileName,
      path: filePath,
      type: isVideo ? 'video' : 'vocal',
      badge: isVideo ? 'NO-MUSIC VIDEO' : 'VOCALS'
    });
    toast.success(t('sep.toastPlayingBrowser', { kind: isVideo ? t('sep.kindVideo') : t('sep.kindVocals'), name: fileName }));
  };

  const handlePlayInstrumentalInBrowser = () => {
    if (!instrumentalFile) return;
    const fileName = instrumentalFile.split(/[\\/]/).pop();
    playTrack({
      url: `${BACKEND_URL}/api/media/stream?path=${encodeURIComponent(instrumentalFile)}`,
      title: fileName,
      path: instrumentalFile,
      type: 'instrumental',
      badge: 'INSTRUMENTAL'
    });
    toast.success(t('sep.toastPlayingInst', { name: fileName }));
  };

  const fileInputRef = useRef(null);
  const batchListRef = useRef(null);


  // Auto-scroll to currently processing file in batch mode
  useEffect(() => {
    if (batchFiles.length > 0 && batchListRef.current && (status === "processing" || status === "pending")) {
      const processingIndex = batchFiles.findIndex(f => f.status === "processing");
      if (processingIndex !== -1) {
        const processingElement = batchListRef.current.children[processingIndex];
        if (processingElement) {
          processingElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    }
  }, [batchFiles, status]);

  // Handle library file pre-load - cleanly reset all prior processing/results
  useEffect(() => {
    if (activeLibraryFile) {
      setLibraryFilePath(activeLibraryFile);
      setFile({
        name: activeLibraryFile.split(/[\\/]/).pop() || 'Selected File',
        size: 0,
        path: activeLibraryFile
      });
      setStatus("idle");
      setProgress(0);
      setCurrentStep("");
      setTaskId(null);
      setResultFiles([]);
      setDetailedTimings(null);
      setProcessingTime(null);
      setInstrumentalFile(null);
      setMetadata(null);
      setError(null);
      // Loading a Library item into Separation is navigation, not a request to
      // stop the global player. Keep the current track available while the
      // user prepares the file for separation.
      onFileCleared?.();
      onClearInitialFile?.();
    }
  }, [activeLibraryFile, onFileCleared, onClearInitialFile, closePlayer]);

  // Fetch metadata and duration immediately when a file is selected
  useEffect(() => {
    let isCancelled = false;

    let objectUrl = null;
    if (libraryFilePath) {
      axios.get(`${BACKEND_URL}/api/file-metadata?path=${encodeURIComponent(libraryFilePath)}`)
        .then(res => {
          if (!isCancelled && res.data?.metadata) {
            setMetadata(res.data.metadata);
          }
        })
        .catch(err => {
          console.warn("Failed to fetch library file metadata:", err);
        });
    } else if (file && file instanceof File) {
      // For browser-uploaded files, probe duration locally via HTMLMediaElement
      try {
        objectUrl = URL.createObjectURL(file);
        const isVideo = file.type?.startsWith("video/") || /\.(mp4|mkv|webm|mov|avi|ts|flv)$/i.test(file.name);
        const media = document.createElement(isVideo ? "video" : "audio");
        media.preload = "metadata";
        media.onloadedmetadata = () => {
          if (!isCancelled && Number.isFinite(media.duration)) {
            const sec = media.duration;
            const mins = (sec / 60).toFixed(1);
            const hours = Math.floor(sec / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = Math.floor(sec % 60);
            const durStr = hours > 0 ? `${hours}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}` : `${m}:${s.toString().padStart(2, '0')}`;
            setMetadata(prev => ({
              ...prev,
              duration_seconds: sec,
              duration_minutes: parseFloat(mins),
              duration: durStr,
              is_video: isVideo
            }));
          }
          if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
        };
        media.onerror = () => {
          if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
        };
        media.src = objectUrl;
      } catch (err) {
        console.warn("Could not read local file duration:", err);
      }
    }

    return () => {
      isCancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };
  }, [libraryFilePath, file]);


  // Handle an already-running batch handed off from Library's bulk "Separate Selected"
  // action: jump straight into folder/batch mode and let the existing batch-status
  // polling effect (keyed on batchId + processingMode) pick it up.
  useEffect(() => {
    if (activeBatchId) {
      setProcessingMode("folder");
      setQueueId(null);
      setBatchFiles([]);
      setError(null);
      setProgress(0);
      setStatus("processing");
      setBatchId(activeBatchId);
      onExternalBatchConsumed?.();
      onClearBatchId?.();
    }
    // `onExternalBatchConsumed`/`onClearBatchId` are inline callbacks that clear the
    // hand-off batch; they're consumed once when the batch arrives, so they're
    // intentionally excluded to avoid re-firing as parent re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBatchId]);

  const handleReset = () => {
    setFile(null);
    setLibraryFilePath(null);
    if (onFileCleared) {
      onFileCleared();
    }
    setTaskId(null);
    setStatus(null);
    setProgress(0);
    setCurrentStep("");
    setError(null);
    setResultFiles([]);
    setDetailedTimings(null);
    setProcessingTime(null);
    setInstrumentalFile(null);
    setMetadata(null);
    setSkipVideoEncoding(false);
    setRemoveSilence(false);
    closePlayer?.();
  };

  const handleCancelQueue = async () => {
    try {
      await axios.post(`${BACKEND_URL}/api/separation-queue/clear`);
      toast.success(t('sep.toastQueueCleared'));
    } catch (_) { }
    handleReset();
  };

  // Keyboard Shortcuts
  useEffect(() => {
    if (!isActive) return undefined;
    const handleKeyDown = (e) => {
      if (e.defaultPrevented) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"]')) return;
      // Esc to clear inputs
      if (e.key === 'Escape' && status !== 'processing' && status !== 'pending') {
        handleReset();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // `handleReset` is recreated each render; including it would re-register the
    // keydown listener on every render. The handler only depends on `status` and `isActive`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, status]);

  // Live WebSocket updates for active task
  useEffect(() => {
    if (!wsConnected || !taskId) return;
    if (status !== "processing" && status !== "pending" && status !== "uploading") return;
    const data = wsTasks?.[taskId];
    if (!data) return;

    setProgress(data.progress);
    setCurrentStep(data.currentStep || data.current_step);
    setStatus(data.status);

    if (data.metadata) {
      setMetadata(data.metadata);
    }

    if (data.status === "completed") {
      setResultFiles(data.result_files || data.resultFiles || []);
      setProcessingTime(data.processing_time || data.processingTime);
      setDetailedTimings(data.timings);
      setInstrumentalFile(data.instrumental_file || null);
    } else if (data.status === "failed" || data.status === "error") {
      setError(t('sep.errProcessFailed'));
      setStatus("error");
    }
  }, [wsConnected, wsTasks, taskId, status]);

  // Fallback polling effect (only when WebSocket is disconnected)
  useEffect(() => {
    let interval;
    let consecutiveErrors = 0;
    let inFlight = false;
    const MAX_CONSECUTIVE_ERRORS = 10;

    if (!wsConnected && taskId && (status === "processing" || status === "pending" || status === "uploading")) {
      interval = setInterval(async () => {
        if (inFlight) return; // never stack requests behind a slow response
        inFlight = true;
        try {
          const response = await axios.get(
            `${BACKEND_URL}/api/status/${taskId}`,
            { timeout: 300000 } // 5 minute timeout for long FFmpeg operations
          );
          const data = response.data;

          // Reset error counter on successful response
          consecutiveErrors = 0;

          setProgress(data.progress);
          setCurrentStep(data.currentStep || data.current_step);
          setStatus(data.status);

          if (data.metadata) {
            setMetadata(data.metadata);
          }

          if (data.status === "completed") {
            setResultFiles(data.result_files || data.resultFiles || []);
            setProcessingTime(data.processing_time || data.processingTime);
            setDetailedTimings(data.timings);
            setInstrumentalFile(data.instrumental_file || null);
            clearInterval(interval);
          } else if (data.status === "failed" || data.status === "error") {
            setError(t('sep.errProcessFailed'));
            clearInterval(interval);
            setStatus("error");
          }
        } catch (err) {
          consecutiveErrors++;

          // A persistent 404 means the backend no longer knows this task (e.g. it
          // restarted). Retry briefly for reload races, then report it as lost
          // instead of claiming success with no results.
          if (err.response?.status === 404) {
            if (consecutiveErrors > 15) {
              setError(t('sep.errTaskNotFound'));
              setStatus("error");
              clearInterval(interval);
            }
            return;
          }

          // Show error after 30 consecutive failures
          if (consecutiveErrors >= 30) {
            setError(t('sep.errConnectionLost'));
            setStatus("error");
            clearInterval(interval);
          }
        } finally {
          inFlight = false;
        }
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [wsConnected, taskId, status]);

  // Batch polling effect
  useEffect(() => {
    let interval;
    let consecutiveErrors = 0;
    const MAX_CONSECUTIVE_ERRORS = 10;

    if (batchId && processingMode === "folder") {
      interval = setInterval(async () => {
        try {
          const response = await axios.get(
            `${BACKEND_URL}/api/batch-status/${batchId}`,
            { timeout: 300000 } // 5 minute timeout for long FFmpeg operations
          );
          const batch = response.data;

          // Reset error counter on successful response
          consecutiveErrors = 0;

          // Update batch files with latest status
          setBatchFiles(batch.files || []);
          const totalFiles = batch.total_files || 0;
          const processed = batch.processed || 0;
          setProgress(totalFiles > 0 ? Math.round((processed / totalFiles) * 100) : 0);

          // Update current step with progress
          const processingCount = batch.files.filter(f => f.status === "processing").length;
          const completedCount = batch.files.filter(f => f.status === "completed").length;
          const failedCount = batch.files.filter(f => f.status === "failed").length;

          if (processingCount > 0) {
            setCurrentStep(t('sep.stepBatchProgress', { current: completedCount + failedCount + 1, total: batch.total_files }));
          }

          if (batch.processed >= batch.total_files) {
            clearInterval(interval);
            if (batch.success > 0) {
              setStatus("completed");
              setCurrentStep(t('sep.stepBatchComplete', { success: batch.success, failed: batch.failed }));
            } else {
              setStatus("error");
              setError(t('sep.errBatchAllFailed'));
            }
          }
        } catch (err) {
          consecutiveErrors++;

          // Show error after 3 consecutive failures
          if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            setError(t('sep.errConnectionLost'));
            setStatus("error");
            clearInterval(interval);
          }
        }
      }, 2000);
    }
    return () => clearInterval(interval);
  }, [batchId, processingMode]);

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
      setLibraryFilePath(null);
      setError(null);
      setStatus("idle");
      setProgress(0);
      setCurrentStep("");
      setTaskId(null);
      setResultFiles([]);
      setDetailedTimings(null);
      setProcessingTime(null);
      setInstrumentalFile(null);
      setMetadata(null);
      closePlayer?.();
    }
  };

  const handleFolderScan = async () => {
    if (!folderPath) return;

    setProcessingMode("folder");
    setError(null);
    setBatchFiles([]);
    setQueueId(null);
    setStatus(null); // Reset status
    setBatchId(null); // Reset batch ID
    setIsScanning(true);

    // Scan folder using Python backend
    try {
      setIsScanning(true);
      const response = await axios.post(`${BACKEND_URL}/api/folder/scan`, {
        folder_path: folderPath
      });

      setQueueId(response.data.queue_id);
      setBatchFiles(response.data.files || []);

      if (response.data.files && response.data.files.length > 0) {
        // Files found
        if (batchListRef.current) {
          batchListRef.current.scrollTop = 0;
        }
      }
    } catch (err) {
      if (err.response?.data?.detail) {
        setError(err.response.data.detail);
      } else {
        setError(t('sep.errScanFolder'));
      }
      setBatchFiles([]);
    } finally {
      setIsScanning(false);
    }
  };

  const handleRemoveFile = async (fileId) => {
    if (!queueId) return;

    try {
      const response = await axios.post(`${BACKEND_URL}/api/folder-queue/remove`, {
        queue_id: queueId,
        file_id: fileId
      });

      setBatchFiles(response.data.files || []);
    } catch (err) {
      // Silent fail
    }
  };

  const handleToggleFile = (fileId) => {
    setBatchFiles(prev => prev.map(f =>
      f.id === fileId ? { ...f, selected: !f.selected } : f
    ));
  };

  const handleStartBatchProcessing = async () => {
    if (!queueId) {
      setError(t('sep.errNoQueueId'));
      return;
    }

    try {
      const selectedFiles = batchFiles.filter(f => f.selected).map(f => f.file_path);
      if (selectedFiles.length === 0) {
        setError(t('sep.errSelectOneFile'));
        return;
      }

      setStatus("processing");
      setProgress(0);
      const response = await axios.post(`${BACKEND_URL}/api/folder-queue/process`, {
        queue_id: queueId,
        selected_files: selectedFiles,
        model,
        roformer_model: roformerModel,
        tiger_target: tigerTarget,
        tiger_overlap: tigerOverlap,
        tiger_batch_size: tigerBatchSize,
        roformer_batch_size: roformerBatchSize,
        demucs_jobs: demucsJobs,
        skip_video_encoding: skipVideoEncoding,
        super_keyframe: superKeyframe,
        resolution: resolution,
        export_instrumental: exportInstrumental,
        remove_silence: removeSilence,
        skip_docker_image: skipDockerImage
      });

      setBatchId(response.data.batch_id);
      setBatchFiles(response.data.files || []);
    } catch (err) {
      if (err.response?.data?.detail) {
        setError(err.response.data.detail);
      } else {
        setError(t('sep.errStartBatch'));
      }
      setStatus("error");
    }
  };

  const handleUpload = async () => {
    if (!file && !libraryFilePath) return;

    // Reset previous results, timings, and player output before starting
    setResultFiles([]);
    setDetailedTimings(null);
    setProcessingTime(null);
    setInstrumentalFile(null);
    setError(null);
    closePlayer?.();

    try {
      let objectUrl = null;
    if (libraryFilePath) {
        // Library file processing
        setCurrentStep(t('sep.stepStarting'));
        setProgress(0);

        const response = await axios.post(`${BACKEND_URL}/api/separate-file`, {
          file_path: libraryFilePath,
          model,
          roformer_model: roformerModel,
          tiger_target: tigerTarget,
          tiger_overlap: tigerOverlap,
          tiger_batch_size: tigerBatchSize,
          roformer_batch_size: roformerBatchSize,
          demucs_jobs: demucsJobs,
          skip_video_encoding: skipVideoEncoding,
          super_keyframe: superKeyframe,
          resolution: resolution,
          duration: previewMode ? previewSeconds : null,
          export_instrumental: exportInstrumental,
          remove_silence: removeSilence,
          skip_docker_image: skipDockerImage
        });
        setTaskId(response.data.task_id);
        setStatus("processing");
      } else {
        // Direct upload processing
        const formData = new FormData();
        formData.append("file", file);
        formData.append("model", model);
        formData.append("roformer_model", roformerModel);
        formData.append("tiger_target", tigerTarget);
        formData.append("tiger_overlap", tigerOverlap);
        formData.append("tiger_batch_size", tigerBatchSize);
        formData.append("roformer_batch_size", roformerBatchSize);
        formData.append("demucs_jobs", demucsJobs);
        formData.append("skip_video_encoding", skipVideoEncoding);
        formData.append("super_keyframe", superKeyframe);
        formData.append("resolution", resolution);
        formData.append("export_instrumental", exportInstrumental);
        formData.append("remove_silence", removeSilence);
        formData.append("skip_docker_image", skipDockerImage);
        if (previewMode) {
          formData.append("duration", previewSeconds);
        }

        setStatus("uploading");
        setCurrentStep(t('sep.stepTransferring'));
        setProgress(0);

        const response = await axios.post(`${BACKEND_URL}/api/separate`, formData, {
          headers: {
            "Content-Type": "multipart/form-data",
          },
          onUploadProgress: (progressEvent) => {
            const percentCompleted = Math.round(
              (progressEvent.loaded * 100) / progressEvent.total,
            );
            if (percentCompleted < 100) {
              setProgress(percentCompleted);
            } else {
              setCurrentStep(t('sep.stepUploadComplete'));
            }
          },
        });
        setTaskId(response.data.task_id);
      }

      setStatus("processing");
    } catch (err) {
      console.error("Separation failed:", err);
      const errMsg = err.response?.data?.detail || "Failed to start processing. Check backend connection.";
      setError(errMsg);
      toast.error(errMsg);
      setStatus("error");
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setDragging(true);
  };
  const handleDragLeave = (e) => {
    e.preventDefault();
    setDragging(false);
  };
  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
      setLibraryFilePath(null);
      setError(null);
      setStatus("idle");
      setProgress(0);
      setCurrentStep("");
      setTaskId(null);
      setResultFiles([]);
      setDetailedTimings(null);
      setProcessingTime(null);
      setInstrumentalFile(null);
      setMetadata(null);
      closePlayer?.();
    }
  };

  // V2 is now the sole user-facing separation interface. This no-op keeps the
  // retained V1 implementation self-contained without exposing a version switch.
  const selectInterfaceVersion = () => undefined;

  // Put an already-known file into the form, ready for another run
  const useFileForSeparation = (path) => {
    setProcessingMode("single");
    setLibraryFilePath(path);
    setFile({ name: path.split(/[\\/]/).pop() || "Selected File", size: 0, path });
    setStatus("idle");
    setProgress(0);
    setCurrentStep("");
    setTaskId(null);
    setResultFiles([]);
    setInstrumentalFile(null);
    setMetadata(null);
    setError(null);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  if (interfaceVersion === "v2") {
    return (
      <SeparationV2View
        onSendToStudio={onSendToStudio}
        onUseFile={useFileForSeparation}
        status={status}
        batchFiles={batchFiles}
        processingMode={processingMode}
        setProcessingMode={setProcessingMode}
        setBatchFiles={setBatchFiles}
        setBatchId={setBatchId}
        setFile={setFile}
        file={file}
        fileInputRef={fileInputRef}
        handleFileChange={handleFileChange}
        dragging={dragging}
        handleDragOver={handleDragOver}
        handleDragLeave={handleDragLeave}
        handleDrop={handleDrop}
        libraryFilePath={libraryFilePath}
        metadata={metadata}
        handleReset={handleReset}
        folderPath={folderPath}
        setFolderPath={setFolderPath}
        handleFolderScan={handleFolderScan}
        isScanning={isScanning}
        currentStep={currentStep}
        handleUpload={handleUpload}
        handleStartBatchProcessing={handleStartBatchProcessing}
        progress={progress}
        model={model}
        setModel={setModel}
        roformerModel={roformerModel}
        setRoformerModel={setRoformerModel}
        tigerTarget={tigerTarget}
        setTigerTarget={setTigerTarget}
        tigerOverlap={tigerOverlap}
        setTigerOverlap={setTigerOverlap}
        skipDockerImage={skipDockerImage}
        setSkipDockerImage={setSkipDockerImage}
        isAudioOnlyInput={isAudioOnlyInput}
        skipVideoEncoding={skipVideoEncoding}
        setSkipVideoEncoding={setSkipVideoEncoding}
        removeSilence={removeSilence}
        setRemoveSilence={setRemoveSilence}
        superKeyframe={superKeyframe}
        setSuperKeyframe={setSuperKeyframe}
        resolution={resolution}
        setResolution={setResolution}
        error={error}
        resultFiles={resultFiles}
        handlePlayVocalsInBrowser={handlePlayVocalsInBrowser}
        instrumentalFile={instrumentalFile}
        handlePlayInstrumentalInBrowser={handlePlayInstrumentalInBrowser}
      />
    );
  }

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-dark-900/60 px-3 py-2">
        <span className="text-xs font-bold text-gray-400">{t('sep.v1.interfaceLabel')}</span>
        <div className="flex rounded-lg bg-dark-800 p-1 text-xs font-bold">
          <button className="rounded-md bg-primary-600 px-3 py-1.5 text-white">V1</button>
          <button onClick={() => selectInterfaceVersion("v2")} className="rounded-md px-3 py-1.5 text-gray-400 hover:text-white">{t('sep.v1.tryV2')}</button>
        </div>
      </div>
      {/* Processing Mode Selection */}
      <div className="flex justify-center space-x-4 mb-6">
        <button
          onClick={() => { setProcessingMode("single"); setBatchFiles([]); setBatchId(null); }}
          className={`px-6 py-3 rounded-xl text-sm font-bold transition-all duration-200 border flex items-center space-x-2 ${processingMode === "single"
            ? "bg-primary-600/20 text-primary-400 border-primary-500/50 shadow-lg shadow-primary-500/10"
            : "bg-dark-800 text-gray-400 hover:text-white hover:bg-dark-700 border-transparent"
            }`}
        >
          <UploadCloud className="w-4 h-4" />
          <span>{t('sep.v1.singleFile')}</span>
        </button>
        <button
          onClick={() => { setProcessingMode("folder"); setFile(null); }}
          className={`px-6 py-3 rounded-xl text-sm font-bold transition-all duration-200 border flex items-center space-x-2 ${processingMode === "folder"
            ? "bg-primary-600/20 text-primary-400 border-primary-500/50 shadow-lg shadow-primary-500/10"
            : "bg-dark-800 text-gray-400 hover:text-white hover:bg-dark-700 border-transparent"
            }`}
        >
          <FolderInput className="w-4 h-4" />
          <span>{t('sep.v1.processFolder')}</span>
        </button>
      </div>

      {/* Model Selection */}
      <div className="flex flex-wrap justify-center gap-2.5 mb-6">
        {[
          { id: "both", label: "Spleeter+Demucs" },
          { id: "roformer", label: "🎬 Roformer BGM" },
          { id: "tiger", label: "🐯 TIGER-DnR (3-Stem)" },
          { id: "demucs", label: "Demucs" },
          { id: "spleeter", label: "Spleeter" },
        ].map(({ id, label }) => (
          <button
            key={`model-${id}`}
            onClick={() => setModel(id)}
            className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all duration-200 border ${model === id
              ? "bg-primary-600/20 text-primary-400 border-primary-500/50 shadow-lg shadow-primary-500/10 scale-105"
              : "bg-dark-800 text-gray-400 hover:text-white hover:bg-dark-700 border-transparent"
              }`}
          >
            <span>{label}</span>
          </button>
        ))}
      </div>

      <ModelSettingsPanel
        model={model}
        roformerModel={roformerModel}
        setRoformerModel={setRoformerModel}
        roformerBatchSize={roformerBatchSize}
        setRoformerBatchSize={setRoformerBatchSize}
        tigerTarget={tigerTarget}
        setTigerTarget={setTigerTarget}
        tigerOverlap={tigerOverlap}
        setTigerOverlap={setTigerOverlap}
        tigerBatchSize={tigerBatchSize}
        setTigerBatchSize={setTigerBatchSize}
        demucsJobs={demucsJobs}
        setDemucsJobs={setDemucsJobs}
      />

      <VideoProcessingOptions
        skipVideoEncoding={skipVideoEncoding}
        setSkipVideoEncoding={setSkipVideoEncoding}
        removeSilence={removeSilence}
        setRemoveSilence={setRemoveSilence}
        superKeyframe={superKeyframe}
        setSuperKeyframe={setSuperKeyframe}
        resolution={resolution}
        setResolution={setResolution}
      />

      <FolderBatchPanel
        processingMode={processingMode}
        isScanning={isScanning}
        folderPath={folderPath}
        setFolderPath={setFolderPath}
        handleFolderScan={handleFolderScan}
        batchFiles={batchFiles}
        setBatchFiles={setBatchFiles}
        status={status}
        currentStep={currentStep}
        progress={progress}
        batchListRef={batchListRef}
        handleToggleFile={handleToggleFile}
        handleRemoveFile={handleRemoveFile}
      />

      {/* Single File Drop Zone - Only show in single mode */}
      <SeparationDropZone
        processingMode={processingMode}
        dragging={dragging}
        file={file}
        libraryFilePath={libraryFilePath}
        metadata={metadata}
        status={status}
        fileInputRef={fileInputRef}
        handleDragOver={handleDragOver}
        handleDragLeave={handleDragLeave}
        handleDrop={handleDrop}
        handleFileChange={handleFileChange}
        handleReset={handleReset}
      />

      {/* File Info / Metadata Card */}
      <FileMetadataCard metadata={metadata} />

      {/* Error Message */}
      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="bg-red-500/10 border border-red-500/20 text-red-200 p-4 rounded-xl flex items-center space-x-3 backdrop-blur-sm"
          >
            <AlertCircle className="w-5 h-5 flex-shrink-0 text-red-400" />
            <span className="font-medium text-sm">{error}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <SeparationActionButtons
        processingMode={processingMode}
        batchFiles={batchFiles}
        handleStartBatchProcessing={handleStartBatchProcessing}
        handleUpload={handleUpload}
        status={status}
        file={file}
      />

      <SeparationProgressBar
        status={status}
        currentStep={currentStep}
        progress={progress}
        handleCancelQueue={handleCancelQueue}
      />

      {/* Results View */}
      <SeparationResultsView
        status={status}
        processingTime={processingTime}
        detailedTimings={detailedTimings}
        isVideoOutput={isVideoOutput}
        instrumentalFile={instrumentalFile}
        resultFiles={resultFiles}
        handlePlayVocalsInBrowser={handlePlayVocalsInBrowser}
        handlePlayInstrumentalInBrowser={handlePlayInstrumentalInBrowser}
        onSendToStudio={onSendToStudio}
      />
    </div>
  );
};

export default memo(SeparationTab);
