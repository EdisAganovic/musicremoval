import React from "react";
import { Search, SlidersHorizontal, Layers } from "lucide-react";
import { StudioLayoutControls } from "./StudioLayoutControls";
import { TimelineZoomControls } from "./TimelineZoomControls";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { useLanguage } from "../../../i18n/LanguageContext";

const MANY_TRACKS = 5;

export const StudioToolbar = ({
  activeProject,
  tracks,
  models,
  trackSearch,
  setTrackSearch,
  modelFilter,
  setModelFilter,
  showLayoutControls,
  setShowLayoutControls,
  zoomLevel,
  setZoomLevel,
  onFitTimeline,
  fitFiveTracks,
  setFitFiveTracks,
  compactTracks,
  setCompactTracks,
  layout,
  updateLayout,
  resetLayout,
  canZoomSelection,
  onZoomSelection,
  children,
}) => {
  const { t } = useLanguage();
  // Finding a track only needs help once they no longer fit on one screen
  const showFilters = !!activeProject && (tracks.length > MANY_TRACKS || !!trackSearch || modelFilter !== "all");
  return (
    <>
      <div className="studio-toolbar">
        {!activeProject && (
          <div className="studio-heading">
            <Layers size={17} />
            <div>
              <strong>{t("st.toolbar.workspaceTitle")}</strong>
              <span>{t("st.toolbar.workspaceSubtitle")}</span>
            </div>
          </div>
        )}
        {children}
        {showFilters && (
          <div className="studio-filters">
            <label className="studio-search">
              <Search size={14} />
              <input
                aria-label={t("st.toolbar.searchAria")}
                placeholder={t("st.toolbar.searchPlaceholder")}
                value={trackSearch}
                onChange={(event) => setTrackSearch(event.target.value)}
              />
              {trackSearch && (
                <button aria-label={t("st.toolbar.clearSearchAria")} onClick={() => setTrackSearch("")}>
                  ×
                </button>
              )}
            </label>
            <select
              aria-label={t("st.toolbar.filterAria")}
              value={modelFilter}
              onChange={(event) => setModelFilter(event.target.value)}
            >
              <option value="all">{t("st.toolbar.allSources")}</option>
              {models.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          </div>
        )}
        {activeProject && <TimelineZoomControls zoomLevel={zoomLevel} setZoomLevel={setZoomLevel} onFit={onFitTimeline}
          canZoomSelection={canZoomSelection} onZoomSelection={onZoomSelection} />}
        <div className="studio-view-controls">
          <KeyboardShortcuts />
          <button
            aria-expanded={showLayoutControls}
            aria-controls="studio-layout-controls"
            onClick={() => setShowLayoutControls((value) => !value)}
            title={t("st.toolbar.viewTitle")}
          >
            <SlidersHorizontal size={14} />
            <span>{t("st.toolbar.view")}</span>
          </button>
        </div>
      </div>
      {showLayoutControls && (
        <StudioLayoutControls
          layout={layout}
          updateLayout={updateLayout}
          resetLayout={resetLayout}
          onClose={() => setShowLayoutControls(false)}
          hasVideo={!!activeProject?.video_file}
          fitFiveTracks={fitFiveTracks}
          setFitFiveTracks={setFitFiveTracks}
          compactTracks={compactTracks}
          setCompactTracks={setCompactTracks}
        />
      )}
    </>
  );
};
