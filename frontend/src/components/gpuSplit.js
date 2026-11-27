// Whole-percent GPU workload splits that always total 100 and keep every GPU >= 1%.

export const deviceKey = (device) => device.device_str || `cuda:${device.id}`;

// Round arbitrary positive weights to integers totalling `target` (default 100), each >= 1.
export function toIntegerSplit(weights, target = 100) {
  const keys = Object.keys(weights);
  const n = keys.length;
  if (!n) return {};
  const cleaned = keys.map((key) => Math.max(0, Number(weights[key]) || 0));
  const total = cleaned.reduce((a, b) => a + b, 0);
  const raw = cleaned.map((w) => (total > 0 ? (w / total) * target : target / n));
  const base = raw.map((r) => Math.max(1, Math.floor(r)));
  let diff = target - base.reduce((a, b) => a + b, 0);
  const byRemainder = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; diff > 0; k = (k + 1) % n, diff--) base[byRemainder[k][1]] += 1;
  while (diff < 0) {
    const i = base.indexOf(Math.max(...base));
    if (base[i] <= 1) break;
    base[i] -= 1;
    diff += 1;
  }
  return Object.fromEntries(keys.map((key, i) => [key, base[i]]));
}

// Set one GPU's share; the remaining percentage is spread over the others by their current ratio.
export function rebalanceSplit(split, changedKey, value) {
  const keys = Object.keys(split);
  const n = keys.length;
  if (n < 2) return split;
  const own = Math.max(1, Math.min(100 - (n - 1), Math.round(Number(value) || 1)));
  const others = keys.filter((key) => key !== changedKey);
  const scaled = toIntegerSplit(Object.fromEntries(others.map((key) => [key, split[key]])), 100 - own);
  return { ...Object.fromEntries(others.map((key) => [key, scaled[key]])), [changedKey]: own };
}
