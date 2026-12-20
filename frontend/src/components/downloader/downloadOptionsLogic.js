import { useState } from "react";
import { translate } from "../../i18n";

const KEY = "downloader.options.v1";

const DEFAULTS = { audioFormat: "mp3", embed: true, nameMode: "default", nameCustom: "{title}", maxHeight: "1080", separationModel: "both", separationPreset: "", numberTracks: true };

// Resolution caps for playlists, where one stream cannot be picked per video ("" = best available)
// Models the downloader can hand a finished file to (same ids as the Separation tab)
export const SEPARATION_MODELS = [
  { id: "both", label: "Spleeter + Demucs" },
  { id: "roformer", label: "Roformer BGM" },
  { id: "tiger", label: "TIGER-DnR" },
  { id: "demucs", label: "Demucs" },
  { id: "spleeter", label: "Spleeter" },
];

// Presets saved in the Separation tab ("separation-presets-v1")
export const readSeparationPresets = () => {
  try {
    const list = JSON.parse(localStorage.getItem("separation-presets-v1"));
    return Array.isArray(list) ? list.filter((p) => p && p.name && p.settings) : [];
  } catch {
    return [];
  }
};

// A preset's settings in the shape the backend's Separation queue takes
export const presetToApi = (settings = {}) => {
  const out = {};
  if (settings.roformerModel) out.roformer_model = settings.roformerModel;
  if (settings.tigerTarget) out.tiger_target = settings.tigerTarget;
  if (settings.tigerOverlap !== undefined) out.tiger_overlap = settings.tigerOverlap;
  if (settings.skipDockerImage !== undefined) out.skip_docker_image = settings.skipDockerImage;
  if (settings.skipVideoEncoding !== undefined) out.skip_video_encoding = settings.skipVideoEncoding;
  if (settings.removeSilence !== undefined) out.remove_silence = settings.removeSilence;
  if (settings.superKeyframe !== undefined) out.super_keyframe = settings.superKeyframe;
  if (settings.resolution) out.resolution = settings.resolution;
  return out;
};

export const MAX_HEIGHT_CHOICES = ["", "2160", "1440", "1080", "720", "480", "360"];

const loadOptions = () => {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) };
  } catch {
    return { ...DEFAULTS };
  }
};

// Remembered choices (audio format, tags, naming) plus a clip that only lives for this download
export const useDownloadOptions = () => {
  const [opts, setOptsState] = useState(() => ({ ...loadOptions(), clipOn: false, clipStart: "", clipEnd: "" }));
  const setOpts = (patch) =>
    setOptsState((prev) => {
      const next = { ...prev, ...patch };
      try {
        const { audioFormat, embed, nameMode, nameCustom, maxHeight, separationModel, separationPreset, numberTracks } = next;
        localStorage.setItem(KEY, JSON.stringify({ audioFormat, embed, nameMode, nameCustom, maxHeight, separationModel, separationPreset, numberTracks }));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  return [opts, setOpts];
};

const parseClock = (text) => {
  if (text === "" || text === null || text === undefined) return null;
  const parts = String(text).trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  return parts.reduce((total, n) => total * 60 + n, 0);
};

export const formatClock = (seconds) => {
  const s = Math.round(seconds || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};

export const formatBytes = (bytes) => {
  if (!bytes) return "";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

// The clip as seconds, or why it cannot be used
export const clipRange = (opts, duration) => {
  if (!opts.clipOn) return { active: false };
  const start = parseClock(opts.clipStart) ?? 0;
  const end = parseClock(opts.clipEnd);
  if (Number.isNaN(start) || Number.isNaN(end)) return { active: true, error: translate("dl.clipErrFormat") };
  if (end === null) return { active: true, error: translate("dl.clipErrNoEnd") };
  if (end <= start) return { active: true, error: translate("dl.clipErrEndBeforeStart") };
  if (duration && start >= duration) return { active: true, error: translate("dl.clipErrStartAfterEnd") };
  return { active: true, start, end: duration ? Math.min(end, duration) : end };
};

export const NAME_PRESETS = {
  default: "",
  channel_title: "{channel} - {title}",
  date_title: "{date} - {title}",
};

// What goes to the backend as "options"
export const toApiOptions = (opts, format, duration) => {
  const clip = clipRange(opts, duration);
  const out = { embed: opts.embed, separation_model: opts.separationModel || "both" };
  const preset = opts.separationPreset && readSeparationPresets().find((p) => p.name === opts.separationPreset);
  if (preset) {
    out.separation_model = preset.settings.model || out.separation_model;
    out.separation = presetToApi(preset.settings);
  }
  if (format === "audio") out.audio_format = opts.audioFormat;
  const template = opts.nameMode === "custom" ? opts.nameCustom : NAME_PRESETS[opts.nameMode];
  if (template) out.name_template = template;
  if (clip.active && !clip.error) out.section = { start: clip.start, end: clip.end };
  return out;
};

// "Channel · 3:21 · 12 chapters · about 4.8 MB"
export const describeVideo = (videoInfo, format, opts, selectedFormat) => {
  if (!videoInfo || videoInfo.is_playlist) return "";
  const clip = clipRange(opts, videoInfo.duration_seconds);
  const total = videoInfo.duration_seconds || 0;
  const share = clip.active && !clip.error && total ? (clip.end - clip.start) / total : 1;
  let size = null;
  if (format === "audio") size = videoInfo.audio_estimates?.[opts.audioFormat];
  else size = (selectedFormat?.filesize || videoInfo.best_video_size || 0) + (videoInfo.audio_estimates?.original || 0);
  const bits = [];
  if (videoInfo.uploader) bits.push(videoInfo.uploader);
  if (videoInfo.duration_text) bits.push(clip.active && !clip.error ? translate("dl.ofDuration", { part: formatClock(clip.end - clip.start), total: videoInfo.duration_text }) : videoInfo.duration_text);
  if (videoInfo.chapter_count) bits.push(translate("dl.chaptersCount", { count: videoInfo.chapter_count }));
  if (size) bits.push(translate("dl.aboutSize", { size: formatBytes(size * share) }));
  return bits.join(" · ");
};

// Paste a list of links; already-downloaded ones are skipped quietly.
export const extractLinks = (text) =>
  Array.from(new Set(String(text || "").split(/[\s,]+/).map((t) => t.trim()).filter((t) => /^(https?:\/\/|www\.|youtu\.be\/|youtube\.com\/)/i.test(t))));

