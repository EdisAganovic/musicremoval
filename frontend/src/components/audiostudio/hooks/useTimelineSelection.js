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
  editDeleteRange,
  splitAt,
  editTrackIds,
  clearClipSelection,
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

  // Remember the last non-zero fade so switching a side back on restores it
  const lastFadeMs = useRef({ fade_out: 100, fade_in: 100 });
  const toggleSelectionFade = useCallback(
    (fadeType) => {
      const isOut = fadeType === "fade_out";
      const current = isOut ? fadeOutDurationMs : fadeInDurationMs;
      const set = isOut ? setFadeOutDurationMs : setFadeInDurationMs;
      if (current > 0) {
        lastFadeMs.current[fadeType] = current;
        set(0);
      } else {
        set(lastFadeMs.current[fadeType] || 100);
      }
    },
    [fadeOutDurationMs, fadeInDurationMs]
  );

  const applySilenceCut = useCallback((sel) => {
    // `sel` is passed by the Silence tool on mouse release; the buttons/Z key use the current selection
    const target = sel && sel.trackId ? sel : dragSelection;
    if (!target || !activeProject) return;
    const start = Math.min(target.start, target.end);
    const end = Math.max(target.end, target.start);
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
      if (!(editTrackIds?.(target.trackId) || [target.trackId]).includes(t.id)) return t;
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
    editTrackIds,
  ]);

  // Silence the same time range on several tracks at once (quick silence, "selection on all tracks")
  const applySilenceRange = useCallback(
    (trackIds, start, end, { fadeOutMs, fadeInMs } = {}) => {
      if (!activeProject || end - start < 0.05) return;
      const ids = new Set(trackIds);
      const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const updatedTracks = activeProject.tracks.map((t, index) => {
        if (!ids.has(t.id)) return t;
        const cut = {
          id: `cut_${stamp}_${index}`,
          start,
          end,
          fade_in_ms: fadeInMs ?? fadeInDurationMs,
          fade_out_ms: fadeOutMs ?? fadeOutDurationMs,
          cut_type: "silence",
          deleted: false,
        };
        return { ...t, cuts: [...(t.cuts || []), cut] };
      });
      updateProjectTracks(updatedTracks);
      syncWebAudioGains(updatedTracks);
      showNotification(`🔇 Silenced ${(end - start).toFixed(2)}s on ${ids.size} track${ids.size !== 1 ? "s" : ""}`);
      setDragSelection(null);
    },
    [activeProject, fadeInDurationMs, fadeOutDurationMs, updateProjectTracks, syncWebAudioGains, showNotification]
  );

  // Silence the first or last N seconds (a hard edge on the side that touches the track end)
  const quickSilence = useCallback(
    (trackIds, edge, seconds) => {
      const total = getProjectDuration();
      const len = Math.min(Math.max(0.1, seconds), total);
      if (edge === "start") applySilenceRange(trackIds, 0, len, { fadeOutMs: 0 });
      else applySilenceRange(trackIds, Math.max(0, total - len), total, { fadeInMs: 0 });
    },
    [getProjectDuration, applySilenceRange]
  );

  // Type exact start/end times for the current selection
  const setSelectionRange = useCallback((start, end) => {
    setDragSelection((prev) => (prev ? { ...prev, start, end } : prev));
  }, []);

  const applyDeleteCut = useCallback(
    (trackId, start, end) => {
      if (editDeleteRange) return editDeleteRange(trackId, start, end);
      const total = getProjectDuration();
      [start, end] = [Math.max(0, Math.min(start, end)), Math.min(total, Math.max(start, end))];
      if (!Number.isFinite(start) || !Number.isFinite(end)) return;
      if (!activeProject?.tracks.some((track) => track.id === trackId)) return;
      if (!activeProject || end - start < 0.05) return;
      const newCut = {
        id: `cut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        start,
        end,
        fade_in_ms: 0,
        fade_out_ms: 0,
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
      setSelectedCut({ trackId, cutId: newCut.id });
    },
    [
      activeProject,
      getProjectDuration,
      updateProjectTracks,
      syncWebAudioGains,
      showNotification,
      editDeleteRange,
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
      if (e.button !== 0) return;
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
      setSelectedCut(null);
      // Clicking the lane starts a new selection or seek; an earlier clip
      // selection must not stay the target of Delete/X.
      clearClipSelection?.();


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
          if (activeTool === "cut" && splitAt) splitAt(trackId, selection.start);
          else seekTo(selection.start, activeProject?.tracks);
        } else if (activeTool === "silence") {
          // Silence tool: releasing the drag silences that part right away
          applySilenceCut(selection);
        } else if (activeTool === "cut") {
          applyDeleteCut(trackId, selection.start, selection.end);
        }
      };

      trackDrag(onMouseMove, onMouseUp);
    },
    [activeTool, applySilenceCut, applyDeleteCut, splitAt, snapGrid, getProjectDuration, seekTo, activeProject, trackDrag, clearClipSelection]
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
        // Dragging the handle onto the selection edge switches the fade off (0 ms)
        const snapOff = (sec) => (sec < 0.015 ? 0 : Math.min(selDur * 0.48, sec));
        if (fadeType === "fade_out") {
          setFadeOutDurationMs(Math.round(snapOff(mouseTime - selStart) * 1000));
        } else {
          setFadeInDurationMs(Math.round(snapOff(selEnd - mouseTime) * 1000));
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

        // Dragging the handle onto the cut edge switches the fade off (0 ms)
        const snapOff = (sec) => (sec < 0.015 ? 0 : Math.min(cutDur * 0.48, sec));
        const newFadeMs = Math.round(
          snapOff(fadeType === "fade_out" ? mouseTime - cut.start : cut.end - mouseTime) * 1000
        );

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
      if (e.button !== 0) return;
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
      const isDeleted = cut.deleted || cut.cut_type === "delete";
      let changed = false;

      const onMouseMove = (moveEvent) => {
        const mouseX = moveEvent.clientX - rect.left;
        const mouseTime = Math.max(0, Math.min(projDur, snapToGrid(
          Math.max(0, Math.min(projDur, (mouseX / rect.width) * projDur)),
          snapGrid
        )));

        // Keep the opposite edge anchored to the original cut, including when
        // the pointer crosses it and then comes back before mouse release.
        const minimum = isDeleted ? 0 : 0.05;
        const newStart = handleType === "start" ? Math.min(mouseTime, cut.end - minimum) : cut.start;
        const newEnd = handleType === "end" ? Math.max(mouseTime, cut.start + minimum) : cut.end;
        changed = newStart !== cut.start || newEnd !== cut.end;

        workingTracks = workingTracks.map((t) => {
          if (t.id !== trackId) return t;
          const newCuts = (t.cuts || []).map((c) => {
            if (c.id !== cutId) return c;
            return { ...c, start: newStart, end: newEnd };
          });
          return { ...t, cuts: newCuts };
        });
        const tracksForState = workingTracks;
        setActiveProject((prev) => (prev ? { ...prev, tracks: tracksForState } : prev));
      };

      const onMouseUp = () => {
        if (!changed) return;
        const resized = workingTracks.find((t) => t.id === trackId)?.cuts.find((c) => c.id === cutId);
        if (isDeleted && resized && resized.end - resized.start < 0.001) {
          workingTracks = workingTracks.map((t) => t.id === trackId
            ? { ...t, cuts: t.cuts.filter((c) => c.id !== cutId) } : t);
          setSelectedCut(null);
          showNotification("↶ Restored audio region");
        }
        updateProjectTracks(workingTracks);
        syncWebAudioGains(workingTracks);
      };

      trackDrag(onMouseMove, onMouseUp);
    },
    [activeProject, getProjectDuration, snapGrid, updateProjectTracks, syncWebAudioGains, setActiveProject, trackDrag, showNotification]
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
    toggleSelectionFade,
    applySilenceCut,
    applySilenceRange,
    quickSilence,
    setSelectionRange,
    applyDeleteCut,
    removeCut,
    handleTrackMouseDown,
    handleSelectionFadeHandleMouseDown,
    handleSelectionEdgeMouseDown,
    handleFadeHandleMouseDown,
    handleCutResizeMouseDown,
  };
}
