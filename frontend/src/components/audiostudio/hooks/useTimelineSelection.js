import { useState, useCallback, useEffect, useRef } from "react";
import { snapToGrid } from "../utils/audioMath";

export function useTimelineSelection({
  activeProject,
  setActiveProject,
  activeTool,
  snapGrid,
  getProjectDuration,
  seekTo,
  updateProjectTracks,
  syncWebAudioGains,
  showNotification,
}) {
  const [selectedCut, setSelectedCut] = useState(null);
  const [dragSelection, setDragSelection] = useState(null);
  const [fadeInDurationMs, setFadeInDurationMs] = useState(100);
  const [fadeOutDurationMs, setFadeOutDurationMs] = useState(100);

  // Active window drag listeners; removed on unmount so a lost mouseup cannot leak them.
  const dragCleanups = useRef(new Set());
  const trackDrag = useCallback((onMouseMove, onMouseUp) => {
    const cleanup = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", wrappedUp);
      dragCleanups.current.delete(cleanup);
    };
    const wrappedUp = (event) => {
      cleanup();
      onMouseUp(event);
    };
    dragCleanups.current.add(cleanup);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", wrappedUp);
  }, []);
  useEffect(() => {
    const cleanups = dragCleanups.current;
    return () => [...cleanups].forEach((cleanup) => cleanup());
  }, []);

  const applySilenceCut = useCallback(() => {
    if (!dragSelection || !activeProject) return;
    const start = Math.min(dragSelection.start, dragSelection.end);
    const end = Math.max(dragSelection.start, dragSelection.end);
    if (end - start < 0.05) {
      setDragSelection(null);
      return;
    }

    const newCut = {
      id: `cut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      start,
      end,
      fade_in_ms: fadeInDurationMs,
      fade_out_ms: fadeOutDurationMs,
      cut_type: "silence",
      deleted: false,
    };

    const updatedTracks = activeProject.tracks.map((t) => {
      if (t.id !== dragSelection.trackId) return t;
      return { ...t, cuts: [...(t.cuts || []), newCut] };
    });

    updateProjectTracks(updatedTracks);
    syncWebAudioGains(updatedTracks);
    showNotification(`🔇 Applied Silence Cut (${(end - start).toFixed(2)}s)`);
    setDragSelection(null);
  }, [
    dragSelection,
    activeProject,
    fadeInDurationMs,
    fadeOutDurationMs,
    updateProjectTracks,
    syncWebAudioGains,
    showNotification,
  ]);

  const applyDeleteCut = useCallback(
    (trackId, start, end) => {
      if (!activeProject || end - start < 0.05) return;
      const newCut = {
        id: `cut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        start,
        end,
        fade_in_ms: fadeInDurationMs,
        fade_out_ms: fadeOutDurationMs,
        cut_type: "delete",
        deleted: true,
      };

      const updatedTracks = activeProject.tracks.map((t) => {
        if (t.id !== trackId) return t;
        return { ...t, cuts: [...(t.cuts || []), newCut] };
      });

      updateProjectTracks(updatedTracks);
      syncWebAudioGains(updatedTracks);
      showNotification(`✂️ Removed segment (${(end - start).toFixed(2)}s) — silenced, timeline length unchanged`);
      setDragSelection(null);
    },
    [
      activeProject,
      fadeInDurationMs,
      fadeOutDurationMs,
      updateProjectTracks,
      syncWebAudioGains,
      showNotification,
    ]
  );

  const removeCut = useCallback(
    (trackId, cutId) => {
      if (!activeProject) return;
      const updatedTracks = activeProject.tracks.map((t) => {
        if (t.id !== trackId) return t;
        return { ...t, cuts: (t.cuts || []).filter((c) => c.id !== cutId) };
      });

      updateProjectTracks(updatedTracks);
      syncWebAudioGains(updatedTracks);
      if (selectedCut?.cutId === cutId) setSelectedCut(null);
      showNotification("🗑️ Restored audio region");
    },
    [
      activeProject,
      selectedCut,
      updateProjectTracks,
      syncWebAudioGains,
      showNotification,
    ]
  );

  const handleTrackMouseDown = useCallback(
    (e, trackId) => {
      if (
        e.target.closest(".group\\/cut") ||
        e.target.closest("button") ||
        e.target.closest("input")
      )
        return;
      const trackLane = e.currentTarget;
      const rect = trackLane.getBoundingClientRect();
      const projDur = getProjectDuration();
      const clickX = e.clientX - rect.left;
      const startTime = snapToGrid((clickX / rect.width) * projDur, snapGrid);

      if (activeTool === "cut") {
        seekTo(startTime, activeProject?.tracks);
        return;
      }

      // Track the drag in a local variable so mouse-up can decide without
      // running side effects (seekTo) inside a state updater.
      let selection = { trackId, start: startTime, end: startTime };
      setDragSelection(selection);

      const onMouseMove = (moveEvent) => {
        const currentX = moveEvent.clientX - rect.left;
        const curTime = snapToGrid(
          Math.max(0, Math.min(projDur, (currentX / rect.width) * projDur)),
          snapGrid
        );
        selection = { ...selection, end: curTime };
        setDragSelection(selection);
      };

      const onMouseUp = () => {
        if (Math.abs(selection.end - selection.start) < 0.05) {
          setDragSelection(null);
          seekTo(selection.start, activeProject?.tracks);
        }
      };

      trackDrag(onMouseMove, onMouseUp);
    },
    [activeTool, snapGrid, getProjectDuration, seekTo, activeProject, trackDrag]
  );

  const handleSelectionFadeHandleMouseDown = useCallback(
    (e, fadeType) => {
      e.stopPropagation();
      e.preventDefault();
      if (!dragSelection) return;
      const trackLane = e.currentTarget.closest(".waveform-lane");
      if (!trackLane) return;
      const rect = trackLane.getBoundingClientRect();
      const projDur = getProjectDuration();
      const selStart = Math.min(dragSelection.start, dragSelection.end);
      const selEnd = Math.max(dragSelection.start, dragSelection.end);
      const selDur = Math.max(0.1, selEnd - selStart);

      const onMouseMove = (moveEvent) => {
        const mouseX = moveEvent.clientX - rect.left;
        const mouseTime = Math.max(
          0,
          Math.min(projDur, (mouseX / rect.width) * projDur)
        );
        if (fadeType === "fade_out") {
          const deltaSec = Math.max(
            0.01,
            Math.min(selDur * 0.48, mouseTime - selStart)
          );
          setFadeOutDurationMs(Math.round(deltaSec * 1000));
        } else {
          const deltaSec = Math.max(
            0.01,
            Math.min(selDur * 0.48, selEnd - mouseTime)
          );
          setFadeInDurationMs(Math.round(deltaSec * 1000));
        }
      };

      const onMouseUp = () => {
      };

      trackDrag(onMouseMove, onMouseUp);
    },
    [dragSelection, getProjectDuration, trackDrag]
  );

  const handleSelectionEdgeMouseDown = useCallback(
    (e, edgeType) => {
      e.stopPropagation();
      e.preventDefault();
      if (!dragSelection) return;
      const trackLane = e.currentTarget.closest(".waveform-lane");
      if (!trackLane) return;
      const rect = trackLane.getBoundingClientRect();
      const projDur = getProjectDuration();

      const onMouseMove = (moveEvent) => {
        const mouseX = moveEvent.clientX - rect.left;
        const mouseTime = snapToGrid(
          Math.max(0, Math.min(projDur, (mouseX / rect.width) * projDur)),
          snapGrid
        );
        setDragSelection((prev) => {
          if (!prev) return null;
          return edgeType === "start"
            ? { ...prev, start: mouseTime }
            : { ...prev, end: mouseTime };
        });
      };

      const onMouseUp = () => {
      };

      trackDrag(onMouseMove, onMouseUp);
    },
    [dragSelection, getProjectDuration, snapGrid, trackDrag]
  );

  const handleFadeHandleMouseDown = useCallback(
    (e, trackId, cutId, fadeType) => {
      e.stopPropagation();
      e.preventDefault();
      const track = activeProject?.tracks?.find((t) => t.id === trackId);
      const cut = track?.cuts?.find((c) => c.id === cutId);
      if (!cut) return;

      setSelectedCut({ trackId, cutId });
      const trackLane = e.currentTarget.closest(".waveform-lane");
      if (!trackLane) return;
      const rect = trackLane.getBoundingClientRect();
      const projDur = getProjectDuration();

      let workingTracks = activeProject.tracks;

      const onMouseMove = (moveEvent) => {
        const mouseX = moveEvent.clientX - rect.left;
        const mouseTime = Math.max(
          0,
          Math.min(projDur, (mouseX / rect.width) * projDur)
        );
        const cutDur = Math.max(0.1, cut.end - cut.start);

        let newFadeMs;
        if (fadeType === "fade_out") {
          const deltaSec = Math.max(
            0.01,
            Math.min(cutDur * 0.48, mouseTime - cut.start)
          );
          newFadeMs = Math.round(deltaSec * 1000);
        } else {
          const deltaSec = Math.max(
            0.01,
            Math.min(cutDur * 0.48, cut.end - mouseTime)
          );
          newFadeMs = Math.round(deltaSec * 1000);
        }

        workingTracks = workingTracks.map((t) => {
          if (t.id !== trackId) return t;
          const newCuts = (t.cuts || []).map((c) => {
            if (c.id !== cutId) return c;
            return {
              ...c,
              [fadeType === "fade_out" ? "fade_out_ms" : "fade_in_ms"]: newFadeMs,
            };
          });
          return { ...t, cuts: newCuts };
        });
        const tracksForState = workingTracks;
        setActiveProject((prev) => (prev ? { ...prev, tracks: tracksForState } : prev));
      };

      const onMouseUp = () => {
        updateProjectTracks(workingTracks);
        syncWebAudioGains(workingTracks);
      };

      trackDrag(onMouseMove, onMouseUp);
    },
    [activeProject, getProjectDuration, updateProjectTracks, syncWebAudioGains, setActiveProject, trackDrag]
  );

  const handleCutResizeMouseDown = useCallback(
    (e, trackId, cutId, handleType) => {
      e.stopPropagation();
      e.preventDefault();
      const track = activeProject?.tracks?.find((t) => t.id === trackId);
      const cut = track?.cuts?.find((c) => c.id === cutId);
      if (!cut) return;

      setSelectedCut({ trackId, cutId });
      const trackLane = e.currentTarget.closest(".waveform-lane");
      if (!trackLane) return;
      const rect = trackLane.getBoundingClientRect();
      const projDur = getProjectDuration();

      let workingTracks = activeProject.tracks;

      const onMouseMove = (moveEvent) => {
        const mouseX = moveEvent.clientX - rect.left;
        const mouseTime = snapToGrid(
          Math.max(0, Math.min(projDur, (mouseX / rect.width) * projDur)),
          snapGrid
        );

        workingTracks = workingTracks.map((t) => {
          if (t.id !== trackId) return t;
          const newCuts = (t.cuts || []).map((c) => {
            if (c.id !== cutId) return c;
            let newStart = c.start;
            let newEnd = c.end;
            if (handleType === "start") newStart = Math.min(mouseTime, c.end - 0.05);
            else newEnd = Math.max(mouseTime, c.start + 0.05);
            return { ...c, start: newStart, end: newEnd };
          });
          return { ...t, cuts: newCuts };
        });
        const tracksForState = workingTracks;
        setActiveProject((prev) => (prev ? { ...prev, tracks: tracksForState } : prev));
      };

      const onMouseUp = () => {
        updateProjectTracks(workingTracks);
        syncWebAudioGains(workingTracks);
      };

      trackDrag(onMouseMove, onMouseUp);
    },
    [activeProject, getProjectDuration, snapGrid, updateProjectTracks, syncWebAudioGains, setActiveProject, trackDrag]
  );

  return {
    selectedCut,
    setSelectedCut,
    dragSelection,
    setDragSelection,
    fadeInDurationMs,
    setFadeInDurationMs,
    fadeOutDurationMs,
    setFadeOutDurationMs,
    applySilenceCut,
    applyDeleteCut,
    removeCut,
    handleTrackMouseDown,
    handleSelectionFadeHandleMouseDown,
    handleSelectionEdgeMouseDown,
    handleFadeHandleMouseDown,
    handleCutResizeMouseDown,
  };
}
