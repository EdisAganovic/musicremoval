/**
 * DOWNLOADER.JSX - YouTube Downloader Interface
 * 
 * ROLE: Download videos/audio from YouTube with format selection
 * 
 * FEATURES:
 *   - URL input with analyze button
 *   - Video info preview (thumbnail, title, duration)
 *   - Format selection dropdown (filtered by audio/video)
 *   - Subtitle/caption selection
 *   - Audio/Video toggle switch
 *   - Download queue system
 *   - Queue management (add, remove, start, stop, clear)
 *   - Real-time download progress polling
 *   - Cancel active download
 *   - Auto-separate option for queue items
 * 
 * STATE:
 *   - url: YouTube URL input
 *   - taskId: Current download task ID
 *   - status: 'idle' | 'processing' | 'completed' | 'error'
 *   - progress: 0-100 progress percentage
 *   - format: 'audio' | 'video'
 *   - videoInfo: Analyzed video metadata
 *   - availableFormats: Filtered format list
 *   - selectedFormatId: Selected format ID
 *   - subtitles: Selected subtitle language
 *   - queue: Download queue array
 *   - queueProcessing: Queue processing flag
 *   - autoSeparate: Auto-separate after download
 *   - currentTaskId: Currently active download task
 * 
 * API ENDPOINTS:
 *   - POST /api/yt-formats - Analyze URL and get formats
 *   - POST /api/download - Start download
 *   - POST /api/download/cancel - Cancel active download
 *   - POST /api/queue/add - Add to queue
 *   - POST /api/queue/remove - Remove from queue
 *   - POST /api/queue/clear - Clear entire queue
 *   - POST /api/queue/start - Start queue processing
 *   - POST /api/queue/stop - Stop queue processing
 *   - GET /api/queue - Fetch queue status
 *   - GET /api/status/:taskId - Poll download progress
 * 
 * DEPENDENCIES:
 *   - axios: HTTP client
 *   - framer-motion: Animations
 *   - lucide-react: Icons
 */
import { useState, useEffect, useRef, memo } from 'react';
import { cleanYouTubeUrl } from '../utils/cleanYouTubeUrl';
import axios from 'axios';
import { BACKEND_URL } from '../config';
import { useAudioPlayer } from '../contexts/AudioPlayerContext';
import { useLiveEvents } from '../contexts/LiveEventsContext';
import { getNotifyEnabled } from '../utils/useSeparationAlerts.js';
import { Download, Youtube, CheckCircle, AlertCircle, Video, Music, Loader2, Link, Search, List, Trash2, Play, Pause, X, AudioLines, Folder } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'react-hot-toast';

import { BatchPanel, DownloadOptions, SupportedSites } from './downloader/DownloadOptions.jsx';
import { useDownloadOptions, toApiOptions, describeVideo, formatClock, clipRange, extractLinks } from './downloader/downloadOptionsLogic.js';



const DownloaderTab = ({ isActive = true, analyzingProgress: _analyzingProgress, onSeparate }) => {
    const { connected: wsConnected, tasks: wsTasks, queue: wsQueue, queueProcessing: wsQueueProcessing } = useLiveEvents();
    const [url, setUrl] = useState('');
    // Auto-clean pasted YouTube links (removes playlist and other extra parameters)
    const [cleanLink, setCleanLink] = useState(() => localStorage.getItem('cleanLinkAuto') !== 'false');
    const [cleanNote, setCleanNote] = useState(null);
    const [ytdlpVersion, setYtdlpVersion] = useState(null);
    const [taskId, setTaskId] = useState(null);
    const [status, setStatus] = useState(null);
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState(null);
    const [format, setFormat] = useState(() => (localStorage.getItem('downloader.format') === 'audio' ? 'audio' : 'video'));
    useEffect(() => { localStorage.setItem('downloader.format', format); }, [format]);
    const linkRef = useRef(null);
    const notifyDone = (name) => {
        try {
            if (document.hidden && getNotifyEnabled()) new Notification('Download finished', { body: name });
        } catch { /* notifications are optional */ }
    };
    const [currentStep, setCurrentStep] = useState('Preparing download...');
    const [downloadInfo, setDownloadInfo] = useState({ speed: '', eta: '' });

    // New states for format selection
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [videoInfo, setVideoInfo] = useState(null);
    const [availableFormats, setAvailableFormats] = useState([]);
    const [selectedFormatId, setSelectedFormatId] = useState('');

    // Playlist support
    const [isPlaylist, setIsPlaylist] = useState(false);
    const [playlistVideos, setPlaylistVideos] = useState([]);
    const [selectedPlaylistVideos, setSelectedPlaylistVideos] = useState([]);
    const [subfolder, setSubfolder] = useState('');
    const [dlOptions, setDlOptions] = useDownloadOptions();
    const [existing, setExisting] = useState(null); // library entry that already came from this link
    const [batchRows, setBatchRows] = useState([]); // analyzed links when several were pasted
    const [batchBusy, setBatchBusy] = useState(false);
    const [showDesc, setShowDesc] = useState(false);
    const [startedAt, setStartedAt] = useState(null);
    const [tick, setTick] = useState(() => Date.now());
    useEffect(() => {
        if (status !== 'processing') return undefined;
        const timer = setInterval(() => setTick(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [status]);

    // Remember last selected format per video ID
    const [lastVideoId, setLastVideoId] = useState(() => {
        return localStorage.getItem('lastVideoId') || null;
    });
    const [lastSelectedFormat, setLastSelectedFormat] = useState(() => {
        return localStorage.getItem('lastSelectedFormat') || null;
    });
    const [rememberFormat, setRememberFormat] = useState(true);

    // Queue states
    const [queue, setQueue] = useState([]);
    const [queueProcessing, setQueueProcessing] = useState(false);
    const [autoSeparate, setAutoSeparate] = useState(false);
    const onSeparateRef = useRef(onSeparate);
    useEffect(() => { onSeparateRef.current = onSeparate; }, [onSeparate]);
    const [showQueue, setShowQueue] = useState(true);
    const [showV2Queue, setShowV2Queue] = useState(true);
    const [currentTaskId, setCurrentTaskId] = useState(null);
    const [randomDelay, setRandomDelay] = useState(true);
    const [lastCompletedFile, setLastCompletedFile] = useState(null);

    const { playTrack } = useAudioPlayer();

    const getQueueFolder = (item) => {
        if (item.subfolder) return item.subfolder;

        const filePath = item.result_files?.[0] || item.file_path || item.filename;
        if (!filePath) return null;

        const normalized = filePath.replace(/\\/g, '/');
        const marker = '/download/';
        const folderPath = normalized.toLowerCase().indexOf(marker);
        if (folderPath === -1) return null;

        const pathParts = normalized.slice(folderPath + marker.length).split('/').filter(Boolean);
        return pathParts.length > 1 ? pathParts[0] : null;
    };

    // Playlist confirmation modal
    const [showPlaylistConfirm, setShowPlaylistConfirm] = useState(false);
    const [playlistConfirmData, setPlaylistConfirmData] = useState(null);

    // Active downloads tracking
    const [activeDownloads, setActiveDownloads] = useState([]);

    // Fetch queue
    const fetchQueue = async () => {
        try {
            const response = await axios.get(`${BACKEND_URL}/api/queue`);
            setQueue(response.data.queue || []);
            setQueueProcessing(response.data.processing || false);
        } catch (err) {
            // Silent fail for polling
        }
    };

    const fetchSettings = async () => {
        try {
            const response = await axios.get(`${BACKEND_URL}/api/settings/random-delay`);
            setRandomDelay(response.data.enabled);
        } catch (err) { }
    };


    // Keyboard Shortcuts
    useEffect(() => {
        if (!isActive) return;

        const handleKeyDown = (e) => {
            if (e.key === 'Escape' && !isAnalyzing && status !== 'processing') {
                setUrl('');
                setVideoInfo(null);
                setAvailableFormats([]);
                setIsPlaylist(false);
                setPlaylistVideos([]);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isActive, isAnalyzing, status]);

    // Polling effect
    // Live WebSocket updates for active download task
    useEffect(() => {
        if (!wsConnected || !taskId || status !== 'processing') return;
        const data = wsTasks?.[taskId];
        if (!data) return;

        setProgress(data.progress || 0);
        setStatus(data.status);
        setCurrentStep(data.current_step || 'Downloading...');
        if (data.download_info) {
            setDownloadInfo({
                speed: data.download_info.speed || '',
                eta: data.download_info.eta || '',
                filename: data.download_info.filename || '',
                playlist_index: data.download_info.playlist_index || null,
                playlist_count: data.download_info.playlist_count || null,
            });
        }

        if (data.status === 'completed' || data.status === 'failed' || data.status === 'error' || data.status === 'cancelled') {
            setTaskId(null);
            setCurrentTaskId(null);

            if (data.status === 'completed') {
                setStatus('completed');
                const completedPath = data.result_files?.[0] || data.download_info?.filename || null;
                if (completedPath) {
                    setLastCompletedFile(completedPath);
                    const fn = completedPath.split(/[\\/]/).pop();
                    toast.success(`Downloaded: ${fn}`);
                    notifyDone(fn);
                    if (autoSeparate) {
                        onSeparateRef.current?.(completedPath);
                    }
                }
            } else if (data.status === 'failed' || data.status === 'error') {
                const errText = data.current_step || "Download failed. Please check the video URL.";
                setStatus(null);
                setError(errText);
                toast.error(errText);
            } else if (data.status === 'cancelled') {
                setStatus(null);
                toast.info("Download cancelled");
            }
        }
    }, [wsConnected, wsTasks, taskId, status, autoSeparate]);

    useEffect(() => {
        let interval;
        let consecutiveErrors = 0;
        const MAX_CONSECUTIVE_ERRORS = 10;
        let currentPollingTaskId = taskId; // Capture taskId at effect start
        let inFlight = false;

        if (!wsConnected && taskId && (status === 'processing')) {
            interval = setInterval(async () => {
                // Only poll if taskId hasn't changed
                if (currentPollingTaskId !== taskId) {
                    clearInterval(interval);
                    return;
                }

                // Skip while tab is hidden to save resources; next visible tick catches up
                if (document.hidden || inFlight) return;
                inFlight = true;

                try {
                    const response = await axios.get(
                        `${BACKEND_URL}/api/status/${taskId}`,
                        { timeout: 300000 } // 5 minute timeout for long operations
                    );
                    const data = response.data;

                    // Reset error counter on successful response
                    consecutiveErrors = 0;

                    setProgress(data.progress || 0);
                    setStatus(data.status);
                    setCurrentStep(data.current_step || 'Downloading...');
                    if (data.download_info) {
                        setDownloadInfo({
                            speed: data.download_info.speed || '',
                            eta: data.download_info.eta || '',
                            filename: data.download_info.filename || '',
                            playlist_index: data.download_info.playlist_index || null,
                            playlist_count: data.download_info.playlist_count || null,
                        });
                    }

                    if (data.status === 'completed' || data.status === 'failed' || data.status === 'error' || data.status === 'cancelled') {
                        setTaskId(null);
                        setCurrentTaskId(null);
                        clearInterval(interval);

                        if (data.status === 'completed') {
                            setStatus('completed');
                            const completedPath = data.result_files?.[0] || data.download_info?.filename || null;
                            if (completedPath) {
                                setLastCompletedFile(completedPath);
                                const fn = completedPath.split(/[\\/]/).pop();
                                toast.success(`Downloaded: ${fn}`);
                    notifyDone(fn);
                                if (autoSeparate) {
                                    onSeparateRef.current?.(completedPath);
                                }
                            }
                        } else if (data.status === 'failed' || data.status === 'error') {
                            const errText = data.current_step || "Download failed. Please check the video URL.";
                            setStatus(null);
                            setError(errText);
                            toast.error(errText);
                        } else if (data.status === 'cancelled') {
                            setStatus(null);
                            toast.info("Download cancelled");
                        }
                    }
                } catch (err) {
                    consecutiveErrors++;

                    // A persistent 404 means the backend no longer knows this task (e.g. it
                    // restarted). Retry briefly for reload races, then report it as lost
                    // instead of claiming success.
                    if (err.response?.status === 404) {
                        if (consecutiveErrors > 10) {
                            setError("Download not found on the backend (it may have restarted). Please try again.");
                            setStatus("error");
                            setTaskId(null);
                            clearInterval(interval);
                        }
                        return;
                    }

                    if (consecutiveErrors >= 10) {
                        setError("Connection lost to backend. Refresh page to reconnect.");
                        setStatus("error");
                        clearInterval(interval);
                    }
                } finally {
                    inFlight = false;
                }
            }, 800); // Poll every 800ms for fast responsive updates without main-thread choking
        }
        return () => {
            clearInterval(interval);
        };
    }, [wsConnected, taskId, status, autoSeparate]);

    // Sync queue from WebSocket when connected
    useEffect(() => {
        if (wsConnected) {
            setQueue(wsQueue);
            setQueueProcessing(wsQueueProcessing);
        }
    }, [wsConnected, wsQueue, wsQueueProcessing]);

    // Queue polling effect (fallback only when WebSocket is disconnected)
    useEffect(() => {
        fetchSettings();
        if (wsConnected) return;

        const queueInterval = setInterval(async () => {
            if (document.hidden || !isActive) return;
            try {
                await fetchQueue();
            } catch (err) {
                // Keep interval running to auto-reconnect on server reload
            }
        }, 3000);
        return () => clearInterval(queueInterval);
    }, [isActive, wsConnected]);

    // Active downloads polling effect
    const fetchActiveDownloads = async () => {
        try {
            const response = await axios.get(`${BACKEND_URL}/api/downloads`);
            setActiveDownloads(response.data || []);
        } catch (err) {
            // Silent fail for polling
        }
    };

    useEffect(() => {
        const downloadsInterval = setInterval(async () => {
            if (document.hidden || !isActive) return;
            try {
                await fetchActiveDownloads();
            } catch (err) {
                // Keep interval running to auto-reconnect on server reload
            }
        }, 3000);
        return () => clearInterval(downloadsInterval);
    }, [isActive]);

    const handleAddToQueue = async () => {
        if (!url && !isPlaylist) return;

        // For playlists, show confirmation first
        if (isPlaylist && playlistVideos.length > 0) {
            const selectedCount = selectedPlaylistVideos.length;
            if (selectedCount === 0) {
                setError('Please select at least one video.');
                return;
            }

            // Show confirmation modal
            setPlaylistConfirmData({
                videoCount: selectedCount,
                totalCount: playlistVideos.length
            });
            setShowPlaylistConfirm(true);
            return;
        }

        // Single video - add directly
        try {
            const addRes = await axios.post(`${BACKEND_URL}/api/queue/add`, {
                url,
                format,
                format_id: format === 'audio' ? null : selectedFormatId,
                auto_separate: autoSeparate,
                subfolder: subfolder.trim() || null,
                title: videoInfo?.title || '',
                options: toApiOptions(dlOptions, format, videoInfo?.duration_seconds)
            });
            if (addRes.data?.status === 'already_downloaded') {
                toast(`Already in your library, skipped: ${addRes.data.title}`);
            }

            setUrl('');
            fetchQueue();
        } catch (err) {
            setError('Failed to add to queue.');
        }
    };

    const handleConfirmPlaylistDownload = async () => {
        console.log('[Downloader] handleConfirmPlaylistDownload called');
        console.log('[Downloader] playlistVideos:', playlistVideos);
        console.log('[Downloader] selectedPlaylistVideos:', selectedPlaylistVideos);
        const videosToAdd = playlistVideos.filter(v =>
            selectedPlaylistVideos.includes(v.id)
        );
        console.log('[Downloader] videosToAdd:', videosToAdd);
        // Immediately close the confirmation modal so UI updates without delay
        setShowPlaylistConfirm(false);
        setPlaylistConfirmData(null);

        if (videosToAdd.length === 0) {
            console.error('[Downloader] No videos to add! selectedPlaylistVideos IDs do not match any playlistVideos IDs.');
            setError('No videos selected to download.');
            return;
        }

        try {
            const payload = {
                videos: videosToAdd.map(v => ({
                    url: v.url || `https://www.youtube.com/watch?v=${v.id}`,
                    title: v.title
                })),
                format,
                format_id: format === 'audio' ? null : selectedFormatId,
                auto_separate: autoSeparate,
                subfolder: subfolder.trim() || null,
                options: toApiOptions({ ...dlOptions, clipOn: false }, format, 0)
            };
            console.log('[Downloader] Posting to /api/queue/add-batch with payload:', JSON.stringify(payload, null, 2));
            const batchRes = await axios.post(`${BACKEND_URL}/api/queue/add-batch`, payload);
            console.log('[Downloader] add-batch response:', batchRes.data);
            if (batchRes.data?.skipped) {
                toast(`${batchRes.data.skipped} already in your library, skipped`);
            }

            // Start queue processing immediately
            try {
                console.log('[Downloader] Posting to /api/queue/start');
                const startRes = await axios.post(`${BACKEND_URL}/api/queue/start`);
                console.log('[Downloader] queue/start response:', startRes.data);
            } catch (startErr) {
                console.error('[Downloader] queue/start failed:', startErr);
            }

            setUrl('');
            setPlaylistVideos([]);
            setSelectedPlaylistVideos([]);
            setSubfolder('');
            setIsPlaylist(false);
            fetchQueue();
        } catch (err) {
            console.error('[Downloader] add-batch failed:', err);
            setError(err?.response?.data?.detail || 'Failed to add playlist to queue.');
        }
    };

    const manyLinks = extractLinks(url);
    const isMany = manyLinks.length > 1;

    const handleAnalyzeMany = async () => {
        const links = manyLinks;
        setError(null);
        setIsAnalyzing(true);
        setBatchRows(links.map((u) => ({ url: u, state: 'loading' })));
        const patch = (u, data) => setBatchRows((rows) => rows.map((r) => (r.url === u ? { ...r, ...data } : r)));
        let already = {};
        try {
            const res = await axios.post(`${BACKEND_URL}/api/download/check`, { urls: links });
            already = res.data?.found || {};
        } catch { /* the queue skips duplicates anyway */ }
        const todo = links.filter((u) => {
            if (already[u]) {
                patch(u, { state: 'dup', title: already[u].title });
                return false;
            }
            return true;
        });
        let next = 0;
        const worker = async () => {
            while (next < todo.length) {
                const u = todo[next++];
                try {
                    const res = await axios.post(`${BACKEND_URL}/api/yt-formats`, { url: u, check_playlist: true }, { timeout: 120000 });
                    const d = res.data || {};
                    if (d.is_playlist) {
                        patch(u, { state: 'error', title: d.title, note: 'This is a playlist. Analyze it on its own to pick videos.' });
                    } else {
                        patch(u, { state: 'ok', title: d.title, thumbnail: d.thumbnail, duration: d.duration_text, uploader: d.uploader });
                    }
                } catch (err) {
                    patch(u, { state: 'error', note: 'Could not open this link. Check that it is correct and from a supported site.' });
                }
            }
        };
        await Promise.all([worker(), worker(), worker()]);
        setIsAnalyzing(false);
    };

    const handleBatchAdd = async () => {
        const ready = batchRows.filter((r) => r.state === 'ok');
        if (!ready.length) return;
        setBatchBusy(true);
        try {
            const res = await axios.post(`${BACKEND_URL}/api/queue/add-batch`, {
                videos: ready.map((r) => ({ url: r.url, title: r.title || r.url })),
                format,
                format_id: null,
                auto_separate: autoSeparate,
                subfolder: subfolder.trim() || null,
                options: toApiOptions({ ...dlOptions, clipOn: false }, format, 0)
            });
            const { added = 0, skipped = 0 } = res.data || {};
            toast.success(`${added} added to the queue${skipped ? `, ${skipped} skipped (already in your library)` : ''}`);
            if (added) {
                await axios.post(`${BACKEND_URL}/api/queue/start`).catch(() => {});
            }
            setUrl('');
            setBatchRows([]);
            fetchQueue();
        } catch (err) {
            toast.error(err?.response?.data?.detail || 'Could not add the links.');
        } finally {
            setBatchBusy(false);
        }
    };

    const handleRemoveFromQueue = async (queueId) => {
        try {
            await axios.post(`${BACKEND_URL}/api/queue/remove`, { queue_id: queueId });
            fetchQueue();
        } catch (err) {
            // Silent fail
        }
    };

    const handleClearQueue = async () => {
        try {
            await axios.post(`${BACKEND_URL}/api/queue/clear`);
            fetchQueue();
        } catch (err) {
            // Silent fail
        }
    };

    const handleStartQueue = async () => {
        try {
            await axios.post(`${BACKEND_URL}/api/queue/start`);
            fetchQueue();
        } catch (err) {
            // Silent fail
        }
    };

    const handleStopQueue = async () => {
        try {
            await axios.post(`${BACKEND_URL}/api/queue/stop`);
            fetchQueue();
        } catch (err) {
            // Silent fail
        }
    };

    const handleToggleRandomDelay = async (enabled) => {
        setRandomDelay(enabled);
        try {
            await axios.post(`${BACKEND_URL}/api/settings/random-delay`, { enabled });
        } catch (err) {
            // Revert on fail
            setRandomDelay(!enabled);
        }
    };

    useEffect(() => {
        let cancelled = false;
        axios.get(`${BACKEND_URL}/api/ytdlp-version`)
            .then((res) => { if (!cancelled) setYtdlpVersion(res.data); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    const handleUrlChange = (raw) => {
        setExisting(null);
        if (status === 'completed') {
            setStatus(null);
            setLastCompletedFile(null);
        }
        setBatchRows([]);
        if (extractLinks(raw).length > 1) {
            // several links: tidy each one, keep one per line
            const tidy = cleanLink ? raw.split(/(\s+)/).map((t) => (/^https?:\/\//i.test(t) ? cleanYouTubeUrl(t).url : t)).join('') : raw;
            setUrl(tidy);
            setCleanNote(null);
            return;
        }
        if (!cleanLink) {
            setUrl(raw);
            setCleanNote(null);
            return;
        }
        const result = cleanYouTubeUrl(raw);
        setUrl(result.url);
        setCleanNote(result.removed.length ? result.removed : null);
    };

    const toggleCleanLink = (enabled) => {
        setCleanLink(enabled);
        localStorage.setItem('cleanLinkAuto', String(enabled));
        if (enabled && url) {
            const result = cleanYouTubeUrl(url);
            setUrl(result.url);
            setCleanNote(result.removed.length ? result.removed : null);
        } else {
            setCleanNote(null);
        }
    };

    const cleanLinkRow = (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-2 text-xs text-gray-400">
            <label className="flex cursor-pointer items-center gap-2 text-gray-200">
                <input
                    type="checkbox"
                    checked={cleanLink}
                    onChange={(e) => toggleCleanLink(e.target.checked)}
                    className="h-3.5 w-3.5 accent-primary-400"
                />
                <span className="font-semibold">Clean link automatically</span>
            </label>
            <span>(removes playlist and other extra parameters)</span>
            {cleanNote && cleanNote.some((k) => ['list', 'index', 'start_radio', 't'].includes(k)) && (
                <span className="text-emerald-400" role="status">
                    ✓ Removed: {cleanNote.filter((k) => ['list', 'index', 'start_radio', 't'].includes(k)).join(', ')}
                </span>
            )}
            {ytdlpVersion?.version && (
                <span
                    className="ml-auto font-mono text-[11px] text-gray-500"
                    title={ytdlpVersion.restart_needed
                        ? `Updated to ${ytdlpVersion.version}; restart the app to use it (running ${ytdlpVersion.loaded_version})`
                        : 'Installed yt-dlp version (updates automatically)'}
                >
                    yt-dlp {ytdlpVersion.version}{ytdlpVersion.restart_needed ? ' ↻' : ''}
                </span>
            )}
        </div>
    );

    const handleAnalyze = async () => {
        if (!url) return;
        if (isMany) return handleAnalyzeMany();
        setIsAnalyzing(true);
        setError(null);
        setVideoInfo(null);
        setAvailableFormats([]);
        setPlaylistVideos([]);
        setSelectedPlaylistVideos([]);
        setIsPlaylist(false);
        setSubfolder('');
        setExisting(null);

        try {
            const response = await axios.post(
                `${BACKEND_URL}/api/yt-formats`,
                { url, check_playlist: true },
                { timeout: 120000 }
            );
            setVideoInfo(response.data);

            // Check if this is a playlist
            if (response.data.is_playlist) {
                setIsPlaylist(true);
                setPlaylistVideos(response.data.videos || []);
                // Pre-select all videos
                setSelectedPlaylistVideos(response.data.videos?.map(v => v.id) || []);
                // Pre-fill subfolder with sanitized playlist/channel title
                const rawTitle = response.data.title || 'Playlist';
                // Strip invalid filename chars AND leading @ (channel handles)
                const safeTitle = rawTitle.replace(/[\\/:*?"<>|]/g, '_').replace(/^@+/, '').trim();
                setSubfolder(safeTitle);
            } else {
                // Single video - filter formats
                const allFormats = response.data.formats || [];
                const isYt = response.data.is_youtube;
                const filtered = allFormats.filter(f => {
                    if (format === 'audio') {
                        // Audio: vcodec is 'none' or missing, or format explicitly audio-only
                        return f.vcodec === 'none' || (!f.vcodec && f.acodec && f.acodec !== 'none');
                    }
                    // Video: must have some video codec
                    // For non-YouTube, vcodec may be null but format has a resolution
                    return f.vcodec && f.vcodec !== 'none';
                });

                // If no filtered formats (e.g. Facebook returns combined streams), show all
                const finalFormats = filtered.length > 0 ? filtered : allFormats;

                setAvailableFormats(finalFormats);
                if (finalFormats.length > 0) {
                    // Prefer H.264 (AVC): it joins into an MP4 without re-encoding
                    const avc = finalFormats.filter((f) => /^avc/i.test(f.vcodec || ''));
                    const pick = format === 'video' && avc.length ? avc[avc.length - 1] : finalFormats[finalFormats.length - 1];
                    setSelectedFormatId(pick.format_id);
                }
                // Already downloaded before? Tell the user right away
                axios.post(`${BACKEND_URL}/api/download/check`, { urls: [url] })
                    .then((res) => setExisting(Object.values(res.data?.found || {})[0] || null))
                    .catch(() => {});
            }
        } catch (err) {
            // Use backend's specific error message if available (e.g. playlist too large)
            const detail = err?.response?.data?.detail;
            if (detail) {
                setError(detail);
            } else {
                setError('Failed to analyze link. Check if URL is valid.');
            }
        } finally {
            setIsAnalyzing(false);
        }
    };

    // Update filtered formats when tab changes
    useEffect(() => {
        if (videoInfo && !videoInfo.is_playlist && videoInfo.formats) {
            const isYt = videoInfo.is_youtube;
            const allFormats = videoInfo.formats;
            const filtered = allFormats.filter(f => {
                if (format === 'audio') {
                    return f.vcodec === 'none' || (!f.vcodec && f.acodec && f.acodec !== 'none');
                }
                return f.vcodec && f.vcodec !== 'none';
            });
            const finalFormats = filtered.length > 0 ? filtered : allFormats;
            setAvailableFormats(finalFormats);
            // Always keep the selection valid for the CURRENT tab: re-select when
            // there is no remembered format, or when the current selection is not
            // part of this tab's format list (e.g. switching video -> audio).
            if (finalFormats.length > 0) {
                setSelectedFormatId(prev => (lastVideoId && finalFormats.some(f => f.format_id === prev))
                    ? prev
                    : finalFormats[finalFormats.length - 1].format_id);
            }
        }
    }, [format, videoInfo, lastVideoId]);

    // Save selected format to localStorage when it changes (only if checkbox is checked)
    useEffect(() => {
        if (selectedFormatId && videoInfo && !videoInfo.is_playlist && rememberFormat && url) {
            try {
                const urlParams = new URLSearchParams(new URL(url).search);
                const videoId = urlParams.get('v') || videoInfo.id;
                if (videoId) {
                    setLastVideoId(videoId);
                    setLastSelectedFormat(selectedFormatId);
                    localStorage.setItem('lastVideoId', videoId);
                    localStorage.setItem('lastSelectedFormat', selectedFormatId);
                }
            } catch {
                // Invalid URL, skip
            }
        }
    }, [selectedFormatId, videoInfo, url, rememberFormat]);

    // Track title of the video that is CURRENTLY downloading
    // (distinct from videoInfo.title which may change as user analyzes new URLs)
    const [downloadingTitle, setDownloadingTitle] = useState('');

    const handleDownload = async (force = false) => {
        console.log('[Downloader] handleDownload clicked. url:', url, 'isPlaylist:', isPlaylist, 'playlistVideos.length:', playlistVideos.length, 'selectedPlaylistVideos:', selectedPlaylistVideos);
        if (!url) { console.log('[Downloader] No URL, returning early'); return; }

        // If displaying a playlist, directly add selected items to queue and start (skip confirmation modal)
        if (isPlaylist && playlistVideos.length > 0) {
            console.log('[Downloader] Playlist mode — calling handleConfirmPlaylistDownload directly');
            handleConfirmPlaylistDownload();
            return;
        }

        console.log('[Downloader] handleDownload called with url:', url, 'format:', format, 'format_id:', selectedFormatId);
        // Audio mode always lets yt-dlp choose the best audio stream.  This
        // avoids accidentally passing a combined/video-only stream ID.
        let effectiveFormatId = format === 'audio' ? null : selectedFormatId;
        if (format !== 'audio' && videoInfo && !videoInfo.is_playlist && Array.isArray(videoInfo.formats)) {
            const validForTab = videoInfo.formats
                .filter(f => format === 'audio'
                    ? (f.vcodec === 'none' || (!f.vcodec && f.acodec && f.acodec !== 'none'))
                    : (f.vcodec && f.vcodec !== 'none'))
                .map(f => f.format_id);
            if (effectiveFormatId && !validForTab.includes(effectiveFormatId)) {
                console.warn(`[Downloader] format_id ${effectiveFormatId} invalid for ${format} tab — using best`);
                effectiveFormatId = '';
            }
        }
        const clip = clipRange(dlOptions, videoInfo?.duration_seconds);
        if (clip.active && clip.error) {
            setError(clip.error);
            return;
        }
        setExisting(null);
        setStartedAt(Date.now());
        setStatus('processing');
        setProgress(0);
        setCurrentStep('Starting download...');
        setDownloadInfo({ speed: '', eta: '' });
        setError(null);
        // Capture the title NOW before videoInfo might change
        setDownloadingTitle(videoInfo?.title || url);

        try {
            console.log('[Downloader] Sending POST to /api/download');
            const response = await axios.post(`${BACKEND_URL}/api/download`, {
                url,
                format,
                format_id: effectiveFormatId,
                subfolder: subfolder.trim() || null,
                auto_separate: autoSeparate,
                options: toApiOptions(dlOptions, format, videoInfo?.duration_seconds),
                force: force === true
            });

            console.log('[Downloader] Response:', response.data);

            if (response.data.status === 'already_downloaded') {
                setStatus(null);
                setProgress(0);
                setExisting(response.data);
                return;
            }

            // Handle special responses from server
            if (response.data.status === 'duplicate') {
                setStatus('completed');
                setProgress(100);
                setCurrentStep('Already downloaded');
                setError(`Already in library: ${response.data.message}`);
                return;
            }

            if (response.data.status === 'processing') {
                // Already being downloaded — attach to existing task
                setTaskId(response.data.task_id);
                setCurrentTaskId(response.data.task_id);
                setCurrentStep('Download already in progress...');
                return;
            }

            console.log('[Downloader] Setting taskId:', response.data.task_id);
            setTaskId(response.data.task_id);
            setCurrentTaskId(response.data.task_id);
        } catch (err) {
            console.error('[Downloader] Download failed:', err, err?.response?.data);
            setError(err?.response?.data?.detail || 'Failed to start download.');
            setStatus('error');
        }
    };


    const handleCancelDownload = async (idToCancel) => {
        const targetId = idToCancel || currentTaskId || taskId;
        if (!targetId) return;

        try {
            const response = await axios.post(`${BACKEND_URL}/api/download/cancel`, {
                task_id: targetId
            });

            if (response.data.status === 'cancelled' || response.data.status === 'already_finished') {
                if (targetId === taskId) {
                    setTaskId(null);
                    setStatus(null);
                    setProgress(0);
                }
                setError(null);
                fetchActiveDownloads();
            }
        } catch (err) {
            if (err.response?.data?.status === 'already_finished') {
                setStatus('completed');
            }
        }
    };

    // Cancel all active downloads AND stop the queue
    const handleCancelAll = async () => {
        try {
            await axios.post(`${BACKEND_URL}/api/queue/stop`);
            const toCancel = [...activeDownloads];
            for (const dl of toCancel) {
                try { await axios.post(`${BACKEND_URL}/api/download/cancel`, { task_id: dl.task_id }); } catch (_) { }
            }
            if (taskId) {
                try { await axios.post(`${BACKEND_URL}/api/download/cancel`, { task_id: taskId }); } catch (_) { }
            }
            setTaskId(null);
            setStatus(null);
            setProgress(0);
            fetchActiveDownloads();
            fetchQueue();
        } catch (err) { }
    };

    const isWorking = isAnalyzing || status === 'processing';
    const pendingCount = queue.filter(item => item.status === 'pending').length;

    const resetForNext = () => {
        setUrl('');
        setVideoInfo(null);
        setAvailableFormats([]);
        setIsPlaylist(false);
        setPlaylistVideos([]);
        setSelectedPlaylistVideos([]);
        setStatus(null);
        setProgress(0);
        setLastCompletedFile(null);
        setError(null);
        setExisting(null);
        setCleanNote(null);
        setTimeout(() => linkRef.current?.focus(), 0);
    };

    // After a link is analyzed (or a download runs) the big paste box folds down to two lines
    const compact = isMany ? batchRows.length > 0 : (!!videoInfo || status === 'processing' || status === 'completed');

    return (
        <div className="mx-auto grid max-w-7xl gap-3 pb-40 xl:h-[calc(100vh-10.5rem)] xl:grid-cols-[minmax(0,1fr)_22rem] xl:pb-0">
            <div className="flex min-w-0 flex-col gap-3 xl:min-h-0 xl:overflow-y-auto xl:pr-1">
            {status === 'completed' && lastCompletedFile && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4"><div className="min-w-0"><p className="flex items-center gap-2 font-bold text-white"><CheckCircle className="h-4 w-4 text-emerald-400" />Download complete</p><p className="max-w-md truncate text-xs text-emerald-300" title={lastCompletedFile}>{lastCompletedFile.split(/[\\/]/).pop()}</p></div><div className="flex flex-wrap gap-2"><button onClick={() => playTrack({ url: `${BACKEND_URL}/api/media/stream?path=${encodeURIComponent(lastCompletedFile)}`, title: lastCompletedFile.split(/[\\/]/).pop(), path: lastCompletedFile, type: 'audio', badge: 'DOWNLOAD' })} className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-black text-dark-950">Play</button><button onClick={() => onSeparate?.(lastCompletedFile)} className="rounded-lg bg-primary-600 px-3 py-2 text-xs font-bold text-white">Open in Separation</button><button onClick={() => { window.location.hash = '#/library'; }} className="rounded-lg border border-white/15 px-3 py-2 text-xs font-bold text-gray-200 hover:bg-white/10">Show in Library</button><button onClick={resetForNext} className="rounded-lg border border-white/15 px-3 py-2 text-xs font-bold text-gray-200 hover:bg-white/10">Download another</button></div></div>}
            <section className={`flex flex-col rounded-2xl border border-white/10 bg-dark-900/60 p-3 shadow-xl ${compact ? '' : 'flex-1 min-h-[45vh]'}`}>
                <div className="flex flex-1 gap-2 rounded-xl bg-dark-800 p-1">
                    <div className="flex items-start pl-3 pt-3 text-gray-400"><Link className="h-4 w-4" /></div>
                    <textarea ref={linkRef} value={url} onChange={(e) => handleUrlChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && url && !isAnalyzing) { e.preventDefault(); handleAnalyze(); } }} rows={compact ? 2 : 5} aria-label="Links to download" placeholder={"Paste a link, or many links (one per line)\nYouTube, Facebook, X, Instagram, TikTok, Pinterest..."} className={`${compact ? 'min-h-[3rem]' : 'min-h-[7.5rem]'} min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-snug text-white outline-none placeholder:text-gray-600`} />
                    <button onClick={handleAnalyze} disabled={!url || isAnalyzing} className="flex items-center gap-2 self-start rounded-lg bg-primary-600 px-4 py-2 text-xs font-black text-white disabled:opacity-40">{isAnalyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{isAnalyzing ? 'Analyzing' : isMany ? `Analyze ${manyLinks.length} links` : 'Analyze'}</button>
                </div>
            {cleanLinkRow}
            {!compact && <SupportedSites />}
            </section>

            {isMany && batchRows.length > 0 && <BatchPanel rows={batchRows} format={format} setFormat={setFormat} opts={dlOptions} setOpts={setDlOptions} onRemove={(u) => { setBatchRows((rows) => rows.filter((r) => r.url !== u)); setUrl((text) => text.split(/\s+/).filter((t) => t && t !== u).join('\n')); }} onAdd={handleBatchAdd} busy={batchBusy} analyzing={isAnalyzing} />}

            {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200"><AlertCircle className="mr-2 inline h-4 w-4" />{error}</div>}

            {!isMany && <div>
                <section className="rounded-2xl border border-white/10 bg-dark-900/60 p-4 shadow-xl">
                    <p className="mb-3 text-[10px] font-black uppercase tracking-widest text-gray-500">Download setup</p>
                    <fieldset disabled={isWorking} className="m-0 min-w-0 border-0 p-0 disabled:opacity-60">{videoInfo ? <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-stretch"><div className="flex min-w-0 flex-1 gap-3 rounded-xl bg-dark-800/70 p-3">{videoInfo.thumbnail && <div className="relative h-20 w-36 shrink-0"><img src={videoInfo.thumbnail} alt="" className="h-full w-full rounded-lg object-cover" />{videoInfo.duration_text && <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">{videoInfo.duration_text}</span>}</div>}<div className="min-w-0"><p className="line-clamp-2 text-sm font-bold text-white">{videoInfo.title}</p>{!isPlaylist && videoInfo.duration_text && <p className="mt-1.5 text-sm text-primary-100"><span className="text-gray-500">Length </span><span className="font-mono font-bold">{videoInfo.duration_text}</span></p>}<p className="mt-1.5 text-xs text-gray-500">{isPlaylist ? `${playlistVideos.length} videos in playlist` : (describeVideo({ ...videoInfo, uploader: '', chapter_count: 0, duration_text: '' }, format, dlOptions, availableFormats.find((f) => f.format_id === selectedFormatId)) || 'Ready to download')}</p>{!isPlaylist && videoInfo.description && <div className="mt-2"><p className={`whitespace-pre-line break-words text-xs leading-relaxed text-gray-400 ${showDesc ? 'max-h-48 overflow-y-auto' : 'line-clamp-2'}`}>{videoInfo.description}</p><button type="button" onClick={() => setShowDesc((v) => !v)} className="mt-1 text-[11px] font-bold text-gray-400 hover:text-white cursor-pointer">{showDesc ? 'Show less' : 'Show description'}</button></div>}</div></div><div className="grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-dark-800 p-1 sm:w-52 sm:grid-cols-1"><button onClick={() => setFormat('audio')} className={`rounded-lg px-3 py-2 text-xs font-bold ${format === 'audio' ? 'bg-primary-600 text-white' : 'text-gray-400 hover:text-white'}`}><Music className="mr-1 inline h-4 w-4" />Audio</button><button onClick={() => setFormat('video')} className={`rounded-lg px-3 py-2 text-xs font-bold ${format === 'video' ? 'bg-primary-600 text-white' : 'text-gray-400 hover:text-white'}`}><Video className="mr-1 inline h-4 w-4" />MP4 Video</button></div></div> : <div className="mb-4 rounded-xl border border-dashed border-white/10 p-5 text-center text-xs text-gray-500">Analyze a link to see its title and download choices.</div>}
                    <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">{format === 'audio' ? <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">{{ original: 'Best available audio, kept exactly as published (no re-encoding).', mp3: 'Best available audio, converted to MP3 (320 kbps).', flac: 'Best available audio, converted to lossless FLAC.', wav: 'Best available audio, converted to uncompressed WAV.' }[dlOptions.audioFormat]}</p> : <select value={selectedFormatId} onChange={(e) => setSelectedFormatId(e.target.value)} className="w-full rounded-lg border border-white/10 bg-dark-800 px-3 py-2 text-xs text-white outline-none">{availableFormats.map((item, index) => <option key={`${item.format_id}-${index}`} value={item.format_id}>{item.label}</option>)}</select>}<label className="flex items-center gap-2 rounded-lg bg-dark-800 px-3 py-2 text-xs text-gray-300"><input type="checkbox" checked={autoSeparate} onChange={(e) => setAutoSeparate(e.target.checked)} className="accent-primary-500" />Send to Separation</label></div>
                    {!isPlaylist && <DownloadOptions format={format} opts={dlOptions} setOpts={setDlOptions} videoInfo={videoInfo} />}
                    {existing && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100"><span>You already downloaded this: <strong className="font-bold">{existing.title}</strong></span><span className="flex gap-2"><button onClick={() => { window.location.hash = '#/library'; }} className="rounded-lg border border-white/15 px-3 py-1.5 font-bold hover:bg-white/10">Show in Library</button><button onClick={() => handleDownload(true)} className="rounded-lg bg-amber-600/80 px-3 py-1.5 font-bold text-white hover:bg-amber-500">Download again</button></span></div>}
                </fieldset>
                    {status === 'processing' ? <div className="mt-3 rounded-xl border border-primary-500/30 bg-primary-500/5 p-3"><div className="flex items-center justify-between gap-3"><p className="min-w-0 truncate text-sm font-bold text-white">{currentStep || 'Downloading…'}</p><button onClick={() => handleCancelDownload()} className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-600/15 px-3 text-xs font-bold text-red-300 hover:bg-red-600/30"><X className="h-3.5 w-3.5" />Cancel</button></div><div className="mt-2 h-2.5 overflow-hidden rounded-full bg-dark-700"><div className="h-full bg-gradient-to-r from-primary-500 to-emerald-400 transition-all" style={{ width: `${progress}%` }} /></div><div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 font-mono text-[11px] text-gray-400"><span>{Math.round(progress)}%</span><span className="flex flex-wrap gap-x-4">{downloadInfo.speed && downloadInfo.speed !== 'N/A' && <span>Speed {downloadInfo.speed}</span>}{downloadInfo.eta && downloadInfo.eta !== 'N/A' && <span>Left {downloadInfo.eta}</span>}{startedAt && <span>Running {formatClock((tick - startedAt) / 1000)}</span>}</span></div></div> : <div className="mt-3 grid gap-2 border-t border-white/5 pt-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]"><input value={subfolder} onChange={(e) => setSubfolder(e.target.value)} placeholder="Optional download subfolder" className="min-w-0 rounded-lg border border-white/10 bg-dark-800 px-3 py-2 text-xs text-white outline-none" /><button onClick={() => handleDownload()} disabled={!url || isWorking || (isPlaylist && selectedPlaylistVideos.length === 0)} className="flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-red-600 to-primary-600 px-4 py-2 text-sm font-black text-white shadow-lg shadow-red-500/15 transition hover:brightness-110 disabled:opacity-40">{isWorking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{isWorking ? 'Downloading…' : isPlaylist ? `Download ${selectedPlaylistVideos.length} videos` : 'Download now'}</button><button onClick={handleAddToQueue} disabled={!url || isWorking} className="flex items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/10 bg-dark-800 px-4 py-2 text-sm font-bold text-gray-200 transition hover:border-primary-500/40 hover:bg-dark-700 hover:text-white disabled:opacity-40"><List className="h-4 w-4" />Add to queue</button></div>}
                    </section>
            </div>}

            </div>

            <aside className="flex min-w-0 flex-col xl:min-h-0" aria-label="Download queue">
            <section className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-dark-900/60 shadow-xl"><div className="flex flex-wrap items-center justify-between gap-2 p-3"><div><p className="font-bold text-white">Queue</p><p className="text-xs text-gray-500">{queue.length} items · {queueProcessing ? 'Processing' : `${pendingCount} pending`}</p></div><div className="flex flex-wrap gap-2"><button onClick={handleClearQueue} disabled={!queue.length} className="rounded-lg bg-dark-800 px-3 py-2 text-xs font-bold text-gray-300 hover:text-white disabled:opacity-40">Clear completed</button><button onClick={queueProcessing ? handleStopQueue : handleStartQueue} disabled={!queueProcessing && !pendingCount} className="rounded-lg bg-dark-800 px-3 py-2 text-xs font-bold text-gray-300 disabled:opacity-40">{queueProcessing ? 'Pause' : 'Start'}</button><button onClick={() => setShowV2Queue(!showV2Queue)} className="rounded-lg bg-dark-800 px-3 py-2 text-xs font-bold text-gray-300">{showV2Queue ? 'Hide items' : 'View items'}</button></div></div>{showV2Queue && <div className="max-h-96 min-h-0 flex-1 overflow-y-auto border-t border-white/5 xl:max-h-none">{[...queue].sort((a, b) => (b.status === 'downloading') - (a.status === 'downloading')).map((item, index) => <div key={item.queue_id || index} className="flex items-center justify-between gap-3 border-b border-white/5 px-4 py-2.5 last:border-b-0"><div className="min-w-0"><p className="truncate text-xs font-medium text-white">{item.title || item.url}</p>{(() => { const live = item.status === 'downloading' ? activeDownloads.find((d) => d.task_id === item.task_id) : null; return <><p className="text-[10px] text-gray-500">{item.format_type} · {item.status}{live ? ` · ${Math.round(live.progress || 0)}%${live.download_info?.speed && live.download_info.speed !== 'N/A' ? ` · ${live.download_info.speed}` : ''}${live.download_info?.eta && live.download_info.eta !== 'N/A' ? ` · ${live.download_info.eta} left` : ''}` : ''}</p>{live && /try|problem|retry/i.test(live.current_step || '') && <p className="text-[10px] text-amber-300">{live.current_step}</p>}{live && <div className="mt-1 h-1 w-40 overflow-hidden rounded-full bg-dark-700"><div className="h-full bg-gradient-to-r from-primary-500 to-emerald-400" style={{ width: `${live.progress || 0}%` }} /></div>}</>; })()}</div>{item.status === 'pending' && <button onClick={() => handleRemoveFromQueue(item.queue_id)} className="text-xs text-red-400">Remove</button>}</div>)}</div>}</section>
            </aside>
        </div>
    );
};

export default memo(DownloaderTab);

