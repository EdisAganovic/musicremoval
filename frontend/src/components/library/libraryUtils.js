// Small helpers shared by the Library components.

export const formatBytes = (bytes) => {
  if (!bytes || bytes < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
};

export const normalizePath = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();

export const baseName = (p) => String(p || "").split(/[\\/]/).pop() || "";

export const stripExt = (name) => name.replace(/\.[^.]+$/, "");

export const parseDuration = (dur) => {
  if (!dur || dur === "N/A") return 0;
  const parts = String(dur).split(":").map(Number);
  if (parts.some(Number.isNaN)) return parseFloat(dur) || 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parseFloat(dur) || 0;
};

export const SORT_OPTIONS = [
  { id: "date", label: "Newest first" },
  { id: "date_asc", label: "Oldest first" },
  { id: "name", label: "Name A–Z" },
  { id: "size", label: "Largest first" },
  { id: "duration", label: "Longest first" },
];

export const TYPE_FILTERS = [
  { id: "all", label: "All" },
  { id: "video", label: "Video" },
  { id: "audio", label: "Audio" },
  { id: "unprocessed", label: "Not processed" },
  { id: "processed", label: "Processed" },
  { id: "recent", label: "Recently separated" },
  { id: "missing", label: "Missing files" },
  { id: "duplicates", label: "Duplicates" },
];

const VIEW_KEY = "library.view.v1";

export const loadView = () => {
  try {
    return JSON.parse(localStorage.getItem(VIEW_KEY)) || {};
  } catch {
    return {};
  }
};

export const saveView = (view) => {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    /* storage full or unavailable: the view just won't be remembered */
  }
};

const VIDEO_EXT = ["mp4", "webm", "mkv", "mov", "avi", "m4v"];
export const isVideoLike = (item) => {
  if (item?.metadata?.is_video) return true;
  const path = item?.result_files?.[0] || item?.file_path || item?.source_file || "";
  return VIDEO_EXT.includes(path.split(".").pop()?.toLowerCase());
};
