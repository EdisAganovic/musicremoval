import { clipFade } from './clipEdits.js';
import { scheduleCurve } from './cutEnvelope.js';

export function scheduleClips(ctx, track, buffers, output, offset, applySourceCuts) {
  const nodes = [];
  for (const clip of track.clips) {
    const buffer = buffers[clip.source_track_id];
    const elapsed = Math.max(0, offset - clip.start);
    const length = Math.min(clip.duration, (buffer?.duration || 0) - clip.source_start);
    if (!buffer || elapsed >= length) continue;
    const delay = Math.max(0, clip.start - offset);
    const when = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const sourceGain = ctx.createGain();
    const fadeGain = ctx.createGain();
    source.connect(sourceGain);
    sourceGain.connect(fadeGain);
    fadeGain.connect(output);
    applySourceCuts(sourceGain, { volume: 1, cuts: clip.source_cuts || [] }, clip.source_start + offset - clip.start, ctx, false);
    fadeGain.gain.setValueAtTime(clipFade(clip, elapsed), when);
    const fadeIn = Math.min(clip.duration / 2, (clip.fade_in_ms || 0) / 1000);
    const fadeOut = Math.min(clip.duration / 2, (clip.fade_out_ms || 0) / 1000);
    for (const [from, to] of [[elapsed, fadeIn], [Math.max(elapsed, clip.duration - fadeOut), clip.duration]]) {
      if (to <= from || (from >= fadeIn && fadeOut === 0)) continue;
      const curve = Float32Array.from({ length: 64 }, (_, i) => clipFade(clip, from + (to - from) * i / 63));
      scheduleCurve(fadeGain.gain, curve, when + from - elapsed, when + to - elapsed);
    }
    source.start(when, clip.source_start + elapsed, length - elapsed);
    nodes.push(source, sourceGain, fadeGain);
  }
  return {
    stop() { for (const node of nodes) { if (node.stop) { try { node.stop(); } catch { /* already ended */ } } } },
    disconnect() { for (const node of nodes) node.disconnect?.(); },
  };
}
