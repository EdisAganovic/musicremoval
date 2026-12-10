import React, { useState } from "react";
import { TrackSizeToggle } from "./TrackSizeToggle";
import {
  Gauge,
  Sparkles,
  Edit3,
  Check,
  Trash2,
  LoaderCircle
} from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";

export function TrackControls({
  track,
  onCollapse,
  editingTrackId,
  setEditingTrackId,
  editingName,
  setEditingName,
  handleRenameTrack,
  toggleMute,
  toggleSolo,
  setTrackVolume,
  setTrackPan,
  handleNormalizeTrack,
  handleScanBleed,
  handleDeleteTrack
}) {
  const { t } = useLanguage();
  const isEditing = editingTrackId === track.id;
  const [normalizing, setNormalizing] = useState(false);
  const [normalizingLufs, setNormalizingLufs] = useState(false);

  return (
    <div className="studio-track-controls w-56 border-r border-gray-800 p-2.5 flex flex-col justify-between shrink-0 select-none" style={{ "--track-color": track.color || "#3b82f6" }}>
      {/* Top: Track Name & Stem Type Tag */}
      <div>
        <div className="flex items-center justify-between gap-1 mb-1">
          {onCollapse && <TrackSizeToggle name={track.name} collapsed={false} onToggle={onCollapse} />}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <div
              className="w-2.5 h-2.5 rounded-full shrink-0 shadow-sm"
              style={{ backgroundColor: track.color || "#3b82f6" }}
            />
            {isEditing ? (
              <div className="flex items-center gap-1 w-full">
                <input
                  type="text"
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleRenameTrack(track.id);
                    if (e.key === "Escape") setEditingTrackId(null);
                  }}
                  autoFocus
                  className="bg-[#11192e] border border-blue-500 rounded px-1.5 py-0.5 text-xs text-white w-full focus:outline-none"
                />
                <button
                  onClick={() => handleRenameTrack(track.id)}
                  className="p-1 bg-blue-600 hover:bg-blue-500 text-white rounded text-[10px]"
                >
                  <Check className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between w-full min-w-0 group/title">
                <span
                  onDoubleClick={() => {
                    setEditingTrackId(track.id);
                    setEditingName(track.name);
                  }}
                  className="text-xs font-bold text-gray-200 truncate cursor-text"
                  title={t("st.track.doubleClickRename")}
                >
                  {track.name}
                </span>
                <button
                  onClick={() => {
                    setEditingTrackId(track.id);
                    setEditingName(track.name);
                  }}
                  className="opacity-0 group-hover/title:opacity-100 p-0.5 text-gray-500 hover:text-gray-300 rounded transition"
                  title={t("st.track.renameTrack")}
                >
                  <Edit3 className="w-2.5 h-2.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Stem Badge */}
        <div className="flex items-center gap-1">
          <span className="px-1.5 py-0.2 text-[8px] font-mono font-bold uppercase rounded bg-gray-800/80 text-gray-400 border border-gray-700/60">
            {track.model || t("st.track.sourceFallback")}
          </span>
          {track.stem_type && (
            <span className="px-1.5 py-0.2 text-[8px] font-mono font-semibold rounded bg-blue-950/40 text-blue-300 border border-blue-800/30">
              {track.stem_type}
            </span>
          )}
        </div>
      </div>

      {/* Middle: Mute / Solo Buttons & Actions */}
      <div className="flex items-center justify-between gap-1.5 my-2">
        <div className="flex items-center gap-1">
          {/* Mute */}
          <button
            onClick={() => toggleMute(track.id)}
            data-track-action="mute"
            aria-label={t("st.track.muteAria", { name: track.name })}
            aria-pressed={!!track.muted}
            className={`px-2 py-0.5 rounded text-[10px] font-bold transition ${
              track.muted
                ? "bg-rose-600 text-white shadow-sm"
                : "bg-gray-800 text-gray-400 hover:text-white"
            }`}
            title={t("st.track.muteTitle")}
          >
            {t("st.track.mute")}
          </button>

          {/* Solo */}
          <button
            onClick={() => toggleSolo(track.id)}
            data-track-action="solo"
            aria-label={t("st.track.soloAria", { name: track.name })}
            aria-pressed={!!track.solo}
            className={`px-2 py-0.5 rounded text-[10px] font-bold transition ${
              track.solo
                ? "bg-amber-500 text-black shadow-sm"
                : "bg-gray-800 text-gray-400 hover:text-white"
            }`}
            title={t("st.track.soloTitle")}
          >
            {t("st.track.solo")}
          </button>
        </div>

        <div className="flex items-center gap-1">
          {/* Normalize Volume (Peak) */}
          <button
            onClick={async () => {
              if (normalizing || normalizingLufs) return;
              setNormalizing(true);
              try { await handleNormalizeTrack(track.id, "peak"); }
              finally { setNormalizing(false); }
            }}
            disabled={normalizing || normalizingLufs}
            aria-label={t("st.track.normAria", { name: track.name })}
            aria-busy={normalizing}
            className="studio-normalize"
            title={t("st.track.normPeakTitle")}
          >
            {normalizing ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Gauge className="w-3.5 h-3.5" />}
            <span>{normalizing ? t("st.track.working") : t("st.track.peak")}</span>
          </button>

          {/* Normalize Loudness (-14 LUFS) */}
          <button
            onClick={async () => {
              if (normalizing || normalizingLufs) return;
              setNormalizingLufs(true);
              try { await handleNormalizeTrack(track.id, "lufs"); }
              finally { setNormalizingLufs(false); }
            }}
            disabled={normalizing || normalizingLufs}
            aria-label={`Normalize ${track.name} to -14 LUFS`}
            aria-busy={normalizingLufs}
            className="studio-normalize"
            title="Normalize integrated loudness to -14 LUFS"
          >
            {normalizingLufs ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <span>-14 LUFS</span>}
          </button>

          {/* Scan Bleed */}
          <button
            onClick={() => handleScanBleed(track.id)}
            className="p-1 text-gray-400 hover:text-amber-300 rounded hover:bg-amber-950/30 transition"
            title="AI Scan Music Bleed in Vocals"
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>

          {/* Delete Track */}
          <button
            onClick={() => handleDeleteTrack(track.id)}
            className="p-1 text-gray-500 hover:text-rose-400 rounded hover:bg-rose-950/30 transition"
            title="Delete Stem Track"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom: Volume & Pan Sliders */}
      <div className="space-y-1 pt-1 border-t border-gray-800/60">
        {/* Volume */}
        <div className="flex items-center gap-1.5 text-[9px] font-mono text-gray-400">
          <span className="studio-slider-label">Level</span>
          <input
            type="range"
            aria-label={`${track.name} volume`}
            min="0"
            max="1.5"
            step="0.05"
            value={track.volume ?? 1.0}
            onChange={(e) => setTrackVolume(track.id, Number(e.target.value))}
            className="w-full accent-blue-500 cursor-pointer h-1"
            title={`Track Volume: ${Math.round((track.volume ?? 1.0) * 100)}%`}
          />
          <span className="w-6 text-right text-[8px]">
            {Math.round((track.volume ?? 1.0) * 100)}%
          </span>
        </div>

        {/* Pan */}
        <div className="flex items-center gap-1.5 text-[9px] font-mono text-gray-400">
          <span className="studio-slider-label">Pan</span>
          <input
            type="range"
            aria-label={`${track.name} pan`}
            min="-1.0"
            max="1.0"
            step="0.1"
            value={track.pan ?? 0.0}
            onChange={(e) => setTrackPan(track.id, Number(e.target.value))}
            className="w-full accent-cyan-500 cursor-pointer h-1"
            title={`Track Pan: ${track.pan > 0 ? `R${Math.round(track.pan * 100)}` : track.pan < 0 ? `L${Math.round(Math.abs(track.pan) * 100)}` : 'Center'}`}
          />
          <span className="w-6 text-right text-[8px]">
            {track.pan > 0 ? `R${Math.round(track.pan * 10)}` : track.pan < 0 ? `L${Math.round(Math.abs(track.pan) * 10)}` : 'C'}
          </span>
        </div>
      </div>
    </div>
  );
}
