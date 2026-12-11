import React from "react";
import { Search, SlidersHorizontal, Layers } from "lucide-react";
import { StudioLayoutControls } from "./StudioLayoutControls";
import { TimelineZoomControls } from "./TimelineZoomControls";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { useLanguage } from "../../../i18n/LanguageContext";

export const StudioToolbar = ({
  activeProject,
  leftOffset = 0,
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
}) => {
  const { t } = useLanguage();
  return (
    <>
      <div className="studio-toolbar" style={{ paddingLeft: 0 }}>
        {/* Title cell: as wide as the reference video panel, so the title sits above the video
            and the search below starts exactly above the mixer */}
        {(leftOffset > 0 || !activeProject) && (
          <div className="studio-heading-cell" style={{ width: leftOffset || "auto" }}>
            {(leftOffset > 60 || !activeProject) && (
          <div className="studio-heading">
            <Layers size={17} />
            <div>
              <strong>{t("st.toolbar.workspaceTitle")}</strong>
              <span>
                {activeProject
                  ? t("st.toolbar.stemsSources", { tracks: tracks.length, models: models.length })
                  : t("st.toolbar.workspaceSubtitle")}
              </span>
            </div>
          </div>
            )}
          </div>
        )}
        {activeProject && (
          <div className="studio-filters" style={{ marginLeft: 10 }}>
            <label className="studio-search">
              <Search size={14} />
              <input
                aria-label={t("st.toolbar.searchAria")}
                placeholder={t("st.toolbar.searchPlaceholder")}
                value={trackSearch}
                onChange={(event) => setTrackSearch(event.target.value)}
              />
              {trackSearch && (
                <button
                  aria-label={t("st.toolbar.clearSearchAria")}
                  onClick={() => setTrackSearch("")}
                >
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
        {activeProject && <TimelineZoomControls zoomLevel={zoomLevel} setZoomLevel={setZoomLevel} onFit={onFitTimeline} />}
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
