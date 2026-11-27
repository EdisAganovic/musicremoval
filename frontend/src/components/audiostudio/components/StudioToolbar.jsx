import React from "react";
import { Search, SlidersHorizontal, Layers } from "lucide-react";
import { StudioLayoutControls } from "./StudioLayoutControls";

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
  fitFiveTracks,
  setFitFiveTracks,
  compactTracks,
  setCompactTracks,
  layout,
  updateLayout,
  resetLayout,
}) => {
  return (
    <>
      <div className="studio-toolbar">
        <div className="studio-heading">
          <Layers size={17} />
          <div>
            <strong>Separation workspace</strong>
            <span>
              {activeProject
                ? `${tracks.length} stems · ${models.length} sources`
                : "Build, compare, and mix your stems"}
            </span>
          </div>
        </div>
        {activeProject && (
          <div className="studio-filters">
            <label className="studio-search">
              <Search size={14} />
              <input
                aria-label="Search stems"
                placeholder="Find a stem…"
                value={trackSearch}
                onChange={(event) => setTrackSearch(event.target.value)}
              />
              {trackSearch && (
                <button
                  aria-label="Clear stem search"
                  onClick={() => setTrackSearch("")}
                >
                  ×
                </button>
              )}
            </label>
            <select
              aria-label="Filter stems by separation model"
              value={modelFilter}
              onChange={(event) => setModelFilter(event.target.value)}
            >
              <option value="all">All sources</option>
              {models.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="studio-view-controls">
          <button
            aria-expanded={showLayoutControls}
            aria-controls="studio-layout-controls"
            onClick={() => setShowLayoutControls((value) => !value)}
          >
            <SlidersHorizontal size={14} />
            <span>Layout</span>
          </button>
          <button
            aria-pressed={fitFiveTracks}
            onClick={() => setFitFiveTracks((value) => !value)}
            title="Fit five waveform lanes"
          >
            <Layers size={14} />
            <span>Fit 5</span>
          </button>
          <button
            aria-pressed={compactTracks}
            disabled={fitFiveTracks}
            onClick={() => setCompactTracks((value) => !value)}
            title={
              fitFiveTracks
                ? "Turn off Fit 5 to use manual compact sizing"
                : "Toggle compact track lanes"
            }
          >
            <SlidersHorizontal size={14} />
            <span>Compact</span>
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
        />
      )}
    </>
  );
};
