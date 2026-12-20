import { useEffect, useRef, useState } from 'react';
import { clipEnd, trackClips, splitClips, deleteClipRange, copyClipRange, pasteClipRange, trimClip, removeSourceCut, projectTimeCuts } from '../utils/clipEdits.js';
import { snapToGrid } from '../utils/audioMath';

export function useClipEditor({ project, selection, setSelection, buffers, currentTimeRef, updateTracks, sync, setProject, snapGrid, getDuration }) {
  const [selectedClip, setSelectedClip] = useState(null);
  const [selectedTracks, setSelectedTracks] = useState([]);
  const [focusTrack, setFocusTrack] = useState(null);
  const [clipboard, setClipboard] = useState(null);
  const [autoFade, setAutoFade] = useState(true);
  const cleanupRef = useRef(null);
  const projectId = useRef(project?.id);
  useEffect(() => {
    if (projectId.current === project?.id) return;
    projectId.current = project?.id;
    cleanupRef.current?.();
    setSelectedClip(null);
    setSelectedTracks([]);
    setFocusTrack(null);
    setClipboard(null);
    setSelection(null);
  }, [project?.id, setSelection]);
  useEffect(() => () => cleanupRef.current?.(), []);

  const tracks = project?.tracks || [];
  const fadeMs = autoFade ? 5 : 0;
  // One fallback everywhere a track's source length is needed (rendering, selection,
  // editing), so legacy clips look the same before and after the buffer decodes.
  const sourceDurationFor = (track) => buffers?.current?.[track.id]?.duration || track.duration || getDuration();
  const editable = (track) => {
    const sourceDuration = sourceDurationFor(track);
    const clips = trackClips(track, sourceDuration);
    // Existing timeline silence travels with the audio when clips are moved.
    return { ...track, timeline_duration: Math.max(track.timeline_duration ?? (Array.isArray(track.clips) ? 0 : sourceDuration), ...clips.map(clipEnd)), cuts: [], clips: Array.isArray(track.clips) ? clips.map(c => ({ ...c,
      source_cuts: [...(c.source_cuts || []), ...(track.cuts || []).map(cut => ({ ...cut,
        start: cut.start + c.source_start - c.start, end: cut.end + c.source_start - c.start }))] })) : clips };
  };
  const commit = (next) => { updateTracks(next); sync(next); };
  const focusId = focusTrack && tracks.some(t => t.id === focusTrack) ? focusTrack : tracks[0]?.id;
  const selectedTrack = tracks.find(t => t.id === selectedClip?.trackId);
  const selected = selectedTrack ? trackClips(selectedTrack, sourceDurationFor(selectedTrack)).find(c => c.id === selectedClip.clipId) : null;
  const range = selection ? { start: Math.min(selection.start, selection.end), end: Math.max(selection.start, selection.end), trackId: selection.trackId }
    : selected ? { start: selected.start, end: clipEnd(selected), trackId: selectedClip.trackId } : null;
  const targets = (id = range?.trackId || focusId) => selectedTracks.includes(id) ? selectedTracks : [id];

  const deleteRange = (trackId, start, end, ripple = false) => {
    [start, end] = [Math.max(0, Math.min(start, end)), Math.max(start, end)];
    if (!Number.isFinite(end) || end - start < .001) return;
    const ids = targets(trackId);
    commit(tracks.map(t => {
      if (!ids.includes(t.id)) return t;
      const next = editable(t);
      const removedTime = Math.max(0, Math.min(next.timeline_duration, end) - Math.min(next.timeline_duration, start));
      return { ...next, timeline_duration: ripple ? Math.max(0, next.timeline_duration - removedTime) : next.timeline_duration,
        clips: deleteClipRange(next.clips, start, end, ripple, fadeMs) };
    }));
    setSelection(null);
    setSelectedClip(null);
  };
  // Silence keeps the length; `allStems` overrides the track/group choice.
  const silenceRange = (trackId, start, end, allStems = false) => {
    if (allStems) {
      [start, end] = [Math.max(0, Math.min(start, end)), Math.max(start, end)];
      if (!Number.isFinite(end) || end - start < .001) return;
      commit(tracks.map(t => { const next = editable(t); return { ...next, clips: deleteClipRange(next.clips, start, end, false, fadeMs) }; }));
      setSelection(null); setSelectedClip(null);
    } else deleteRange(trackId, start, end, false);
  };
  // Cut time removes the range from every stem and (on render) the video, so nothing drifts.
  const cutTime = (start, end) => {
    [start, end] = [Math.max(0, Math.min(start, end)), Math.max(start, end)];
    if (!Number.isFinite(end) || end - start < .001) return;
    const cuts = [...projectTimeCuts(tracks), { start: +start.toFixed(4), end: +end.toFixed(4) }];
    commit(tracks.map(t => {
      const next = editable(t);
      const removedTime = Math.max(0, Math.min(next.timeline_duration, end) - Math.min(next.timeline_duration, start));
      return { ...next, time_cuts: cuts, timeline_duration: Math.max(0, next.timeline_duration - removedTime),
        clips: deleteClipRange(next.clips, start, end, true, fadeMs) };
    }));
    setSelection(null);
    setSelectedClip(null);
  };
  const splitAt = (trackId = range?.trackId || focusId, time = currentTimeRef.current) => {
    const ids = targets(trackId);
    commit(tracks.map(t => {
      if (!ids.includes(t.id)) return t;
      const next = editable(t);
      return { ...next, clips: splitClips(next.clips, time, fadeMs) };
    }));
  };
  const copy = (cut = false) => {
    if (!range) return;
    const ids = targets();
    const groups = tracks.filter(t => ids.includes(t.id)).map(t => ({ clips: copyClipRange(editable(t).clips, range.start, range.end, fadeMs) }));
    setClipboard({ projectId: project.id, groups, duration: range.end - range.start });
    if (cut) deleteRange(range.trackId, range.start, range.end);
  };
  const paste = () => {
    if (!clipboard || clipboard.projectId !== project?.id) return;
    if (clipboard.groups.some(group => group.clips.some(c => !tracks.some(t => t.id === c.source_track_id)))) return;
    const ids = targets(focusId);
    const ordered = tracks.filter(t => ids.includes(t.id)).map(t => t.id);
    if (clipboard.groups.length > ordered.length) {
      const startIndex = tracks.findIndex(t => t.id === focusId);
      ordered.splice(0, ordered.length, ...tracks.slice(startIndex, startIndex + clipboard.groups.length).map(t => t.id));
    }
    if (ordered.length < clipboard.groups.length) return;
    const time = Math.max(0, currentTimeRef.current || 0);
    commit(tracks.map(t => {
      const index = ordered.indexOf(t.id);
      if (index < 0 || index >= clipboard.groups.length) return t;
      const next = editable(t);
      return { ...next, timeline_duration: Math.max(next.timeline_duration, time) + clipboard.duration,
        clips: pasteClipRange(next.clips, clipboard.groups[index].clips, time, clipboard.duration, fadeMs) };
    }));
    setSelection(null);
    setSelectedClip(null);
  };
  const selectClip = (trackId, clipId) => {
    setFocusTrack(trackId);
    setSelectedClip({ trackId, clipId });
    setSelection(null);
  };
  const drag = (event, trackId, clip, edge = null) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    selectClip(trackId, clip.id);
    const lane = event.currentTarget.closest('.waveform-lane');
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const initialX = event.clientX;
    const total = getDuration();
    const ids = targets(trackId);
    const originals = tracks.map(t => {
      if (!ids.includes(t.id)) return t;
      const next = editable(t);
      return t.id === trackId ? next : { ...next, clips: splitClips(splitClips(next.clips, clip.start, fadeMs), clipEnd(clip), fadeMs) };
    });
    const affected = (t, c) => t.id === trackId ? c.id === clip.id : ids.includes(t.id) && c.start < clipEnd(clip) - .001 && clipEnd(c) > clip.start + .001;
    const moving = originals.flatMap(t => (t.clips || []).filter(c => affected(t, c)));
    let next = originals;
    let changed = false;
    // A click with sub-snap jitter must leave the project exactly as it was.
    const showTracks = (shown) => setProject(prev => prev?.id === project.id ? { ...prev, tracks: shown } : prev);
    const move = (e) => {
      let delta = snapToGrid((e.clientX - initialX) / rect.width * total, snapGrid);
      if (!edge) delta = Math.max(delta, -Math.min(...moving.map(c => c.start)));
      if (edge === 'start') {
        delta = Math.max(delta, ...moving.map(c => -Math.min(c.source_start, c.start)));
        delta = Math.min(delta, ...moving.map(c => c.duration - .001));
      } else if (edge === 'end') {
        delta = Math.max(delta, ...moving.map(c => .001 - c.duration));
        delta = Math.min(delta, ...moving.map(c => c.source_duration - c.source_start - c.duration));
      }
      changed = Math.abs(delta) > .000001;
      next = originals.map(t => !ids.includes(t.id) ? t : ({ ...t, clips: t.clips.map(c => !affected(t, c) ? c : edge ? trimClip(c, edge, delta) : { ...c, start: c.start + delta }) }));
      showTracks(changed ? next : tracks);
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      cleanupRef.current = null;
    };
    const up = () => { cleanup(); if (changed) commit(next); else showTracks(tracks); };
    cleanupRef.current?.();
    cleanupRef.current = cleanup;
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const clearClipSelection = () => setSelectedClip(null);
  const removeSilence = (trackId, clipId, cutId) => {
    commit(tracks.map(t => t.id === trackId && Array.isArray(t.clips) ? { ...t, clips: removeSourceCut(t.clips, clipId, cutId) } : t));
  };
  const applyFades = () => {
    const ids = targets();
    commit(tracks.map(t => {
      if (!ids.includes(t.id)) return t;
      const next = editable(t);
      return { ...next, clips: next.clips.map(c => !range || c.start < range.end && clipEnd(c) > range.start ? { ...c, fade_in_ms: fadeMs, fade_out_ms: fadeMs } : c) };
    }));
  };
  return { selectedClip, selectedTracks, setSelectedTracks, focusId, setFocusTrack, clipboard, autoFade, setAutoFade,
    range, splitAt, deleteRange, silenceRange, cutTime, timeCuts: projectTimeCuts(tracks), copy, paste, selectClip, clearClipSelection, drag, applyFades, removeSilence, sourceDurationFor,
    canPaste: !!clipboard && clipboard.projectId === project?.id && clipboard.groups.every(group => group.clips.every(c => tracks.some(t => t.id === c.source_track_id))) && (clipboard.groups.length <= targets(focusId).length || tracks.length - tracks.findIndex(t => t.id === focusId) >= clipboard.groups.length) };
}
