import React from "react";
import { ZoomIn, ZoomOut, Maximize, ScanSearch } from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";

export const MIN_ZOOM = 1.0;
export const MAX_ZOOM = 1000.0;

/** Zoom cluster that lives on the timeline ruler, next to the thing it changes. */
export function TimelineZoomControls({ zoomLevel, setZoomLevel, onFit, canZoomSelection, onZoomSelection }) {
  const { t } = useLanguage();
  const btn =
    "px-2.5 py-1.5 text-emerald-400 hover:text-emerald-200 rounded hover:bg-emerald-500/15 transition disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-emerald-400";
  return (
    <div
      className="studio-ruler-zoom flex items-center gap-1 rounded-lg border border-emerald-600/40 bg-emerald-950/30 px-1.5 py-0.5 shadow-lg backdrop-blur"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={btn}
        disabled={zoomLevel <= MIN_ZOOM}
        onClick={() => setZoomLevel((z) => Math.max(MIN_ZOOM, z / 1.5))}
        title={t("st.zoom.outTitle")}
        aria-label={t("st.zoom.outAria")}
      >
        <ZoomOut className="h-4 w-4" />
      </button>
      <span className="min-w-[52px] text-center font-mono text-xs font-bold text-emerald-100" aria-live="polite">
        {zoomLevel.toFixed(1)}x
      </span>
      <button
        type="button"
        className={btn}
        disabled={zoomLevel >= MAX_ZOOM}
        onClick={() => setZoomLevel((z) => Math.min(MAX_ZOOM, z * 1.5))}
        title={t("st.zoom.inTitle")}
        aria-label={t("st.zoom.inAria")}
      >
        <ZoomIn className="h-4 w-4" />
      </button>
      <span className="mx-1 h-5 w-px bg-emerald-700/50" aria-hidden="true" />
      <button type="button" className={btn} disabled={!canZoomSelection} onClick={onZoomSelection}
        title={t("st.zoom.selectionTitle")} aria-label={t("st.zoom.selectionTitle")}>
        <ScanSearch className="h-4 w-4" />
      </button>
      <button
        type="button"
        className={`${btn} flex items-center gap-1.5 px-3 text-[11px] font-semibold`}
        onClick={onFit}
        title={t("st.zoom.fitTitle")}
        aria-label={t("st.zoom.fitAria")}
      >
        <Maximize className="h-3.5 w-3.5" /> {t("st.zoom.fit")}
      </button>
    </div>
  );
}
