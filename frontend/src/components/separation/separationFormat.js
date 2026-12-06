// Time formatting shared by the queue, presets and estimate cards.
export const formatSpan = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "–";
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${String(rest).padStart(2, "0")} min` : `${h} h`;
};

export const formatClock = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
};

export const parseDurationText = (value) => {
  if (value === null || value === undefined || value === "" || value === "N/A") return 0;
  if (typeof value === "number") return value;
  const parts = String(value).split(":").map(Number);
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
};

export const MODEL_LABELS = {
  both: "Spleeter + Demucs",
  roformer: "Roformer BGM",
  tiger: "TIGER-DnR",
  demucs: "Demucs",
  spleeter: "Spleeter",
};
