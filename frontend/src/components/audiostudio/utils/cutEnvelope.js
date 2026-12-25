// Gain automation for silenced regions. Overlapping cuts multiply, exactly like
// silence_envelope / the mixdown on the server, and the resulting pieces never
// overlap: Web Audio throws if any event lands inside a scheduled curve.
const CURVE_POINTS = 64;
const MIN_PIECE = 0.0001;

function normalizeCut(cut) {
  const start = Math.max(0, Math.min(cut.start, cut.end));
  const end = Math.max(0, cut.start, cut.end);
  const length = Math.max(0.01, end - start);
  const fade = (ms) => Math.min(length * 0.48, Math.max(0, (ms ?? 100) / 1000));
  return { start, end, silentFrom: start + fade(cut.fade_out_ms), silentTo: end - fade(cut.fade_in_ms) };
}

const easeOut = (x) => 0.5 * (1 + Math.cos(Math.PI * Math.min(1, Math.max(0, x))));

function gainOf(cut, time) {
  if (time < cut.start || time >= cut.end) return 1;
  if (time < cut.silentFrom) return easeOut((time - cut.start) / (cut.silentFrom - cut.start));
  if (time < cut.silentTo) return 0;
  return easeOut((cut.end - time) / (cut.end - cut.silentTo));
}

// Ordered pieces from `from` onwards: { start, value } holds a level until the next
// piece; { start, end, curve } is a fade. The last piece always restores full level.
export function cutGainPieces(cuts, from = 0) {
  const regions = (cuts || []).map(normalizeCut).filter((cut) => cut.end > from);
  const times = [from, ...regions.flatMap((c) => [c.start, c.silentFrom, c.silentTo, c.end])]
    .filter((time) => time >= from)
    .sort((a, b) => a - b)
    .filter((time, i, all) => i === 0 || time - all[i - 1] > 0);

  const pieces = [];
  const hold = (start, value) => {
    const last = pieces[pieces.length - 1];
    if (!last || last.curve || last.value !== value) pieces.push({ start, value });
  };
  for (let i = 0; i < times.length - 1; i += 1) {
    const [start, end] = [times[i], times[i + 1]];
    if (end - start < MIN_PIECE) continue;
    const middle = (start + end) / 2;
    const active = regions.filter((c) => middle >= c.start && middle < c.end);
    if (active.some((c) => middle >= c.silentFrom && middle < c.silentTo)) hold(start, 0);
    else if (!active.length) hold(start, 1);
    else {
      // Stay a hair inside the piece so its edges are read from the right side.
      const inset = Math.min(1e-9, (end - start) / 4);
      const curve = Float32Array.from({ length: CURVE_POINTS }, (_, n) => {
        const time = start + inset + (end - start - 2 * inset) * n / (CURVE_POINTS - 1);
        return active.reduce((gain, cut) => gain * gainOf(cut, time), 1);
      });
      pieces.push({ start, end, curve });
    }
  }
  hold(times[times.length - 1], 1);
  return pieces;
}

// Schedule a curve that ends just before the next event: rounding in start + duration
// must not push it past an event placed exactly at its end.
export function scheduleCurve(param, curve, start, end) {
  param.setValueCurveAtTime(curve, start, Math.max(MIN_PIECE / 2, end - start - 1e-6));
}
