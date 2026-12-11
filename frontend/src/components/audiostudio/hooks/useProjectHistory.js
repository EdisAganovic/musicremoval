import { useState, useRef, useCallback, useEffect } from "react";

const clone = (value) => JSON.parse(JSON.stringify(value));

// Works out a readable name for an edit by comparing the tracks before and after it.
function describeChange(prev, next) {
  if (!prev) return "Initial state";
  if (next.length > prev.length) {
    const added = next.filter((t) => !prev.some((p) => p.id === t.id));
    return added.length === 1 ? `Added “${added[0].name}”` : `Added ${added.length} tracks`;
  }
  if (next.length < prev.length) {
    const removed = prev.filter((t) => !next.some((n) => n.id === t.id));
    return removed.length === 1 ? `Deleted “${removed[0].name}”` : `Deleted ${removed.length} tracks`;
  }
  const labels = [];
  next.forEach((t) => {
    const p = prev.find((x) => x.id === t.id);
    if (!p) return;
    const name = t.name || "track";
    const pc = p.cuts || [];
    const tc = t.cuts || [];
    if (t.name !== p.name) labels.push(`Renamed “${p.name}” to “${t.name}”`);
    else if (t.muted !== p.muted) labels.push(`${t.muted ? "Muted" : "Unmuted"} ${name}`);
    else if (t.solo !== p.solo) labels.push(`${t.solo ? "Solo" : "Unsolo"} ${name}`);
    else if (t.volume !== p.volume) labels.push(`Volume of ${name}`);
    else if (t.pan !== p.pan) labels.push(`Pan of ${name}`);
    else if (JSON.stringify(t.clips) !== JSON.stringify(p.clips)) labels.push(`Edited clips on ${name}`);
    else if (tc.length > pc.length) {
      const cut = tc.find((c) => !pc.some((o) => o.id === c.id)) || tc[tc.length - 1];
      const secs = Math.max(0, (cut.end - cut.start)).toFixed(1);
      labels.push(`${cut.cut_type === "silence" ? "Silenced" : "Removed"} ${secs}s on ${name}`);
    } else if (tc.length < pc.length) labels.push(`Restored audio on ${name}`);
    else if (JSON.stringify(tc) !== JSON.stringify(pc)) {
      const fadeChanged = tc.some((c, i) => c.fade_in_ms !== pc[i]?.fade_in_ms || c.fade_out_ms !== pc[i]?.fade_out_ms);
      labels.push(`${fadeChanged ? "Changed fade" : "Moved cut edge"} on ${name}`);
    } else if (t.audio_url !== p.audio_url) labels.push(`Normalized ${name}`);
    else if (JSON.stringify(t.bleed_regions) !== JSON.stringify(p.bleed_regions)) labels.push(`Scanned bleed on ${name}`);
  });
  if (labels.length === 0) return "Edit";
  return labels.length > 1 ? `${labels[0]} (+${labels.length - 1} more)` : labels[0];
}

export function useProjectHistory({ onApplyHistory, onNotify }) {
  // Each entry: { tracks, label, at }
  const [history, setHistory] = useState([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const isHistoryActionRef = useRef(false);

  const historyRef = useRef(history);
  useEffect(() => { historyRef.current = history; }, [history]);

  const pushHistory = useCallback((tracks) => {
    if (isHistoryActionRef.current || !tracks) return;
    const current = historyRef.current[historyIdx];
    // Saving the same state twice (e.g. two effects firing for one edit) must not add a step
    if (current && JSON.stringify(current.tracks) === JSON.stringify(tracks)) return;
    const truncated = historyRef.current.slice(0, historyIdx + 1);
    const next = [...truncated, { tracks: clone(tracks), label: describeChange(current?.tracks, tracks), at: Date.now() }];
    historyRef.current = next;
    setHistory(next);
    setHistoryIdx(historyIdx + 1);
  }, [historyIdx]);

  const applyEntry = useCallback((index, notice) => {
    const entry = history[index];
    if (!entry) return;
    isHistoryActionRef.current = true;
    setHistoryIdx(index);
    if (onApplyHistory) onApplyHistory(clone(entry.tracks));
    if (onNotify) onNotify(notice);
    setTimeout(() => { isHistoryActionRef.current = false; }, 60);
  }, [history, onApplyHistory, onNotify]);

  const handleUndo = useCallback(() => {
    if (historyIdx > 0) {
      applyEntry(historyIdx - 1, `↶ Undo: ${history[historyIdx]?.label || "last edit"}`);
    }
  }, [history, historyIdx, applyEntry]);

  const handleRedo = useCallback(() => {
    if (historyIdx < history.length - 1) {
      applyEntry(historyIdx + 1, `↷ Redo: ${history[historyIdx + 1]?.label || "edit"}`);
    }
  }, [history, historyIdx, applyEntry]);

  // Jump straight to any step of the list
  const jumpToHistory = useCallback((index) => {
    if (index === historyIdx) return;
    applyEntry(index, `⏱ Went back to: ${history[index]?.label || "earlier state"}`);
  }, [history, historyIdx, applyEntry]);

  const resetHistory = useCallback((initialTracks) => {
    if (initialTracks) {
      setHistory([{ tracks: clone(initialTracks), label: "Project opened", at: Date.now() }]);
      setHistoryIdx(0);
    } else {
      setHistory([]);
      setHistoryIdx(-1);
    }
  }, []);

  return {
    history,
    historyIdx,
    canUndo: historyIdx > 0,
    canRedo: historyIdx < history.length - 1,
    pushHistory,
    handleUndo,
    handleRedo,
    jumpToHistory,
    resetHistory,
    isHistoryActionRef
  };
}
