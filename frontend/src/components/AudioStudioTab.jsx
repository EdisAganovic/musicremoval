import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, memo } from "react";
import axios from "axios";
import { BACKEND_URL } from "../config";
import { Layers, Plus } from "lucide-react";
import "./audiostudio/studio.css";
import { snapToGrid } from "./audiostudio/utils/audioMath";
import { anchoredScroll, selectionZoom } from "./audiostudio/utils/timelineViewport";
import { useProjectHistory } from "./audiostudio/hooks/useProjectHistory";
import { useAudioEngine } from "./audiostudio/hooks/useAudioEngine";
import { appendProjectTracks, createProjectPersistence } from "./audiostudio/utils/projectPersistence";
import { useStudioLayout } from "./audiostudio/hooks/useStudioLayout";
import { SelectionInspector } from "./audiostudio/components/SelectionInspector";
import { useTimelineSelection } from "./audiostudio/hooks/useTimelineSelection";
import { useClipEditor } from "./audiostudio/hooks/useClipEditor";
import { ClipContents } from "./audiostudio/components/ClipContents";
import { ClipEditingToolbar } from "./audiostudio/components/ClipEditingToolbar";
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
import { useLanguage } from "../i18n/LanguageContext";
import { sourceTimeAt, timelineRegions, timelineTimeAt } from "./audiostudio/utils/clipEdits.js";
import { RenderModal } from "./audiostudio/modals/RenderModal";

function AudioStudioTab({ isActive = true, initialFilePath = null, onClearInitialFile, initialProjectId = null, onClearInitialProject }) {
  const { t } = useLanguage();
  // -------------------------------------------------------------
  // STATE MANAGEMENT
  // -------------------------------------------------------------
  const [projects, setProjects] = useState([]);
  const [activeProject, setActiveProjectState] = useState(null);
  const activeProjectStateRef = useRef(null);
  const setActiveProject = useCallback((next) => {
    const project = typeof next === "function" ? next(activeProjectStateRef.current) : next;
    activeProjectStateRef.current = project;
    setActiveProjectState(project);
  }, []);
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
  const [showRender, setShowRender] = useState(false);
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
  const videoTimeRef = useRef(null);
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
  const zoomAnchorRef = useRef(null);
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
      const mixer = el.querySelector('.studio-mixer-heading')?.offsetWidth || 288;
      const x = Math.max(mixer, event.clientX - el.getBoundingClientRect().left);
      const laneWidth = Math.max(1, el.scrollWidth - mixer);
      zoomAnchorRef.current = { fraction: (el.scrollLeft + x - mixer) / laneWidth, x: x - mixer };
      setZoomLevel((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * (event.deltaY < 0 ? 1.25 : .8))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isActive, activeProject?.id]);
  useLayoutEffect(() => {
    const el = timelineContainerRef.current;
    const anchor = zoomAnchorRef.current;
    if (!el || !anchor) return;
    const mixer = el.querySelector('.studio-mixer-heading')?.offsetWidth || 288;
    el.scrollLeft = anchoredScroll(el.scrollWidth - mixer, anchor.fraction, anchor.x);
    zoomAnchorRef.current = null;
  }, [zoomLevel]);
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
  const projectLoadSeqRef = useRef(0);
  const onApplyHistoryRef = useRef(null);
  const historyHookRef = useRef(null);
  const hasLoadedInitialDataRef = useRef(false);
  const isActiveRef = useRef(isActive);

  const showNotification = useCallback((msg) => {
    setNotificationMsg(msg);
    if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = setTimeout(() => setNotificationMsg(null), 3000);
  }, []);

  const persistence = useMemo(() => createProjectPersistence({
    save: (projectId, tracks) => axios.post(`${BACKEND_URL}/api/project/${projectId}/save-state`, {
      // Explicit nulls let undo return to the original clips and audio file.
      tracks: tracks.map(({ peaks: _peaks, audio_versions: _versions, ...track }) => ({
        ...track, clips: track.clips ?? null, time_cuts: track.time_cuts ?? [], audio_version: track.audio_version ?? null,
      })),
    }),
    onError: () => showNotification("❌ Changes could not be saved. Please retry saving."),
  }), [showNotification]);
  useEffect(() => () => { persistence.flushAll().catch(() => {}); }, [persistence]);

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
    duration: decodedDuration,
    trackAudioBuffers,
    masterVolume,
    setMasterVolume,
    trackPeakData,
    vuLevelsRef,
    currentTimeRef,
    pauseOffsetRef,
    isPlayingRef,
    populateTrackPeaks,
    loadTrackAudio,
    resetProjectAudio,
    syncWebAudioGains,
    startPlayback,
    pausePlayback,
    stopPlayback,
    playRegion,
    regionPlaying,
    seekTo,
    setTrackPan
  } = useAudioEngine({ videoRef, isLoopingRef, getProjectDuration, isActive, videoTimeRef });
  const duration = Math.max(.001, ...(activeProject?.tracks || []).map(track => Array.isArray(track.clips)
    ? Math.max(track.timeline_duration || 0, ...track.clips.map(clip => clip.start + clip.duration))
    : trackAudioBuffers?.current?.[track.id]?.duration || decodedDuration || activeProject?.duration || 30));
  useEffect(() => { decodedDurationRef.current = duration; }, [duration]);
  const clipEditorRef = useRef(null);
  const deleteClipRange = useCallback((...args) => clipEditorRef.current?.deleteRange(...args), []);
  const splitClipAt = useCallback((...args) => clipEditorRef.current?.splitAt(...args), []);
  const editTrackIds = useCallback(id => clipEditorRef.current?.selectedTracks.includes(id) ? clipEditorRef.current.selectedTracks : [id], []);
  const clearClipSelection = useCallback(() => clipEditorRef.current?.clearClipSelection(), []);

  const historyHook = useProjectHistory({
    onApplyHistory: (tracks) => onApplyHistoryRef.current?.(tracks),
    onNotify: showNotification
  });
  historyHookRef.current = historyHook;

  // Update tracks with auto-save & history dispatch
  const updateProjectTracks = useCallback((newTracks, options = {}) => {
    const project = activeProjectStateRef.current;
    if (!project || (options.projectId && options.projectId !== project.id)) return false;
    setActiveProject({ ...project, tracks: newTracks });
    if (!options.fromHistory && historyHookRef.current) historyHookRef.current.pushHistory(newTracks, options.mergeKey);
    persistence.schedule(project.id, newTracks);
    if (options.immediate) persistence.flush(project.id).catch(() => {});
    return true;
  }, [setActiveProject, persistence]);

  useEffect(() => {
    onApplyHistoryRef.current = async (targetTracks) => {
      const project = activeProjectStateRef.current;
      const current = new Map((project?.tracks || []).map(track => [track.id, track.audio_url]));
      // Undoing a normalize switches the track back to another audio file.
      const reload = targetTracks.filter(track => current.get(track.id) !== track.audio_url);
      if (reload.length) {
        pausePlayback();
        populateTrackPeaks(reload);
      }
      updateProjectTracks(targetTracks, { fromHistory: true, immediate: true });
      syncWebAudioGains(targetTracks);
      if (!reload.length) return;
      await Promise.all(reload.map(loadTrackAudio));
      if (activeProjectStateRef.current?.id === project?.id) setActiveProject(prev => prev && { ...prev });
    };
  }, [updateProjectTracks, syncWebAudioGains, pausePlayback, populateTrackPeaks, loadTrackAudio, setActiveProject]);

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
    editDeleteRange: deleteClipRange,
    splitAt: splitClipAt,
    editTrackIds,
    clearClipSelection,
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
  const clipEditor = useClipEditor({ project: activeProject, selection: dragSelection, setSelection: setDragSelection,
    buffers: trackAudioBuffers, currentTimeRef, updateTracks: updateProjectTracks, sync: syncWebAudioGains,
    setProject: setActiveProject, snapGrid, getDuration: getProjectDuration });
  clipEditorRef.current = clipEditor;
  const timeCutsKey = JSON.stringify(clipEditor.timeCuts || []);
  useEffect(() => {
    const cuts = JSON.parse(timeCutsKey);
    videoTimeRef.current = cuts.length ? (t) => sourceTimeAt(cuts, t) : null;
    if (videoRef.current && !isPlayingRef.current) videoRef.current.currentTime = cuts.length ? sourceTimeAt(cuts, currentTimeRef.current || 0) : (currentTimeRef.current || 0);
  }, [timeCutsKey, isPlayingRef, currentTimeRef]);
  // A selected clip and a selected cut are mutually exclusive, so Delete always
  // acts on what the user clicked last.
  useEffect(() => { if (selectedCut) clearClipSelection(); }, [selectedCut, clearClipSelection]);
  useEffect(() => { if (clipEditor.selectedClip) setSelectedCut(null); }, [clipEditor.selectedClip, setSelectedCut]);
  // Works on the dragged selection or on the selected clip
  const silenceSelection = () => applySilenceCut(clipEditor.range);
  const zoomSelection = () => {
    if (!clipEditor.range) return;
    const el = timelineContainerRef.current;
    if (!el) return;
    const mixer = el.querySelector('.studio-mixer-heading')?.offsetWidth || 288;
    const available = Math.max(1, el.clientWidth - mixer);
    const { start, end } = clipEditor.range;
    zoomAnchorRef.current = { fraction: start / duration, x: available * .075 };
    const zoom = selectionZoom(duration, start, end, el.clientWidth, mixer, MAX_ZOOM);
    if (zoom === zoomLevel) {
      el.scrollLeft = anchoredScroll(el.scrollWidth - mixer, start / duration, available * .075);
      zoomAnchorRef.current = null;
    } else setZoomLevel(zoom);
  };
  const zoomAtPlayhead = (value) => {
    const el = timelineContainerRef.current;
    if (el) {
      const mixer = el.querySelector('.studio-mixer-heading')?.offsetWidth || 288;
      const fraction = (currentTimeRef.current || 0) / duration;
      const pixel = (el.scrollWidth - mixer) * fraction - el.scrollLeft;
      zoomAnchorRef.current = { fraction, x: Math.max(0, Math.min(el.clientWidth - mixer, pixel)) };
    }
    setZoomLevel(value);
  };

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
    const sequence = ++projectLoadSeqRef.current;
    stopPlayback();
    setLoading(true);
    try {
      const previousId = activeProjectStateRef.current?.id;
      if (previousId) {
        try {
          await persistence.flush(previousId);
        } catch (_saveErr) {
          // Keep the current project open so its unsaved edits are not lost.
          showNotification(t("st.app.saveBeforeSwitchFailed"));
          return;
        }
      }
      const res = await axios.get(`${BACKEND_URL}/api/project/${projId}`);
      if (sequence !== projectLoadSeqRef.current) return;
      const proj = res.data.project;
      resetProjectAudio();
      setActiveProject(proj);
      historyHook.resetHistory(proj.tracks || []);

      if (isActive && proj.tracks && proj.tracks.length > 0) {
        // Instantly populate waveform peaks for 0ms rendering
        populateTrackPeaks(proj.tracks);

        // Preload Web Audio buffers in small batches so opening larger projects stays responsive.
        const batchSize = 3;
        for (let i = 0; i < proj.tracks.length && isActiveRef.current && sequence === projectLoadSeqRef.current; i += batchSize) {
          await Promise.all(proj.tracks.slice(i, i + batchSize).map((t) => loadTrackAudio(t)));
        }
      }
      showNotification(t("st.app.openedProject", { name: proj.name }));
    } catch (_err) {
      setError("Failed to load project details");
    } finally {
      if (sequence === projectLoadSeqRef.current) setLoading(false);
    }
  }, [isActive, stopPlayback, resetProjectAudio, historyHook, populateTrackPeaks, loadTrackAudio, showNotification, setActiveProject, persistence, t]);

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
          showNotification(t("st.app.openedInStudio", { name: projectName }));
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
  }, [isActive, initialFilePath, handleSelectProject, onClearInitialFile, showNotification, t]);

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

  // Markers: named landmarks. Stored in original (uncut) time, so they follow Cut time
  // and its undo; ones inside a removed part stay hidden until it is restored.
  const timeCuts = useMemo(() => JSON.parse(timeCutsKey), [timeCutsKey]);
  const timelineMarkers = useMemo(() => markers.flatMap((marker) => {
    const time = timelineTimeAt(timeCuts, marker.time);
    return time === null ? [] : [{ ...marker, time }];
  }), [markers, timeCuts]);
  const addMarker = useCallback(() => {
    const time = sourceTimeAt(timeCuts, currentTimeRef.current || 0);
    setMarkers((prev) => {
      if (prev.some((m) => Math.abs(m.time - time) < 0.2)) return prev;
      const label = `Marker ${prev.length + 1}`;
      return [...prev, { id: `mk_${Date.now()}`, time, label }].sort((a, b) => a.time - b.time);
    });
    showNotification("🚩 Marker added");
  }, [currentTimeRef, showNotification, timeCuts]);
  const jumpToMarker = useCallback((marker) => seekTo(marker.time, activeProject?.tracks || []), [seekTo, activeProject]);
  const stepMarker = useCallback((dir) => {
    const now = currentTimeRef.current || 0;
    const target = dir > 0 ? timelineMarkers.find((m) => m.time > now + 0.05) : [...timelineMarkers].reverse().find((m) => m.time < now - 0.05);
    if (target) jumpToMarker(target);
  }, [timelineMarkers, currentTimeRef, jumpToMarker]);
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
      if (document.activeElement?.isContentEditable) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && ['c', 'x', 'v'].includes(key)) {
        // Leave normal browser copy/paste alone unless there is audio to copy or paste.
        const textSelected = !!window.getSelection?.()?.toString();
        if (key === 'v' ? !clipEditor.canPaste : (!clipEditor.range || textSelected)) return;
        e.preventDefault();
        if (key === 'v') clipEditor.paste();
        else clipEditor.copy(key === 'x');
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && key === 's') {
        e.preventDefault(); clipEditor.splitAt(); return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && key === 'f') {
        e.preventDefault(); zoomSelection(); return;
      }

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
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "c" || e.key === "C")) {
        e.preventDefault();
        setActiveTool("cut");
      }
      if (e.key === "z" || e.key === "Z") {
        if (!e.ctrlKey && !e.metaKey) { e.preventDefault(); silenceSelection(); }
      }

      // Delete Cut or Selection (Del, Backspace, X)
      if (e.key === "Delete" || e.key === "Backspace" || e.key === "x" || e.key === "X") {
        if (clipEditor.range) {
          e.preventDefault();
          if (e.shiftKey) clipEditor.cutTime(clipEditor.range.start, clipEditor.range.end);
          else clipEditor.deleteRange(clipEditor.range.trackId, clipEditor.range.start, clipEditor.range.end, false);
          return;
        }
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
        clipEditor.clearClipSelection();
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
    updateProjectTracks(updated, { mergeKey: `volume:${trackId}` });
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
      await persistence.flush(activeProject.id);
      const res = await axios.post(
        `${BACKEND_URL}/api/project/${activeProject.id}/track/${trackId}/normalize?mode=${mode}&target_lufs=-14`
      );
      const normalized = res.data.project?.tracks?.find(t => t.id === trackId);
      if (!normalized?.audio_url) throw new Error("Normalized track missing from response");
      if (activeProjectStateRef.current?.id !== activeProject.id) return;
      populateTrackPeaks([normalized]);
      await loadTrackAudio(normalized);
      const currentProject = activeProjectStateRef.current;
      if (currentProject?.id !== activeProject.id) return;
      const updated = currentProject.tracks.map(t => t.id === trackId ? { ...t, peaks: normalized.peaks, audio_url: normalized.audio_url, audio_version: normalized.audio_version } : t);
      updateProjectTracks(updated);
      showNotification(mode === "lufs" ? "✅ Track normalized to -14 LUFS" : "✅ Track volume normalized");
    } catch (_err) {
      showNotification("❌ Failed to normalize track");
    }
  }, [activeProject, showNotification, updateProjectTracks, loadTrackAudio, pausePlayback, populateTrackPeaks, persistence]);

  const handleScanBleed = useCallback(async (trackId) => {
    if (!activeProject) return;
    try {
      showNotification("🔍 AI scanning residual music bleed in dialogue...");
      const res = await axios.post(`${BACKEND_URL}/api/project/${activeProject.id}/scan-bleed`, {
        track_id: trackId,
        min_confidence: 0.45
      });
      const regions = res.data.bleed_regions || [];
      const project = activeProjectStateRef.current;
      if (project?.id !== activeProject.id) return;
      const updated = project.tracks.map(t => t.id === trackId ? { ...t, bleed_regions: regions } : t);
      updateProjectTracks(updated, { projectId: activeProject.id });
      showNotification(`✨ Found ${regions.length} music bleed regions`);
    } catch (_err) {
      showNotification("❌ Failed to scan bleed");
    }
  }, [activeProject, showNotification, updateProjectTracks]);

  const handleDeleteTrack = useCallback(async (trackId) => {
    if (!activeProject) return;
    try {
      await persistence.flush(activeProject.id);
      await axios.delete(`${BACKEND_URL}/api/project/${activeProject.id}/track/${trackId}`);
      const project = activeProjectStateRef.current;
      if (project?.id !== activeProject.id) return;
      const updated = project.tracks.filter(t => t.id !== trackId);
      updateProjectTracks(updated, { projectId: activeProject.id, fromHistory: true });
      // A file deletion cannot be undone by replaying a JSON snapshot.
      historyHookRef.current?.resetHistory(updated);
      syncWebAudioGains(updated);
      showNotification("🗑️ Track deleted from project");
    } catch (_err) {
      showNotification(_err.response?.data?.detail || "❌ Failed to delete track");
    }
  }, [activeProject, updateProjectTracks, syncWebAudioGains, showNotification, persistence]);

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
    if (!window.confirm(t("st.app.deleteConfirm", { name: confirmName }))) {
      return;
    }
    setLoading(true);
    try {
      await persistence.flush(projId);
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
  }, [activeProject, stopPlayback, handleSelectProject, showNotification, setActiveProject, persistence, t]);

  const handleCreateProject = useCallback(async () => {
    if (!newProjFile && !selectedLibPath) return;
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("project_name", newProjName);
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
      showNotification(t("st.app.createdProject"));
    } catch (_err) {
      setError("Failed to create project");
    } finally {
      setLoading(false);
    }
  }, [newProjFile, selectedLibPath, newProjName, createDuration, fetchProjects, handleSelectProject, showNotification, t]);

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
      const projectId = activeProject.id;
      await persistence.flush(projectId);
      const res = await axios.post(`${BACKEND_URL}/api/project/${projectId}/run-pass`, payload);
      const newTracks = res.data.new_tracks || [];
      const updated = appendProjectTracks(activeProjectStateRef.current, projectId, newTracks);
      if (!updated) return;
      updateProjectTracks(updated, { projectId });
      syncWebAudioGains(updated);
      for (const t of newTracks) {
        if (activeProjectStateRef.current?.id !== projectId) return;
        await loadTrackAudio(t);
      }
      if (activeProjectStateRef.current?.id !== projectId) return;
      setShowPassModal(false);
      showNotification(`✅ Added ${newTracks.length} stems from ${passModel.toUpperCase()} pass!`);
    } catch (_err) {
      showNotification("❌ Failed to process separation pass");
    } finally {
      setPassRunning(false);
    }
  }, [activeProject, passName, passModel, passRoformerModel, passTigerTarget, passTigerOverlap, passDemucsStems, passSpleeterStems, showNotification, updateProjectTracks, loadTrackAudio, persistence, syncWebAudioGains]);

  const handleImportTrack = useCallback(async () => {
    if (!activeProject || !importFile) return;
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", importFile);
      formData.append("track_name", importTrackName);
      const projectId = activeProject.id;
      await persistence.flush(projectId);
      const res = await axios.post(`${BACKEND_URL}/api/project/${projectId}/import-track`, formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      const newTrack = res.data.track;
      const updated = appendProjectTracks(activeProjectStateRef.current, projectId, [newTrack]);
      if (!updated) return;
      updateProjectTracks(updated, { projectId });
      syncWebAudioGains(updated);
      await loadTrackAudio(newTrack);
      if (activeProjectStateRef.current?.id !== projectId) return;
      setShowImportModal(false);
      setImportFile(null);
      showNotification("✅ Voiceover track imported!");
    } catch (_err) {
      showNotification("❌ Failed to import track");
    } finally {
      setLoading(false);
    }
  }, [activeProject, importFile, importTrackName, updateProjectTracks, loadTrackAudio, showNotification, persistence, syncWebAudioGains]);

  const handleExportMix = useCallback(async () => {
    if (!activeProject) return;
    setIsRendering(true);
    setRenderProgress(t("st.app.renderingMix"));
    try {
      await persistence.flush(activeProject.id);
      const res = await axios.post(`${BACKEND_URL}/api/project/${activeProject.id}/render-mix`);
      if (activeProjectStateRef.current?.id !== activeProject.id) return;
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
  }, [activeProject, showNotification, persistence, t]);

  const saveProjectManual = useCallback(async () => {
    const project = activeProjectStateRef.current;
    if (!project) return;
    try {
      await persistence.saveNow(project.id, project.tracks);
      showNotification("💾 Project saved successfully");
    } catch (_err) {
      showNotification("❌ Save failed");
    }
  }, [showNotification, persistence]);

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
        onRender={() => setShowRender(true)}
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
        zoomLevel={zoomLevel}
        setZoomLevel={zoomAtPlayhead}
        onFitTimeline={fitTimeline}
        fitFiveTracks={fitFiveTracks}
        setFitFiveTracks={setFitFiveTracks}
        compactTracks={compactTracks}
        setCompactTracks={setCompactTracks}
        layout={layout}
        updateLayout={updateLayout}
        resetLayout={resetLayout}
        canZoomSelection={!!clipEditor.range}
        onZoomSelection={zoomSelection}
      >
        {activeProject && <ClipEditingToolbar tracks={tracks} editor={clipEditor} duration={duration}
          onSilence={silenceSelection} quickSilence={quickSilence} />}
      </StudioToolbar>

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
                    markers={timelineMarkers}
                    onMarkerJump={jumpToMarker}
                    onMarkerRename={renameMarker}
                    onMarkerRemove={removeMarker}
                  />
                </div>
              </div>

              {/* Stem Track Lanes */}
              {visibleTracks.length > 0 ? (
                visibleTracks.map((track) => (
                  <div key={track.id} className={`studio-track flex border-b border-gray-800/80 ${track.muted ? "studio-track-muted" : ""} ${minimizedTracks[`${activeProject.id}:${track.id}`] ? "studio-track-minimized" : ""} ${clipEditor.focusId === track.id ? "studio-track-focused" : ""}`} onMouseDownCapture={() => clipEditor.setFocusTrack(track.id)} style={{ "--track-color": track.color || "#3b82f6" }}>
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
                        updateProjectTracks(activeProject.tracks.map(item => item.id === id ? { ...item, pan } : item), { mergeKey: `pan:${id}` });
                      }}
                      handleNormalizeTrack={handleNormalizeTrack}
                      handleScanBleed={handleScanBleed}
                      handleDeleteTrack={handleDeleteTrack}
                    />

                    {/* Right Waveform Lane */}
                    <TrackWaveform
                      track={track}
                      bleedRegions={(track.bleed_regions || []).flatMap(region => timelineRegions(timeCuts, region))}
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
                    >
                      <ClipContents track={track} duration={duration}
                        peaks={trackPeakData.current} buffers={trackAudioBuffers?.current} editor={clipEditor} />
                    </TrackWaveform>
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
          {!activeProject && <div className="studio-empty"><div className="studio-empty-icon"><Layers size={30} /></div><span className="studio-eyebrow">{t("st.empty.eyebrow")}</span><h2>{t("st.empty.title")}</h2><p>{t("st.empty.desc")}</p><button onClick={() => setShowCreateModal(true)}><Plus size={16} /> {t("st.empty.createBtn")}</button><span className="studio-empty-note">Demucs · Spleeter · Roformer · TIGER</span></div>}
        </div>
      </div>

      {/* Bottom Minimap Scrollbar */}
      <MinimapScrollbar
        zoomLevel={zoomLevel}
        timelineContainerRef={timelineContainerRef}
      />
      <div className="studio-status"><span>{passRunning ? "Separation in progress…" : isRendering ? "Rendering mix…" : activeProject ? `${tracks.filter(track => !track.muted).length} unmuted · ${tracks.filter(track => track.solo).length} solo` : "Ready for your first project"}</span><span>{t('st.shortcuts.status')}</span></div>

      {/* Modals */}
      <RenderModal open={showRender} onClose={() => setShowRender(false)} project={activeProject}
        cutCount={clipEditor.timeCuts?.length || 0} flush={() => persistence.flush(activeProject.id)} />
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
