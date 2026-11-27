export const SILENT_LEVELS = { l: -Infinity, r: -Infinity, peakL: -Infinity, peakR: -Infinity };

export function measureChannel(pcm) {
  let sum = 0, peak = 0;
  for (const sample of pcm) {
    sum += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const rms = pcm.length ? Math.sqrt(sum / pcm.length) : 0;
  return { rms: rms > 0 ? 20 * Math.log10(rms) : -Infinity, peak: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
}

export function readStereoLevels(left, right, buffers) {
  left.getFloatTimeDomainData(buffers.l);
  right.getFloatTimeDomainData(buffers.r);
  const l = measureChannel(buffers.l), r = measureChannel(buffers.r);
  return { l: l.rms, r: r.rms, peakL: l.peak, peakR: r.peak };
}

export function channelActivity(levels) {
  const left = levels.l > -60, right = levels.r > -60;
  return left && right ? "L + R active" : left ? "Left only" : right ? "Right only" : "No signal";
}

export function meterPercent(db) {
  return Math.max(0, Math.min(100, (db + 60) / 60 * 100));
}
