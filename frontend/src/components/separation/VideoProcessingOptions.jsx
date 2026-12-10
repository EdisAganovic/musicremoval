import React from "react";
import { Video, Scissors, Zap, Monitor } from "lucide-react";
import { InfoHint } from "../audiostudio/components/InfoHint";
import { useLanguage } from "../../i18n/LanguageContext";

export const VideoProcessingOptions = ({
  skipVideoEncoding,
  setSkipVideoEncoding,
  removeSilence,
  setRemoveSilence,
  superKeyframe,
  setSuperKeyframe,
  resolution,
  setResolution,
}) => {
  const { t } = useLanguage();
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl mx-auto mb-6 bg-dark-900/60 p-4 rounded-xl border border-white/5 shadow-inner">
      {/* Left Column */}
      <div className="space-y-4">
        {/* Skip Video Encoding Toggle */}
        <label className="flex items-center space-x-3 cursor-pointer group">
          <div
            className={`relative w-11 h-6 rounded-full transition-all duration-300 flex-shrink-0 ${
              skipVideoEncoding ? "bg-emerald-600" : "bg-dark-700"
            }`}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={skipVideoEncoding}
              onChange={() => setSkipVideoEncoding(!skipVideoEncoding)}
            />
            <div
              className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform duration-300 ${
                skipVideoEncoding ? "translate-x-5" : ""
              }`}
            />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold text-gray-200 group-hover:text-white transition-colors flex items-center gap-2">
              <Video className="w-4 h-4 text-emerald-400" />
              {t("sep.copyVideo")}
              <InfoHint topic="copyVideo" />
            </span>
            <span className="text-[10px] text-gray-500">
              MP4 + AAC output; other video codecs are converted to H.264
            </span>
          </div>
        </label>

        {/* Remove Silence Toggle */}
        <label className="flex items-center space-x-3 cursor-pointer group">
          <div
            className={`relative w-11 h-6 rounded-full transition-all duration-300 flex-shrink-0 ${
              removeSilence ? "bg-primary-500" : "bg-dark-700"
            }`}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={removeSilence}
              onChange={() => setRemoveSilence(!removeSilence)}
            />
            <div
              className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform duration-300 ${
                removeSilence ? "translate-x-5" : ""
              }`}
            />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold text-gray-200 group-hover:text-white transition-colors flex items-center gap-2">
              <Scissors className="w-4 h-4 text-primary-400" />
              {t("sep.removeSilence")}
              <InfoHint topic="removeSilence" />
            </span>
            <span className="text-[10px] text-gray-500">
              Cuts pauses over 2s, keeps 1s around speech
            </span>
          </div>
        </label>
      </div>

      {/* Right Column */}
      <div className="space-y-4">
        {/* Super Keyframe Toggle */}
        <label className="flex items-center space-x-3 cursor-pointer group">
          <div
            className={`relative w-11 h-6 rounded-full transition-all duration-300 flex-shrink-0 ${
              superKeyframe
                ? "bg-amber-500 shadow-lg shadow-amber-500/20"
                : "bg-dark-700"
            }`}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={superKeyframe}
              onChange={() => setSuperKeyframe(!superKeyframe)}
            />
            <div
              className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform duration-300 ${
                superKeyframe ? "translate-x-5" : ""
              }`}
            />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold text-gray-200 group-hover:text-white transition-colors flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400" />
              {t("sep.superKeyframe")}
            </span>
            <span className="text-[10px] text-gray-500">
              Parallel dual-NVENC chunked encode
            </span>
          </div>
        </label>

        {/* Resolution Selector */}
        {!skipVideoEncoding && (
          <div className="flex items-center justify-between pt-0.5">
            <div className="flex flex-col">
              <span className="text-sm font-bold text-gray-200 flex items-center gap-2">
                <Monitor className="w-4 h-4 text-primary-400" />
                {t("sep.resolution")}
              </span>
              <span className="text-[10px] text-gray-500">
                Output video scale
              </span>
            </div>
            <div className="flex items-center bg-dark-800 rounded-lg p-0.5 border border-white/10 text-xs">
              {[
                { label: "4K", value: "4k" },
                { label: "1080p", value: "1080p" },
                { label: "720p", value: "720p" },
                { label: "Original", value: "original" },
              ].map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setResolution(r.value)}
                  className={`px-2 py-0.5 rounded-md transition-all text-xs font-semibold cursor-pointer ${
                    resolution === r.value
                      ? "bg-primary-500 text-dark-950 shadow-sm"
                      : "text-gray-400 hover:text-white"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
