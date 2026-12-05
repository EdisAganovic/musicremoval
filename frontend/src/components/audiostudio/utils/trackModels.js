// Human-readable info for the separation model that produced a track.
const MODELS = {
  tiger: { short: "TIGER", name: "TIGER-DnR", description: "Splits dialogue, effects and music" },
  demucs: { short: "Demucs", name: "Demucs", description: "Vocals / instrumental separation" },
  spleeter: { short: "Spleeter", name: "Spleeter", description: "Vocals / accompaniment separation" },
  roformer: { short: "Roformer", name: "Roformer BGM", description: "Background music separation" },
  source: { short: "Original", name: "Original", description: "Source file, not separated" },
};

export function getTrackModelInfo(model) {
  const key = String(model || "source").toLowerCase();
  return MODELS[key] || { short: String(model), name: String(model), description: "Separation model" };
}

export function formatPan(pan = 0) {
  if (pan > 0.001) return `R${Math.round(pan * 100)}`;
  if (pan < -0.001) return `L${Math.round(Math.abs(pan) * 100)}`;
  return "Center";
}

export function formatDb(volume = 1) {
  if (volume <= 0) return "-inf dB";
  const db = 20 * Math.log10(volume);
  return `${db >= 0 ? "+" : ""}${db.toFixed(1)} dB`;
}
