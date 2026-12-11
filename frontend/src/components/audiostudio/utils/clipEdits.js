export const clipId = () => `clip_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
export const clipEnd = (clip) => clip.start + clip.duration;

export function splitClips(clips, time, fadeMs = 5) {
  return clips.flatMap((clip) => {
    const left = time - clip.start;
    if (left <= 0.001 || clip.duration - left <= 0.001) return [clip];
    return [
      { ...clip, duration: left, fade_out_ms: fadeMs },
      { ...clip, id: clipId(), start: time, source_start: clip.source_start + left,
        duration: clip.duration - left, fade_in_ms: fadeMs },
    ];
  });
}

export function deleteClipRange(clips, start, end, ripple = false, fadeMs = 5) {
  const split = splitClips(splitClips(clips, start, fadeMs), end, fadeMs);
  return split.filter((c) => c.start < start - 0.000001 || c.start >= end - 0.000001)
    .map((c) => ripple && c.start >= end - 0.000001 ? { ...c, start: Math.max(0, c.start - (end - start)) } : c);
}

export function trackClips(track, sourceDuration) {
  if (Array.isArray(track.clips)) return track.clips;
  const duration = sourceDuration || track.duration || 30;
  let clips = [{ id: `original_${track.id}`, source_track_id: track.id, source_start: 0,
    source_duration: duration, start: 0, duration, fade_in_ms: 0, fade_out_ms: 0,
    source_cuts: (track.cuts || []).filter((c) => !c.deleted && c.cut_type !== 'delete') }];
  for (const cut of track.cuts || []) {
    if (cut.deleted || cut.cut_type === 'delete') clips = deleteClipRange(clips, cut.start, cut.end, false, 0);
  }
  // Virtual legacy clips are reconstructed on render; stable IDs let a click or
  // drag find the same segment when the edit is committed.
  return clips.map(c => ({ ...c, id: `legacy_${track.id}_${c.source_start}_${c.duration}` }));
}

export function trimClip(clip, edge, delta) {
  if (edge === 'start') {
    const amount = Math.max(-Math.min(clip.source_start, clip.start), Math.min(delta, clip.duration - 0.001));
    return { ...clip, start: clip.start + amount, source_start: clip.source_start + amount, duration: clip.duration - amount };
  }
  const available = Math.max(0.001, clip.source_duration - clip.source_start);
  return { ...clip, duration: Math.max(0.001, Math.min(available, clip.duration + delta)) };
}

export function copyClipRange(clips, start, end, fadeMs = 5) {
  return clips.filter((c) => c.start < end && clipEnd(c) > start).map((c) => {
    const from = Math.max(start, c.start);
    const to = Math.min(end, clipEnd(c));
    return { ...c, id: clipId(), start: from - start, source_start: c.source_start + from - c.start,
      duration: to - from, fade_in_ms: from > c.start ? fadeMs : c.fade_in_ms,
      fade_out_ms: to < clipEnd(c) ? fadeMs : c.fade_out_ms };
  });
}

export function pasteClipRange(clips, copied, time, length, fadeMs = 5) {
  const shifted = splitClips(clips, time, fadeMs).map((c) => c.start >= time - 0.000001 ? { ...c, start: c.start + length } : c);
  return [...shifted, ...copied.map((c) => ({ ...c, id: clipId(), start: time + c.start }))].sort((a, b) => a.start - b.start);
}

export function clipFade(clip, elapsed) {
  const length = clip.duration;
  const fadeIn = Math.min(length / 2, (clip.fade_in_ms || 0) / 1000);
  const fadeOut = Math.min(length / 2, (clip.fade_out_ms || 0) / 1000);
  if (fadeIn > 0 && elapsed < fadeIn) return 0.5 * (1 - Math.cos(Math.PI * Math.max(0, elapsed) / fadeIn));
  if (fadeOut > 0 && elapsed > length - fadeOut) return 0.5 * (1 - Math.cos(Math.PI * Math.max(0, length - elapsed) / fadeOut));
  return 1;
}
