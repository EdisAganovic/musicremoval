export function rulerTicks(duration, width, from = 0, to = 1) {
  const rough = duration / Math.max(1, width) * 90;
  const power = 10 ** Math.floor(Math.log10(Math.max(.001, rough)));
  const step = Math.max(.001, [1, 2, 5, 10].map(n => n * power).find(n => n >= rough) || power * 10);
  const first = Math.max(0, Math.floor(from * duration / step));
  const last = Math.min(Math.ceil(duration / step), Math.ceil(to * duration / step));
  return Array.from({ length: Math.max(0, Math.min(200, last - first + 1)) }, (_, i) => ({ time: (first + i) * step, step }));
}

export function selectionZoom(duration, start, end, containerWidth, mixerWidth, maximum = 1000) {
  const visible = Math.max(1, containerWidth - mixerWidth);
  return Math.min(maximum, Math.max(1, (visible * .85 * duration / Math.max(.001, end - start) + mixerWidth) / containerWidth));
}

export function anchoredScroll(laneWidth, fraction, screenX) {
  return Math.max(0, laneWidth * fraction - screenX);
}
