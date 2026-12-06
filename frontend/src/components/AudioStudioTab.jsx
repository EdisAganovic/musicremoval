import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, memo } from "react";
import axios from "axios";
import { BACKEND_URL } from "../config";
import { Layers, Plus } from "lucide-react";
import "./audiostudio/studio.css";
import { snapToGrid } from "./audiostudio/utils/audioMath";
import { useProjectHistory } from "./audiostudio/hooks/useProjectHistory";
import { useAudioEngine } from "./audiostudio/hooks/useAudioEngine";
import { useStudioLayout } from "./audiostudio/hooks/useStudioLayout";
import { SelectionInspector } from "./audiostudio/components/SelectionInspector";
import { useTimelineSelection } from "./audiostudio/hooks/useTimelineSelection";
import { PanelResizeHandle } from "./audiostudio/components/PanelResizeHandle";

// Sub-components & Modals
import { DAWHeader } from "./audiostudio/components/DAWHeader";
import { DAWTransport } from "./audiostudio/components/DAWTransport";
import { VideoPlayerPanel } from "./audiostudio/components/VideoPlayerPanel";
import { TimelineRuler } from "./audiostudio/components/TimelineRuler";
import { TimelineZoomControls, MIN_ZOOM, MAX_ZOOM } from "./audiostudio/components/TimelineZoomControls";
import { TrackLaneControls } from "./audiostudio/components/TrackLaneControls";
import { TrackWaveform } from "./audiostudio/components/TrackWaveform";
import { MinimapScrollbar } from "./audiostudio/components/MinimapScrollbar";
import { StudioToolbar } from "./audiostudio/components/StudioToolbar";
import { StudioModals } from "./audiostudio/modals/StudioModals";

function AudioStudioTab({ isActive = true, initialFilePath = null, onClearInitialFile, initialProjectId = null, onClearInitialProject }) {
  // -------------------------------------------------------------
  // STATE MANAGEMENT
  // -------------------------------------------------------------
  const [projects, setProjects] = useState([]);
  const [activeProject, setActiveProject] = useState(null);
  const activeProjectStateRef = useRef(null);
  useEffect(() => { activeProjectStateRef.current = activeProject; }, [activeProject]);
  const [loading, setLoading] = useState(false);
  const [_error, setError] = useState(null);
  const [notificationMsg, setNotificationMsg] = useState(null);

  // Modals State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newProjName, setNewProjName] = useState("New Cartoon Audio Project");
  const [newProjFile, setNewProjFile] = useState(null);
  const [libraryFiles, setLibraryFiles] = useState([]);
  const [selectedLibPath, setSelectedLibPath] = useState("");
  const [createDuration, setCreateDuration] = useState("");

  const [showPassModal, setShowPassModal] = useState(false);
  const [passName, setPassName] = useState("TIGER SFX & Dialogue Focus");
  const [passModel, setPassModel] = useState("tiger");
  const [passRoformerModel, setPassRoformerModel] = useState("mel_band_roformer_crowd_aufr33_viperx_sdr_8.7144.ckpt");
  const [passTigerTarget, setPassTigerTarget] = useState("dialogue_sfx");
  const [passTigerOverlap, setPassTigerOverlap] = useState(50);
  const [passDemucsStems, setPassDemucsStems] = useState(4);
  const [passSpleeterStems, setPassSpleeterStems] = useState(2);
  const [passRunning, setPassRunning] = useState(false);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importTrackName, setImportTrackName] = useState("🎙️ Translated Voiceover / Dub");

  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState("");
  const [showExportPreviewModal, setShowExportPreviewModal] = useState(false);
  const [showBatchExports, setShowBatchExports] = useState(false);
  const [exportPreviewData, setExportPreviewData] = useState(null);

  // DAW Tools, Zoom, Video Panel State
  const [activeTool, setActiveTool] = useState("select");
  const [hoverTime, setHoverTime] = useState(null);
  const [snapGrid, setSnapGrid] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [markers, setMarkers] = useState([]);
  const [isLooping, setIsLooping] = useState(false);
  const { layout, updateLayout, resetLayout } = useStudioLayout();
  const [showLayoutControls, setShowLayoutControls] = useState(false);
  const setVideoWidth = useCallback(value => updateLayout("videoWidth", value), [updateLayout]);
  const setVideoExpanded = useCallback(value => updateLayout("videoExpanded", value), [updateLayout]);
  const setMixerWidth = useCallback(value => updateLayout("mixerWidth", value), [updateLayout]);
  const [trackSearch, setTrackSearch] = useState("");
  const [modelFilter, setModelFilter] = useState("all");
  const [compactTracks, setCompactTracks] = useState(false);
  const [fitFiveTracks, setFitFiveTracks] = useState(true);
  const [fitTrackHeight, setFitTrackHeight] = useState(68);
  const [minimizedTracks, setMinimizedTracks] = useState({});

  useEffect(() => {
    setTrackSearch("");
    setModelFilter("all");
  }, [activeProject?.id]);

  // Inline Track Editing
  const [editingTrackId, setEditingTrackId] = useState(null);
  const [editingName, setEditingName] = useState("");

  // Refs
  const videoRef = useRef(null);
  const timelineContainerRef = useRef(null);
  // Layout effect: the new lane height lands in the same frame as the minimize/restore, so lanes animate straight to it
  useLayoutEffect(() => {
    const timeline = timelineContainerRef.current;
    if (!timeline || !fitFiveTracks || !isActive) return;
    const resize = () => {
      const ruler = timeline.querySelector('.studio-timeline-header');
      const available = timeline.clientHeight - (ruler?.getBoundingClientRect().height || 34) - 2;
      // Share the full editor height between the lanes so the workspace is always filled
      // (transport bar stays at the bottom). Many tracks bottom out at 68px and scroll.
      // Minimized lanes keep a fixed 68px; the open ones share what is left
      const minimized = timeline.querySelectorAll('.studio-track-minimized').length;
      const open = Math.max(1, timeline.querySelectorAll('.studio-track').length - minimized);
      setFitTrackHeight(Math.max(68, Math.min(280, Math.floor((available - minimized * 68) / open))));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(timeline);
    resize();
    return () => observer.disconnect();
  }, [fitFiveTracks, isActive, activeProject?.id, activeProject?.tracks, trackSearch, modelFilter, minimizedTracks]);
  const timelineRulerRef = useRef(null);
  const fitTimeline = useCallback(() => {
    setZoomLevel(MIN_ZOOM);
    if (timelineContainerRef.current) timelineContainerRef.current.scrollLeft = 0;
  }, []);
  // Ctrl + wheel over the timeline zooms (like most editors)
  useEffect(() => {
    const el = timelineContainerRef.current;
    if (!el || !isActive) return;
    const onWheel = (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      setZoomLevel((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z + (event.deltaY < 0 ? 0.5 : -0.5))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isActive, activeProject?.id]);
  // Listening to the selection: pre-roll is remembered between sessions
  const [preRollSec, setPreRollSecState] = useState(() => {
    const raw = localStorage.getItem("audio-studio-preroll");
    return raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : 1;
  });
  const setPreRollSec = useCallback((value) => {
    setPreRollSecState(value);
    try { localStorage.setItem("audio-studio-preroll", String(value)); } catch { /* storage unavailable */ }
  }, []);

  // Each project remembers its own zoom, minimized tracks and video panel
  const viewLoadedForRef = useRef(null);
  useEffect(() => {
    const id = activeProject?.id;
    if (!id) return;
    let saved = {};
    try { saved = (JSON.parse(localStorage.getItem("audio-studio-project-view-v1")) || {})[id] || {}; } catch { /* ignore corrupt data */ }
    setZoomLevel(Number.isFinite(saved.zoom) ? saved.zoom : 1.0);
    setMarkers(Array.isArray(saved.markers) ? saved.markers : []);
    setMinimizedTracks((prev) => {
      const others = Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith(`${id}:`)));
      (saved.minimized || []).forEach((trackId) => { others[`${id}:${trackId}`] = true; });
      return others;
    });
    if (Number.isFinite(saved.videoWidth)) updateLayout("videoWidth", saved.videoWidth);
    if (typeof saved.videoExpanded === "boolean") updateLayout("videoExpanded", saved.videoExpanded);
    viewLoadedForRef.current = id;
    // Only when the project changes; updateLayout is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id]);
  useEffect(() => {
    const id = activeProject?.id;
    if (!id || viewLoadedForRef.current !== id) return undefined;
    const timer = setTimeout(() => {
      try {
        const all = JSON.parse(localStorage.getItem("audio-studio-project-view-v1")) || {};
        all[id] = {
          zoom: zoomLevel,
          minimized: Object.keys(minimizedTracks).filter((key) => key.startsWith(`${id}:`) && minimizedTracks[key]).map((key) => key.slice(id.length + 1)),
          videoWidth: layout.videoWidth,
          videoExpanded: layout.videoExpanded,
          markers,
        };
        localStorage.setItem("audio-studio-project-view-v1", JSON.stringify(all));
      } catch { /* storage unavailable */ }
    }, 400);
    return () => clearTimeout(timer);
  }, [activeProject?.id, zoomLevel, minimizedTracks, layout.videoWidth, layout.videoExpanded, markers]);

  const isLoopingRef = useRef(isLooping);
  isLoopingRef.current = isLooping;

  const notifyTimerRef = useRef(null);
  const pendingSaveRef = useRef(null);
  const saveTimerRef = useRef(null);
  const saveSeqRef = useRef(0);
  const onApplyHistoryRef = useRef(null);
  const historyHookRef = useRef(null);
  const hasLoadedInitialDataRef = useRef(false);
  const isActiveRef = useRef(isActive);

  const showNotification = useCallback((msg) => {
    setNotificationMsg(msg);
    if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = setTimeout(() => setNotificationMsg(null), 3000);
  }, []);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  const decodedDurationRef = useRef(30);
  // Must match the duration the ruler/waveforms are drawn with (decoded audio length).
  // A stored project.duration (often a stale default like 30s) would make clicks map to the wrong time.
  const getProjectDuration = useCallback(() => {
    return decodedDurationRef.current || activeProject?.duration || 30;
  }, [activeProject]);

  // -------------------------------------------------------------
  // AUDIO ENGINE & HISTORY HOOKS (Strict Top-Level Declaration)
  // -------------------------------------------------------------
  const {
    isPlaying,
    currentTime,
    duration,
    masterVolume,
    setMasterVolume,
    trackPeakData,
    vuLevelsRef,
    currentTimeRef,
    pauseOffsetRef,
    isPlayingRef,
    populateTrackPeaks,
    loadTrackAudio,
    syncWebAudioGains,
    startPlayback,
    pausePlayback,
    stopPlayback,
    playRegion,
    regionPlaying,
    seekTo,
    setTrackPan
  } = useAudioEngine({ videoRef, isLoopingRef, getProjectDuration, isActive });
  useEffect(() => { decodedDurationRef.current = duration; }, [duration]);

  const historyHook = useProjectHistory({
    onApplyHistory: (tracks) => onApplyHistoryRef.current?.(tracks),
    onNotify: showNotification
  });
  historyHookRef.current = historyHook;

  // Update tracks with auto-save & history dispatch
  const updateProjectTracks = useCallback((newTracks, options = {}) => {
    setActiveProject(prev => {
      if (!prev) return prev;
      const updated = { ...prev, tracks: newTracks };

      // Push history unless from history undo/redo
      if (!options.fromHistory && historyHookRef.current) {
        historyHookRef.current.pushHistory(newTracks);
      }

      // Debounce auto-save
      pendingSaveRef.current = newTracks;
      saveSeqRef.current += 1;
      const seq = saveSeqRef.current;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      saveTimerRef.current = setTimeout(async () => {
        if (seq !== saveSeqRef.current) return;
        try {
          await axios.put(`${BACKEND_URL}/api/project/${prev.id}/tracks`, {
            tracks: pendingSaveRef.current
          });
        } catch (_err) {}
      }, options.immediate ? 0 : 400);

      return updated;
    });
  }, []);

  useEffect(() => {
    onApplyHistoryRef.current = (targetTracks) => {
      updateProjectTracks(targetTracks, { fromHistory: true, immediate: true });
      syncWebAudioGains(targetTracks);
    };
  }, [updateProjectTracks, syncWebAudioGains]);

  const {
    selectedCut,
    setSelectedCut,
    dragSelection,
    setDragSelection,
    fadeInDurationMs,
    setFadeInDurationMs,
    fadeOutDurationMs,
    setFadeOutDurationMs,
    applySilenceCut,
    applySilenceRange,
    quickSilence,
    setSelectionRange,
    applyDeleteCut,
    removeCut,
    handleTrackMouseDown,
    handleSelectionFadeHandleMouseDown,
    toggleSelectionFade,
    handleSelectionEdgeMouseDown,
    handleFadeHandleMouseDown,
    handleCutResizeMouseDown,
  } = useTimelineSelection({
    activeProject,
    setActiveProject,
    activeTool,
    snapGrid,
    getProjectDuration,
    seekTo,
    updateProjectTracks,
    syncWebAudioGains,
    showNotification,
  });

  // Play or loop just the selection (starts a little early when pre-roll is on)
  const playSelection = useCallback((loop) => {
    if (!dragSelection || !activeProject) return;
    const start = Math.min(dragSelection.start, dragSelection.end);
    const end = Math.max(dragSelection.start, dragSelection.end);
    playRegion(activeProject.tracks, start, end, { loop, preRoll: preRollSec });
  }, [dragSelection, activeProject, playRegion, preRollSec]);

  // -------------------------------------------------------------
  // FETCH PROJECTS & MEDIA LIBRARY
  // -------------------------------------------------------------
  const handleSelectProject = useCallback(async (projId) => {
    stopPlayback();
    setLoading(true);
    try {
      const res = await axios.get(`${BACKEND_URL}/api/project/${projId}`);
      const proj = res.data.project;
      setActiveProject(proj);
      historyHook.resetHistory(proj.tracks || []);

      if (isActive && proj.tracks && proj.tracks.length > 0) {
        // Instantly populate waveform peaks for 0ms rendering
        populateTrackPeaks(proj.tracks);

        // Preload Web Audio buffers in small batches so opening larger projects stays responsive.
        const batchSize = 3;
        for (let i = 0; i < proj.tracks.length && isActiveRef.current; i += batchSize) {
          await Promise.all(proj.tracks.slice(i, i + batchSize).map((t) => loadTrackAudio(t)));
        }
      }
      showNotification(`📁 Opened project: ${proj.name}`);
    } catch (_err) {
      setError("Failed to load project details");
    } finally {
      setLoading(false);
    }
  }, [isActive, stopPlayback, historyHook, populateTrackPeaks, loadTrackAudio, showNotification]);

  const fetchProjects = useCallback(async () => {
    try {
      const res = await axios.get(`${BACKEND_URL}/api/project`);
      const list = res.data.projects || [];
      setProjects(list);
      if (list.length > 0 && !activeProject) {
        handleSelectProject(list[0].id);
      }
    } catch (_err) {
      setError("Failed to fetch audio studio projects");
    }
  }, [activeProject, handleSelectProject]);

  // Open an existing project handed over from the Library
  useEffect(() => {
    if (!isActive || !initialProjectId) return;
    handleSelectProject(initialProjectId);
    onClearInitialProject?.();
  }, [isActive, initialProjectId, handleSelectProject, onClearInitialProject]);

  const handedOffPathRef = useRef(null);
  useEffect(() => {
    if (!isActive || !initialFilePath || handedOffPathRef.current === initialFilePath) return;
    handedOffPathRef.current = initialFilePath;

    const openFromHandoff = async () => {
      setLoading(true);
      try {
        const baseName = initialFilePath.split(/[/\\]/).pop() || "Studio Project";
        const projectName = baseName.replace(/\.[^.]+$/, "");
        const formData = new FormData();
        formData.append("project_name", projectName);
        formData.append("library_path", initialFilePath);
        const res = await axios.post(`${BACKEND_URL}/api/project/create`, formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        const created = res.data?.project;
        if (created?.id) {
          setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
          await handleSelectProject(created.id);
          showNotification(`🎚️ Opened in Audio Studio: ${projectName}`);
        }
      } catch (_err) {
        showNotification("❌ Failed to open file in Audio Studio");
      } finally {
        setLoading(false);
        handedOffPathRef.current = null;
        onClearInitialFile?.();
      }
    };

    openFromHandoff();
  }, [isActive, initialFilePath, handleSelectProject, onClearInitialFile, showNotification]);

  const fetchLibrary = useCallback(async () => {
    try {
      const res = await axios.get(`${BACKEND_URL}/api/library`);
      const raw = Array.isArray(res.data) ? res.data : (res.data?.files || res.data?.library || []);
      const normalized = raw.map(item => {
        const primaryPath = (item.result_files && item.result_files.length > 0) ? item.result_files[0] : (item.file_path || item.filepath || "");
        const name = item.filename || item.title || (primaryPath ? primaryPath.split(/[/\\]/).pop() : "Media File");
        const ext = name.split('.').pop()?.toLowerCase() || '';
        const isVid = ['mp4', 'mkv', 'webm', 'mov', 'avi'].includes(ext);
        return {
          ...item,
          filepath: primaryPath,
          filename: name,
          type: isVid ? "Video" : "Audio",
          duration: item.metadata?.duration || item.duration || ""
        };
      }).filter(item => Boolean(item.filepath));
      setLibraryFiles(normalized);
    } catch (_err) {}
  }, []);

  useEffect(() => {
    if (!isActive || hasLoadedInitialDataRef.current) return;

    hasLoadedInitialDataRef.current = true;
    fetchProjects();
    fetchLibrary();
  }, [isActive, fetchProjects, fetchLibrary]);

  useEffect(() => {
    if (!isActive) {
      pausePlayback();
      setDragSelection(null);
      setSelectedCut(null);
      setHoverTime(null);
    }
  }, [isActive, pausePlayback, setDragSelection, setSelectedCut]);

  // Markers: named landmarks on the timeline
  const addMarker = useCallback(() => {
    const time = currentTimeRef.current || 0;
    setMarkers((prev) => {
      if (prev.some((m) => Math.abs(m.time - time) < 0.2)) return prev;
      const label = `Marker ${prev.length + 1}`;
      return [...prev, { id: `mk_${Date.now()}`, time, label }].sort((a, b) => a.time - b.time);
    });
    showNotification("🚩 Marker added");
  }, [currentTimeRef, showNotification]);
  const jumpToMarker = useCallback((marker) => seekTo(marker.time, activeProject?.tracks || []), [seekTo, activeProject]);
  const stepMarker = useCallback((dir) => {
    const now = currentTimeRef.current || 0;
    const target = dir > 0 ? markers.find((m) => m.time > now + 0.05) : [...markers].reverse().find((m) => m.time < now - 0.05);
    if (target) jumpToMarker(target);
  }, [markers, currentTimeRef, jumpToMarker]);
  const renameMarker = useCallback((marker) => {
    const label = window.prompt("Marker name", marker.label);
    if (label && label.trim()) setMarkers((prev) => prev.map((m) => (m.id === marker.id ? { ...m, label: label.trim().slice(0, 40) } : m)));
  }, []);
  const removeMarker = useCallback((marker) => setMarkers((prev) => prev.filter((m) => m.id !== marker.id)), []);

  // Loudness of every track, for the Loudness panel
  const measureLoudness = useCallback(async () => {
    const res = await axios.get(`${BACKEND_URL}/api/project/${activeProject.id}/loudness`);
    return res.data.tracks || [];
  }, [activeProject?.id]);

  // -------------------------------------------------------------
  // GLOBAL KEYBOARD SHORTCUTS
  // -------------------------------------------------------------
  useEffect(() => {
    if (!isActive) return;

    const handleKeyDown = (e) => {
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      if (activeTag === "input" || activeTag === "textarea" || activeTag === "select") return;

      // Shift+Space plays just the selection, L loops it
      if ((e.code === "Space" || e.key === " ") && e.shiftKey && dragSelection) {
        e.preventDefault();
        playSelection(false);
        return;
      }
      if ((e.key === "l" || e.key === "L") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (regionPlaying?.loop) pausePlayback();
        else if (dragSelection) playSelection(true);
        return;
      }

      // Markers
      if ((e.key === "m" || e.key === "M") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        addMarker();
        return;
      }
      if ((e.key === "[" || e.key === "]") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        stepMarker(e.key === "]" ? 1 : -1);
        return;
      }

      // Arrow keys nudge the selection (Ctrl: move its end edge, Shift: ten times the step);
      // without a selection they move the playhead
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.altKey && activeProject) {
        e.preventDefault();
        const dir = e.key === "ArrowLeft" ? -1 : 1;
        const total = getProjectDuration();
        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        if (dragSelection) {
          const step = (snapGrid || 0.1) * (e.shiftKey ? 10 : 1);
          const from = Math.min(dragSelection.start, dragSelection.end);
          const to = Math.max(dragSelection.start, dragSelection.end);
          if (e.ctrlKey || e.metaKey) {
            setSelectionRange(from, clamp(to + dir * step, from + 0.05, total));
          } else {
            const len = to - from;
            const nextStart = clamp(from + dir * step, 0, Math.max(0, total - len));
            setSelectionRange(nextStart, nextStart + len);
          }
        } else {
          seekTo(clamp((currentTimeRef.current || 0) + dir * (e.shiftKey ? 10 : 1), 0, total), activeProject.tracks || []);
        }
        return;
      }

      // Spacebar: Play / Pause
      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        if (isPlayingRef.current) {
          pausePlayback();
        } else {
          startPlayback(activeProject?.tracks || []);
        }
        return;
      }

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        if (e.shiftKey) historyHook.handleRedo();
        else historyHook.handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        historyHook.handleRedo();
        return;
      }

      // Tools
      if (e.key === "v" || e.key === "V") { e.preventDefault(); setActiveTool("select"); }
      if (e.key === "z" || e.key === "Z") {
        if (!e.ctrlKey && !e.metaKey) { e.preventDefault(); applySilenceCut(); }
      }

      // Delete Cut or Selection (Del, Backspace, X)
      if (e.key === "Delete" || e.key === "Backspace" || e.key === "x" || e.key === "X") {
        if (dragSelection) {
          e.preventDefault();
          const selStart = Math.min(dragSelection.start, dragSelection.end);
          const selEnd = Math.max(dragSelection.start, dragSelection.end);
          applyDeleteCut(dragSelection.trackId, selStart, selEnd);
        } else if (selectedCut) {
          e.preventDefault();
          removeCut(selectedCut.trackId, selectedCut.cutId);
        }
      }

      // Escape
      if (e.key === "Escape") {
        setDragSelection(null);
        setSelectedCut(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  // -------------------------------------------------------------
  // TRACK CONTROLS ACTIONS (Mute, Solo, Volume, Pan, Normalize, Bleed)
  // -------------------------------------------------------------
  const toggleMute = useCallback((trackId) => {
    if (!activeProject) return;
    const updated = activeProject.tracks.map(t => t.id === trackId ? { ...t, muted: !t.muted } : t);
    updateProjectTracks(updated);
    syncWebAudioGains(updated);
  }, [activeProject, updateProjectTracks, syncWebAudioGains]);

  const toggleSolo = useCallback((trackId) => {
    if (!activeProject) return;
    const updated = activeProject.tracks.map(t => t.id === trackId ? { ...t, solo: !t.solo } : t);
    updateProjectTracks(updated);
    syncWebAudioGains(updated);
  }, [activeProject, updateProjectTracks, syncWebAudioGains]);

  const setTrackVolume = useCallback((trackId, volume) => {
    if (!activeProject) return;
    const updated = activeProject.tracks.map(t => t.id === trackId ? { ...t, volume } : t);
    updateProjectTracks(updated);
    syncWebAudioGains(updated);
  }, [activeProject, updateProjectTracks, syncWebAudioGains]);

  const handleNormalizeTrack = useCallback(async (trackId, mode = "peak") => {
    if (!activeProject) return;
    try {
      pausePlayback();
      showNotification(
        mode === "lufs"
          ? "🎚️ Normalizing integrated loudness to -14 LUFS..."
          : "🎛️ Normalizing audio peaks to -0.5 dBFS..."
      );
      // Normalize → persisted project track → refreshed peaks and audio → mixer.
      const res = await axios.post(
        `${BACKEND_URL}/api/project/${activeProject.id}/track/${trackId}/normalize?mode=${mode}&target_lufs=-14`
      );
      const normalized = res.data.project?.tracks?.find(t => t.id === trackId);
      if (!normalized?.audio_url) throw new Error("Normalized track missing from response");
      if (activeProjectStateRef.current?.id !== activeProject.id) return;
      const refreshed = { ...normalized, audio_url: `${normalized.audio_url}${normalized.audio_url.includes("?") ? "&" : "?"}v=${res.data.project.updated_at}` };
      populateTrackPeaks([refreshed]);
      await loadTrackAudio(refreshed);
      const currentProject = activeProjectStateRef.current;
      if (currentProject?.id !== activeProject.id) return;
      const updated = currentProject.tracks.map(t => t.id === trackId ? { ...t, peaks: refreshed.peaks, audio_url: refreshed.audio_url } : t);
      updateProjectTracks(updated);
      showNotification(mode === "lufs" ? "✅ Track normalized to -14 LUFS" : "✅ Track volume normalized");
    } catch (_err) {
      showNotification("❌ Failed to normalize track");
    }
  }, [activeProject, showNotification, updateProjectTracks, loadTrackAudio, pausePlayback, populateTrackPeaks]);

  const handleScanBleed = useCallback(async (trackId) => {
    if (!activeProject) return;
    try {
      showNotification("🔍 AI scanning residual music bleed in dialogue...");
      const res = await axios.post(`${BACKEND_URL}/api/project/${activeProject.id}/scan-bleed`, {
        track_id: trackId,
        min_confidence: 0.45
      });
      const regions = res.data.bleed_regions || [];
      const updated = activeProject.tracks.map(t => t.id === trackId ? { ...t, bleed_regions: regions } : t);
      updateProjectTracks(updated);
      showNotification(`✨ Found ${regions.length} music bleed regions`);
    } catch (_err) {
      showNotification("❌ Failed to scan bleed");
    }
  }, [activeProject, showNotification, updateProjectTracks]);

  const handleDeleteTrack = useCallback((trackId) => {
    if (!activeProject) return;
    const updated = activeProject.tracks.filter(t => t.id !== trackId);
    updateProjectTracks(updated);
    syncWebAudioGains(updated);
    showNotification("🗑️ Track deleted from project");
  }, [activeProject, updateProjectTracks, syncWebAudioGains, showNotification]);

  const handleRenameTrack = useCallback((trackId) => {
    if (!activeProject || !editingName.trim()) return;
    const updated = activeProject.tracks.map(t => t.id === trackId ? { ...t, name: editingName.trim() } : t);
    updateProjectTracks(updated);
    setEditingTrackId(null);
    setEditingName("");
  }, [activeProject, editingName, updateProjectTracks]);

  // -------------------------------------------------------------
  // PROJECT & PASS CREATION ACTIONS
  // -------------------------------------------------------------
  const handleDeleteProject = useCallback(async (projId, projName) => {
    if (!projId) return;
    const confirmName = projName || "this project";
    if (!window.confirm(`Are you sure you want to delete "${confirmName}"?\nAll audio stems and cuts in this project will be permanently removed.`)) {
      return;
    }
    setLoading(true);
    try {
      await axios.delete(`${BACKEND_URL}/api/project/${projId}`);
      showNotification(`🗑️ Deleted project "${confirmName}"`);

      const wasActive = activeProject?.id === projId;
      if (wasActive) {
        stopPlayback();
        setActiveProject(null);
      }

      // Re-fetch project list
      const res = await axios.get(`${BACKEND_URL}/api/project`);
      const list = res.data.projects || [];
      setProjects(list);
      if (list.length > 0) {
        if (wasActive || !activeProject) {
          handleSelectProject(list[0].id);
        }
      } else {
        setActiveProject(null);
      }
    } catch (_err) {
      setError("Failed to delete project");
    } finally {
      setLoading(false);
    }
  }, [activeProject, stopPlayback, handleSelectProject, showNotification]);

  const handleCreateProject = useCallback(async () => {
    if (!newProjFile && !selectedLibPath) return;
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("name", newProjName);
      if (newProjFile) formData.append("file", newProjFile);
      if (selectedLibPath) formData.append("library_path", selectedLibPath);
      if (createDuration) formData.append("duration", createDuration);

      const res = await axios.post(`${BACKEND_URL}/api/project/create`, formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      const newP = res.data.project;
      setShowCreateModal(false);
      await fetchProjects();
      await handleSelectProject(newP.id);
      showNotification("🎉 Created multi-pass audio project!");
    } catch (_err) {
      setError("Failed to create project");
    } finally {
      setLoading(false);
    }
  }, [newProjFile, selectedLibPath, newProjName, createDuration, fetchProjects, handleSelectProject, showNotification]);

  const handleRunPass = useCallback(async () => {
    if (!activeProject) return;
    setPassRunning(true);
    try {
      showNotification(`🚀 Launching AI Separation pass (${passModel.toUpperCase()})...`);
      const payload = {
        pass_name: passName,
        model: passModel,
        roformer_model: passRoformerModel,
        tiger_target: passTigerTarget,
        tiger_overlap: passTigerOverlap,
        demucs_stems: passDemucsStems,
        spleeter_stems: passSpleeterStems
      };
      const res = await axios.post(`${BACKEND_URL}/api/project/${activeProject.id}/run-pass`, payload);
      const newTracks = res.data.new_tracks || [];
      const updated = [...activeProject.tracks, ...newTracks];
      updateProjectTracks(updated);
      for (const t of newTracks) {
        await loadTrackAudio(t);
      }
      setShowPassModal(false);
      showNotification(`✅ Added ${newTracks.length} stems from ${passModel.toUpperCase()} pass!`);
    } catch (_err) {
      showNotification("❌ Failed to process separation pass");
    } finally {
      setPassRunning(false);
    }
  }, [activeProject, passName, passModel, passRoformerModel, passTigerTarget, passTigerOverlap, passDemucsStems, passSpleeterStems, showNotification, updateProjectTracks, loadTrackAudio]);

  const handleImportTrack = useCallback(async () => {
    if (!activeProject || !importFile) return;
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", importFile);
      formData.append("track_name", importTrackName);
      const res = await axios.post(`${BACKEND_URL}/api/project/${activeProject.id}/import-track`, formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      const newTrack = res.data.track;
      const updated = [...activeProject.tracks, newTrack];
      updateProjectTracks(updated);
      await loadTrackAudio(newTrack);
      setShowImportModal(false);
      setImportFile(null);
      showNotification("✅ Voiceover track imported!");
    } catch (_err) {
      showNotification("❌ Failed to import track");
    } finally {
      setLoading(false);
    }
  }, [activeProject, importFile, importTrackName, updateProjectTracks, loadTrackAudio, showNotification]);

  const handleExportMix = useCallback(async () => {
    if (!activeProject) return;
    setIsRendering(true);
    setRenderProgress("Rendering master mixdown WAV & AAC...");
    try {
      const res = await axios.post(`${BACKEND_URL}/api/project/${activeProject.id}/render-mix`);
      setExportPreviewData({
        type: "audio",
        title: "Master Audio Mixdown",
        url: res.data.mixdown_wav,
        aacUrl: res.data.mixdown_aac,
        filename: "master_mixdown.wav"
      });
      setShowExportPreviewModal(true);
      showNotification("🎧 Master Mixdown Rendered Successfully!");
    } catch (_err) {
      showNotification("❌ Mixdown render failed");
    } finally {
      setIsRendering(false);
      setRenderProgress("");
    }
  }, [activeProject, showNotification]);

  const handleRemuxVideo = useCallback(async () => {
    if (!activeProject) return;
    setIsRendering(true);
    setRenderProgress("Remuxing high-definition video with clean audio...");
    try {
      const res = await axios.post(`${BACKEND_URL}/api/project/${activeProject.id}/remux-video`);
      setExportPreviewData({
        type: "video",
        title: "Remuxed HD Video (Clean Audio)",
        url: res.data.video_url,
        filename: res.data.filename
      });
      setShowExportPreviewModal(true);
      showNotification("🎬 Video Remuxed Successfully!");
    } catch (_err) {
      showNotification("❌ Video remux failed");
    } finally {
      setIsRendering(false);
      setRenderProgress("");
    }
  }, [activeProject, showNotification]);

  const saveProjectManual = useCallback(async () => {
    if (!activeProject) return;
    try {
      await axios.put(`${BACKEND_URL}/api/project/${activeProject.id}/tracks`, {
        tracks: activeProject.tracks
      });
      showNotification("💾 Project saved successfully");
    } catch (_err) {
      showNotification("❌ Save failed");
    }
  }, [activeProject, showNotification]);

  // -------------------------------------------------------------
  // RENDER MAIN WORKSPACE
  // -------------------------------------------------------------
  const tracks = activeProject?.tracks || [];
  const models = [...new Set(tracks.map(track => track.model || "Source"))];
  const visibleTracks = tracks.filter(track =>
    (modelFilter === "all" || (track.model || "Source") === modelFilter) &&
    [track.name, track.model, track.stem_type].filter(Boolean).join(" ").toLowerCase().includes(trackSearch.trim().toLowerCase())
  );

  return (
    <div className={`studio-workspace ${compactTracks ? "studio-compact" : ""} ${fitFiveTracks ? "studio-fit-five" : ""} flex flex-col text-gray-100 overflow-hidden font-sans`} style={{ "--studio-mixer-width": `${layout.mixerWidth}px`, "--studio-track-height": `${layout.trackHeight}px`, "--studio-fit-track-height": `${fitTrackHeight}px`, "--studio-workspace-height": `${layout.workspaceHeight}px`, "--studio-min-track-height": layout.mixerWidth < 280 ? "168px" : compactTracks ? "128px" : "144px" }}>
      {/* Notifications Banner */}
      {notificationMsg && (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 z-50 bg-[#0c162d]/95 border border-blue-500/80 text-blue-200 px-4 py-2 rounded-xl text-xs font-semibold shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-150">
          {notificationMsg}
        </div>
      )}

      {/* Top DAW Header */}
      <DAWHeader
        leftOffset={activeProject?.video_file ? (layout.videoExpanded ? layout.videoWidth : 40) : 0}
        projects={projects}
        activeProject={activeProject}
        handleSelectProject={handleSelectProject}
        handleDeleteProject={handleDeleteProject}
        setShowCreateModal={setShowCreateModal}
        canUndo={historyHook.canUndo}
        canRedo={historyHook.canRedo}
        handleUndo={historyHook.handleUndo}
        handleRedo={historyHook.handleRedo}
        history={historyHook.history}
        historyIdx={historyHook.historyIdx}
        jumpToHistory={historyHook.jumpToHistory}
        setShowPassModal={setShowPassModal}
        setShowImportModal={setShowImportModal}
        saveProjectManual={saveProjectManual}
        isRendering={isRendering}
        renderProgress={renderProgress}
        handleExportMix={handleExportMix}
        handleRemuxVideo={handleRemuxVideo}
        passRunning={passRunning}
        onBatchExports={() => setShowBatchExports(true)}
      />

      {activeProject && (
        <SelectionInspector
          tracks={activeProject.tracks || []}
          selection={dragSelection}
          projectDuration={getProjectDuration()}
          setSelectionRange={setSelectionRange}
          fadeOutMs={fadeOutDurationMs}
          fadeInMs={fadeInDurationMs}
          setFadeOutMs={setFadeOutDurationMs}
          setFadeInMs={setFadeInDurationMs}
          silenceSelectionOnAll={() => {
            if (!dragSelection) return;
            applySilenceRange(
              (activeProject.tracks || []).map((t) => t.id),
              Math.min(dragSelection.start, dragSelection.end),
              Math.max(dragSelection.start, dragSelection.end)
            );
          }}
          quickSilence={quickSilence}
          regionPlaying={regionPlaying}
          playSelection={playSelection}
          stopRegion={pausePlayback}
          preRollSec={preRollSec}
          setPreRollSec={setPreRollSec}
        />
      )}

      {/* Transport Controls Bar */}
      <DAWTransport
        isPlaying={isPlaying}
        startPlayback={startPlayback}
        pausePlayback={pausePlayback}
        stopPlayback={stopPlayback}
        currentTime={currentTime}
        duration={duration}
        isLooping={isLooping}
        setIsLooping={setIsLooping}
        snapGrid={snapGrid}
        setSnapGrid={setSnapGrid}
        activeTool={activeTool}
        setActiveTool={setActiveTool}
        masterVolume={masterVolume}
        setMasterVolume={setMasterVolume}
        vuLevelsRef={vuLevelsRef}
        activeTracks={activeProject?.tracks || []}
        isActive={isActive}
        onAddMarker={addMarker}
        onMeasureLoudness={measureLoudness}
        onNormalizeTrack={handleNormalizeTrack}
      />

      <StudioToolbar
        activeProject={activeProject}
        tracks={tracks}
        models={models}
        trackSearch={trackSearch}
        setTrackSearch={setTrackSearch}
        modelFilter={modelFilter}
        setModelFilter={setModelFilter}
        showLayoutControls={showLayoutControls}
        setShowLayoutControls={setShowLayoutControls}
        leftOffset={activeProject?.video_file ? (layout.videoExpanded ? layout.videoWidth : 40) : 0}
        zoomLevel={zoomLevel}
        setZoomLevel={setZoomLevel}
        onFitTimeline={fitTimeline}
        fitFiveTracks={fitFiveTracks}
        setFitFiveTracks={setFitFiveTracks}
        compactTracks={compactTracks}
        setCompactTracks={setCompactTracks}
        layout={layout}
        updateLayout={updateLayout}
        resetLayout={resetLayout}
      />

      {/* Center Studio Workspace */}
      <div className="studio-center flex-1 flex overflow-hidden min-h-0">
        {/* Left Synchronized Video Player Panel */}
        <VideoPlayerPanel
          videoFile={activeProject?.video_file}
          videoRef={videoRef}
          videoExpanded={layout.videoExpanded}
          setVideoExpanded={setVideoExpanded}
          videoWidth={layout.videoWidth}
          videoHeight={layout.videoHeight}
          setVideoWidth={setVideoWidth}
          isPlayingRef={isPlayingRef}
        />

        {/* Multi-Track Timeline */}
        <div ref={timelineContainerRef} className="studio-timeline flex-1 min-w-0 flex flex-col overflow-auto">
          {activeProject && (
            <div
              className="flex flex-col min-w-full"
              style={{ width: `${Math.max(100, zoomLevel * 100)}%` }}
            >
              {/* Timeline Header Row with Ruler */}
              <div className="studio-timeline-header flex border-b border-gray-800 shrink-0 sticky top-0 z-30 bg-[#080d1a]">
                <div className="studio-mixer-heading w-56 border-r border-gray-800 px-3 py-1.5 flex items-center justify-between text-xs font-bold text-gray-400 shrink-0">
                  <span>MIXER</span><span>{visibleTracks.length} / {tracks.length}</span>
                  <PanelResizeHandle label="Resize mixer panel" value={layout.mixerWidth} min={240} max={420} onChange={setMixerWidth} />
                </div>
                <div className="flex-1 overflow-hidden">
                  <TimelineRuler
                    duration={duration}
                    currentTime={currentTime}
                    zoomLevel={zoomLevel}
                    snapGrid={snapGrid}
                    hoverTime={hoverTime}
                    setHoverTime={setHoverTime}
                    seekTo={seekTo}
                    activeTracks={activeProject.tracks || []}
                    timelineRulerRef={timelineRulerRef}
                    markers={markers}
                    onMarkerJump={jumpToMarker}
                    onMarkerRename={renameMarker}
                    onMarkerRemove={removeMarker}
                  />
                </div>
              </div>

              {/* Stem Track Lanes */}
              {visibleTracks.length > 0 ? (
                visibleTracks.map((track) => (
                  <div key={track.id} className={`studio-track flex border-b border-gray-800/80 ${track.muted ? "studio-track-muted" : ""} ${minimizedTracks[`${activeProject.id}:${track.id}`] ? "studio-track-minimized" : ""}`} style={{ "--track-color": track.color || "#3b82f6" }}>
                    {/* Left Track Controls */}
                    <TrackLaneControls
                      condensed={fitFiveTracks}
                      collapsed={!!minimizedTracks[`${activeProject.id}:${track.id}`]}
                      onToggleCollapsed={() => setMinimizedTracks(previous => ({ ...previous, [`${activeProject.id}:${track.id}`]: !previous[`${activeProject.id}:${track.id}`] }))}
                      track={track}
                      isActive={isActive}
                      editingTrackId={editingTrackId}
                      setEditingTrackId={setEditingTrackId}
                      editingName={editingName}
                      setEditingName={setEditingName}
                      handleRenameTrack={handleRenameTrack}
                      toggleMute={toggleMute}
                      toggleSolo={toggleSolo}
                      setTrackVolume={setTrackVolume}
                      setTrackPan={(id, pan) => {
                        setTrackPan(id, pan);
                        updateProjectTracks(activeProject.tracks.map(item => item.id === id ? { ...item, pan } : item));
                      }}
                      handleNormalizeTrack={handleNormalizeTrack}
                      handleScanBleed={handleScanBleed}
                      handleDeleteTrack={handleDeleteTrack}
                    />

                    {/* Right Waveform Lane */}
                    <TrackWaveform
                      track={track}
                      duration={duration}
                      currentTimeRef={currentTimeRef}
                      isPlaying={isPlaying}
                      pausedTime={isPlaying ? 0 : currentTime}
                      peakData={trackPeakData.current[track.id]}
                      selectedCut={selectedCut}
                      setSelectedCut={setSelectedCut}
                      dragSelection={dragSelection}
                      setDragSelection={setDragSelection}
                      fadeOutDurationMs={fadeOutDurationMs}
                      fadeInDurationMs={fadeInDurationMs}
                      handleTrackMouseDown={handleTrackMouseDown}
                      handleSelectionFadeHandleMouseDown={handleSelectionFadeHandleMouseDown}
                      toggleSelectionFade={toggleSelectionFade}
                      handleSelectionEdgeMouseDown={handleSelectionEdgeMouseDown}
                      handleFadeHandleMouseDown={handleFadeHandleMouseDown}
                      handleCutResizeMouseDown={handleCutResizeMouseDown}
                      removeCut={removeCut}
                      applyDeleteCut={applyDeleteCut}
                      applySilenceCut={applySilenceCut}
                    />
                  </div>
                ))
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-12 text-gray-500 space-y-3">
                  <p className="text-sm">{tracks.length ? "No stems match your filters." : "No audio stem tracks in this project yet."}</p>
                  {tracks.length ? <button className="studio-reset" onClick={() => { setTrackSearch(""); setModelFilter("all"); }}>Clear filters</button> :
                  <button
                    onClick={() => setShowPassModal(true)}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-xl shadow-lg transition"
                  >
                    🚀 Run First AI Separation Pass
                  </button>
                  }
                </div>
              )}
            </div>
          )}
          {!activeProject && <div className="studio-empty"><div className="studio-empty-icon"><Layers size={30} /></div><span className="studio-eyebrow">YOUR AUDIO, LAYER BY LAYER</span><h2>A better mix starts here.</h2><p>Create a project, stack separation passes, and shape each stem in one timeline.</p><button onClick={() => setShowCreateModal(true)}><Plus size={16} /> Create a project</button><span className="studio-empty-note">Demucs · Spleeter · Roformer · TIGER</span></div>}
        </div>
      </div>

      {/* Bottom Minimap Scrollbar */}
      <MinimapScrollbar
        zoomLevel={zoomLevel}
        timelineContainerRef={timelineContainerRef}
      />
      <div className="studio-status"><span>{passRunning ? "Separation in progress…" : isRendering ? "Rendering mix…" : activeProject ? `${tracks.filter(track => !track.muted).length} unmuted · ${tracks.filter(track => track.solo).length} solo` : "Ready for your first project"}</span><span>Space: play / pause · V: select · Z: silence · Shift+Space: play selection · L: loop selection · ←/→: nudge selection (Ctrl: end edge, Shift: ×10) · M: marker · [ ]: previous/next marker · Double-click a track header: minimize</span></div>

      {/* Modals */}
      <StudioModals
        showBatchExports={showBatchExports}
        setShowBatchExports={setShowBatchExports}
        isActive={isActive}
        activeProject={activeProject}
        projects={projects}
        showCreateModal={showCreateModal}
        setShowCreateModal={setShowCreateModal}
        newProjName={newProjName}
        setNewProjName={setNewProjName}
        newProjFile={newProjFile}
        setNewProjFile={setNewProjFile}
        libraryFiles={libraryFiles}
        selectedLibPath={selectedLibPath}
        setSelectedLibPath={setSelectedLibPath}
        createDuration={createDuration}
        setCreateDuration={setCreateDuration}
        handleCreateProject={handleCreateProject}
        loading={loading}
        showPassModal={showPassModal}
        setShowPassModal={setShowPassModal}
        passName={passName}
        setPassName={setPassName}
        passModel={passModel}
        setPassModel={setPassModel}
        passRoformerModel={passRoformerModel}
        setPassRoformerModel={setPassRoformerModel}
        passTigerTarget={passTigerTarget}
        setPassTigerTarget={setPassTigerTarget}
        passTigerOverlap={passTigerOverlap}
        setPassTigerOverlap={setPassTigerOverlap}
        passDemucsStems={passDemucsStems}
        setPassDemucsStems={setPassDemucsStems}
        passSpleeterStems={passSpleeterStems}
        setPassSpleeterStems={setPassSpleeterStems}
        handleRunPass={handleRunPass}
        passRunning={passRunning}
        showImportModal={showImportModal}
        setShowImportModal={setShowImportModal}
        importFile={importFile}
        setImportFile={setImportFile}
        importTrackName={importTrackName}
        setImportTrackName={setImportTrackName}
        handleImportTrack={handleImportTrack}
        showExportPreviewModal={showExportPreviewModal}
        setShowExportPreviewModal={setShowExportPreviewModal}
        exportPreviewData={exportPreviewData}
      />
    </div>
  );
}

export default memo(AudioStudioTab);
