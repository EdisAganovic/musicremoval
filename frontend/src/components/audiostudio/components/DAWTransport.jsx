import React from "react";
import {
  Play,
  Pause,
  Square,
  Volume2,
  VolumeX,
  MousePointer,
  Scissors,
  RotateCcw,
  Magnet,
  Flag
} from "lucide-react";
import { formatTime } from "../utils/audioMath";
import { VuMeter } from "./VuMeter";
import { LoudnessMenu } from "./LoudnessMenu";
import { useLanguage } from "../../../i18n/LanguageContext";

export function DAWTransport({
  isPlaying,
  startPlayback,
  pausePlayback,
  stopPlayback,
  currentTime,
  duration,
  isLooping,
  setIsLooping,
  snapGrid,
  setSnapGrid,
  activeTool,
  setActiveTool,
  masterVolume,
  setMasterVolume,
  vuLevelsRef,
  activeTracks,
  isActive = true,
  onAddMarker,
  onMeasureLoudness,
  onNormalizeTrack
}) {
  const { t } = useLanguage();
  return (
    <div className="studio-transport px-5 py-2 flex flex-wrap items-center justify-between gap-4 select-none">
      {/* Left: Transport Controls & Time Display */}
      <div className="flex items-center gap-3">
        {/* Play / Pause */}
        <button
          onClick={() => {
            if (isPlaying) {
              pausePlayback();
            } else {
              startPlayback(activeTracks);
            }
          }}
          className={`studio-play p-2 rounded-xl text-white font-bold transition shadow-lg flex items-center justify-center ${
            isPlaying
              ? "bg-amber-600 hover:bg-amber-500 shadow-amber-600/30"
              : "bg-blue-600 hover:bg-blue-500 shadow-blue-600/30"
          }`}
          title={t("st.transport.playPauseTitle")}
          aria-label={isPlaying ? t("st.transport.pause") : t("st.transport.play")}
          disabled={!activeTracks.length}
        >
          {isPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white translate-x-0.5" />}
          <span>{isPlaying ? t("st.transport.pause") : t("st.transport.play")}</span>
        </button>

        {/* Stop */}
        <button
          onClick={stopPlayback}
          className="studio-stop p-2 bg-[#172038] hover:bg-gray-800 text-gray-300 hover:text-white rounded-xl transition border border-gray-700/60"
          title={t("st.transport.stopTitle")}
          aria-label={t("st.transport.stop")}
        >
          <Square className="w-4 h-4" />
          <span>{t("st.transport.stop")}</span>
        </button>

        {/* Loop Toggle */}
        <button
          onClick={() => setIsLooping(!isLooping)}
          className={`p-2 rounded-xl transition border ${
            isLooping
              ? "bg-blue-600/20 text-blue-400 border-blue-500/50 shadow-sm"
              : "bg-[#172038] text-gray-400 hover:text-white border-gray-700/60"
          }`}
          title={t("st.transport.loopTitle")}
          aria-pressed={isLooping}
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        {/* Digital Timecode Display */}
        <div className="studio-transport-control bg-black/70 border border-gray-800 px-3 py-1.5 rounded-xl font-mono flex items-center gap-1.5 shadow-inner">
          <span className="text-blue-400 font-bold text-sm tracking-wider">
            {formatTime(currentTime)}
          </span>
          <span className="text-gray-600 text-xs">/</span>
          <span className="text-gray-400 text-xs">
            {formatTime(duration)}
          </span>
        </div>
      </div>

      {/* Center: Tools, Snap Grid & Zoom */}
      <div className="flex items-center gap-3">
        {/* Tool Mode Buttons */}
        <div className="studio-transport-control studio-tool-group flex items-center bg-[#172038] p-0.5 rounded-xl border border-gray-700/60">
          <button
            onClick={() => setActiveTool("select")}
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
              activeTool === "select"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-gray-400 hover:text-white"
            }`}
            title={t("st.transport.selectToolTitle")}
            aria-pressed={activeTool === "select"}
          >
            <MousePointer className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t("st.transport.select")}</span>
          </button>
          <button
            onClick={() => setActiveTool("silence")}
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
              activeTool === "silence"
                ? "bg-amber-600 text-white shadow-sm"
                : "text-gray-400 hover:text-white"
            }`}
            title={t("st.transport.silenceToolTitle")}
            aria-pressed={activeTool === "silence"}
          >
            <VolumeX className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t("st.transport.silence")}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTool("cut")}
            aria-pressed={activeTool === "cut"}
            title={t("st.transport.cutToolTitle")}
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
              activeTool === "cut" ? "bg-rose-600 text-white shadow-sm" : "text-gray-400 hover:text-white"
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t("st.transport.cut")}</span>
          </button>
        </div>

        {/* Marker */}
        <button
          type="button"
          onClick={onAddMarker}
          disabled={!activeTracks.length}
          className="studio-transport-control flex items-center gap-1.5 rounded-xl border border-gray-700/60 bg-[#172038] px-2.5 py-1.5 text-xs font-semibold text-gray-300 hover:text-white disabled:opacity-40"
          title={t("st.transport.markerTitle")}
        >
          <Flag className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{t("st.transport.marker")}</span>
        </button>

        {/* Snap Grid */}
        <div className="studio-transport-control studio-snap-control flex items-center gap-1.5 bg-[#172038] px-2.5 py-1 rounded-xl border border-gray-700/60 text-xs">
          <Magnet className="w-3.5 h-3.5 text-gray-400" />
          <select
            value={snapGrid}
            onChange={(e) => setSnapGrid(Number(e.target.value))}
            className="bg-transparent text-gray-200 text-xs font-semibold focus:outline-none cursor-pointer"
            title={t("st.transport.snapTitle")}
          >
            <option value={0} className="bg-[#0f172a]">{t("st.transport.snapOff")}</option>
            <option value={0.1} className="bg-[#0f172a]">{t("st.transport.snap01")}</option>
            <option value={0.5} className="bg-[#0f172a]">{t("st.transport.snap05")}</option>
            <option value={1.0} className="bg-[#0f172a]">{t("st.transport.snap10")}</option>
          </select>
        </div>
      </div>

      {/* Right: Master Volume & Stereo VU Meter */}
      <div className="flex items-center gap-3">
        <LoudnessMenu tracks={activeTracks} onMeasure={onMeasureLoudness} onNormalize={onNormalizeTrack} />

        {/* Master Volume */}
        <div className="studio-transport-control flex items-center gap-2 bg-[#172038] px-2.5 py-1 rounded-xl border border-gray-700/60">
          <Volume2 className="w-3.5 h-3.5 text-gray-400" />
          <span className="text-[10px] text-gray-400">{t("st.transport.master")}</span>
          <input
            type="range"
            aria-label={t("st.transport.masterVolAria")}
            min="0"
            max="1.5"
            step="0.05"
            value={masterVolume}
            onChange={(e) => setMasterVolume(Number(e.target.value))}
            className="w-16 accent-blue-500 cursor-pointer h-1.5"
            title={t("st.transport.masterVolTitle", { pct: Math.round(masterVolume * 100) })}
          />
          <span className="text-[10px] font-mono text-gray-300 w-7 text-right">
            {Math.round(masterVolume * 100)}%
          </span>
        </div>

        {/* VU Meter */}
        <VuMeter levelsRef={vuLevelsRef} isActive={isActive} isPlaying={isPlaying} />
      </div>
    </div>
  );
}
