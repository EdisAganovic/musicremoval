import { useState } from "react";
import { Check, Gauge, LoaderCircle, Pencil, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { InfoHint } from "./InfoHint";
import { formatDb, formatPan, getTrackModelInfo } from "../utils/trackModels";
import { useLanguage } from "../../../i18n/LanguageContext";

function Section({ title, children }) {
  return (
    <section className="py-3 border-t border-gray-800/70">
      <h3 className="mb-2 text-[10px] font-bold uppercase tracking-wider text-gray-500">{title}</h3>
      {children}
    </section>
  );
}

function SliderRow({ label, readout, onReset, children }) {
  const { t } = useLanguage();
  return (
    <div className="grid grid-cols-[44px_1fr_96px_24px] items-center gap-2 text-xs text-gray-300">
      <span className="text-gray-400">{label}</span>
      {children}
      <span className="text-right font-mono text-[11px] text-gray-200 tabular-nums">{readout}</span>
      <button
        type="button"
        onClick={onReset}
        title={t("st.opts.reset", { label: label.toLowerCase() })}
        aria-label={t("st.opts.reset", { label: label.toLowerCase() })}
        className="grid place-items-center w-6 h-6 rounded text-gray-500 hover:text-white hover:bg-white/10"
      >
        <RotateCcw className="w-3 h-3" />
      </button>
    </div>
  );
}

const iconBtn = "grid place-items-center w-8 h-8 rounded text-gray-400 hover:text-white hover:bg-white/10";
const toolBtn = "inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md border border-gray-700 bg-gray-800/70 text-xs text-gray-200 hover:bg-gray-700 disabled:opacity-50";

export function TrackOptionsPanel({
  track,
  onClose,
  editingTrackId,
  setEditingTrackId,
  editingName,
  setEditingName,
  handleRenameTrack,
  setTrackVolume,
  setTrackPan,
  handleNormalizeTrack,
  handleScanBleed,
  handleDeleteTrack,
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isEditing = editingTrackId === track.id;
  const model = getTrackModelInfo(track.model);
  const volume = track.volume ?? 1;
  const pan = track.pan ?? 0;

  const startRename = () => {
    setEditingTrackId(track.id);
    setEditingName(track.name);
  };
  const runNormalize = async (mode) => {
    if (busy) return;
    setBusy(mode);
    try {
      await handleNormalizeTrack(track.id, mode);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="text-gray-200">
      {/* Header: name (double-click or pencil to rename) + close */}
      <div className="flex items-center gap-2 mb-3">
        <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: track.color || "#3b82f6" }} />
        {isEditing ? (
          <>
            <input
              autoFocus
              value={editingName}
              aria-label={`Rename ${track.name}`}
              onChange={(e) => setEditingName(e.target.value)}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") handleRenameTrack(track.id);
                if (e.key === "Escape") {
                  e.preventDefault();
                  setEditingTrackId(null);
                }
              }}
              className="min-w-0 flex-1 h-8 bg-[#11192e] border border-blue-500 rounded px-2 text-sm text-white focus:outline-none"
            />
            <button type="button" onClick={() => handleRenameTrack(track.id)} aria-label={t("st.opts.saveNameAria")}
              className="grid place-items-center w-8 h-8 rounded bg-blue-600 hover:bg-blue-500 text-white">
              <Check className="w-4 h-4" />
            </button>
          </>
        ) : (
          <>
            <h2 onDoubleClick={startRename} title={t("st.track.doubleClickRename")}
              className="min-w-0 flex-1 truncate text-sm font-bold cursor-text">
              {track.name}
            </h2>
            <button type="button" onClick={startRename} title={t("st.track.renameTrack")} aria-label={t("st.track.renameTrack")} className={iconBtn}>
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </>
        )}
        <button type="button" autoFocus={!isEditing} onClick={onClose} aria-label={t("st.opts.closeAria")} className={iconBtn}>
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Which model produced this stem */}
      <div className="flex items-center gap-3 rounded-lg border border-gray-700/70 bg-gray-900/60 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">{t("st.opts.separatedBy")}</div>
          <div className="text-sm font-bold text-white">{model.name}</div>
          <div className="text-[11px] text-gray-400">{model.description}</div>
        </div>
        {track.stem_type && (
          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-950/60 text-blue-300 border border-blue-800/50">
            {track.stem_type}
          </span>
        )}
      </div>

      <Section title={t("st.opts.mix")}>
        <div className="space-y-2.5">
          <SliderRow label={t("st.opts.level")} readout={`${Math.round(volume * 100)}% | ${formatDb(volume)}`} onReset={() => setTrackVolume(track.id, 1)}>
            <input type="range" min="0" max="1.5" step="0.05" value={volume} aria-label={`${track.name} volume`}
              onChange={(e) => setTrackVolume(track.id, Number(e.target.value))}
              onDoubleClick={() => setTrackVolume(track.id, 1)}
              className="w-full accent-blue-500 cursor-pointer" />
          </SliderRow>
          <SliderRow label={t("st.opts.pan")} readout={formatPan(pan)} onReset={() => setTrackPan(track.id, 0)}>
            <input type="range" min="-1" max="1" step="0.1" value={pan} aria-label={`${track.name} pan`}
              onChange={(e) => setTrackPan(track.id, Number(e.target.value))}
              onDoubleClick={() => setTrackPan(track.id, 0)}
              className="w-full accent-cyan-500 cursor-pointer" />
          </SliderRow>
        </div>
      </Section>

      <Section title={t("st.opts.tools")}>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <div className="inline-flex items-center gap-1.5">
            <button type="button" className={toolBtn} disabled={!!busy} onClick={() => runNormalize("peak")} title={t("st.opts.normPeakTitle")}>
              {busy === "peak" ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Gauge className="w-3.5 h-3.5" />} {t("st.opts.normPeak")}
            </button>
            <InfoHint topic="normalizePeak" />
          </div>
          <div className="inline-flex items-center gap-1.5">
            <button type="button" className={toolBtn} disabled={!!busy} onClick={() => runNormalize("lufs")} title={t("st.opts.lufsTitle")}>
              {busy === "lufs" ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Gauge className="w-3.5 h-3.5" />} {t("st.opts.lufs")}
            </button>
            <InfoHint topic="lufs" />
          </div>
          <div className="inline-flex items-center gap-1.5">
            <button type="button" className={toolBtn} onClick={() => handleScanBleed(track.id)} title={t("st.opts.scanBleedTitle")}>
              <Sparkles className="w-3.5 h-3.5" /> {t("st.opts.scanBleed")}
            </button>
            <InfoHint topic="scanBleed" />
          </div>
        </div>
      </Section>

      <Section title={t("st.opts.dangerZone")}>
        <button
          type="button"
          onClick={() => {
            if (!confirmDelete) {
              setConfirmDelete(true);
              return;
            }
            handleDeleteTrack(track.id);
            onClose();
          }}
          onBlur={() => setConfirmDelete(false)}
          className={`inline-flex items-center justify-center gap-2 w-full h-9 rounded-md border text-xs font-semibold ${
            confirmDelete
              ? "border-rose-500 bg-rose-600 text-white hover:bg-rose-500"
              : "border-rose-800/70 bg-rose-950/40 text-rose-300 hover:bg-rose-900/60"
          }`}
        >
          <Trash2 className="w-3.5 h-3.5" /> {confirmDelete ? "Click again to delete" : "Delete track"}
        </button>
      </Section>
    </div>
  );
}
