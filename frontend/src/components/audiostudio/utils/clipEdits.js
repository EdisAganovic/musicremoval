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
    if (!(cut.deleted || cut.cut_type === 'delete')) continue;
    const start = Math.min(cut.start, cut.end);
    const end = Math.max(cut.start, cut.end);
    clips = deleteClipRange(clips, start, end, false, 0).map((c) => {
      // Legacy playback faded around deleted regions (default 100 ms); keep that
      // on the new clip edges so converting a track does not introduce clicks.
      if (Math.abs(clipEnd(c) - start) < 0.000001) return { ...c, fade_out_ms: Math.min(10000, Math.round(cut.fade_out_ms ?? 100)) };
      if (Math.abs(c.start - end) < 0.000001) return { ...c, fade_in_ms: Math.min(10000, Math.round(cut.fade_in_ms ?? 100)) };
      return c;
    });
  }
  // Virtual legacy clips are reconstructed on render; stable IDs let a click or
  // drag find the same segment when the edit is committed. The source offset is
  // unique per legacy segment and does not depend on the (possibly still loading)
  // source duration.
  return clips.map(c => ({ ...c, id: `legacy_${track.id}_${c.source_start}` }));
}

// Silence stored on a clip (source time) as timeline regions inside that clip.
export function clipSilenceRegions(clip) {
  return (clip.source_cuts || []).flatMap((cut) => {
    const from = Math.min(cut.start, cut.end) - clip.source_start + clip.start;
    const to = Math.max(cut.start, cut.end) - clip.source_start + clip.start;
    const start = Math.max(clip.start, from);
    const end = Math.min(clipEnd(clip), to);
    return end - start > 0.000001 ? [{ id: cut.id, clipId: clip.id, start, end }] : [];
  });
}

export function removeSourceCut(clips, clipId, cutId) {
  return clips.map((c) => c.id === clipId && (c.source_cuts || []).some((cut) => cut.id === cutId)
    ? { ...c, source_cuts: c.source_cuts.filter((cut) => cut.id !== cutId) } : c);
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

// Cut-time edits live on every track as `time_cuts` (ordered, each range in the
// timeline as it was when cut). The longest list wins: tracks added later have none.
export function projectTimeCuts(tracks) {
  return (tracks || []).reduce((best, t) => (t.time_cuts?.length || 0) > best.length ? t.time_cuts : best, []);
}

// Source ranges that survive the cuts, in playback order (mirrors backend keep_segments).
export function keepSegments(cuts, total = Number.MAX_SAFE_INTEGER) {
  let segments = [[0, total]];
  for (const cut of cuts || []) {
    const a = Math.min(cut.start, cut.end);
    const b = Math.max(cut.start, cut.end);
    if (b - a < 0.001) continue;
    const out = [];
    let t = 0;
    for (const [s, e] of segments) {
      const length = e - s;
      const lo = Math.max(a, t);
      const hi = Math.min(b, t + length);
      if (hi <= lo) out.push([s, e]);
      else {
        if (lo > t) out.push([s, s + (lo - t)]);
        if (hi < t + length) out.push([s + (hi - t), e]);
      }
      t += length;
    }
    segments = out.filter(([s, e]) => e - s > 0.0005);
  }
  return segments;
}

// Where a moment of the original timeline ended up after the cuts (null: it was cut out).
export function timelineTimeAt(cuts, sourceTime) {
  let t = 0;
  for (const [s, e] of keepSegments(cuts)) {
    if (sourceTime >= s && sourceTime < e) return t + (sourceTime - s);
    t += e - s;
  }
  return null;
}

// The parts of an original-timeline region that are left after the cuts.
export function timelineRegions(cuts, region) {
  let t = 0;
  return keepSegments(cuts).flatMap(([s, e]) => {
    const from = Math.max(region.start, s);
    const to = Math.min(region.end, e);
    const piece = to > from ? [{ ...region, start: t + from - s, end: t + to - s }] : [];
    t += e - s;
    return piece;
  });
}

// Where the original video should be when the edited timeline is at `time`.
export function sourceTimeAt(cuts, time) {
  if (!cuts?.length) return time;
  let t = 0;
  for (const [s, e] of keepSegments(cuts)) {
    if (time < t + (e - s)) return s + (time - t);
    t += e - s;
  }
  return time;
}
